import { z } from "zod";
import {
  DependencyType,
  Driver,
  IsoDate,
  IsoDateTime,
  Issue,
  Level,
  LinkKind,
  MemberId,
  Priority,
  SprintId,
  Tag,
  TaskId,
  TaskStatus,
} from "./common.js";
import { CopilotHandoff, CopilotPhase, ContextScope, DocState } from "./common.js";

/**
 * .agentdesk/index.json is a derived index (DD-5).
 * It is fully rebuildable and therefore untracked. Consumers can load it
 * without traversing tasks/**.
 */

export const TaskSummary = z.object({
  id: TaskId,
  dir: z.string(),
  /** Content hash of task.json, supplied on writes for optimistic locking. */
  hash: z.string(),
  /** True under archive/. Archived tasks remain in the graph but are hidden by default. */
  archived: z.boolean().default(false),
  /** Whether this task contains skill.md. */
  hasSkill: z.boolean().default(false),
  title: z.string(),
  status: TaskStatus,
  priority: Priority,
  owner: MemberId,
  driver: Driver,
  sprint: SprintId.nullable(),
  tags: z.array(Tag),
  due: IsoDate.nullable(),
  percent: z.number().int().min(0).max(100),
  checklist: z.object({
    passed: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  }),
  lifecycle: z.record(DocState),
  relations: z.object({
    level: Level,
    parent: TaskId.nullable(),
    depth: z.number().int().nonnegative(),
    ancestors: z.array(TaskId),
    rootId: TaskId.nullable(),
    children: z.array(TaskId),
    descendantCount: z.number().int().nonnegative(),
    isLeaf: z.boolean(),
    dependsOn: z.array(TaskId),
    blocks: z.array(TaskId),
    blockedBy: z.array(TaskId),
    readyToStart: z.boolean(),
    onCriticalPath: z.boolean(),
    rollupPercent: z.number().int().min(0).max(100),
  }),
  today: z
    .object({
      date: IsoDate.nullable(),
      nextAction: z.string().nullable(),
    })
    .nullable(),
  copilot: z
    .object({
      handoff: CopilotHandoff,
      phase: CopilotPhase.nullable(),
      contextScope: ContextScope,
    })
    .nullable(),
  pinnedLinks: z
    .array(
      z.object({
        kind: LinkKind,
        title: z.string(),
        url: z.string(),
      }),
    )
    .default([]),
  milestoneNext: z
    .object({
      id: z.string(),
      title: z.string(),
      due: IsoDate.nullable(),
    })
    .nullable(),
  hasNewContext: z.boolean().default(false),
  healthy: z.boolean(),
  issues: z.array(Issue),
});

export const Graph = z.object({
  roots: z.array(TaskId),
  hierarchy: z.array(z.object({ parent: TaskId, child: TaskId })),
  dependencies: z.array(
    z.object({
      from: TaskId,
      to: TaskId,
      type: DependencyType,
      hard: z.boolean(),
      lag: z.number().int(),
    }),
  ),
  topoOrder: z.array(TaskId),
  criticalPath: z.array(TaskId),
  cycles: z.array(z.array(TaskId)),
  issues: z.array(Issue),
});

export const IndexStats = z.object({
  total: z.number().int().nonnegative(),
  byStatus: z.record(z.number().int().nonnegative()),
  byLevel: z.record(z.number().int().nonnegative()),
  overdue: z.number().int().nonnegative(),
  dueToday: z.number().int().nonnegative(),
  blocked: z.number().int().nonnegative(),
  readyToStart: z.number().int().nonnegative(),
  unhealthy: z.number().int().nonnegative(),
  /** Directories whose task.json is unreadable or invalid. */
  unloadable: z.number().int().nonnegative(),
});

/** Unloadable task directories remain visible as errors instead of disappearing. */
export const BrokenTask = z.object({
  id: z.string(),
  dir: z.string(),
  issues: z.array(Issue),
});

export const IndexFile = z.object({
  schemaVersion: z.string(),
  generatedAt: IsoDateTime,
  workspaceHash: z.string(),
  tasks: z.array(TaskSummary),
  /** Task directories that failed to load. */
  broken: z.array(BrokenTask),
  /** Workspace-level issues such as invalid config or a missing tasks directory. */
  issues: z.array(Issue),
  graph: Graph,
  stats: IndexStats,
});

export type IndexFile = z.infer<typeof IndexFile>;
export type TaskSummary = z.infer<typeof TaskSummary>;
export type BrokenTask = z.infer<typeof BrokenTask>;
export type Graph = z.infer<typeof Graph>;
