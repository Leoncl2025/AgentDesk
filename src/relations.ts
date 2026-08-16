import type { Issue } from "./common.js";
import { buildGraph } from "./graph.js";
import type { Task } from "./task.js";
import { loadWorkspace, type LoadedTask, type Workspace } from "./workspace.js";

/**
 * Preflight validation for relationship changes (T-0001 / P1-6).
 *
 * Zod validation of one task.json sees only that file, while cycles, level
 * inversions, and orphaned parents are cross-task properties. Waiting for
 * validation after writing is too late: the workspace is already broken and
 * requires a manual rollback.
 *
 * Apply the change to an in-memory copy, run the real graph engine, and return
 * only errors introduced by this change.
 *
 * Filtering for newly introduced errors matters because unrelated existing
 * problems must not prevent relationship edits elsewhere.
 */

export interface RelationPatch {
  parent?: string | null;
  dependsOn?: Task["relations"]["dependsOn"];
}

export class RelationRejected extends Error {
  constructor(
    message: string,
    public readonly issues: Issue[],
  ) {
    super(message);
    this.name = "RelationRejected";
  }
}

/** Only relationship changes require this preflight. */
export function isRelationPatch(patch: Record<string, unknown>): boolean {
  return Object.keys(patch).some((k) => k === "relations" || k.startsWith("relations."));
}

export function relationPatchOf(patch: Record<string, unknown>): RelationPatch {
  const out: RelationPatch = {};
  if ("relations.parent" in patch) out.parent = patch["relations.parent"] as string | null;
  if ("relations.dependsOn" in patch) {
    out.dependsOn = patch["relations.dependsOn"] as Task["relations"]["dependsOn"];
  }
  return out;
}

/**
 * Return error-level issues newly introduced by this change. Empty means safe to write.
 *
 * Reload from disk instead of reusing a cache. Relationship edits are rare,
 * and one full read eliminates stale-cache writes that could create a cycle.
 */
export function checkRelationChange(
  root: string,
  taskId: string,
  patch: RelationPatch,
): Issue[] {
  const ws = loadWorkspace(root);
  const before = errorKeys(buildGraph(ws));
  const after = buildGraph(applyPatch(ws, taskId, patch));
  return after.issues.filter((i) => i.severity === "error" && !before.has(keyOf(i)));
}

export function assertRelationChange(
  root: string,
  taskId: string,
  patch: RelationPatch,
): void {
  const issues = checkRelationChange(root, taskId, patch);
  if (issues.length === 0) return;
  // A cycle reports one identical message per node; deduplicate for display.
  const summary = [...new Set(issues.map((i) => i.message))].join("; ");
  throw new RelationRejected(`That relation change would break the graph: ${summary}`, issues);
}

function applyPatch(ws: Workspace, taskId: string, patch: RelationPatch): Workspace {
  return {
    ...ws,
    tasks: ws.tasks.map((t) => {
      if (t.task?.id !== taskId) return t;
      const relations = { ...t.task.relations };
      if (patch.parent !== undefined) relations.parent = patch.parent;
      if (patch.dependsOn !== undefined) relations.dependsOn = patch.dependsOn;
      return { ...t, task: { ...t.task, relations } };
    }),
  };
}

/**
 * Validate the parent edge before creating a child task.
 *
 * Once a directory exists, undoing creation requires a rollback. Problems such
 * as level inversion can be computed beforehand by testing an in-memory probe
 * task in the graph.
 */
export function assertNewChild(root: string, parent: string, level: string): void {
  const ws = loadWorkspace(root);
  const template = ws.tasks.find((t) => !t.broken && t.task?.id);
  if (!template) throw new RelationRejected(`Parent ${parent} does not exist`, []);

  const probe: LoadedTask = {
    ...template,
    dir: "tasks/__probe__",
    task: {
      ...template.task,
      id: "T-9999",
      relations: { ...template.task.relations, level: level as never, parent, dependsOn: [] },
    },
  };
  const before = errorKeys(buildGraph(ws));
  const after = buildGraph({ ...ws, tasks: [...ws.tasks, probe] });
  const issues = after.issues.filter(
    (i) => i.severity === "error" && !before.has(keyOf(i)) && i.taskId === "T-9999",
  );
  if (issues.length === 0) return;

  const summary = [...new Set(issues.map((i) => i.message))]
    .join("; ")
    .replaceAll("T-9999", "the new task");
  throw new RelationRejected(`Cannot create that task: ${summary}`, issues);
}

function errorKeys(graph: { issues: Issue[] }): Set<string> {
  return new Set(graph.issues.filter((i) => i.severity === "error").map(keyOf));
}

/** Stable issue key. Sort related IDs so ordering alone does not create a new issue. */
function keyOf(i: Issue): string {
  return [i.code, i.taskId ?? "", [...(i.related ?? [])].sort().join(",")].join("|");
}
