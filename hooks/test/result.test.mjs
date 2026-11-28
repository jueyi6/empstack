import { test } from "node:test";
import assert from "node:assert/strict";
import { format, merge } from "../lib/result.mjs";

test("merge: the first deny wins", () => {
  assert.equal(merge([{ context: "a" }, { deny: "first" }, { deny: "second" }]).deny, "first");
});

test("merge: contexts join with a blank line, in handler order", () => {
  assert.equal(merge([{ context: "one" }, undefined, { context: "two" }]).context, "one\n\ntwo");
});

test("merge: one updatedInput, the first one given", () => {
  assert.deepEqual(merge([{ updatedInput: { model: "opus" } }, { updatedInput: { model: "sonnet" } }]).updatedInput, {
    model: "opus",
  });
});

test("merge: stdouts join", () => {
  assert.equal(merge([{ stdout: "a" }, { stdout: "b" }]).stdout, "a\nb");
});

test("merge: no results is an empty Result", () => {
  assert.deepEqual(merge([undefined, null, {}]), {});
});

test("format: an empty Result prints nothing for every event", () => {
  for (const e of ["SessionStart", "PreToolUse", "Stop", "PreCompact", "PostCompact", "Unknown"])
    assert.equal(format(e, {}), "", e);
});

test("format: PreToolUse deny is a permission decision and drops updatedInput", () => {
  const out = JSON.parse(format("PreToolUse", { deny: "no", updatedInput: { a: 1 } }));
  assert.deepEqual(out, {
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "no" },
  });
});

test("format: PreToolUse carries updatedInput without a permission decision", () => {
  const out = JSON.parse(format("PreToolUse", { updatedInput: { model: "opus" } }));
  assert.deepEqual(out, { hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { model: "opus" } } });
});

test("format: context becomes additionalContext", () => {
  for (const e of ["SessionStart", "UserPromptSubmit", "PostToolUse", "PostToolUseFailure", "Stop", "SubagentStart", "SubagentStop"]) {
    assert.deepEqual(JSON.parse(format(e, { context: "c" })), { hookSpecificOutput: { hookEventName: e, additionalContext: "c" } });
  }
});

test("format: PreCompact prints plain stdout", () => {
  assert.equal(format("PreCompact", { stdout: "Keep the goal.", context: "ignored" }), "Keep the goal.");
});

test("format: fields an event cannot carry are dropped", () => {
  assert.equal(format("Stop", { deny: "x", updatedInput: { a: 1 }, stdout: "s" }), "");
  assert.equal(format("PostCompact", { context: "c" }), "");
});
