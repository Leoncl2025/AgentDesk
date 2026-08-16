import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { FRONT_MATTER_SCHEMAS } from "./frontmatter.js";
import { hashOf } from "./hash.js";
import { atomicWrite, atomicWriteKeepEol, localDateTime } from "./indexer.js";
import { Task, type HistoryEntry } from "./task.js";

/**
 * Write layer. Every operation targets the owning file (Design section 3.1),
 * after which index rebuilding can be triggered.
 *
 * Three hard requirements:
 *   1. Atomic writes (temporary file plus rename)
 *   2. Stable key order for minimal diffs
 *   3. Optimistic locking that rejects external changes instead of overwriting them
 */

export class ConflictError extends Error {
  constructor(public readonly actualHash: string) {
    super("File was modified outside the app");
    this.name = "ConflictError";
  }
}

export class RejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RejectedError";
  }
}

export function readText(file: string): { text: string; hash: string } {  const text = fs.readFileSync(file, "utf8");
  return { text, hash: hashOf(text) };
}

function assertHash(current: string, expected: string | undefined): void {
  if (expected && expected !== current) throw new ConflictError(current);
}

/**
 * Reorder value according to the original template object's keys. New fields
 * append at the end while existing fields stay in place, so Git shows only the
 * real change.
 */
function orderLike(template: unknown, value: unknown): unknown {
  if (Array.isArray(value)) {
    const tmplArr = Array.isArray(template) ? template : [];
    return value.map((v, i) => orderLike(tmplArr[i], v));
  }
  if (value && typeof value === "object") {
    const src = value as Record<string, unknown>;
    const tmpl =
      template && typeof template === "object" && !Array.isArray(template)
        ? (template as Record<string, unknown>)
        : {};
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(tmpl)) {
      if (k in src) out[k] = orderLike(tmpl[k], src[k]);
    }
    for (const k of Object.keys(src)) {
      if (!(k in out)) out[k] = src[k];
    }
    return out;
  }
  return value;
}

export function taskDir(root: string, dir: string): string {
  return path.join(root, dir);
}

export function taskFile(root: string, dir: string): string {
  return path.join(root, dir, "task.json");
}

// ---------------------------------------------------------------------------
// task.json
// ---------------------------------------------------------------------------

export interface PatchOptions {
  actor: string;
  expectedHash?: string;
  note?: string;
}

/** Fields that direct clients may patch. Other fields use documents or are rejected. */
const PATCHABLE = new Set([
  "status",
  "priority",
  "owner",
  "driver",
  "size",
  "sprint",
  "tags",
  "assignees",
  "title",
  "summary",
  "dates.due",
  "dates.started",
  "dates.completed",
  "effort.estimateHours",
  "effort.spentHours",
  "today.date",
  "today.focus",
  "today.nextAction",
  "today.timeboxHours",
  "progress.mode",
  "progress.manualPercent",
  "relations.parent",
  "relations.dependsOn",
  "copilot.handoff",
  "copilot.phase",
  "copilot.contextScope",
]);

/** Derived and read-only fields that no write path may touch. */
const FORBIDDEN_PREFIX = ["derived", "sync.sources", "history", "id", "slug", "schemaVersion"];

export function patchTask(
  root: string,
  dir: string,
  patch: Record<string, unknown>,
  opts: PatchOptions,
): { hash: string; changed: HistoryEntry[] } {
  const file = taskFile(root, dir);
  const { text, hash } = readText(file);
  assertHash(hash, opts.expectedHash);

  const original = JSON.parse(text) as Record<string, unknown>;
  const next = JSON.parse(text) as Record<string, unknown>;
  const changed: HistoryEntry[] = [];

  for (const [key, value] of Object.entries(patch)) {
    if (FORBIDDEN_PREFIX.some((p) => key === p || key.startsWith(`${p}.`))) {
      throw new RejectedError(`Field ${key} is derived or read-only and cannot be written`);
    }
    if (!PATCHABLE.has(key)) {
      throw new RejectedError(`Field ${key} is not in the writable allow-list`);
    }
    const before = getPath(next, key);
    if (JSON.stringify(before) === JSON.stringify(value)) continue;
    setPath(next, key, value);
    changed.push({
      at: localDateTime(),
      by: opts.actor,
      field: key,
      from: scalar(before),
      to: scalar(value),
      ...(opts.note ? { note: opts.note } : {}),
    });
  }

  if (changed.length === 0) return { hash, changed: [] };

  // Populate completed automatically when status becomes done.
  if (patch["status"] === "done" && !getPath(next, "dates.completed")) {
    setPath(next, "dates.completed", localDateTime().slice(0, 10));
  }

  const history = (next["history"] as HistoryEntry[] | undefined) ?? [];
  next["history"] = [...history, ...changed];

  const parsed = Task.safeParse(next);
  if (!parsed.success) {
    throw new RejectedError(
      `Write would make task.json invalid: ${parsed.error.issues
        .map((i) => `${i.path.join(".")} ${i.message}`)
        .join("; ")}`,
    );
  }

  const content = `${JSON.stringify(orderLike(original, next), null, 2)}\n`;
  const written = atomicWriteKeepEol(file, content);
  return { hash: hashOf(written), changed };
}

function scalar(v: unknown): string | number | boolean | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "object") return JSON.stringify(v);
  return v as string | number | boolean;
}

function getPath(obj: Record<string, unknown>, key: string): unknown {
  return key.split(".").reduce<unknown>(
    (acc, k) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[k] : undefined),
    obj,
  );
}

function setPath(obj: Record<string, unknown>, key: string, value: unknown): void {
  const parts = key.split(".");
  let cur: Record<string, unknown> = obj;
  for (const p of parts.slice(0, -1)) {
    if (typeof cur[p] !== "object" || cur[p] === null) cur[p] = {};
    cur = cur[p] as Record<string, unknown>;
  }
  cur[parts.at(-1)!] = value;
}

// ---------------------------------------------------------------------------
// Checklist toggle: change one character on one line (CL-034)
// ---------------------------------------------------------------------------

export function toggleChecklist(
  root: string,
  dir: string,
  itemId: string,
  checked: boolean,
  expectedHash?: string,
): { hash: string } {
  const file = path.join(root, dir, "Checklist.md");
  const { text, hash } = readText(file);
  assertHash(hash, expectedHash);

  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const pattern = new RegExp(`^(\\s*-\\s+\\[)( |x|X)(\\]\\s+\`${itemId}\`\\s)`);

  let found = false;
  const next = lines.map((line) => {
    const m = pattern.exec(line);
    if (!m) return line;
    found = true;
    return line.replace(pattern, `$1${checked ? "x" : " "}$3`);
  });
  if (!found) throw new RejectedError(`Checklist item ${itemId} not found`);

  const content = next.join(eol);
  atomicWrite(file, content);
  return { hash: hashOf(content) };
}

// ---------------------------------------------------------------------------
// Lifecycle documents
// ---------------------------------------------------------------------------

const DOC_WHITELIST = new Set([
  "RequirementAnalysis.md",
  "Plan.md",
  "Checklist.md",
  "Reference.md",
  "skill.md",
]);

export function resolveDoc(root: string, dir: string, name: string): string {
  const normalized = path.normalize(name).replace(/\\/g, "/");
  const ok =
    DOC_WHITELIST.has(normalized) ||
    /^designs\/[A-Za-z0-9._-]+\.md$/.test(normalized) ||
    /^ref\/[A-Za-z0-9._-]+\.txt$/.test(normalized);
  if (!ok) throw new RejectedError(`Access to ${name} is not allowed`);

  const abs = path.resolve(root, dir, normalized);
  const base = path.resolve(root, dir);
  // Path traversal defense: normalization must remain inside the task directory.
  if (!abs.startsWith(base + path.sep)) throw new RejectedError("Path escapes the task directory");
  return abs;
}

export function writeDoc(
  root: string,
  dir: string,
  name: string,
  content: string,
  expectedHash?: string,
): { hash: string } {
  const file = resolveDoc(root, dir, name);
  assertFrontMatter(name, content);
  if (fs.existsSync(file)) {
    assertHash(hashOf(fs.readFileSync(file, "utf8")), expectedHash);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const written = atomicWriteKeepEol(file, content);
  return { hash: hashOf(written) };
}

/**
 * Front matter is structured data while the body is free text. Invalid front
 * matter fails workspace validation and blocks commits because
 * FRONTMATTER_INVALID is an error. Catch YAML mistakes before writing instead
 * of waiting for validation afterward.
 */
function assertFrontMatter(name: string, content: string): void {
  if (!name.endsWith(".md")) return;

  let parsed: matter.GrayMatterFile<string>;
  try {
    parsed = matter(content);
  } catch (err) {
    throw new RejectedError(`front matter is not valid YAML: ${(err as Error).message}`);
  }
  const kind = (parsed.data as { doc?: unknown }).doc;
  if (typeof kind !== "string") return;

  const schema = FRONT_MATTER_SCHEMAS[kind as keyof typeof FRONT_MATTER_SCHEMAS];
  if (!schema) throw new RejectedError(`unknown front matter kind "${kind}"`);

  const result = schema.safeParse(parsed.data);
  if (!result.success) {
    throw new RejectedError(
      `front matter is invalid: ${result.error.issues
        .map((i) => `${i.path.join(".") || "(root)"} ${i.message}`)
        .join("; ")}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Create a task from the template
// ---------------------------------------------------------------------------

export function createTask(
  root: string,
  opts: {
    title: string;
    slug?: string;
    level?: string;
    owner: string;
    priority?: string;
    parent?: string | null;
    templates: string;
    tasksDir: string;
  },
): { id: string; dir: string } {
  const tasksRoot = path.join(root, opts.tasksDir);
  fs.mkdirSync(tasksRoot, { recursive: true });

  const used = fs
    .readdirSync(tasksRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => Number.parseInt(e.name.slice(2, 6), 10))
    .filter((n) => Number.isFinite(n));
  const id = `T-${String(Math.max(0, ...used) + 1).padStart(4, "0")}`;
  const slug = opts.slug ?? slugify(opts.title);
  const dir = path.join(opts.tasksDir, `${id}-${slug}`);
  const abs = path.join(root, dir);
  if (fs.existsSync(abs)) throw new RejectedError(`${dir} already exists`);

  const now = localDateTime();
  const vars: Record<string, string> = {
    taskId: id,
    slug,
    title: opts.title,
    owner: opts.owner,
    level: opts.level ?? "task",
    today: now.slice(0, 10),
    now,
  };

  copyTemplate(path.join(root, opts.templates), abs, vars);

  const file = path.join(abs, "task.json");
  const json = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  if (opts.parent) {
    (json["relations"] as Record<string, unknown>)["parent"] = opts.parent;
  }
  if (opts.priority) json["priority"] = opts.priority;
  atomicWrite(file, `${JSON.stringify(json, null, 2)}\n`);

  return { id, dir: dir.replace(/\\/g, "/") };
}

function copyTemplate(src: string, dst: string, vars: Record<string, string>): void {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, substitute(entry.name, vars));
    if (entry.isDirectory()) copyTemplate(from, to, vars);
    else atomicWrite(to, substitute(fs.readFileSync(from, "utf8"), vars));
  }
}

function substitute(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (m, k: string) => vars[k] ?? m);
}

export function slugify(title: string): string {
  const s = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return s || "task";
}
