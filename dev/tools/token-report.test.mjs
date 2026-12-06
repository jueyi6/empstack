import { test } from "node:test";
import assert from "node:assert/strict";
import { landed, rowKey } from "./token-report.mjs";

test("a row is saved and compared under its name without the count", () => {
  assert.equal(rowKey("skill listing (6 LISTED)"), "skill listing");
  assert.equal(rowKey("agent descriptions (2)"), "agent descriptions");
  assert.equal(rowKey("session start: guard"), "session start: guard");
});

test("an upstream file's row names where its ledger block landed and sums those files' change", () => {
  const ours = new Map([["skills/a/SKILL.md", 12], ["skills/b/SKILL.md", -5]]);
  assert.deepEqual(landed({ decision: "apply", destinations: ["skills/a/SKILL.md", "skills/b/SKILL.md", "te/x.py"] }, ours), { where: "skills/a/SKILL.md, skills/b/SKILL.md, te/x.py", d: 7 });
  assert.deepEqual(landed({ decision: "do not take", reason: "pstack wins", destinations: [] }, ours), { where: "not taken: pstack wins", d: null });
  assert.deepEqual(landed(undefined, ours), { where: "no ledger block", d: null });
});
