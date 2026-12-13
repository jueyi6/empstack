import assert from "node:assert/strict";
import { test } from "node:test";
import { moduleOf } from "../run.ts";

test("a spec's module is its file name without .tla, whatever the case of the extension", () => {
  assert.equal(moduleOf("/specs/Spec.tla"), "Spec");
  assert.equal(moduleOf("/specs/Spec.TLA"), "Spec");
  assert.equal(moduleOf("Two.Phase.Tla"), "Two.Phase");
});
