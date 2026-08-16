import { z } from "zod";

/** Current serialized schema version. Increment for breaking changes and add a migration under migrations/. */
export const SCHEMA_VERSION = "1.0";

// ---------------------------------------------------------------------------
// IDs and primitive values
// IDs are immutable and must never be reused; cross-document references depend on this (DD-7).
// ---------------------------------------------------------------------------

export const TaskId = z
  .string()
  .regex(/^T-\d{4}$/, "task id must look like T-0001");

export const JobId = z
  .string()
  .regex(/^J-\d{8}-\d{3}$/, "job id must look like J-20260728-001");

export const DesignId = z
  .string()
  .regex(/^D-\d{3}$/, "design id must look like D-001");

export const ChecklistId = z
  .string()
  .regex(/^CL-\d{3}$/, "checklist id must look like CL-001");

export const LinkId = z
  .string()
  .regex(/^L-\d{3}$/, "link id must look like L-001");

export const MilestoneId = z
  .string()
  .regex(/^M\d{1,2}$/, "milestone id must look like M1");

export const SourceId = z
  .string()
  .regex(/^S-\d{3}$/, "sync source id must look like S-001");

export const Slug = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "slug must be kebab-case using a-z0-9 only");

/**
 * YAML 1.1 automatically parses an unquoted `2026-07-28` as a JavaScript Date.
 * Requiring people and Copilot to quote every front matter date is unintuitive
 * and easy to forget, so the schema normalizes dates to strings. JSON has no
 * Date type and is unaffected.
 */
function dateLike<T extends z.ZodTypeAny>(schema: T, dateOnly: boolean) {
  return z.preprocess((value) => {
    if (value instanceof Date) {
      const iso = value.toISOString();
      return dateOnly ? iso.slice(0, 10) : iso;
    }
    return value;
  }, schema);
}

/** Dates always use YYYY-MM-DD in the local timezone. */
export const IsoDate = dateLike(
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
  true,
);

/** Timestamps always use ISO 8601 with an offset, for example 2026-07-28T09:12:00+08:00. */
export const IsoDateTime = dateLike(
  z
    .string()
    .regex(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/,
      "timestamp must be ISO 8601 with a timezone offset",
    ),
  false,
);

export const MemberId = z.string().min(1).max(64);
export const SprintId = z.string().min(1).max(32);
export const Tag = z.string().min(1).max(32);

/**
 * Free-form notes.
 *
 * The limit has one purpose: prevent pathological input such as pasting an
 * entire document into a JSON field. It is not meant to police prose. Invalid
 * front matter is an error that fails validation and blocks pre-commit, so a
 * limit that rejects ordinary writing would be a poor tradeoff.
 *
 * Layout-sensitive fields such as titles retain tighter, meaningful limits.
 */
export const Note = z.string().max(2000);

// ---------------------------------------------------------------------------
// Enumerations
// ---------------------------------------------------------------------------

export const TaskType = z.enum([
  "feature",
  "bug",
  "chore",
  "spike",
  "doc",
  "ops",
]);

/** See the state machine in Design section 4.2. */
export const TaskStatus = z.enum([
  "backlog",
  "analyzing",
  "designing",
  "ready",
  "in-progress",
  "in-review",
  "blocked",
  "done",
  "dropped",
]);

/** Terminal states used by progress rollups and dependency satisfaction checks. */
export const TERMINAL_STATUSES = ["done", "dropped"] as const;

export const Priority = z.enum(["P0", "P1", "P2", "P3"]);
export const Size = z.enum(["XS", "S", "M", "L", "XL"]);

/** Hierarchy levels. config.levels defines rank; the default order is epic < feature < story < task < subtask. */
export const Level = z.enum(["epic", "feature", "story", "task", "subtask"]);

/** Who is currently driving the task. */
export const Driver = z.enum(["human", "copilot", "pair"]);

/** Dependency types. In v1, only FS and SS participate in schedule calculations (Q7). */
export const DependencyType = z.enum([
  "finish-to-start",
  "start-to-start",
  "finish-to-finish",
  "start-to-finish",
]);

/** Lifecycle document state. */
export const DocState = z.enum([
  "todo",
  "in-progress",
  "done",
  "ongoing",
  "skipped",
]);

/** Design document state. Superseded designs remain in place and are marked accordingly (DD-6). */
export const DesignState = z.enum([
  "draft",
  "in-review",
  "accepted",
  "superseded",
  "rejected",
]);

export const LinkKind = z.enum([
  "ado",
  "pr",
  "code",
  "teams",
  "outlook",
  "doc",
  "design",
  "dashboard",
  "other",
]);

export const SyncSourceKind = z.enum([
  "teams",
  "outlook",
  "ado",
  "pr",
  "code",
  "calendar",
]);

export const CopilotHandoff = z.enum([
  "none",
  "ready",
  "running",
  "needs-human",
  "done",
]);

export const CopilotPhase = z.enum([
  "analyze",
  "plan",
  "design",
  "implement",
  "verify",
]);

/** How much context to include automatically in a handoff; see Design section 7.12. */
export const ContextScope = z.enum(["self", "ancestors", "ancestors+deps"]);

export const ProgressMode = z.enum(["checklist", "rollup", "manual"]);

export const MilestoneState = z.enum(["todo", "doing", "done", "skipped"]);

export const VerifyMethod = z.enum([
  "manual",
  "unit",
  "e2e",
  "ci",
  "review",
]);

// ---------------------------------------------------------------------------
// Validation issues (see Design section 7.8)
// ---------------------------------------------------------------------------

export const IssueCode = z.enum([
  // Structure and relationships
  "ORPHAN_PARENT",
  "DANGLING_DEP",
  "SELF_REFERENCE",
  "CYCLE_HIERARCHY",
  "CYCLE_DEPENDENCY",
  "LEVEL_INVERSION",
  "PARENT_DONE_EARLY",
  "DEPTH_EXCEEDED",
  "DEP_ON_RELATIVE",
  "DEP_VIOLATION",
  "ROLLUP_MISMATCH",
  "SCHEDULE_CONFLICT",
  // Files and formatting
  "SCHEMA_INVALID",
  "DIR_NAME_MISMATCH",
  "DUPLICATE_ID",
  "MISSING_DOC",
  "FRONTMATTER_INVALID",
  "DUPLICATE_CHECKLIST_ID",
  "DANGLING_CHECKLIST_REF",
  "DANGLING_MENTION",
]);

export const IssueSeverity = z.enum(["error", "warn", "info"]);

export const Issue = z.object({
  code: IssueCode,
  severity: IssueSeverity,
  taskId: TaskId.optional(),
  path: z.string().optional(),
  message: z.string(),
  related: z.array(z.string()).optional(),
});

export type Issue = z.infer<typeof Issue>;
export type IssueCode = z.infer<typeof IssueCode>;
export type IssueSeverity = z.infer<typeof IssueSeverity>;

/** Default severity for each issue code, shared by validators and clients. */
export const ISSUE_SEVERITY: Record<IssueCode, IssueSeverity> = {
  ORPHAN_PARENT: "error",
  DANGLING_DEP: "error",
  SELF_REFERENCE: "error",
  CYCLE_HIERARCHY: "error",
  CYCLE_DEPENDENCY: "error",
  LEVEL_INVERSION: "error",
  PARENT_DONE_EARLY: "error",
  DEPTH_EXCEEDED: "warn",
  DEP_ON_RELATIVE: "warn",
  DEP_VIOLATION: "warn",
  ROLLUP_MISMATCH: "info",
  SCHEDULE_CONFLICT: "info",
  SCHEMA_INVALID: "error",
  DIR_NAME_MISMATCH: "error",
  DUPLICATE_ID: "error",
  MISSING_DOC: "warn",
  FRONTMATTER_INVALID: "error",
  DUPLICATE_CHECKLIST_ID: "error",
  DANGLING_CHECKLIST_REF: "warn",
  DANGLING_MENTION: "info",
};

export function issue(
  code: IssueCode,
  message: string,
  extra: Omit<Issue, "code" | "severity" | "message"> = {},
): Issue {
  return { code, severity: ISSUE_SEVERITY[code], message, ...extra };
}
