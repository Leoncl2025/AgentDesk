/**
 * Workspace validator: apply gate G2 (Design section 12.9).
 *
 *   npm run validate            Validate the entire workspace
 *   npm run validate -- T-0001  Filter to one task while still building the full graph
 *
 * Exit 1 when any error-level issue exists, otherwise 0. The pre-commit hook
 * and CI invoke this script directly.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Issue } from "../src/common.js";
import { buildGraph } from "../src/graph.js";
import { loadWorkspace } from "../src/workspace.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const only = process.argv.slice(2).find((a) => /^T-\d{4}$/.test(a));

const ws = loadWorkspace(root);
const graph = buildGraph(ws);

const all: Issue[] = [
  ...ws.issues,
  ...ws.tasks.flatMap((t) => t.issues),
  ...graph.issues,
].filter((i) => !only || i.taskId === only);

const errors = all.filter((i) => i.severity === "error");
const warns = all.filter((i) => i.severity === "warn");
const infos = all.filter((i) => i.severity === "info");

// ---- Overview ----
console.log(`Workspace: ${ws.config.workspace}  (${root})`);
console.log(`Tasks: ${ws.tasks.length}   Roots: ${graph.roots.join(", ") || "-"}`);
console.log(
  `Dependencies: ${graph.dependencies.length}   Topo order: ${graph.topoOrder.length}/${ws.tasks.length}` +
    (graph.criticalPath.length ? `   Critical path: ${graph.criticalPath.join(" → ")}` : ""),
);
console.log("");

// ---- Task tree ----
printTree();

// ---- Issues ----
if (all.length === 0) {
  console.log("\n✓ No issues found");
} else {
  console.log("");
  for (const group of [
    { label: "ERROR", list: errors },
    { label: "WARN ", list: warns },
    { label: "INFO ", list: infos },
  ]) {
    for (const i of group.list) {
      const where = i.taskId ?? i.path ?? "-";
      console.log(`${group.label} [${i.code}] ${where}: ${i.message}`);
    }
  }
  console.log(
    `\nTotal: ${errors.length} error / ${warns.length} warn / ${infos.length} info`,
  );
}

process.exit(errors.length > 0 ? 1 : 0);

function printTree(): void {
  const byId = new Map(ws.tasks.filter((t) => !t.broken).map((t) => [t.task.id, t]));
  const walk = (id: string, prefix: string, last: boolean): void => {
    const t = byId.get(id);
    if (!t) return;
    const rel = graph.relations.get(id);
    const pct = graph.percent.get(id) ?? 0;
    const cl = graph.checklist.get(id) ?? { passed: 0, total: 0 };
    const blocked = rel?.blockedBy.length
      ? `  BLOCKED by ${rel.blockedBy.join(",")}`
      : "";
    const critical = rel?.onCriticalPath ? "  *critical*" : "";
    console.log(
      `${prefix}${prefix ? (last ? "`- " : "|- ") : ""}${id} [${t.task.relations.level}] ` +
        `${t.task.title}  (${t.task.status}, ${pct}%, ${cl.passed}/${cl.total})${blocked}${critical}`,
    );
    const kids = rel?.children ?? [];
    kids.forEach((k, i) =>
      walk(k, prefix + (prefix ? (last ? "   " : "|  ") : "  "), i === kids.length - 1),
    );
  };
  graph.roots.forEach((r) => walk(r, "", true));

  const broken = ws.tasks.filter((t) => t.broken);
  if (broken.length > 0) {
    console.log("");
    for (const b of broken) {
      console.log(`!! ${b.dir} could not be loaded (not part of the graph)`);
    }
  }
}
