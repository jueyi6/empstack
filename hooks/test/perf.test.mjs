import { test } from "node:test";
import assert from "node:assert/strict";
import { events, runGuard } from "./run.mjs";

const RUNS = 20;
const MEDIAN_MS = 80;
const MAX_MS = 150;

// Opt-in: timing is only meaningful with the machine to itself, not beside
// the other test files that node --test runs at the same time.
const skip = process.env.MPSTACK_PERF === "1" ? false : "set MPSTACK_PERF=1 to measure";

test(`guard.mjs on PreToolUse: ${RUNS} runs, median <= ${MEDIAN_MS} ms, max <= ${MAX_MS} ms`, { skip }, (t) => {
  runGuard(events.PreToolUse); // warm the disk cache; not counted
  const ms = [];
  for (let i = 0; i < RUNS; i++) {
    const start = process.hrtime.bigint();
    const r = runGuard(events.PreToolUse);
    ms.push(Number(process.hrtime.bigint() - start) / 1e6);
    assert.equal(r.code, 0);
  }
  ms.sort((a, b) => a - b);
  const median = (ms[RUNS / 2 - 1] + ms[RUNS / 2]) / 2;
  const max = ms[RUNS - 1];
  t.diagnostic(`median ${median.toFixed(1)} ms, max ${max.toFixed(1)} ms`);
  assert.ok(median <= MEDIAN_MS, `median ${median.toFixed(1)} ms`);
  assert.ok(max <= MAX_MS, `max ${max.toFixed(1)} ms`);
});
