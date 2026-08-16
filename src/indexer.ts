import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Issue } from "./common.js";
import { buildGraph } from "./graph.js";
import type { IndexFile, TaskSummary } from "./indexFile.js";
import {
  loadWorkspace,
  type LoadedTask,
  type Workspace,
} from "./workspace.js";

/**
 * Indexer (T-0004).
 *
 * Its only responsibility is to fold source files (tasks/** and config) into a
 * derived read model for consumers. It never writes source files; it reads the
 * sources and writes only `.agentdesk/index.json`.
 */

export interface BuildResult {
  index: IndexFile;
  workspace: Workspace;
  issues: Issue[];
}

export function buildIndex(root: string): BuildResult {
  const ws = loadWorkspace(root);
  const graph = buildGraph(ws);

  const healthy = ws.tasks.filter((t) => !t.broken);
  const brokenTasks = ws.tasks.filter((t) => t.broken);

  const tasks: TaskSummary[] = healthy.map((t) => toSummary(t, graph, ws));

  const knownIds = new Set([
    ...tasks.map((t) => t.id),
    ...brokenTasks.map((t) => t.task?.id).filter(Boolean),
  ]);

  // Emit each issue once. Task-level issues belong to task or broken entries;
  // this collection contains workspace-level and unattached issues only.
  const unattached: Issue[] = [
    ...ws.issues,
    ...graph.issues.filter((i) => !i.taskId || !knownIds.has(i.taskId)),
  ];

  const issues: Issue[] = [
    ...ws.issues,
    ...ws.tasks.flatMap((t) => t.issues),
    ...graph.issues,
  ];

  const today = localDate();
  const index: IndexFile = {
    schemaVersion: "1.0",
    generatedAt: localDateTime(),
    workspaceHash: hashSources(root, ws),
    tasks,
    broken: brokenTasks.map((t) => ({
      id: t.task?.id ?? path.basename(t.dir),
      dir: t.dir.replace(/\\/g, "/"),
      issues: t.issues,
    })),
    issues: unattached,
    graph: {
      roots: graph.roots,
      hierarchy: graph.hierarchy,
      dependencies: graph.dependencies.map((d) => ({
        from: d.from,
        to: d.to,
        type: d.type as IndexFile["graph"]["dependencies"][number]["type"],
        hard: d.hard,
        lag: d.lag,
      })),
      topoOrder: graph.topoOrder,
      criticalPath: graph.criticalPath,
      cycles: graph.cycles,
      issues: graph.issues,
    },
    stats: {
      total: tasks.length,
      byStatus: countBy(tasks, (t) => t.status),
      byLevel: countBy(tasks, (t) => t.relations.level),
      overdue: tasks.filter(
        (t) => t.due && t.due < today && !["done", "dropped"].includes(t.status),
      ).length,
      dueToday: tasks.filter((t) => t.due === today).length,
      blocked: tasks.filter((t) => t.relations.blockedBy.length > 0).length,
      readyToStart: tasks.filter(
        (t) => t.relations.readyToStart && ["backlog", "ready"].includes(t.status),
      ).length,
      unhealthy: tasks.filter((t) => !t.healthy).length,
      unloadable: brokenTasks.length,
    },
  };

  return { index, workspace: ws, issues };
}

function toSummary(
  t: LoadedTask,
  graph: ReturnType<typeof buildGraph>,
  ws: Workspace,
): TaskSummary {
  const { task } = t;
  const rel = graph.relations.get(task.id);
  const own = t.issues.concat(graph.issues.filter((i) => i.taskId === task.id));
  const nextMs =
    t.milestones.find((m) => m.state === "doing") ??
    t.milestones.find((m) => m.state === "todo") ??
    null;

  return {
    id: task.id,
    dir: t.dir.replace(/\\/g, "/"),
    hash: t.taskHash,
    archived: t.archived,
    hasSkill: t.skill !== null,
    title: task.title,
    status: task.status,
    priority: task.priority,
    owner: task.owner,
    driver: task.driver,
    sprint: task.sprint ?? null,
    tags: task.tags,
    due: task.dates.due ?? null,
    percent: graph.percent.get(task.id) ?? 0,
    checklist: graph.checklist.get(task.id) ?? { passed: 0, total: 0 },
    lifecycle: Object.fromEntries(
      Object.entries(task.lifecycle).map(([k, v]) => [k, v.state]),
    ),
    relations: {
      level: task.relations.level,
      parent: task.relations.parent,
      depth: rel?.depth ?? 0,
      ancestors: rel?.ancestors ?? [],
      rootId: rel?.rootId ?? null,
      children: rel?.children ?? [],
      descendantCount: rel?.descendantCount ?? 0,
      isLeaf: rel?.isLeaf ?? true,
      dependsOn: task.relations.dependsOn.map((d) => d.id),
      blocks: rel?.blocks ?? [],
      blockedBy: rel?.blockedBy ?? [],
      readyToStart: rel?.readyToStart ?? true,
      onCriticalPath: rel?.onCriticalPath ?? false,
      rollupPercent: rel?.rollupPercent ?? 0,
    },
    today: task.today
      ? { date: task.today.date ?? null, nextAction: task.today.nextAction ?? null }
      : null,
    copilot: task.copilot
      ? {
          handoff: task.copilot.handoff,
          phase: task.copilot.phase ?? null,
          contextScope: task.copilot.contextScope,
        }
      : null,
    pinnedLinks: t.links
      .filter((l) => l.pinned)
      .slice(0, 3)
      .map((l) => ({ kind: l.kind, title: l.title, url: l.url })),
    milestoneNext: nextMs
      ? { id: nextMs.id, title: nextMs.title, due: nextMs.due }
      : null,
    hasNewContext: false,
    healthy: !own.some((i) => i.severity === "error") && ws.issues.length >= 0,
    issues: own,
  };
}

function countBy<T>(items: T[], key: (t: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of items) {
    const k = key(item);
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

/** Source fingerprint: path, size, and mtime, used to detect a stale index. */
function hashSources(root: string, ws: Workspace): string {
  const h = crypto.createHash("sha1");
  const files = [path.join(root, ".agentdesk", "config.json")];
  for (const t of ws.tasks) files.push(...walk(path.join(root, t.dir)));
  for (const f of files.sort()) {
    try {
      const st = fs.statSync(f);
      h.update(`${path.relative(root, f)}:${st.size}:${Math.floor(st.mtimeMs)}\n`);
    } catch {
      /* Ignore files that disappear during a scan. */
    }
  }
  return h.digest("hex");
}

function walk(dir: string): string[] {
  const out: string[] = [];
  const stack = [dir];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(full);
      else out.push(full);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

export function indexPath(root: string): string {
  return path.join(root, ".agentdesk", "index.json");
}

export function writeIndex(root: string, index: IndexFile): void {
  const file = indexPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  atomicWrite(file, `${JSON.stringify(index, null, 2)}\n`);
}

/** Write to a temporary file and rename atomically to avoid partial output. */
export function atomicWrite(file: string, content: string): void {
  const tmp = `${file}.agentdesk-tmp`;
  fs.writeFileSync(tmp, content, { encoding: "utf8" });
  fs.renameSync(tmp, file);
}

/**
 * Preserve the file's existing line endings during an atomic write.
 *
 * Git commonly checks files out as CRLF on Windows. Always writing LF would put
 * the entire file in the diff for a one-field update, violating the small-diff
 * requirement.
 */
export function atomicWriteKeepEol(file: string, content: string): string {
  const actual = applyEol(content, detectEol(file));
  atomicWrite(file, actual);
  return actual;
}

export function detectEol(file: string): "\r\n" | "\n" {
  try {
    return /\r\n/.test(fs.readFileSync(file, "utf8")) ? "\r\n" : "\n";
  } catch {
    return "\n";
  }
}

export function applyEol(content: string, eol: "\r\n" | "\n"): string {
  const normalized = content.replace(/\r\n/g, "\n");
  return eol === "\n" ? normalized : normalized.replace(/\n/g, "\r\n");
}

export function localDate(d = new Date()): string {
  const off = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - off).toISOString().slice(0, 10);
}

export function localDateTime(d = new Date()): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const pad = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, "0");
  const local = new Date(d.getTime() + off * 60000).toISOString().slice(0, 19);
  return `${local}${sign}${pad(off / 60)}:${pad(off % 60)}`;
}
