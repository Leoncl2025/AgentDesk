import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildGraph } from "../src/graph.js";
import { codes, makeWorkspace } from "./fixtures.js";

/**
 * Graph engine. NFR-10 requires every cycle, orphan, and level inversion to
 * avoid crashes and infinite traversal. Each malformed input therefore asserts
 * both survival and the correct issue.
 */

describe("buildGraph — hierarchy", () => {
  it("derives children, ancestors and depth from the one-way parent edge", () => {
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001", level: "epic" },
        { id: "T-0002", level: "feature", parent: "T-0001" },
        { id: "T-0003", level: "task", parent: "T-0002" },
      ]),
    );

    assert.deepEqual(g.relations.get("T-0001")!.children, ["T-0002"]);
    assert.deepEqual(g.relations.get("T-0003")!.ancestors, ["T-0001", "T-0002"]);
    assert.equal(g.relations.get("T-0003")!.depth, 2);
    assert.equal(g.relations.get("T-0001")!.descendantCount, 2);
    assert.deepEqual(g.roots, ["T-0001"]);
  });

  it("survives a parent cycle instead of recursing forever", () => {
    // A -> B -> C -> A. A recursive implementation would overflow; report and break it.
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001", level: "epic", parent: "T-0003" },
        { id: "T-0002", level: "feature", parent: "T-0001" },
        { id: "T-0003", level: "story", parent: "T-0002" },
      ]),
    );

    assert.ok(codes(g.issues).includes("CYCLE_HIERARCHY"));
    assert.ok(g.cycles.length > 0);
    // Every task must retain relations after the cycle is broken.
    for (const id of ["T-0001", "T-0002", "T-0003"]) {
      assert.ok(g.relations.has(id), `${id} lost its relations`);
    }
  });

  it("flags a task that is its own parent", () => {
    // superRefine rejects self-cycles in task.json, but the indexer must survive constructed data.
    const ws = makeWorkspace([{ id: "T-0001", level: "epic" }]);
    ws.tasks[0]!.task.relations.parent = "T-0001";
    const g = buildGraph(ws);
    assert.ok(codes(g.issues).includes("SELF_REFERENCE"));
  });

  it("flags a parent that does not exist", () => {
    const g = buildGraph(
      makeWorkspace([{ id: "T-0002", level: "feature", parent: "T-0099" }]),
    );
    assert.ok(codes(g.issues).includes("ORPHAN_PARENT"));
    // An orphan remains a root so consumers do not lose it.
    assert.deepEqual(g.roots, ["T-0002"]);
  });

  it("flags level inversion", () => {
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001", level: "task" },
        { id: "T-0002", level: "epic", parent: "T-0001" },
      ]),
    );
    assert.ok(codes(g.issues).includes("LEVEL_INVERSION"));
  });

  it("only complains about skipped ranks when strictLevelStep is on", () => {
    const specs = [
      { id: "T-0001", level: "epic" },
      { id: "T-0002", level: "task", parent: "T-0001" },
    ];
    assert.ok(!codes(buildGraph(makeWorkspace(specs)).issues).includes("LEVEL_INVERSION"));

    const strict = buildGraph(
      makeWorkspace(specs, { hierarchy: { strictLevelStep: true } }),
    );
    assert.ok(codes(strict.issues).includes("LEVEL_INVERSION"));
  });
});

describe("buildGraph — dependencies", () => {
  it("derives blocks and blockedBy from the one-way dependsOn edge", () => {
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001" },
        { id: "T-0002", dependsOn: [{ id: "T-0001" }] },
      ]),
    );

    assert.deepEqual(g.relations.get("T-0001")!.blocks, ["T-0002"]);
    assert.deepEqual(g.relations.get("T-0002")!.blockedBy, ["T-0001"]);
    assert.equal(g.relations.get("T-0002")!.readyToStart, false);
    assert.equal(g.relations.get("T-0001")!.readyToStart, true);
  });

  it("stops blocking once the predecessor reaches a terminal status", () => {
    for (const status of ["done", "dropped"]) {
      const g = buildGraph(
        makeWorkspace([
          { id: "T-0001", status },
          { id: "T-0002", dependsOn: [{ id: "T-0001" }] },
        ]),
      );
      assert.deepEqual(
        g.relations.get("T-0002")!.blockedBy,
        [],
        `${status} should not block`,
      );
    }
  });

  it("treats soft dependencies as advisory only", () => {
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001" },
        { id: "T-0002", dependsOn: [{ id: "T-0001", hard: false }] },
      ]),
    );
    assert.deepEqual(g.relations.get("T-0002")!.blockedBy, []);
    assert.equal(g.relations.get("T-0002")!.readyToStart, true);
  });

  it("survives a dependency cycle", () => {
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001", dependsOn: [{ id: "T-0002" }] },
        { id: "T-0002", dependsOn: [{ id: "T-0001" }] },
      ]),
    );
    assert.ok(codes(g.issues).includes("CYCLE_DEPENDENCY"));
    // Cycle members cannot enter topological order, which proves a cycle exists.
    assert.equal(g.topoOrder.length, 0);
  });

  it("flags a dependency on a task that does not exist", () => {
    const g = buildGraph(makeWorkspace([{ id: "T-0001", dependsOn: [{ id: "T-0099" }] }]));
    assert.ok(codes(g.issues).includes("DANGLING_DEP"));
  });

  it("warns when in-progress work is actually blocked", () => {
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001" },
        { id: "T-0002", status: "in-progress", dependsOn: [{ id: "T-0001" }] },
      ]),
    );
    assert.ok(codes(g.issues).includes("DEP_VIOLATION"));
  });
});

describe("buildGraph — progress roll-up", () => {
  it("uses the checklist directly for a leaf", () => {
    const g = buildGraph(makeWorkspace([{ id: "T-0001", checked: 3, total: 4 }]));
    assert.equal(g.percent.get("T-0001"), 75);
    assert.deepEqual(g.checklist.get("T-0001"), { passed: 3, total: 4 });
  });

  it("weights children by size rather than counting them equally", () => {
    // S=2 at 100%, L=5 at 0% -> (2*100 + 5*0) / 7 = 29%, not a simple 50% mean.
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001", level: "epic" },
        { id: "T-0002", level: "feature", parent: "T-0001", size: "S", checked: 2, total: 2 },
        { id: "T-0003", level: "feature", parent: "T-0001", size: "L", checked: 0, total: 4 },
      ]),
    );
    assert.equal(g.percent.get("T-0001"), 29);
  });

  it("prefers estimateHours over size when both are present", () => {
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001", level: "epic" },
        {
          id: "T-0002",
          level: "feature",
          parent: "T-0001",
          size: "XS",
          estimateHours: 9,
          checked: 1,
          total: 1,
        },
        { id: "T-0003", level: "feature", parent: "T-0001", estimateHours: 1, total: 1 },
      ]),
    );
    // 9*100 + 1*0 = 900 / 10 = 90. Using size XS (=1) would produce 50.
    assert.equal(g.percent.get("T-0001"), 90);
  });

  it("does not let a parent's own checklist count when it has none", () => {
    // rollupIncludeSelf defaults true, but an empty parent checklist must not add a synthetic 0%.
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001", level: "epic", total: 0 },
        { id: "T-0002", level: "feature", parent: "T-0001", checked: 2, total: 2 },
      ]),
    );
    assert.equal(g.percent.get("T-0001"), 100);
  });

  it("honours manual progress and flags a large divergence", () => {
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001", level: "epic", progressMode: "manual", manualPercent: 90 },
        { id: "T-0002", level: "feature", parent: "T-0001", checked: 0, total: 4 },
      ]),
    );
    assert.equal(g.percent.get("T-0001"), 90);
    assert.equal(g.relations.get("T-0001")!.rollupPercent, 0);
    assert.ok(codes(g.issues).includes("ROLLUP_MISMATCH"));
  });

  it("flags a parent marked done while children are still open", () => {
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001", level: "epic", status: "done" },
        { id: "T-0002", level: "feature", parent: "T-0001", status: "in-progress" },
      ]),
    );
    assert.ok(codes(g.issues).includes("PARENT_DONE_EARLY"));
  });
});

describe("buildGraph — scheduling", () => {
  it("picks the longest weighted chain as the critical path", () => {
    //  T-0001(1) -> T-0002(8)      total 9
    //  T-0003(1) -> T-0004(2)      total 3
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001", size: "XS" },
        { id: "T-0002", size: "XL", dependsOn: [{ id: "T-0001" }] },
        { id: "T-0003", size: "XS" },
        { id: "T-0004", size: "S", dependsOn: [{ id: "T-0003" }] },
      ]),
    );
    assert.deepEqual(g.criticalPath, ["T-0001", "T-0002"]);
    assert.equal(g.relations.get("T-0002")!.onCriticalPath, true);
    assert.equal(g.relations.get("T-0004")!.onCriticalPath, false);
  });

  it("reports no critical path when nothing depends on anything", () => {
    const g = buildGraph(makeWorkspace([{ id: "T-0001", size: "XL" }, { id: "T-0002" }]));
    assert.deepEqual(g.criticalPath, []);
  });

  it("computes earliestStart for finish-to-start with lag", () => {
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001", due: "2026-03-10" },
        { id: "T-0002", dependsOn: [{ id: "T-0001", lag: 2 }] },
      ]),
    );
    // FS: predecessor due + lag + 1 day
    assert.equal(g.relations.get("T-0002")!.earliestStart, "2026-03-13");
  });

  it("computes earliestStart for start-to-start", () => {
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001", started: "2026-03-10" },
        {
          id: "T-0002",
          dependsOn: [{ id: "T-0001", type: "start-to-start", lag: 1 }],
        },
      ]),
    );
    assert.equal(g.relations.get("T-0002")!.earliestStart, "2026-03-11");
  });

  it("rolls the due date up from the deepest descendant", () => {
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001", level: "epic", due: "2026-03-01" },
        { id: "T-0002", level: "feature", parent: "T-0001", due: "2026-03-20" },
        { id: "T-0003", level: "task", parent: "T-0002", due: "2026-04-05" },
      ]),
    );
    assert.equal(g.relations.get("T-0001")!.rolledDue, "2026-04-05");
  });
});

describe("buildGraph — broken tasks", () => {
  it("keeps broken tasks out of the graph without dropping the healthy ones", () => {
    const g = buildGraph(
      makeWorkspace([
        { id: "T-0001", level: "epic" },
        { id: "T-0002", level: "feature", parent: "T-0001", broken: true },
        { id: "T-0003", level: "feature", parent: "T-0001" },
      ]),
    );
    assert.ok(!g.relations.has("T-0002"));
    assert.deepEqual(g.relations.get("T-0001")!.children, ["T-0003"]);
  });
});
