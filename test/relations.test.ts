import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { checkRelationChange } from "../src/relations.js";
import { codes, makeConfig, makeLoaded } from "./fixtures.js";
import type { LoadedSpec } from "./fixtures.js";

/**
 * Preflight validation for relationship changes.
 *
 * This is the enforcement point between a requested relationship edit and a
 * cycle entering the workspace. Test both rejection and valid edits.
 */

let root = "";

/** Write fixtures as a real workspace because preflight reloads from disk. */
function writeWorkspace(specs: LoadedSpec[]): void {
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
    fs.writeFileSync(
      path.join(dir, "task.json"),
      `${JSON.stringify(loaded.task, null, 2)}\n`,
    );
  }
}

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "agentdesk-rel-"));
});

after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const TREE: LoadedSpec[] = [
  { id: "T-0001", level: "epic" },
  { id: "T-0002", level: "feature", parent: "T-0001" },
  { id: "T-0003", level: "feature", parent: "T-0001" },
  { id: "T-0004", level: "task", parent: "T-0002" },
];

describe("checkRelationChange — re-parenting", () => {
  it("allows moving a task under a different valid parent", () => {
    writeWorkspace(TREE);
    assert.deepEqual(checkRelationChange(root, "T-0004", { parent: "T-0003" }), []);
  });

  it("allows detaching a task to the root", () => {
    writeWorkspace(TREE);
    assert.deepEqual(checkRelationChange(root, "T-0002", { parent: null }), []);
  });

  it("refuses to make a task its own ancestor", () => {
    writeWorkspace(TREE);
    // T-0001 is T-0002's parent, so making T-0002 its parent creates a cycle.
    const issues = checkRelationChange(root, "T-0001", { parent: "T-0002" });
    assert.ok(codes(issues).includes("CYCLE_HIERARCHY"), codes(issues).join(","));
  });

  it("refuses to make a task its own parent", () => {
    writeWorkspace(TREE);
    const issues = checkRelationChange(root, "T-0002", { parent: "T-0002" });
    assert.ok(codes(issues).includes("SELF_REFERENCE"));
  });

  it("refuses a parent that does not exist", () => {
    writeWorkspace(TREE);
    const issues = checkRelationChange(root, "T-0004", { parent: "T-0099" });
    assert.ok(codes(issues).includes("ORPHAN_PARENT"));
  });

  it("refuses to put a task above its own level", () => {
    // Use an unrelated task to isolate level inversion. Parenting under a
    // descendant triggers cycle detection first and removes the edge.
    writeWorkspace([...TREE, { id: "T-0007", level: "task" }]);
    const issues = checkRelationChange(root, "T-0001", { parent: "T-0007" });
    assert.deepEqual(codes(issues), ["LEVEL_INVERSION"]);
  });

  it("reports the cycle, not the level, when both would apply", () => {
    writeWorkspace(TREE);
    // T-0004 descends from T-0001, so this is both a cycle and a level inversion.
    // Cycle handling removes the parent edge before level validation.
    const issues = checkRelationChange(root, "T-0001", { parent: "T-0004" });
    assert.deepEqual([...new Set(codes(issues))], ["CYCLE_HIERARCHY"]);
    // Report each cycle member so consumers can identify every affected task.
    assert.equal(issues.length, 3);
  });
});

describe("checkRelationChange — dependencies", () => {
  it("allows a plain forward dependency", () => {
    writeWorkspace(TREE);
    assert.deepEqual(
      checkRelationChange(root, "T-0004", {
        dependsOn: [{ id: "T-0003", type: "finish-to-start", hard: true, lag: 0 }],
      }),
      [],
    );
  });

  it("refuses a dependency cycle", () => {
    writeWorkspace([
      ...TREE,
      { id: "T-0005", level: "task", parent: "T-0002", dependsOn: [{ id: "T-0004" }] },
    ]);
    // T-0005 already depends on T-0004; the reverse dependency closes a cycle.
    const issues = checkRelationChange(root, "T-0004", {
      dependsOn: [{ id: "T-0005", type: "finish-to-start", hard: true, lag: 0 }],
    });
    assert.ok(codes(issues).includes("CYCLE_DEPENDENCY"), codes(issues).join(","));
  });

  it("refuses a dependency on a task that does not exist", () => {
    writeWorkspace(TREE);
    const issues = checkRelationChange(root, "T-0004", {
      dependsOn: [{ id: "T-0099", type: "finish-to-start", hard: true, lag: 0 }],
    });
    assert.ok(codes(issues).includes("DANGLING_DEP"));
  });

  it("allows removing a dependency", () => {
    writeWorkspace([
      ...TREE,
      { id: "T-0005", level: "task", parent: "T-0002", dependsOn: [{ id: "T-0004" }] },
    ]);
    assert.deepEqual(checkRelationChange(root, "T-0005", { dependsOn: [] }), []);
  });
});

describe("checkRelationChange — only blames the change", () => {
  it("does not block an unrelated edit because the workspace was already broken", () => {
    // T-0009 already has a missing parent; that must not block an unrelated edit.
    writeWorkspace([...TREE, { id: "T-0009", level: "task", parent: "T-0099" }]);
    assert.deepEqual(checkRelationChange(root, "T-0004", { parent: "T-0003" }), []);
  });

  it("still reports a new problem in a workspace that already had one", () => {
    writeWorkspace([...TREE, { id: "T-0009", level: "task", parent: "T-0099" }]);
    const issues = checkRelationChange(root, "T-0001", { parent: "T-0002" });
    assert.ok(codes(issues).includes("CYCLE_HIERARCHY"));
    // Report only the new issue, not the existing ORPHAN_PARENT.
    assert.ok(!codes(issues).includes("ORPHAN_PARENT"), codes(issues).join(","));
  });

  it("returns nothing for a no-op change", () => {
    writeWorkspace(TREE);
    assert.deepEqual(checkRelationChange(root, "T-0004", { parent: "T-0002" }), []);
  });
});
