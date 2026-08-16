import { z } from "zod";
import {
  IsoDateTime,
  JobId,
  MemberId,
  SyncSourceKind,
  TaskId,
} from "./common.js";
import { Suggestion } from "./task.js";

/**
 * A job is one JSON file (Design section 12.4).
 * It is simultaneously a queue item, protocol message, and audit record. The
 * producer writes input/policy and Copilot writes claim/result. Both sides
 * communicate by editing the file rather than through RPC (DD-17).
 */

export const JobType = z.enum([
  "sync-context",
  "handoff",
  "plan",
  "design",
  "verify",
  "triage",
]);

export const JobStatus = z.enum([
  "queued",
  "running",
  "review",
  "applied",
  "discarded",
  "failed",
  "expired",
]);

export const JobTrigger = z.enum([
  "ui-latest-button",
  "ui-handoff-button",
  "cli",
  "scheduled",
]);

export const FindingKind = z.enum([
  "background",
  "status",
  "direction",
  "people",
]);

export const Finding = z.object({
  kind: FindingKind,
  text: z.string().min(1).max(500),
  /** Must trace back to source material through ref line numbers or link IDs. */
  evidence: z.array(z.string()).min(1),
});

export const JobPolicy = z.object({
  /** Declared boundaries. Gates G1-G6 enforce security; this is guidance only (DD-18). */
  allowedPaths: z.array(z.string()).default([]),
  taskJsonFields: z.array(z.string()).default([]),
  forbid: z.array(z.string()).default([]),
  maxWriteBytes: z.number().int().positive().default(262144),
  requireCleanWorktree: z.boolean().default(true),
  autoApply: z.literal(false).default(false),
});

export const JobInput = z.object({
  sources: z.array(SyncSourceKind).default([]),
  since: z.record(z.string()).default({}),
  goal: z.string().max(500),
});

export const JobResult = z.object({
  summary: z.string().max(1000),
  findings: z.array(Finding).default([]),
  suggestions: z.array(Suggestion).default([]),
  /** A reviewer independently compares this list with the actual Git diff (G3). */
  changedFiles: z.array(z.string()).default([]),
  /** Suspicious content reported by Copilot and scanned independently again. */
  suspicious: z.array(z.string()).default([]),
  newCursors: z.record(z.string()).default({}),
});

export const Job = z
  .object({
    $schema: z.string().optional(),
    schemaVersion: z.string(),
    id: JobId,
    type: JobType,
    taskId: TaskId,
    createdAt: IsoDateTime,
    createdBy: MemberId,
    trigger: JobTrigger,

    status: JobStatus,
    expiresAt: IsoDateTime,

    input: JobInput,
    policy: JobPolicy,

    claim: z
      .object({
        by: MemberId,
        at: IsoDateTime,
        session: z.string().max(60).optional(),
      })
      .nullable()
      .default(null),

    result: JobResult.nullable().default(null),
  })
  .superRefine((job, ctx) => {
    if (["running", "review"].includes(job.status) && !job.claim) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["claim"],
        message: `claim is required when status is ${job.status}`,
      });
    }
    if (["review", "applied"].includes(job.status) && !job.result) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["result"],
        message: `result is required when status is ${job.status}`,
      });
    }
  });

export type Job = z.infer<typeof Job>;
export type JobResult = z.infer<typeof JobResult>;
export type Finding = z.infer<typeof Finding>;

/** Allowed status transitions. */
export const JOB_TRANSITIONS: Record<string, string[]> = {
  queued: ["running", "expired", "discarded", "failed"],
  running: ["review", "failed", "expired"],
  review: ["applied", "discarded"],
  applied: [],
  discarded: [],
  failed: [],
  expired: [],
};
