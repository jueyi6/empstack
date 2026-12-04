import { test } from "node:test";
import assert from "node:assert/strict";
import { rowKey } from "./token-report.mjs";

test("a row is saved and compared under its name without the count", () => {
  assert.equal(rowKey("skill listing (6 LISTED)"), "skill listing");
  assert.equal(rowKey("agent descriptions (2)"), "agent descriptions");
  assert.equal(rowKey("session start: guard"), "session start: guard");
});
