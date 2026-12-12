import { test } from "node:test";
import assert from "node:assert/strict";
import { merge } from "../../../plugin/hooks/lib/result.mjs";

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

test("merge: no results is an empty Result", () => {
  assert.deepEqual(merge([undefined, null, {}]), {});
});

test("merge: notices join by line", () => {
  assert.deepEqual(merge([{ notice: "one" }, { notice: "two" }]), { notice: "one\ntwo" });
});
