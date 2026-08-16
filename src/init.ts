import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { renderAllSchemas } from "./schemaFiles.js";

/**
 * `agentdesk init` turns any directory into an AgentDesk workspace.
 *
 * Every output is a regular text file; there is no database or hidden state:
 *   .agentdesk/config.json             workspace configuration
 *   .agentdesk/schema/*.json           generated from Zod for editors and CI
 *   templates/task/                    new-task template
 *   tasks/                             task data
 *   .github/copilot-instructions.md    format contract for AI agents
 */

export interface InitOptions {
  root: string;
  /** Display name, defaulting to the directory name. */
  name?: string;
  owner?: string;
  force?: boolean;
  /** AgentDesk installation directory used to copy templates and contracts. */
  packageRoot: string;
}

export interface InitResult {
  created: string[];
  skipped: string[];
}

export function initWorkspace(opts: InitOptions): InitResult {
  const root = path.resolve(opts.root);
  const created: string[] = [];
  const skipped: string[] = [];

  const write = (rel: string, content: string): void => {
    const file = path.join(root, rel);
    if (fs.existsSync(file) && !opts.force) {
      skipped.push(rel);
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, "utf8");
    created.push(rel);
  };

  const name = opts.name ?? path.basename(root);
  const owner = opts.owner ?? detectOwner();

  // 1. Configuration
  write(".agentdesk/config.json", defaultConfig(name, owner));

  // 2. JSON Schema generated from Zod so definitions cannot drift from code
  for (const s of renderAllSchemas()) {
    write(`.agentdesk/schema/${s.file}`, s.content);
  }

  // 3. Task template
  copyDir(path.join(opts.packageRoot, "templates", "task"), root, "templates/task", write);

  // 4. Format contract for AI agents
  const contract = path.join(opts.packageRoot, ".github", "copilot-instructions.md");
  if (fs.existsSync(contract)) {
    write(".github/copilot-instructions.md", fs.readFileSync(contract, "utf8"));
  }

  // 5. Task directory placeholder and gitignore entries
  write("tasks/.gitkeep", "");
  appendGitignore(root, created);

  return { created, skipped };
}

function copyDir(
  from: string,
  root: string,
  relBase: string,
  write: (rel: string, content: string) => void,
): void {
  if (!fs.existsSync(from)) return;
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const rel = `${relBase}/${entry.name}`;
    if (entry.isDirectory()) copyDir(path.join(from, entry.name), root, rel, write);
    else write(rel, fs.readFileSync(path.join(from, entry.name), "utf8"));
  }
}

/** Ignore the derived index so rebuilding it never creates repository conflicts. */
function appendGitignore(root: string, created: string[]): void {
  const file = path.join(root, ".gitignore");
  const needed = [".agentdesk/index.json", ".agentdesk/runtime/"];
  const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const missing = needed.filter((line) => !current.split(/\r?\n/).includes(line));
  if (missing.length === 0) return;

  const block = `${current.trimEnd()}${current ? "\n\n" : ""}# AgentDesk derived files (rebuildable, never commit)\n${missing.join(
    "\n",
  )}\n`;
  fs.writeFileSync(file, block, "utf8");
  created.push(".gitignore (updated)");
}

function detectOwner(): string {
  try {
    const name = execFileSync("git", ["config", "user.name"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (name) return name.toLowerCase().replace(/\s+/g, "-").slice(0, 32);
  } catch {
    /* Fall back to the operating-system user when Git is unavailable. */
  }
  return os.userInfo().username.toLowerCase().replace(/\s+/g, "-").slice(0, 32);
}

function defaultConfig(workspace: string, owner: string): string {
  const config = {
    $schema: "./schema/config.schema.json",
    schemaVersion: "1.0",
    workspace,
    taskIdPrefix: "T-",
    taskIdWidth: 4,
    levels: [
      { id: "epic", rank: 0, title: "Epic", color: "#7c3aed" },
      { id: "feature", rank: 1, title: "Feature", color: "#2563eb" },
      { id: "story", rank: 2, title: "Story", color: "#0891b2" },
      { id: "task", rank: 3, title: "Task", color: "#059669" },
      { id: "subtask", rank: 4, title: "Subtask", color: "#65a30d" },
    ],
    hierarchy: {
      maxDepth: 5,
      strictLevelStep: false,
      boardLevels: ["story", "task"],
      rollup: {
        includeSelf: true,
        sizeWeight: { XS: 1, S: 2, M: 3, L: 5, XL: 8 },
      },
    },
    dependency: {
      defaultType: "finish-to-start",
      defaultHard: true,
      autoBlockSuggestion: true,
      warnOnRelativeDep: true,
    },
    columns: [
      { id: "backlog", title: "Backlog", statuses: ["backlog"] },
      { id: "shaping", title: "Shaping", statuses: ["analyzing", "designing"], wip: 3 },
      { id: "ready", title: "Ready", statuses: ["ready"] },
      { id: "doing", title: "In Progress", statuses: ["in-progress", "blocked"], wip: 2 },
      { id: "review", title: "In Review", statuses: ["in-review"] },
      { id: "done", title: "Done", statuses: ["done", "dropped"], collapsed: true },
    ],
    sprints: [],
    members: [
      { id: owner, name: owner, kind: "human" },
      { id: "copilot", name: "GitHub Copilot", kind: "agent" },
    ],
    tags: [],
    git: {
      branchPattern: "task/{id}-{slug}",
      commitPattern: "{id}({scope}): {subject}",
    },
    paths: {
      tasks: "tasks",
      archive: "archive",
      templates: "templates/task",
    },
  };
  return `${JSON.stringify(config, null, 2)}\n`;
}
