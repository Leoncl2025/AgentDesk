import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildHandoffPrompt } from "../src/handoff.js";
import { makeWorkspace } from "./fixtures.js";

/**
 * skill.md inheritance.
 *
 * Inheritance is the behavioral difference that justifies this document. Domain
 * knowledge can live on an epic and reach every child instead of being copied
 * into each task and drifting.
 */

const CHAIN = [
  { id: "T-0001", level: "epic", skill: "Root: never touch the generated cluster DLLs." },
  { id: "T-0002", level: "feature", parent: "T-0001", skill: "Feature: schemas are zod-first." },
  { id: "T-0003", level: "task", parent: "T-0002", skill: "Task: the indexer must stay iterative." },
];

describe("handoff — skill inheritance", () => {
  it("includes the whole ancestor chain, nearest last", () => {
    const prompt = buildHandoffPrompt(makeWorkspace(CHAIN), "T-0003");
    const root = prompt.indexOf("never touch the generated");
    const feature = prompt.indexOf("schemas are zod-first");
    const own = prompt.indexOf("must stay iterative");

    assert.ok(root > -1 && feature > -1 && own > -1, "a skill went missing");
    // Order broad to specific so later guidance can refine earlier guidance.
    assert.ok(root < feature && feature < own, "skills are in the wrong order");
  });

  it("puts skills ahead of the reading list, since they change how you read it", () => {
    const prompt = buildHandoffPrompt(makeWorkspace(CHAIN), "T-0003");
    assert.ok(
      prompt.indexOf("How work is done here") < prompt.indexOf("Then read this task in order"),
    );
  });

  it("skips ancestors when contextScope is self", () => {
    const ws = makeWorkspace(CHAIN);
    ws.tasks[2]!.task.copilot = { ...ws.tasks[2]!.task.copilot!, contextScope: "self" };
    const prompt = buildHandoffPrompt(ws, "T-0003");
    assert.ok(!prompt.includes("never touch the generated"));
    assert.ok(prompt.includes("must stay iterative"));
  });

  it("says nothing at all when no one in the chain has a skill", () => {
    const prompt = buildHandoffPrompt(
      makeWorkspace([
        { id: "T-0001", level: "epic" },
        { id: "T-0002", level: "feature", parent: "T-0001" },
      ]),
      "T-0002",
    );
    assert.ok(!prompt.includes("How work is done here"));
  });

  it("still inherits when the task itself has no skill", () => {
    const prompt = buildHandoffPrompt(
      makeWorkspace([
        { id: "T-0001", level: "epic", skill: "Root guidance." },
        { id: "T-0002", level: "feature", parent: "T-0001" },
      ]),
      "T-0002",
    );
    assert.ok(prompt.includes("Root guidance."));
  });
});
