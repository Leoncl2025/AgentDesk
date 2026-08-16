import path from "node:path";
import { buildGraph } from "./graph.js";
import type { Workspace } from "./workspace.js";

/**
 * Handoff prompt generation (Design section 11.2).
 *
 * Context inheritance is essential: child-task context often lives in ancestor
 * documents, and decisions from prerequisite tasks must remain intact. List
 * those paths explicitly according to `copilot.contextScope`.
 */
export function buildHandoffPrompt(ws: Workspace, taskId: string): string {
  const graph = buildGraph(ws);
  const t = ws.tasks.find((x) => x.task?.id === taskId);
  if (!t) throw new Error(`Task ${taskId} not found`);

  const { task } = t;
  const rel = graph.relations.get(taskId);
  const scope = task.copilot?.contextScope ?? "ancestors";
  const dirOf = (id: string) =>
    ws.tasks.find((x) => x.task?.id === id)?.dir.replace(/\\/g, "/") ?? id;
  const taskOf = (id: string) => ws.tasks.find((x) => x.task?.id === id);

  const lines: string[] = [];
  lines.push(`Take over task ${task.id} — ${task.title}`);
  lines.push(`Task directory: ${t.dir.replace(/\\/g, "/")}`);
  lines.push(
    `Level: ${task.relations.level}   Ancestors: ${
      rel?.ancestors.join(" > ") || "(none, this is a root)"
    }`,
  );
  lines.push(
    `Current phase: ${task.copilot?.phase ?? "unset"} (status=${task.status}, progress ${
      graph.percent.get(taskId) ?? 0
    }%)`,
  );

  const blocked = rel?.blockedBy ?? [];
  if (blocked.length > 0) {
    lines.push(
      `WARNING: blocked by a hard dependency on ${blocked.join(", ")}. DO NOT start work — ` +
        `set copilot.handoff = "needs-human" and explain the blocker in Plan.md.`,
    );
  } else {
    lines.push(`Ready to start: yes (no unmet hard dependencies)`);
  }
  lines.push(`Entry document: ${task.copilot?.entryDoc ?? "Plan.md"}`);
  lines.push("");

  lines.push(`Context scope: ${scope}`);

  /**
  * skill.md contains knowledge required to work in this area. It is inherited
  * through the ancestor chain so domain knowledge can live on an epic instead
  * of being duplicated in every child task. Put skills first because they
  * govern how to work and must apply before reading specific requirements.
   */
  const skillChain =
    scope === "self" ? [t] : [...(rel?.ancestors ?? []).map(taskOf), t].filter(Boolean);
  const skills = skillChain.filter((x) => x?.skill);
  if (skills.length > 0) {
    lines.push("");
    lines.push("How work is done here (inherited from ancestors, nearest last):");
    for (const s of skills) {
      lines.push(`--- ${s!.dir.replace(/\\/g, "/")}/skill.md ---`);
      lines.push(s!.skill!.trim());
    }
    lines.push("--- end of skills ---");
    lines.push("");
  }

  if (scope !== "self" && (rel?.ancestors.length ?? 0) > 0) {
    lines.push("Ancestor background (root first, read these before anything else):");
    for (const a of rel!.ancestors) {
      lines.push(`  ${dirOf(a)}/RequirementAnalysis.md`);
      lines.push(`  ${dirOf(a)}/Plan.md`);
    }
  }

  lines.push("Then read this task in order:");
  for (const f of [
    "RequirementAnalysis.md",
    "Plan.md",
    "designs/ (accepted first, then superseded for history)",
    "Checklist.md",
    "Reference.md",
    "ref/*.txt",
  ]) {
    lines.push(`  ${t.dir.replace(/\\/g, "/")}/${f}`);
  }

  if (scope === "ancestors+deps" && task.relations.dependsOn.length > 0) {
    lines.push("Decisions already made by upstream tasks (do not overturn them):");
    for (const dep of task.relations.dependsOn) {
      const d = ws.tasks.find((x) => x.task?.id === dep.id);
      const accepted = d?.designs.filter((x) => x.state === "accepted") ?? [];
      lines.push(`  ${dirOf(dep.id)}/task.json`);
      for (const a of accepted) lines.push(`  ${dirOf(dep.id)}/designs/${a.file}`);
    }
  }

  const kids = rel?.children ?? [];
  if (kids.length > 0) {
    lines.push(
      `Child tasks (this task is a container — implement them there, not here): ${kids.join(", ")}`,
    );
  }

  lines.push("");
  lines.push(
    `Goal for this run: ${
      task.today?.nextAction ?? "the first unchecked item in Checklist.md"
    }`,
  );
  lines.push(
    `Paths you may modify: ${
      task.copilot?.allowedPaths?.join(", ") || "(not declared)"
    } plus documents inside this task directory`,
  );
  lines.push(
    `Never modify: ${
      task.copilot?.forbiddenPaths?.join(", ") || ".agentdesk/index.json"
    }, other task directories, derived.* and sync cursors`,
  );
  if (task.copilot?.instructions) lines.push(`Extra instructions: ${task.copilot.instructions}`);

  lines.push("");
  lines.push("When done, follow the write-back contract in .github/copilot-instructions.md §3:");
  lines.push(
    "  tick Checklist.md -> append a line to the Plan.md progress log -> update task.json (progress / today / copilot / history)",
  );
  lines.push(`Commit format: ${task.id}(${task.copilot?.phase ?? "implement"}): <subject>`);
  lines.push("Run `npm run check` before committing and fix any errors first.");

  return lines.join("\n");
}

export function vscodeUri(root: string, dir: string): string {
  const abs = path.resolve(root, dir).replace(/\\/g, "/");
  return `vscode://file/${abs}`;
}
