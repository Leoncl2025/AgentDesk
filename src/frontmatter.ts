import { z } from "zod";
import {
  ChecklistId,
  DesignId,
  DesignState,
  DocState,
  IsoDate,
  LinkId,
  LinkKind,
  MemberId,
  MilestoneId,
  MilestoneState,
  Note,
  TaskId,
  VerifyMethod,
} from "./common.js";

/**
 * Front matter schemas for lifecycle Markdown documents (Design section 5).
 * Front matter bridges Markdown and JSON: it remains visible to Copilot while
 * providing structured data that programs can parse.
 */

const Base = {
  taskId: TaskId.optional(),
  project: z.string().optional(),
  updated: IsoDate,
  authors: z.array(MemberId).default([]),
};

export const RequirementFrontMatter = z.object({
  doc: z.literal("requirement-analysis"),
  state: DocState.default("in-progress"),
  /** Requirement sources: ref file paths or link IDs. */
  source: z.array(z.string()).default([]),
  ...Base,
});

export const Milestone = z.object({
  id: MilestoneId,
  title: z.string().min(1).max(80),
  start: IsoDate,
  due: IsoDate,
  state: MilestoneState,
  checklist: z.array(ChecklistId).default([]),
});

export const PlanFrontMatter = z.object({
  doc: z.literal("plan"),
  state: DocState.default("in-progress"),
  milestones: z.array(Milestone).default([]),
  ...Base,
});

export const DesignFrontMatter = z.object({
  doc: z.literal("design"),
  id: DesignId,
  title: z.string().min(1).max(120),
  state: DesignState,
  supersedes: DesignId.nullable().default(null),
  decision: z.string().max(500).optional(),
  alternatives: z.array(z.string()).default([]),
  ...Base,
});

export const ChecklistFrontMatter = z.object({
  doc: z.literal("checklist"),
  ...Base,
});

export const Link = z.object({
  id: LinkId,
  kind: LinkKind,
  title: z.string().min(1).max(160),
  url: z.string().min(1),
  note: Note.optional(),
  /** Pinned links are exposed on task summaries; clients display at most three. */
  pinned: z.boolean().default(false),
  state: z
    .enum(["todo", "active", "merged", "abandoned", "closed"])
    .optional(),
});

export const ReferenceFrontMatter = z.object({
  doc: z.literal("reference"),
  links: z.array(Link).default([]),
  ...Base,
});

export type Link = z.infer<typeof Link>;
export type Milestone = z.infer<typeof Milestone>;

export const FRONT_MATTER_SCHEMAS = {
  "requirement-analysis": RequirementFrontMatter,
  plan: PlanFrontMatter,
  design: DesignFrontMatter,
  checklist: ChecklistFrontMatter,
  reference: ReferenceFrontMatter,
} as const;

// ---------------------------------------------------------------------------
// Checklist parsing (Design section 5.4)
//
//   - [x] `CL-001` Description <!-- owner:copilot verify:e2e milestone:M2 -->
//
// Markdown owns checkbox state; task.json progress is derived from it (DD-3).
// ---------------------------------------------------------------------------

const CHECKLIST_LINE =
  /^\s*-\s+\[( |x|X)\]\s+`(CL-\d{3})`\s+(.+?)(?:\s*<!--(.*?)-->)?\s*$/;

export interface ChecklistItem {
  id: string;
  checked: boolean;
  text: string;
  owner?: string;
  verify?: z.infer<typeof VerifyMethod>;
  milestone?: string;
  /** One-based line number, allowing clients to update exactly one character. */
  line: number;
}

export function parseChecklist(body: string): {
  items: ChecklistItem[];
  duplicates: string[];
} {
  const items: ChecklistItem[] = [];
  const seen = new Set<string>();
  const duplicates: string[] = [];

  body.split(/\r?\n/).forEach((raw, i) => {
    const m = CHECKLIST_LINE.exec(raw);
    if (!m) return;
    const [, mark, id, text, meta] = m;
    if (!id || !mark || !text) return;
    if (seen.has(id)) duplicates.push(id);
    seen.add(id);

    const item: ChecklistItem = {
      id,
      checked: mark.toLowerCase() === "x",
      text: text.trim(),
      line: i + 1,
    };
    for (const [key, value] of parseMeta(meta)) {
      if (key === "owner") item.owner = value;
      else if (key === "milestone") item.milestone = value;
      else if (key === "verify") {
        const parsed = VerifyMethod.safeParse(value);
        if (parsed.success) item.verify = parsed.data;
      }
    }
    items.push(item);
  });

  return { items, duplicates };
}

function parseMeta(meta: string | undefined): [string, string][] {
  if (!meta) return [];
  return [...meta.matchAll(/(\w+):([^\s]+)/g)].map((m) => [m[1]!, m[2]!]);
}

/** Derive progress as passed / total (Design section 6); zero items yields 0. */
export function checklistPercent(items: ChecklistItem[]): number {
  if (items.length === 0) return 0;
  const passed = items.filter((i) => i.checked).length;
  return Math.round((passed / items.length) * 100);
}

// ---------------------------------------------------------------------------
// Cross-task reference [[T-0011]] (Design section 7.9): navigation only, not a dependency
// ---------------------------------------------------------------------------

export function parseMentions(body: string): string[] {
  const ids = [...body.matchAll(/\[\[(T-\d{4})\]\]/g)].map((m) => m[1]!);
  return [...new Set(ids)];
}

export { TaskId };
