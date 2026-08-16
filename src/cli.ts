#!/usr/bin/env node
/**
 * AgentDesk CLI: the canonical write path shared by people and Copilot
 * (Design section 12.5).
 *
 * Every command preserves schema validity, stable key order, and minimal diffs.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  archiveTask,
  buildGraph,
  buildHandoffPrompt,
  buildIndex,
  createTask,
  indexPath,
  loadWorkspace,
  patchTask,
  scan,
  scopeCheck,
  toggleChecklist,
  unarchiveTask,
  writeIndex,
} from "./index.js";
import { initWorkspace } from "./init.js";

const HELP = `agentdesk — docs-as-database task board

Usage
  agentdesk init [--name <n>] [--owner <who>] [--force]
                                                 Turn the current directory into a workspace
  agentdesk reindex [--root <dir>]                Rebuild .agentdesk/index.json
  agentdesk validate [taskId] [--root <dir>]      Validate the workspace, exit 1 on error
  agentdesk scope [taskId] [--root <dir>]         Check what the working tree actually changed (G3)
  agentdesk scan [--all] [--root <dir>]           Scan for prompt injection and credentials (G4)
  agentdesk archive <taskId> [--undo]             Move a finished task into archive/ (git mv)
  agentdesk fmt [--check]                         Canonicalise every task.json (2-space, stable keys)
  agentdesk new "<title>" [--level <l>] [--parent <id>] [--owner <who>]
  agentdesk set <taskId> <field> <value>          Patch an allow-listed task.json field
  agentdesk check <taskId> <CL-XXX> [--off]       Tick / untick a checklist item
  agentdesk log <taskId> "<line>"                 Append a line to the Plan.md progress log
  agentdesk ctx <taskId>                          Print the context files Copilot should read
  agentdesk handoff <taskId>                      Print the hand-off prompt

Options
  --root <dir>   Workspace root (default: current directory, or $AGENTDESK_ROOT)
`;

const argv = process.argv.slice(2);
const command = argv[0];

function flag(name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

function positional(n: number): string | undefined {
  const out: string[] = [];
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      if (!["off"].includes(a.slice(2))) i += 1;
      continue;
    }
    out.push(a);
  }
  return out[n];
}

const root = path.resolve(flag("root") ?? process.env["AGENTDESK_ROOT"] ?? process.cwd());

/** AgentDesk installation directory from which init copies templates and contracts. */
const packageRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

function requireWorkspace(): void {
  if (!fs.existsSync(path.join(root, ".agentdesk", "config.json"))) {
    fail(
      `Not a AgentDesk workspace: ${root}\n` +
        `       Run "agentdesk init" here, or pass --root <dir>.`,
    );
  }
}

function fail(message: string): never {
  console.error(`error: ${message}`);
  process.exit(1);
}

/**
 * G4 scans human-authored Markdown and ref text. Schemas govern JSON, and binary
 * scanning has no value here.
 *
 * Scan only content that can enter agent context: tasks, archives, and templates.
 *
 * Deliberately exclude repository-level documentation because it may describe
 * injection patterns and therefore always match. A rule that always flags a
 * file provides no information and trains reviewers to ignore the gate. G1/G3
 * human diff review protects those files instead.
 */
const SCANNED_ROOTS = ["tasks/", "archive/", "templates/"];

function isScannable(rel: string): boolean {
  const p = rel.replace(/\\/g, "/");
  if (!p.endsWith(".md") && !p.endsWith(".txt")) return false;
  return SCANNED_ROOTS.some((r) => p.startsWith(r));
}

function scannableFiles(root: string, dir: string): string[] {
  const out: string[] = [];
  const walk = (sub: string): void => {
    const abs = path.join(root, dir, sub);
    if (!fs.existsSync(abs)) return;
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const rel = sub ? `${sub}/${e.name}` : e.name;
      if (e.isDirectory()) walk(rel);
      else if (isScannable(`${dir}/${rel}`)) out.push(`${dir}/${rel}`);
    }
  };
  walk("");
  return out;
}

function findTask(taskId: string) {
  const ws = loadWorkspace(root);
  const t = ws.tasks.find((x) => x.task?.id === taskId);
  if (!t) fail(`Task ${taskId} not found`);
  return { ws, task: t };
}

async function main(): Promise<void> {
  switch (command) {
    case undefined:
    case "help":
    case "--help":
    case "-h":
      console.log(HELP);
      return;

    case "init": {
      const result = initWorkspace({
        root,
        packageRoot,
        ...(flag("name") ? { name: flag("name")! } : {}),
        ...(flag("owner") ? { owner: flag("owner")! } : {}),
        force: argv.includes("--force"),
      });
      console.log(`Initialised AgentDesk workspace at ${root}\n`);
      for (const f of result.created) console.log(`  created  ${f}`);
      for (const f of result.skipped) console.log(`  skipped  ${f} (already exists)`);
      console.log(
        `\nNext:\n` +
          `  agentdesk new "Your first task" --level epic\n` +
          `  agentdesk validate\n`,
      );
      return;
    }

    case "reindex": {
      requireWorkspace();
      const { index } = buildIndex(root);
      writeIndex(root, index);
      console.log(
        `Rebuilt ${path.relative(root, indexPath(root))} — ${index.tasks.length} tasks, ` +
          `${index.graph.dependencies.length} dependencies`,
      );
      return;
    }

    case "validate": {
      requireWorkspace();
      const only = positional(0);
      const ws = loadWorkspace(root);
      const graph = buildGraph(ws);
      const all = [...ws.issues, ...ws.tasks.flatMap((t) => t.issues), ...graph.issues].filter(
        (i) => !only || i.taskId === only,
      );
      for (const i of all) {
        console.log(
          `${i.severity.toUpperCase().padEnd(5)} [${i.code}] ${i.taskId ?? i.path ?? "-"}: ${i.message}`,
        );
      }
      const errors = all.filter((i) => i.severity === "error").length;
      console.log(
        errors === 0 ? "OK — no errors" : `${errors} error(s) found`,
      );
      process.exit(errors > 0 ? 1 : 0);
      return;
    }

    case "scope": {
      requireWorkspace();
      const only = positional(0) ?? null;
      const ws = loadWorkspace(root);
      const allowed = only
        ? (ws.tasks.find((t) => t.task?.id === only)?.task.copilot?.allowedPaths ?? [])
        : [];
      const report = await scopeCheck(root, only, allowed);

      if (report.changed.length === 0) {
        console.log("Working tree is clean.");
        return;
      }
      console.log(`${report.changed.length} changed file(s)${only ? `, scoped to ${only}` : ""}`);
      for (const f of report.changed) {
        const v = report.violations.find((x) => x.path === f);
        const mark = v ? (v.severity === "error" ? "!!" : " ?") : "  ";
        console.log(`${mark} ${f}${v ? `\n     ${v.reason}` : ""}`);
      }
      const errors = report.violations.filter((v) => v.severity === "error").length;
      const warns = report.violations.length - errors;
      console.log(`\n${errors} out of scope / ${warns} worth a look`);
      process.exit(errors > 0 ? 1 : 0);
      return;
    }

    case "scan": {
      requireWorkspace();
      // Scan changed files by default. A full scan is too slow for every commit,
      // and unchanged files were scanned before their previous commit.
      const all = argv.includes("--all");
      const files = all
        ? [
            ...loadWorkspace(root).tasks.flatMap((t) => scannableFiles(root, t.dir)),
            ...scannableFiles(root, "templates"),
          ]
        : (await scopeCheck(root, null)).changed.filter(isScannable);

      let errors = 0;
      let warns = 0;
      for (const rel of files) {
        const abs = path.join(root, rel);
        if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) continue;
        for (const f of scan(fs.readFileSync(abs, "utf8"))) {
          if (f.severity === "error") errors += 1;
          else warns += 1;
          console.log(
            `${f.severity.toUpperCase().padEnd(5)} ${rel}:${f.line}  ${f.reason}\n      ${f.excerpt}`,
          );
        }
      }
      console.log(
        errors + warns === 0
          ? `Nothing suspicious in ${files.length} file(s).`
          : `\n${errors} blocking / ${warns} worth a look, across ${files.length} file(s)`,
      );
      process.exit(errors > 0 ? 1 : 0);
      return;
    }

    case "archive": {
      requireWorkspace();
      const taskId = positional(0);
      if (!taskId) fail("Usage: agentdesk archive <taskId> [--undo]");
      const undo = argv.includes("--undo");
      const r = undo
        ? await unarchiveTask(root, taskId)
        : await archiveTask(root, taskId);
      console.log(`${r.taskId}: ${r.from} -> ${r.to}`);
      return;
    }

    case "fmt": {
      requireWorkspace();
      // Writers serialize with JSON.stringify(x, null, 2). Compact source such
      // as "tags": ["a","b"] expands during any field update. Canonicalize
      // once so future diffs contain only real changes.
      const checkOnly = argv.includes("--check");
      const ws = loadWorkspace(root);
      const drifted: string[] = [];
      for (const t of ws.tasks) {
        const file = path.join(root, t.dir, "task.json");
        if (!fs.existsSync(file)) continue;
        const current = fs.readFileSync(file, "utf8");
        const eol = /\r\n/.test(current) ? "\r\n" : "\n";
        const canonical = `${JSON.stringify(JSON.parse(current), null, 2)}\n`.replace(
          /\n/g,
          eol,
        );
        if (canonical === current) continue;
        drifted.push(`${t.dir}/task.json`);
        if (!checkOnly) fs.writeFileSync(file, canonical, "utf8");
      }
      if (drifted.length === 0) console.log("OK - all task.json files are canonical");
      else console.log(`${checkOnly ? "Not canonical" : "Formatted"}:\n  ${drifted.join("\n  ")}`);
      process.exit(checkOnly && drifted.length > 0 ? 1 : 0);
      return;
    }

    case "new": {
      requireWorkspace();
      const title = positional(0);
      if (!title) fail(`Usage: agentdesk new "<title>"`);
      const ws = loadWorkspace(root);
      const created = createTask(root, {
        title,
        level: flag("level") ?? "task",
        owner: flag("owner") ?? ws.config.members[0]?.id ?? "unknown",
        parent: flag("parent") ?? null,
        templates: ws.config.paths.templates,
        tasksDir: ws.config.paths.tasks,
      });
      console.log(`Created ${created.id} at ${created.dir}`);
      return;
    }

    case "set": {
      requireWorkspace();
      const [taskId, field, raw] = [positional(0), positional(1), positional(2)];
      if (!taskId || !field || raw === undefined) {
        fail("Usage: agentdesk set <taskId> <field> <value>");
      }
      const { task } = findTask(taskId);
      const value = parseValue(raw);
      const result = patchTask(root, task.dir, { [field]: value }, { actor: "cli" });
      console.log(
        result.changed.length === 0
          ? "No change"
          : result.changed.map((c) => `${c.field}: ${c.from} -> ${c.to}`).join("\n"),
      );
      return;
    }

    case "check": {
      requireWorkspace();
      const [taskId, itemId] = [positional(0), positional(1)];
      if (!taskId || !itemId) fail("Usage: agentdesk check <taskId> <CL-XXX> [--off]");
      const { task } = findTask(taskId);
      const checked = !argv.includes("--off");
      toggleChecklist(root, task.dir, itemId, checked);
      console.log(`${itemId} -> ${checked ? "[x]" : "[ ]"}`);
      return;
    }

    case "log": {
      requireWorkspace();
      const [taskId, line] = [positional(0), positional(1)];
      if (!taskId || !line) fail(`Usage: agentdesk log <taskId> "<line>"`);
      const { task } = findTask(taskId);
      appendPlanLog(path.join(root, task.dir, "Plan.md"), line);
      console.log(`Appended to ${task.dir}/Plan.md`);
      return;
    }

    case "ctx": {
      requireWorkspace();
      const taskId = positional(0);
      if (!taskId) fail("Usage: agentdesk ctx <taskId>");
      const { ws, task } = findTask(taskId);
      const graph = buildGraph(ws);
      const rel = graph.relations.get(taskId);
      const dirOf = (id: string) =>
        ws.tasks.find((x) => x.task?.id === id)?.dir.replace(/\\/g, "/") ?? id;

      console.log(`# Context for ${taskId} (scope: ${task.task.copilot?.contextScope ?? "ancestors"})`);
      for (const a of rel?.ancestors ?? []) {
        for (const f of ["RequirementAnalysis.md", "Plan.md"]) {
          const rp = `${dirOf(a)}/${f}`;
          if (fs.existsSync(path.join(root, rp))) console.log(rp);
        }
      }
      const dir = task.dir.replace(/\\/g, "/");
      for (const f of ["RequirementAnalysis.md", "Plan.md", "Checklist.md", "Reference.md"]) {
        if (fs.existsSync(path.join(root, task.dir, f))) console.log(`${dir}/${f}`);
      }
      for (const d of task.designs) console.log(`${dir}/designs/${d.file}  (${d.state})`);
      for (const f of task.refFiles) console.log(`${dir}/ref/${f}`);
      for (const dep of task.task.relations.dependsOn) {
        const d = ws.tasks.find((x) => x.task?.id === dep.id);
        for (const a of d?.designs.filter((x) => x.state === "accepted") ?? []) {
          console.log(`${dirOf(dep.id)}/designs/${a.file}  (upstream decision)`);
        }
      }
      return;
    }

    case "handoff": {
      requireWorkspace();
      const taskId = positional(0);
      if (!taskId) fail("Usage: agentdesk handoff <taskId>");
      console.log(buildHandoffPrompt(loadWorkspace(root), taskId));
      return;
    }

    default:
      fail(`Unknown command "${command}". Run: agentdesk help`);
  }
}

function parseValue(raw: string): unknown {
  if (raw === "null") return null;
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  if (raw.startsWith("[") || raw.startsWith("{")) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

/** Append one line to the Plan.md progress log without changing other sections. */
function appendPlanLog(file: string, line: string): void {
  if (!fs.existsSync(file)) fail(`${file} does not exist`);
  const text = fs.readFileSync(file, "utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const entry = line.startsWith("- ") ? line : `- ${line}`;
  const trimmed = text.replace(/\s+$/, "");
  fs.writeFileSync(file, `${trimmed}${eol}${entry}${eol}`, "utf8");
}

main().catch((err: unknown) => fail((err as Error).message));
