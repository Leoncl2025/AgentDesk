import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { scopeCheck } from "../src/scope.js";

/**
 * G3 scope enforcement.
 *
 * This gate matters only if it inspects the actual diff rather than a claim.
 * Tests therefore create real repositories and file changes instead of passing
 * a synthetic file list.
 */

let root = "";

/**
 * This file runs `git reset --hard` and `git clean -fd`. If root were empty,
 * execFileSync would fall back to the current directory and target the real
 * repository. Fail the test instead of ever resetting a user's workspace.
 */
function git(...args: string[]): void {
  if (!root || !root.includes("agentdesk-scope-")) {
    throw new Error(`refusing to run git in ${root || "(cwd)"} — fixture root is not set`);
  }
  execFileSync("git", args, { cwd: root, stdio: "ignore" });
}

function write(rel: string, body = "x"): void {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "agentdesk-scope-"));
  git("init");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  write("README.md", "seed");
  git("add", "-A");
  git("commit", "-m", "seed");
});

after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function reset(): void {
  git("reset", "--hard");
  git("clean", "-fdq");
}

describe("scopeCheck", () => {
  it("accepts changes inside the task's own directory", async () => {
    reset();
    write("tasks/T-0004-indexer/task.json");
    write("tasks/T-0004-indexer/Plan.md");
    const r = await scopeCheck(root, "T-0004");
    assert.deepEqual(r.violations, []);
    assert.equal(r.changed.length, 2);
  });

  it("refuses a write into another task's directory", async () => {
    reset();
    write("tasks/T-0004-indexer/Plan.md");
    write("tasks/T-0002-schema/task.json");
    const r = await scopeCheck(root, "T-0004");
    assert.deepEqual(
      r.violations.map((v) => [v.path, v.severity]),
      [["tasks/T-0002-schema/task.json", "error"]],
    );
  });

  it("refuses a write to the derived index", async () => {
    reset();
    write(".agentdesk/index.json", "{}");
    const r = await scopeCheck(root, "T-0004");
    assert.equal(r.violations[0]?.severity, "error");
    assert.match(r.violations[0]!.reason, /derived/);
  });

  it("warns about hand-edited generated schema", async () => {
    reset();
    write(".agentdesk/schema/task.schema.json", "{}");
    const r = await scopeCheck(root, "T-0004");
    assert.equal(r.violations[0]?.severity, "warn");
    assert.match(r.violations[0]!.reason, /schema:gen/);
  });

  it("warns, but does not refuse, outside the task directory", async () => {
    reset();
    write("app/server/src/thing.ts");
    const r = await scopeCheck(root, "T-0004");
    assert.equal(r.violations[0]?.severity, "warn");
  });

  it("stays quiet when allowedPaths covers the change", async () => {
    reset();
    write("app/server/src/thing.ts");
    const r = await scopeCheck(root, "T-0004", ["app/server/**"]);
    assert.deepEqual(r.violations, []);
  });

  it("matches a single * without crossing a path separator", async () => {
    reset();
    write("app/server/src/deep/thing.ts");
    const shallow = await scopeCheck(root, "T-0004", ["app/*/thing.ts"]);
    assert.equal(shallow.violations.length, 1);
    const deep = await scopeCheck(root, "T-0004", ["app/**"]);
    assert.deepEqual(deep.violations, []);
  });

  it("sees untracked files, not just staged ones", async () => {
    reset();
    write("tasks/T-0002-schema/task.json");
    // Deliberately skip git add; review must see newly written unstaged files.
    const r = await scopeCheck(root, "T-0004");
    assert.equal(r.violations.length, 1);
  });

  it("reports nothing when no task scope is given, beyond derived files", async () => {
    reset();
    write("tasks/T-0002-schema/task.json");
    write("app/anything.ts");
    const r = await scopeCheck(root, null);
    assert.deepEqual(r.violations, []);
    assert.equal(r.changed.length, 2);
  });

  it("returns an empty report on a clean tree", async () => {
    reset();
    const r = await scopeCheck(root, "T-0004");
    assert.deepEqual(r.changed, []);
    assert.deepEqual(r.violations, []);
  });
});
