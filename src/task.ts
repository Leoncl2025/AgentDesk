import { z } from "zod";
import {
  ContextScope,
  CopilotHandoff,
  CopilotPhase,
  DependencyType,
  DocState,
  Driver,
  IsoDate,
  IsoDateTime,
  Issue,
  JobId,
  Level,
  MemberId,
  Note,
  Priority,
  ProgressMode,
  Size,
  Slug,
  SourceId,
  SprintId,
  SyncSourceKind,
  Tag,
  TaskId,
  TaskStatus,
  TaskType,
  LinkId,
} from "./common.js";

// ---------------------------------------------------------------------------
// Relationships: hierarchy (tree) and dependencies (DAG); see Design section 7
//
// Store one direction only (DD-9):
//   - A child stores parent; the parent's children are derived.
//   - A successor stores dependsOn; the predecessor's blocks/blockedBy are derived.
// ---------------------------------------------------------------------------

export const Dependency = z.object({
  /** Predecessor task. */
  id: TaskId,
  type: DependencyType.default("finish-to-start"),
  /** True adds an unmet dependency to blockedBy; false is advisory only. */
  hard: z.boolean().default(true),
  /** Buffer in days; may be negative. */
  lag: z.number().int().default(0),
  note: Note.optional(),
});

export const Relations = z.object({
  level: Level,
  /** Single parent. children is derived and must not be stored here. */
  parent: TaskId.nullable().default(null),
  /** Store only "what I depend on"; blocks and blockedBy are derived. */
  dependsOn: z.array(Dependency).default([]),
  /** Weak association for navigation only; it does not affect blocking or scheduling. */
  relatedTo: z.array(TaskId).default([]),
  duplicateOf: TaskId.nullable().default(null),
});

// ---------------------------------------------------------------------------
// Lifecycle document state
//
// Store state only, not paths. Convention fixes the paths:
//   RequirementAnalysis.md / Plan.md / designs/ / Checklist.md / Reference.md / ref/
// Storing paths would duplicate information and violate single ownership (section 3.1).
// ---------------------------------------------------------------------------

export const LifecycleEntry = z.object({
  state: DocState,
  updated: IsoDate.optional(),
});

export const Lifecycle = z.object({
  requirement: LifecycleEntry,
  plan: LifecycleEntry,
  design: LifecycleEntry,
  checklist: LifecycleEntry,
  reference: LifecycleEntry,
});

/** Conventional file or directory path for each lifecycle key. */
export const LIFECYCLE_PATHS = {
  requirement: "RequirementAnalysis.md",
  plan: "Plan.md",
  design: "designs",
  checklist: "Checklist.md",
  reference: "Reference.md",
} as const satisfies Record<keyof z.infer<typeof Lifecycle>, string>;

// ---------------------------------------------------------------------------
// Other groups
// ---------------------------------------------------------------------------

export const Dates = z.object({
  created: IsoDate,
  started: IsoDate.nullable().default(null),
  due: IsoDate.nullable().default(null),
  completed: IsoDate.nullable().default(null),
});

export const Effort = z.object({
  estimateHours: z.number().nonnegative().nullable().default(null),
  spentHours: z.number().nonnegative().default(0),
});

export const Progress = z.object({
  /** checklist (leaf default) | rollup (parent default) | manual */
  mode: ProgressMode.default("checklist"),
  /** Derived and overwritten by the indexer unless mode is manual. */
  percent: z.number().int().min(0).max(100).default(0),
  manualPercent: z.number().int().min(0).max(100).nullable().default(null),
  /** Whether rollup weights the task's own checklist as a virtual child. */
  rollupIncludeSelf: z.boolean().default(true),
});

export const Today = z.object({
  date: IsoDate.nullable().default(null),
  focus: z.string().max(200).nullable().default(null),
  nextAction: z.string().max(200).nullable().default(null),
  timeboxHours: z.number().positive().max(24).nullable().default(null),
});

export const CopilotConfig = z.object({
  handoff: CopilotHandoff.default("none"),
  phase: CopilotPhase.nullable().default(null),
  contextScope: ContextScope.default("ancestors"),
  /** Entry document, optionally with an anchor such as Plan.md#M2. */
  entryDoc: z.string().max(120).nullable().default(null),
  instructions: z.string().max(2000).nullable().default(null),
  /**
  * Declared boundaries. These are guidance, not a security boundary, because
  * Copilot retains native file tools. Gates G1-G6 enforce boundaries when
  * changes are applied (Design section 12.9 / DD-18).
   */
  allowedPaths: z.array(z.string()).default([]),
  forbiddenPaths: z.array(z.string()).default([]),
  lastRunAt: IsoDateTime.nullable().default(null),
  lastRunCommit: z.string().max(40).nullable().default(null),
});

export const SyncSource = z.object({
  id: SourceId,
  kind: SyncSourceKind,
  /** Link ID from Reference.md front matter, reusing URL ownership. */
  ref: LinkId,
  /** Cursor advanced only after a human accepts synchronization (DD-15). */
  cursor: z.string().max(120).nullable().default(null),
  enabled: z.boolean().default(true),
});

export const Sync = z.object({
  lastRunAt: IsoDateTime.nullable().default(null),
  lastJobId: JobId.nullable().default(null),
  autoOnOpen: z.boolean().default(false),
  sources: z.array(SyncSource).default([]),
});

export const HistoryEntry = z.object({
  at: IsoDateTime,
  by: MemberId,
  field: z.string().max(60),
  from: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  to: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  note: Note.optional(),
});

// ---------------------------------------------------------------------------
// Derived data generated by the indexer; never edit manually
// ---------------------------------------------------------------------------

export const DerivedRelations = z.object({
  children: z.array(TaskId).default([]),
  childCount: z.number().int().nonnegative().default(0),
  descendantCount: z.number().int().nonnegative().default(0),
  depth: z.number().int().nonnegative().default(0),
  ancestors: z.array(TaskId).default([]),
  rootId: TaskId.nullable().default(null),
  isLeaf: z.boolean().default(true),
  blocks: z.array(TaskId).default([]),
  blockedBy: z.array(TaskId).default([]),
  readyToStart: z.boolean().default(true),
  earliestStart: IsoDate.nullable().default(null),
  rolledDue: IsoDate.nullable().default(null),
  rollupPercent: z.number().int().min(0).max(100).default(0),
  onCriticalPath: z.boolean().default(false),
});

export const Suggestion = z.object({
  field: z.string().max(60),
  from: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  to: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  reason: z.string().max(200),
  evidence: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1).optional(),
});

export const Derived = z.object({
  checklist: z
    .object({
      passed: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
    })
    .default({ passed: 0, total: 0 }),
  designs: z
    .object({
      count: z.number().int().nonnegative(),
      active: z.string().nullable(),
      byState: z.record(z.number().int().nonnegative()),
    })
    .optional(),
  refFileCount: z.number().int().nonnegative().default(0),
  linkCount: z.number().int().nonnegative().default(0),
  milestoneNext: z.string().nullable().default(null),
  relations: DerivedRelations.optional(),
  sync: z
    .object({
      hasNewContext: z.boolean().default(false),
      lastSyncAt: IsoDateTime.nullable().default(null),
      pendingJobId: JobId.nullable().default(null),
      gateBlocked: z.boolean().default(false),
    })
    .optional(),
  mentions: z.array(TaskId).default([]),
  suggestions: z.array(Suggestion).default([]),
  healthy: z.boolean().default(true),
  issues: z.array(Issue).default([]),
});

// ---------------------------------------------------------------------------
// task.json
// ---------------------------------------------------------------------------

export const Task = z
  .object({
    $schema: z.string().optional(),
    schemaVersion: z.string(),

    id: TaskId,
    slug: Slug,
    title: z.string().min(1).max(120),
    summary: z.string().max(500).nullable().default(null),

    type: TaskType,
    status: TaskStatus,
    priority: Priority,
    size: Size.nullable().default(null),
    sprint: SprintId.nullable().default(null),

    owner: MemberId,
    assignees: z.array(MemberId).default([]),
    driver: Driver.default("human"),
    tags: z.array(Tag).default([]),

    relations: Relations,
    dates: Dates,
    effort: Effort.default({ estimateHours: null, spentHours: 0 }),
    lifecycle: Lifecycle,
    progress: Progress,
    today: Today.optional(),
    copilot: CopilotConfig.optional(),
    sync: Sync.optional(),

    /** Overwritten by the indexer; manually stored values are discarded. */
    derived: Derived.optional(),

    /** Append-only. */
    history: z.array(HistoryEntry).default([]),
  })
  .superRefine((task, ctx) => {
    if (task.relations.parent === task.id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["relations", "parent"],
        message: `${task.id} cannot be its own parent`,
      });
    }
    for (const [i, dep] of task.relations.dependsOn.entries()) {
      if (dep.id === task.id) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["relations", "dependsOn", i, "id"],
          message: `${task.id} cannot depend on itself`,
        });
      }
    }
    const depIds = task.relations.dependsOn.map((d) => d.id);
    if (new Set(depIds).size !== depIds.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["relations", "dependsOn"],
        message: `${task.id} has duplicate entries in dependsOn`,
      });
    }
    if (task.status === "done" && !task.dates.completed) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["dates", "completed"],
        message: `dates.completed is required when status is done`,
      });
    }
    if (task.progress.mode === "manual" && task.progress.manualPercent === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["progress", "manualPercent"],
        message: `manualPercent is required when progress.mode is manual`,
      });
    }
  });

export type Task = z.infer<typeof Task>;
export type Relations = z.infer<typeof Relations>;
export type Dependency = z.infer<typeof Dependency>;
export type Suggestion = z.infer<typeof Suggestion>;
export type HistoryEntry = z.infer<typeof HistoryEntry>;

/** Stable JSON key order for minimal diffs (Design section 13). */
export const TASK_KEY_ORDER = [
  "$schema",
  "schemaVersion",
  "id",
  "slug",
  "title",
  "summary",
  "type",
  "status",
  "priority",
  "size",
  "sprint",
  "owner",
  "assignees",
  "driver",
  "tags",
  "relations",
  "dates",
  "effort",
  "lifecycle",
  "progress",
  "today",
  "copilot",
  "sync",
  "derived",
  "history",
] as const;
