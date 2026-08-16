import fs from "node:fs";
import path from "node:path";
import type { Workspace } from "./workspace.js";

/**
 * Full-text search (T-0001 / P1-11).
 *
 * The index stores summaries while full text remains in files. Putting every
 * document in index.json would make it orders of magnitude larger. For a local
 * tool, reading files on demand is fast enough and cannot become stale.
 *
 * Deliberately avoid tokenization and relevance scoring. Searches usually target
 * an exact PR number, person, or decision, for which substring matching is both
 * accurate and unambiguous.
 */

export interface SearchHit {
  taskId: string;
  title: string;
  /** File path relative to the task directory, such as Plan.md or ref/a.txt. */
  file: string;
  line: number;
  /** Trimmed matching line. */
  text: string;
}

const MAX_HITS = 200;
const MAX_PER_FILE = 5;
const SNIPPET = 200;

export function search(ws: Workspace, root: string, raw: string): SearchHit[] {
  const q = raw.trim().toLowerCase();
  if (q.length < 2) return [];

  const hits: SearchHit[] = [];
  for (const t of ws.tasks) {
    if (hits.length >= MAX_HITS) break;
    if (!t.task?.id) continue;
    const dir = path.join(root, t.dir);
    for (const file of filesOf(dir)) {
      if (hits.length >= MAX_HITS) break;
      let body: string;
      try {
        body = fs.readFileSync(path.join(dir, file), "utf8");
      } catch {
        continue;
      }
      let inFile = 0;
      body.split(/\r?\n/).forEach((line, i) => {
        if (inFile >= MAX_PER_FILE || hits.length >= MAX_HITS) return;
        if (!line.toLowerCase().includes(q)) return;
        inFile += 1;
        hits.push({
          taskId: t.task.id,
          title: t.task.title,
          file,
          line: i + 1,
          text: line.trim().slice(0, SNIPPET),
        });
      });
    }
  }
  return hits;
}

/** Searchable task files: root Markdown, designs/*.md, and ref/*.txt. */
function filesOf(dir: string): string[] {
  const out: string[] = [];
  const push = (sub: string, ext: string): void => {
    const full = sub ? path.join(dir, sub) : dir;
    if (!fs.existsSync(full)) return;
    for (const f of fs.readdirSync(full)) {
      if (f.endsWith(ext)) out.push(sub ? `${sub}/${f}` : f);
    }
  };
  push("", ".md");
  push("designs", ".md");
  push("ref", ".txt");
  return out;
}
