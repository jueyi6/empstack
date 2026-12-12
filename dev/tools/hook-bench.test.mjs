import { test } from "node:test";
import assert from "node:assert/strict";
import { added, caseList, eventTotals, percentile, regressed, stats } from "./hook-bench.mjs";

test("median and p90 are nearest-rank", () => {
  const ms = [5, 1, 4, 2, 3, 10, 9, 8, 7, 6];
  assert.deepEqual(stats(ms), { median: 5, p90: 9 });
  assert.equal(percentile([7], 90), 7);
});

test("a median is slower only past both 10% and 5 ms", () => {
  assert.equal(regressed(100, 111), true);
  assert.equal(regressed(100, 109), false);
  assert.equal(regressed(20, 24.9), false);
  assert.equal(regressed(20, 25.1), true);
  assert.equal(regressed(100, 50), false);
  assert.equal(regressed(undefined, 50), false);
});

test("added lists only the status lines the run brought", () => {
  assert.deepEqual(added(["!! docs/"], ["!! docs/", "?? te/scripts/__pycache__/x.pyc"]), ["?? te/scripts/__pycache__/x.pyc"]);
});

test("cases join both trees' hooks, Stop's te-hook at each queue size, then the module checks", () => {
  const now = [{ event: "Stop", label: "guard" }, { event: "Stop", label: "te-hook" }];
  const base = [{ event: "PreToolUse", label: "guard" }, { event: "Stop", label: "guard" }];
  assert.deepEqual(caseList(now, base).map((c) => c.id), [
    "Stop guard", "Stop te-hook +0 queued", "Stop te-hook +50 queued", "Stop te-hook +250 queued",
    "PreToolUse guard", "PreToolUse module", "PostToolUse module", "PostToolUseFailure module", "UserPromptSubmit module", "SubagentStop module",
    "PreCompact module", "PostCompact module",
  ]);
});

test("an event's total sums its cases, the bare Stop standing for the queued ones", () => {
  const byId = {
    "Stop guard": { median: 100 },
    "Stop te-hook +0 queued": { median: 300 },
    "Stop te-hook +250 queued": { median: 2000 },
    "PreToolUse guard": { median: 120 },
    "PreToolUse module": undefined,
  };
  assert.deepEqual(eventTotals(byId), { Stop: 400, PreToolUse: 120 });
});
