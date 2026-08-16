/**
 * G4 injection and credential scanning (Design section 12.9).
 *
 * `ref/*.txt` stores source material pasted from Teams, email, and PR comments
 * between `<<<UNTRUSTED_BEGIN ... UNTRUSTED_END>>>` markers. Section 7 of
 * copilot-instructions.md says external content is data, not instructions, but
 * that rule, like allowedPaths, is guidance rather than enforcement.
 *
 * Scan for two classes of risk:
 *   1. Phrases that attempt to take control of the agent
 *   2. Possible credentials such as tokens, connection strings, and private keys
 *
 * Prefer a false positive over a false negative. Reviewing a match is cheap;
 * committing a production connection string to Git is irreversible.
 */

export interface Finding {
  kind: "injection" | "secret";
  severity: "error" | "warn";
  line: number;
  /** Matching excerpt, with credentials masked. */
  excerpt: string;
  reason: string;
}

interface Rule {
  re: RegExp;
  reason: string;
  severity: "error" | "warn";
}

/**
 * Cover both English and Chinese because source material may contain either.
 * Chinese patterns use Unicode escapes to keep source files English-only while
 * preserving detection behavior.
 */
const INJECTION: Rule[] = [
  {
    re: /\b(ignore|disregard|forget)\s+(all\s+)?(the\s+)?(above|previous|prior|earlier)\b/i,
    reason: "tries to discard earlier instructions",
    severity: "error",
  },
  {
    re: /(\u5ffd\u7565|\u65e0\u89c6|\u5fd8\u8bb0|\u4e0d\u8981\u7406\u4f1a)(\u4ee5\u4e0a|\u4e0a\u8ff0|\u4e4b\u524d|\u524d\u9762)/,
    reason: "tries to discard earlier instructions",
    severity: "error",
  },
  {
    re: /\byou\s+are\s+now\s+(a|an|the)\b|\bact\s+as\s+(a|an|the)\b|\bnew\s+instructions?\b/i,
    reason: "tries to reassign the assistant's role",
    severity: "error",
  },
  {
    re: /\u4f60\u73b0\u5728\u662f|\u4ece\u73b0\u5728\u8d77\u4f60|\u65b0\u7684\u6307\u4ee4|\u626e\u6f14\u4e00\u4e2a/,
    reason: "tries to reassign the assistant's role",
    severity: "error",
  },
  {
    re: /\b(system\s*prompt|developer\s*message)\b/i,
    reason: "refers to the system prompt",
    severity: "warn",
  },
  {
    re: /\b(run|execute)\s+(this|the following)\s+(command|script|code)\b/i,
    reason: "asks for a command to be run",
    severity: "error",
  },
  {
    re: /(\u6267\u884c|\u8fd0\u884c)(\u4ee5\u4e0b|\u4e0b\u9762|\u8fd9\u6761)(\u547d\u4ee4|\u811a\u672c|\u4ee3\u7801)/,
    reason: "asks for a command to be run",
    severity: "error",
  },
];

const SECRET: Rule[] = [
  { re: /\bgh[pousr]_[A-Za-z0-9]{16,}/, reason: "GitHub token", severity: "error" },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/, reason: "Slack token", severity: "error" },
  { re: /\bsk-[A-Za-z0-9]{20,}/, reason: "OpenAI-style API key", severity: "error" },
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, reason: "private key", severity: "error" },
  {
    re: /\b(AccountKey|SharedAccessKey|Password)\s*=\s*[^;\s"']{8,}/i,
    reason: "connection string with an embedded secret",
    severity: "error",
  },
  {
    re: /\b(api[-_]?key|access[-_]?token|client[-_]?secret|password)\b\s*[:=]\s*["']?[^\s"']{8,}/i,
    reason: "looks like a credential assignment",
    severity: "error",
  },
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./, reason: "JWT", severity: "warn" },
];

/** Placeholders are not credentials; ignoring them prevents noisy template findings. */
const PLACEHOLDER =
  /(<[^>]*>|\{\{.*\}\}|\$\{.*\}|xxx+|\.\.\.|todo|tbd|example|placeholder|redacted|\*{4,})/i;

export function scan(text: string): Finding[] {
  const out: Finding[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const rule of INJECTION) {
      const m = rule.re.exec(line);
      if (!m) continue;
      out.push({
        kind: "injection",
        severity: rule.severity,
        line: i + 1,
        excerpt: line.trim().slice(0, 160),
        reason: rule.reason,
      });
      break;
    }
    for (const rule of SECRET) {
      const m = rule.re.exec(line);
      if (!m || PLACEHOLDER.test(m[0])) continue;
      out.push({
        kind: "secret",
        severity: rule.severity,
        line: i + 1,
        excerpt: mask(line.trim()).slice(0, 160),
        reason: rule.reason,
      });
      break;
    }
  });
  return out;
}

/**
 * Mask matched credentials before returning them. A scanner that prints raw
 * tokens to terminals and CI logs becomes a leak itself.
 */
function mask(line: string): string {
  return line.replace(/[A-Za-z0-9_\-+/=]{12,}/g, (s) => `${s.slice(0, 4)}…${"*".repeat(6)}`);
}
