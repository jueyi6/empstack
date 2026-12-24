import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { added, caseList, eventTotals, fixture, percentile, regressed, session, stats } from "./hook-bench.mjs";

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

test("cases join both trees' hooks, then the module checks", () => {
  const now = [{ event: "Stop", label: "guard" }, { event: "Stop", label: "te-hook" }];
  const base = [{ event: "PreToolUse", label: "guard" }, { event: "Stop", label: "guard" }];
  assert.deepEqual(caseList(now, base).map((c) => c.id), [
    "Stop guard", "Stop te-hook",
    "PreToolUse guard", "SessionStart module", "SessionEnd module", "PreToolUse module", "PostToolUse module", "PostToolUseFailure module", "UserPromptSubmit module", "Stop module", "SubagentStop module",
    "PreCompact module", "PostCompact module",
  ]);
});

test("an event's total sums its cases", () => {
  const byId = {
    "Stop guard": { median: 100 },
    "Stop te-hook": { median: 300 },
    "PreToolUse guard": { median: 120 },
    "PreToolUse module": undefined,
  };
  assert.deepEqual(eventTotals(byId), { Stop: 400, PreToolUse: 120 });
});

test("a turn end is timed over a transcript as long as a real session's", () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-hook-bench-test-"));
  try {
    const at = session(dir);
    const size = (path) => statSync(path, { throwIfNoEntry: false })?.size ?? 0;
    const stop = fixture("Stop", at);
    const subagentStop = fixture("SubagentStop", at);
    assert.ok(size(stop.transcript_path) > 2 ** 20, `${stop.transcript_path} holds ${size(stop.transcript_path)} bytes`);
    assert.ok(size(subagentStop.agent_transcript_path) > 2 ** 20);
    assert.ok(size(join(stop.cwd, "lib.mjs")) > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bench-reach prints the spread beside each median", () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("bench-reach.mjs", import.meta.url)), "--base", "HEAD", "--files", "10", "--mb", "1", "--runs", "2"], { encoding: "utf8" });
  assert.match(r.stdout, /^unvisitedUses +HEAD: median \d+ ms, p90 \d+ ms +this tree: median \d+ ms, p90 \d+ ms$/m, r.stderr);
  assert.match(r.stdout, /^Stop hook +HEAD: median \d+ ms, p90 \d+ ms +this tree: median \d+ ms, p90 \d+ ms$/m);
});
