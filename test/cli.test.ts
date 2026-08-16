import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { after, describe, it } from "node:test";

const repositoryRoot = path.resolve(import.meta.dirname, "..");
const cli = path.join(repositoryRoot, "src", "cli.ts");
const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agentdesk-cli-"));

after(() => fs.rmSync(workspaceRoot, { recursive: true, force: true }));

function run(...args: string[]): string {
  const result = spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
    cwd: repositoryRoot,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
  return result.stdout;
}

describe("headless CLI", () => {
  it("supports the standalone workflow without exposing Studio", () => {
    const help = run("help");
    assert.match(help, /agentdesk init/);
    assert.match(help, /agentdesk new/);
    assert.match(help, /agentdesk validate/);
    assert.match(help, /agentdesk fmt/);
    assert.match(help, /agentdesk handoff/);
    assert.doesNotMatch(help, /agentdesk serve/);

    run("init", "--root", workspaceRoot, "--name", "CLI fixture", "--owner", "tester");
    assert.ok(fs.existsSync(path.join(workspaceRoot, ".agentdesk", "config.json")));
    assert.ok(fs.existsSync(path.join(workspaceRoot, "templates", "task", "task.json")));

    const created = run(
      "new",
      "First task",
      "--level",
      "epic",
      "--root",
      workspaceRoot,
    );
    assert.match(created, /Created T-0001/);
    assert.match(run("validate", "--root", workspaceRoot), /OK/);
    assert.match(run("fmt", "--check", "--root", workspaceRoot), /canonical/);
    assert.match(run("handoff", "T-0001", "--root", workspaceRoot), /T-0001/);
  });
});