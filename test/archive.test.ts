import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { archiveTask, loadWorkspace, unarchiveTask } from "../src/index.js";
import { makeConfig, makeLoaded } from "./fixtures.js";
import type { LoadedSpec } from "./fixtures.js";

/**
 * Archiving.
 *
 * Core invariant: archiving hides a task from active views; it does not erase
 * the task. If an archived dependency left the graph, every dependent would
 * immediately receive a DANGLING_DEP error and block the workspace.
 */

let root = "";

function build(specs: LoadedSpec[]): void {
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(path.join(root, ".agentdesk"), { recursive: true });
  fs.writeFileSync(
    path.join(root, ".agentdesk", "config.json"),
    `${JSON.stringify(makeConfig(), null, 2)}\n`,
  );
  for (const spec of specs) {
    const loaded = makeLoaded(spec);
    const dir = path.join(root, "tasks", `${spec.id}-fixture`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "task.json"), `${JSON.stringify(loaded.task, null, 2)}\n`);
  }
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "t@example.com"], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "t"], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["add", "-A"], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["commit", "-qm", "seed"], { cwd: root, stdio: "ignore" });
}

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "agentdesk-archive-"));
});

after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("archiveTask", () => {
  it("moves a done task into archive/", async () => {
    build([{ id: "T-0001", status: "done" }]);
    const r = await archiveTask(root, "T-0001");
    assert.equal(r.to, "archive/T-0001-fixture");
    assert.ok(fs.existsSync(path.join(root, "archive", "T-0001-fixture", "task.json")));
    assert.ok(!fs.existsSync(path.join(root, "tasks", "T-0001-fixture")));
  });

  it("keeps the archived task in the graph, so references still resolve", async () => {
    build([
      { id: "T-0001", status: "done" },
      { id: "T-0002", dependsOn: [{ id: "T-0001" }] },
    ]);
    await archiveTask(root, "T-0001");

    const ws = loadWorkspace(root);
    const archived = ws.tasks.find((t) => t.task?.id === "T-0001");
    assert.ok(archived, "archived task disappeared from the workspace");
    assert.equal(archived.archived, true);
    // Archiving must not create dangling dependencies.
    assert.deepEqual(
      ws.tasks.flatMap((t) => t.issues).filter((i) => i.code === "DANGLING_DEP"),
      [],
    );
  });

  it("preserves git history by using git mv", async () => {
    build([{ id: "T-0001", status: "done" }]);
    await archiveTask(root, "T-0001");
    const staged = execFileSync("git", ["status", "--porcelain"], {
      cwd: root,
      encoding: "utf8",
    });
    // git mv stages a rename instead of an unrelated delete and add.
    assert.match(staged, /^R/m, staged);
  });

  it("refuses to archive work that is not finished", async () => {
    build([{ id: "T-0001", status: "in-progress" }]);
    await assert.rejects(() => archiveTask(root, "T-0001"), /done or dropped/);
    assert.ok(fs.existsSync(path.join(root, "tasks", "T-0001-fixture")));
  });

  it("refuses while children are still open", async () => {
    build([
      { id: "T-0001", level: "epic", status: "done" },
      { id: "T-0002", level: "feature", parent: "T-0001", status: "in-progress" },
    ]);
    await assert.rejects(() => archiveTask(root, "T-0001"), /unfinished children: T-0002/);
  });

  it("allows archiving a parent whose children are all finished", async () => {
    build([
      { id: "T-0001", level: "epic", status: "done" },
      { id: "T-0002", level: "feature", parent: "T-0001", status: "dropped" },
    ]);
    await archiveTask(root, "T-0001");
    assert.ok(fs.existsSync(path.join(root, "archive", "T-0001-fixture")));
  });

  it("refuses a task that does not exist, and one already archived", async () => {
    build([{ id: "T-0001", status: "done" }]);
    await assert.rejects(() => archiveTask(root, "T-9999"), /not found/);
    await archiveTask(root, "T-0001");
    await assert.rejects(() => archiveTask(root, "T-0001"), /already archived/);
  });

  it("round-trips back to tasks/", async () => {
    build([{ id: "T-0001", status: "done" }]);
    await archiveTask(root, "T-0001");
    const back = await unarchiveTask(root, "T-0001");
    assert.equal(back.to, "tasks/T-0001-fixture");
    const ws = loadWorkspace(root);
    assert.equal(ws.tasks.find((t) => t.task?.id === "T-0001")?.archived, false);
  });

  it("refuses to unarchive something that was never archived", async () => {
    build([{ id: "T-0001", status: "done" }]);
    await assert.rejects(() => unarchiveTask(root, "T-0001"), /not archived/);
  });
});
