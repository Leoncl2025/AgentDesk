import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { z } from "zod";
import { Issue, TaskId, issue } from "./common.js";
import { Config } from "./config.js";
import { hashOf } from "./hash.js";
import {
  ChecklistItem,
  FRONT_MATTER_SCHEMAS,
  Link,
  Milestone,
  parseChecklist,
  parseMentions,
} from "./frontmatter.js";
import { LIFECYCLE_PATHS, Task } from "./task.js";

export interface LoadedTask {
  task: Task;
  /** Directory relative to the workspace root, for example tasks/T-0001-bootstrap. */
  dir: string;
  /**
  * True when task.json is unreadable or invalid. A broken task cannot
  * participate in the graph as a normal task, but consumers must still expose
  * the error. Silent disappearance is more dangerous (NFR-07).
   */
  broken: boolean;
  /** True under archive/. Archived tasks remain in the graph but are hidden by default. */
  archived: boolean;
  /** Content hash of task.json used for optimistic locking. */
  taskHash: string;
  checklist: ChecklistItem[];
  links: Link[];
  milestones: Milestone[];
  mentions: string[];
  /**
  * Full skill.md content, or null when absent.
   *
  * It deliberately has no schema: this is domain knowledge for AI agents, not
  * structured data. Front matter validation would add another failure mode
  * without providing value.
   */
  skill: string | null;
  designs: { id: string; file: string; state: string; supersedes: string | null }[];
  refFiles: string[];
  issues: Issue[];
}

export interface Workspace {
  root: string;
  config: Config;
  tasks: LoadedTask[];
  issues: Issue[];
}

const DIR_NAME = /^(T-\d{4})-([a-z0-9]+(?:-[a-z0-9]+)*)$/;

export function loadWorkspace(root: string): Workspace {
  const issues: Issue[] = [];
  const config = loadConfig(root, issues);
  const tasksRoot = path.join(root, config.paths.tasks);

  const tasks: LoadedTask[] = [];
  if (!fs.existsSync(tasksRoot)) {
    issues.push(
      issue("MISSING_DOC", `Tasks directory not found: ${config.paths.tasks}/`, {
        path: config.paths.tasks,
      }),
    );
    return { root, config, tasks, issues };
  }

  for (const entry of fs.readdirSync(tasksRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    tasks.push(loadTask(root, path.join(config.paths.tasks, entry.name)));
  }

  // Load the archive too. Archiving hides a task from active views; it does not
  // erase the task. Other tasks may still depend on it.
  const archiveRoot = path.join(root, config.paths.archive);
  if (fs.existsSync(archiveRoot)) {
    for (const entry of fs.readdirSync(archiveRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const t = loadTask(root, path.join(config.paths.archive, entry.name));
      t.archived = true;
      tasks.push(t);
    }
  }

  // Global uniqueness: a task ID may appear only once.
  const byId = new Map<string, LoadedTask>();
  for (const t of tasks) {
    if (t.broken) continue;
    const prev = byId.get(t.task.id);
    if (prev) {
      issues.push(
        issue("DUPLICATE_ID", `Task id ${t.task.id} appears more than once`, {
          taskId: t.task.id,
          related: [prev.dir, t.dir],
        }),
      );
    }
    byId.set(t.task.id, t);
  }

  return { root, config, tasks, issues };
}

function loadConfig(root: string, issues: Issue[]): Config {
  const file = path.join(root, ".agentdesk", "config.json");
  let raw: unknown;
  try {
    raw = readJson(file);
  } catch (err) {
    issues.push(
      issue("SCHEMA_INVALID", (err as Error).message, { path: ".agentdesk/config.json" }),
    );
    raw = {};
  }
  const parsed = Config.safeParse(raw);
  if (!parsed.success) {
    for (const err of parsed.error.issues) {
      issues.push(
        issue("SCHEMA_INVALID", `config.json ${err.path.join(".")}: ${err.message}`, {
          path: ".agentdesk/config.json",
        }),
      );
    }
    // Use a minimal fallback config so an invalid config does not hide other issues.
    return Config.parse({
      schemaVersion: "1.0",
      workspace: "unknown",
      levels: [
        { id: "epic", rank: 0, title: "Epic" },
        { id: "feature", rank: 1, title: "Feature" },
        { id: "story", rank: 2, title: "Story" },
        { id: "task", rank: 3, title: "Task" },
        { id: "subtask", rank: 4, title: "Subtask" },
      ],
      columns: [
        {
          id: "all",
          title: "All",
          statuses: [
            "backlog",
            "analyzing",
            "designing",
            "ready",
            "in-progress",
            "in-review",
            "blocked",
            "done",
            "dropped",
          ],
        },
      ],
      members: [{ id: "unknown", name: "unknown" }],
    });
  }
  return parsed.data;
}

export function loadTask(root: string, dir: string): LoadedTask {
  const abs = path.join(root, dir);
  const issues: Issue[] = [];
  const name = path.basename(dir);
  /** Recover an ID from the directory name so errors can identify the broken task. */
  const idFromDir = /^(T-\d{4})-/.exec(name)?.[1];

  const brokenTask = (): LoadedTask => ({
    task: { id: idFromDir ?? name } as unknown as Task,
    dir,
    broken: true,
    archived: false,
    taskHash: "",
    checklist: [],
    links: [],
    milestones: [],
    mentions: [],
    skill: null,
    designs: [],
    refFiles: [],
    issues,
  });

  const taskFile = path.join(abs, "task.json");
  if (!fs.existsSync(taskFile)) {
    issues.push(
      issue("SCHEMA_INVALID", `${dir} has no task.json`, {
        ...(idFromDir ? { taskId: idFromDir } : {}),
        path: `${dir}/task.json`,
      }),
    );
    return brokenTask();
  }

  let raw: unknown;
  let taskHash = "";
  try {
    const text = fs.readFileSync(taskFile, "utf8");
    taskHash = hashOf(text);
    raw = JSON.parse(text);
  } catch (err) {
    // Malformed JSON must not crash the entire workspace.
    issues.push(
      issue("SCHEMA_INVALID", `Failed to read ${taskFile}: ${(err as Error).message}`, {
        ...(idFromDir ? { taskId: idFromDir } : {}),
        path: `${dir}/task.json`,
      }),
    );
    return brokenTask();
  }

  const parsed = Task.safeParse(raw);
  if (!parsed.success) {
    for (const err of parsed.error.issues) {
      issues.push(
        issue("SCHEMA_INVALID", `${err.path.join(".") || "(root)"}: ${err.message}`, {
          ...(idFromDir ? { taskId: idFromDir } : {}),
          path: `${dir}/task.json`,
        }),
      );
    }
    return brokenTask();
  }
  const task = parsed.data;

  // Directory names must use <id>-<slug>.
  const m = DIR_NAME.exec(name);
  if (!m || m[1] !== task.id || m[2] !== task.slug) {
    issues.push(
      issue(
        "DIR_NAME_MISMATCH",
        `Directory "${name}" does not match task.json id/slug, expected "${task.id}-${task.slug}"`,
        { taskId: task.id, path: dir },
      ),
    );
  }

  const mentions = new Set<string>();
  let checklist: ChecklistItem[] = [];
  let links: Link[] = [];
  let milestones: Milestone[] = [];

  // ---- Lifecycle documents ----
  for (const [key, rel] of Object.entries(LIFECYCLE_PATHS)) {
    const lifecycleKey = key as keyof typeof LIFECYCLE_PATHS;
    const state = task.lifecycle[lifecycleKey].state;
    const target = path.join(abs, rel);
    const exists = fs.existsSync(target);

    if (!exists) {
      if (state !== "todo" && state !== "skipped") {
        issues.push(
          issue(
            "MISSING_DOC",
            `lifecycle.${key}.state is "${state}" but ${rel} does not exist`,
            { taskId: task.id, path: `${dir}/${rel}` },
          ),
        );
      }
      continue;
    }
    if (lifecycleKey === "design") continue; // Directory handled separately below.

    const docKey = lifecycleKey === "requirement" ? "requirement-analysis" : lifecycleKey;
    const body = readFrontMatter(
      target,
      `${dir}/${rel}`,
      FRONT_MATTER_SCHEMAS[docKey as keyof typeof FRONT_MATTER_SCHEMAS],
      task.id,
      issues,
    );
    if (!body) continue;

    parseMentions(body.content).forEach((id) => mentions.add(id));

    if (lifecycleKey === "checklist") {
      const result = parseChecklist(body.content);
      checklist = result.items;
      for (const dup of result.duplicates) {
        issues.push(
          issue("DUPLICATE_CHECKLIST_ID", `Duplicate checklist id ${dup}`, {
            taskId: task.id,
            path: `${dir}/${rel}`,
          }),
        );
      }
    } else if (lifecycleKey === "reference") {
      links = (body.data as { links?: Link[] }).links ?? [];
    } else if (lifecycleKey === "plan") {
      milestones = (body.data as { milestones?: Milestone[] }).milestones ?? [];
    }
  }

  // ---- designs/ ----
  const designs: LoadedTask["designs"] = [];
  const designDir = path.join(abs, LIFECYCLE_PATHS.design);
  if (fs.existsSync(designDir)) {
    for (const file of fs.readdirSync(designDir)) {
      if (!file.endsWith(".md")) continue;
      const body = readFrontMatter(
        path.join(designDir, file),
        `${dir}/designs/${file}`,
        FRONT_MATTER_SCHEMAS.design,
        task.id,
        issues,
      );
      if (!body) continue;
      const data = body.data as { id: string; state: string; supersedes: string | null };
      designs.push({
        id: data.id,
        file,
        state: data.state,
        supersedes: data.supersedes ?? null,
      });
      parseMentions(body.content).forEach((id) => mentions.add(id));
    }
  }

  // ---- ref/ ----
  const refDir = path.join(abs, "ref");
  const refFiles = fs.existsSync(refDir)
    ? fs.readdirSync(refDir).filter((f) => f.endsWith(".txt"))
    : [];

  // ---- Cross-references: checklist IDs used by milestones must exist ----
  const clIds = new Set(checklist.map((c) => c.id));
  for (const ms of milestones) {
    for (const cl of ms.checklist) {
      if (!clIds.has(cl)) {
        issues.push(
          issue(
            "DANGLING_CHECKLIST_REF",
            `Plan.md milestone ${ms.id} references ${cl}, which does not exist`,
            { taskId: task.id, path: `${dir}/Plan.md` },
          ),
        );
      }
    }
  }

  // ---- Synchronization sources must reference real links ----
  const linkIds = new Set(links.map((l) => l.id));
  for (const src of task.sync?.sources ?? []) {
    if (!linkIds.has(src.ref)) {
      issues.push(
        issue(
          "DANGLING_DEP",
          `sync source ${src.id} is bound to link ${src.ref}, which is not in Reference.md`,
          { taskId: task.id, path: `${dir}/task.json` },
        ),
      );
    }
  }

  return {
    task,
    dir,
    broken: false,
    archived: false,
    taskHash,
    checklist,
    links,
    milestones,
    mentions: [...mentions],
    skill: readSkill(abs),
    designs,
    refFiles,
    issues,
  };
}

function readFrontMatter(
  file: string,
  relPath: string,
  schema: z.ZodTypeAny,
  taskId: string,
  issues: Issue[],
): { data: unknown; content: string } | null {
  let parsedFile;
  try {
    parsedFile = matter(fs.readFileSync(file, "utf8"));
  } catch (err) {
    issues.push(
      issue("FRONTMATTER_INVALID", `YAML parse failed: ${(err as Error).message}`, {
        taskId,
        path: relPath,
      }),
    );
    return null;
  }
  const result = schema.safeParse(parsedFile.data);
  if (!result.success) {
    for (const err of result.error.issues) {
      issues.push(
        issue(
          "FRONTMATTER_INVALID",
          `front matter ${err.path.join(".") || "(root)"}: ${err.message}`,
          { taskId, path: relPath },
        ),
      );
    }
    return null;
  }
  return { data: result.data, content: parsedFile.content };
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`Failed to read ${file}: ${(err as Error).message}`);
  }
}

/**
 * Task-level skill.md contains knowledge required to work on this task.
 *
 * Treat an unreadable skill as absent. Optional guidance must not break a task.
 */
function readSkill(abs: string): string | null {
  const file = path.join(abs, "skill.md");
  try {
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  } catch {
    return null;
  }
}

export { TaskId };
