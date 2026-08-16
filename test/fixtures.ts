import { Config } from "../src/config.js";
import { buildGraph } from "../src/graph.js";
import type { TaskSummary } from "../src/index.js";
import type { Task } from "../src/task.js";
import { Task as TaskSchema } from "../src/task.js";
import type { LoadedTask, Workspace } from "../src/workspace.js";

/**
 * Test fixtures deliberately avoid disk access. Graph and projection logic are
 * pure; real files would slow tests and make malformed boundary cases such as
 * cycles, orphans, and level inversions harder to construct.
 */

export interface TaskSpec {
  id: string;
  level?: string;
  parent?: string | null;
  status?: string;
  priority?: string;
  size?: string | null;
  due?: string | null;
  started?: string | null;
  dependsOn?: { id: string; type?: string; hard?: boolean; lag?: number }[];
  progressMode?: string;
  manualPercent?: number | null;
  rollupIncludeSelf?: boolean;
  estimateHours?: number | null;
}

export function makeTask(spec: TaskSpec): Task {
  return TaskSchema.parse({
    schemaVersion: "1.0.0",
    id: spec.id,
    slug: spec.id.toLowerCase(),
    title: `Task ${spec.id}`,
    type: "feature",
    status: spec.status ?? "backlog",
    priority: spec.priority ?? "P1",
    size: spec.size ?? null,
    owner: "tester",
    relations: {
      level: spec.level ?? "task",
      parent: spec.parent ?? null,
      dependsOn: (spec.dependsOn ?? []).map((d) => ({
        id: d.id,
        type: d.type ?? "finish-to-start",
        hard: d.hard ?? true,
        lag: d.lag ?? 0,
      })),
    },
    dates: {
      created: "2026-01-01",
      started: spec.started ?? null,
      due: spec.due ?? null,
      // The schema requires completed for done tasks; fixtures fill it automatically.
      completed: spec.status === "done" ? "2026-02-01" : null,
    },
    effort: { estimateHours: spec.estimateHours ?? null, spentHours: 0 },
    lifecycle: {
      requirement: { state: "todo" },
      plan: { state: "todo" },
      design: { state: "todo" },
      checklist: { state: "todo" },
      reference: { state: "todo" },
    },
    progress: {
      mode: spec.progressMode ?? "checklist",
      manualPercent: spec.manualPercent ?? null,
      rollupIncludeSelf: spec.rollupIncludeSelf ?? true,
    },
  });
}

export interface LoadedSpec extends TaskSpec {
  /** Checked and total counts used to derive checklist progress. */
  checked?: number;
  total?: number;
  broken?: boolean;
  archived?: boolean;
  skill?: string | null;
}

export function makeLoaded(spec: LoadedSpec): LoadedTask {
  const total = spec.total ?? 0;
  const checked = spec.checked ?? 0;
  return {
    task: makeTask(spec),
    dir: `tasks/${spec.id}-fixture`,
    broken: spec.broken ?? false,
    archived: spec.archived ?? false,
    taskHash: `hash-${spec.id}`,
    checklist: Array.from({ length: total }, (_, i) => ({
      id: `CL-${String(i + 1).padStart(3, "0")}`,
      text: `item ${i + 1}`,
      checked: i < checked,
      line: i + 1,
    })),
    links: [],
    milestones: [],
    mentions: [],
    skill: spec.skill ?? null,
    designs: [],
    refFiles: [],
    issues: [],
  };
}

export const LEVELS = [
  { id: "epic", rank: 0, title: "Epic" },
  { id: "feature", rank: 1, title: "Feature" },
  { id: "story", rank: 2, title: "Story" },
  { id: "task", rank: 3, title: "Task" },
  { id: "subtask", rank: 4, title: "Subtask" },
];

export const COLUMNS = [
  { id: "backlog", title: "Backlog", statuses: ["backlog"] },
  { id: "shaping", title: "Shaping", statuses: ["analyzing", "designing"] },
  { id: "ready", title: "Ready", statuses: ["ready"] },
  { id: "doing", title: "In Progress", statuses: ["in-progress", "blocked"], wip: 2 },
  { id: "review", title: "In Review", statuses: ["in-review"] },
  { id: "done", title: "Done", statuses: ["done", "dropped"] },
];

export function makeConfig(overrides: Record<string, unknown> = {}) {
  return Config.parse({
    schemaVersion: "1.0.0",
    workspace: "fixture",
    levels: LEVELS,
    columns: COLUMNS,
    members: [{ id: "tester", name: "Tester" }],
    ...overrides,
  });
}

export function makeWorkspace(
  specs: LoadedSpec[],
  configOverrides: Record<string, unknown> = {},
): Workspace {
  return {
    root: "/fixture",
    config: makeConfig(configOverrides),
    tasks: specs.map(makeLoaded),
    issues: [],
  };
}

/** Reduce issues to codes for tests that only care about classification. */
export function codes(issues: { code: string }[]): string[] {
  return issues.map((i) => i.code);
}

/**
 * Run the real graph engine to produce the TaskSummary consumed by projections.
 * Hand-built summaries would let tests drift away from actual graph output.
 */
export function summarise(specs: LoadedSpec[]): TaskSummary[] {
  const ws = makeWorkspace(specs);
  const g = buildGraph(ws);
  return ws.tasks
    .filter((t) => !t.broken)
    .map((t) => {
      const rel = g.relations.get(t.task.id)!;
      return {
        id: t.task.id,
        dir: t.dir,
        hash: t.taskHash,
        archived: t.archived,
        hasSkill: t.skill !== null,
        title: t.task.title,
        status: t.task.status,
        priority: t.task.priority,
        owner: t.task.owner,
        driver: t.task.driver,
        sprint: t.task.sprint,
        tags: t.task.tags,
        due: t.task.dates.due,
        percent: g.percent.get(t.task.id) ?? 0,
        checklist: g.checklist.get(t.task.id) ?? { passed: 0, total: 0 },
        lifecycle: Object.fromEntries(
          Object.entries(t.task.lifecycle).map(([k, v]) => [k, v.state]),
        ),
        relations: {
          level: t.task.relations.level,
          parent: t.task.relations.parent,
          depth: rel.depth,
          ancestors: rel.ancestors,
          rootId: rel.rootId,
          children: rel.children,
          descendantCount: rel.descendantCount,
          isLeaf: rel.isLeaf,
          dependsOn: t.task.relations.dependsOn.map((d) => d.id),
          blocks: rel.blocks,
          blockedBy: rel.blockedBy,
          readyToStart: rel.readyToStart,
          onCriticalPath: rel.onCriticalPath,
          rollupPercent: rel.rollupPercent,
        },
        today: null,
        copilot: null,
        pinnedLinks: [],
        milestoneNext: null,
        hasNewContext: false,
        healthy: true,
        issues: [],
      } satisfies TaskSummary;
    });
}

export function rootsOf(specs: LoadedSpec[]): string[] {
  return buildGraph(makeWorkspace(specs)).roots;
}
