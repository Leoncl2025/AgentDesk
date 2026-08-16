import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

/**
 * G3 scope enforcement (Design section 12.9).
 *
 * DD-18 assumes Copilot always has native file tools in VS Code. Prompt-level
 * `allowedPaths` are guidance, not a boundary; enforcement must happen when
 * changes are applied.
 *
 * Inspect what the Git diff actually changed, not what an agent claims it changed.
 */

export interface ScopeViolation {
  path: string;
  reason: string;
  severity: "error" | "warn";
}

export interface ScopeReport {
  taskId: string | null;
  changed: string[];
  violations: ScopeViolation[];
}

/** Derived files are overwritten; seeing them in a diff indicates a mistaken target. */
const DERIVED = [/^\.agentdesk\/index\.json$/, /^\.agentdesk\/runtime\//];

/** Schemas are generated from Zod; manual edits inevitably drift. */
const GENERATED = [/^\.agentdesk\/schema\/.*\.json$/];

export async function scopeCheck(
  root: string,
  taskId: string | null,
  extraAllowed: string[] = [],
): Promise<ScopeReport> {
  const changed = await changedFiles(root);
  const violations: ScopeViolation[] = [];

  for (const file of changed) {
    if (DERIVED.some((re) => re.test(file))) {
      violations.push({
        path: file,
        severity: "error",
        reason: "derived file — the indexer rewrites it, so this change cannot survive",
      });
      continue;
    }
    if (GENERATED.some((re) => re.test(file))) {
      violations.push({
        path: file,
        severity: "warn",
        reason: "generated from the zod definitions — run schema:gen instead of editing it",
      });
      continue;
    }
    if (!taskId) continue;

    const other = /^tasks\/(T-\d{4})-/.exec(file);
    if (other && other[1] !== taskId) {
      violations.push({
        path: file,
        severity: "error",
        reason: `belongs to ${other[1]}, but this job is scoped to ${taskId}`,
      });
      continue;
    }
    // Changes outside a task directory are allowed but reported; implementation
    // tasks legitimately need to change code.
    if (!other && !extraAllowed.some((p) => matches(file, p))) {
      violations.push({
        path: file,
        severity: "warn",
        reason: "outside the task directory and not covered by allowedPaths",
      });
    }
  }

  return { taskId, changed, violations };
}

/**
 * Inspect staged, unstaged, and untracked files. Looking only at staged files
 * misses newly written files before `git add`, exactly when review matters most.
 */
async function changedFiles(root: string): Promise<string[]> {
  const { stdout } = await exec("git", ["status", "--porcelain", "-uall"], {
    cwd: root,
    windowsHide: true,
  });
  return stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => l.slice(3).replace(/^"|"$/g, ""))
    // A rename is "old -> new"; use the destination path.
    .map((p) => (p.includes(" -> ") ? p.split(" -> ")[1]! : p));
}

/** Minimal glob supporting trailing ** and single *, sufficient for allowedPaths. */
function matches(file: string, pattern: string): boolean {
  const re = new RegExp(
    `^${pattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "\u0000")
      .replace(/\*/g, "[^/]*")
      .replace(/\u0000/g, ".*")}$`,
  );
  return re.test(file);
}
