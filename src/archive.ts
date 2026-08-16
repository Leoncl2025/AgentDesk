import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { buildGraph } from "./graph.js";
import { loadWorkspace } from "./workspace.js";
import { RejectedError } from "./writer.js";

const exec = promisify(execFile);

/**
 * Archiving (Design section 16).
 *
 * Archiving means "hide this from active task views," not "this no longer
 * exists." The indexer still loads archive/, while clients omit it by default.
 * Removing an archived task from the graph would turn every remaining
 * dependency on it into a DANGLING_DEP error and block the workspace.
 *
 * Use git mv instead of copy-and-delete so history follows the task. Otherwise,
 * archiving would erase its evolution from `git log --follow`.
 */

export interface ArchiveResult {
  taskId: string;
  from: string;
  to: string;
}

const TERMINAL = ["done", "dropped"];

export async function archiveTask(root: string, taskId: string): Promise<ArchiveResult> {
  const ws = loadWorkspace(root);
  const t = ws.tasks.find((x) => !x.broken && x.task?.id === taskId);
  if (!t) throw new RejectedError(`Task ${taskId} not found`);
  if (t.archived) throw new RejectedError(`${taskId} is already archived`);

  if (!TERMINAL.includes(t.task.status)) {
    throw new RejectedError(
      `${taskId} is ${t.task.status}. Only done or dropped tasks can be archived — ` +
        `archiving live work hides it from the board while it still needs doing.`,
    );
  }

  // Do not leave child tasks orphaned outside the archive. The graph can still
  // resolve them, but active views would contain a tree with a hidden parent.
  const graph = buildGraph(ws);
  const openKids = (graph.relations.get(taskId)?.children ?? []).filter((c) => {
    const kid = ws.tasks.find((x) => x.task?.id === c);
    return kid && !kid.archived && !TERMINAL.includes(kid.task.status);
  });
  if (openKids.length > 0) {
    throw new RejectedError(
      `${taskId} still has unfinished children: ${openKids.join(", ")}. ` +
        `Finish or archive those first.`,
    );
  }

  const name = path.basename(t.dir);
  const to = path.join(ws.config.paths.archive, name);
  const absTo = path.join(root, to);
  if (fs.existsSync(absTo)) throw new RejectedError(`${to} already exists`);

  fs.mkdirSync(path.dirname(absTo), { recursive: true });
  await move(root, t.dir, to);
  return { taskId, from: t.dir, to: to.replace(/\\/g, "/") };
}

export async function unarchiveTask(root: string, taskId: string): Promise<ArchiveResult> {
  const ws = loadWorkspace(root);
  const t = ws.tasks.find((x) => !x.broken && x.task?.id === taskId);
  if (!t) throw new RejectedError(`Task ${taskId} not found`);
  if (!t.archived) throw new RejectedError(`${taskId} is not archived`);

  const name = path.basename(t.dir);
  const to = path.join(ws.config.paths.tasks, name);
  const absTo = path.join(root, to);
  if (fs.existsSync(absTo)) throw new RejectedError(`${to} already exists`);

  fs.mkdirSync(path.dirname(absTo), { recursive: true });
  await move(root, t.dir, to);
  return { taskId, from: t.dir, to: to.replace(/\\/g, "/") };
}

/** Prefer git mv to preserve history; fall back to a regular move outside Git. */
async function move(root: string, from: string, to: string): Promise<void> {
  try {
    await exec("git", ["mv", from, to], { cwd: root, windowsHide: true });
  } catch {
    fs.renameSync(path.join(root, from), path.join(root, to));
  }
}
