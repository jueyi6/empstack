import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ENOUGH, summarize, verdicts } from "./cue-report.mjs";

const tool = fileURLToPath(new URL("cue-report.mjs", import.meta.url));
const shown = (n, cue, r, more = {}) => ({ k: "shown", n, cue, tokens: 100, who: "main", r, ...more });
const calls = (r, more = {}) => ({ k: "calls", who: "main", r, ...more });
const only = (rows, cue) => summarize([rows]).find((c) => c.cue === cue);

test("a text is resent with each later model call of its agent, until a compaction", () => {
  assert.equal(only([shown(0, "meter", 2), calls(7)], "meter").resent, 500);
  assert.equal(only([shown(0, "meter", 2), calls(5, { compacted: true }), calls(9)], "meter").resent, 300);
  assert.equal(only([shown(0, "meter", 2), calls(50, { who: "a1" }), calls(3)], "meter").resent, 100);
});

test("a text shown right after a compaction is resent from there on", () => {
  assert.equal(only([calls(5, { compacted: true }), shown(0, "compact-reload", 5), calls(9)], "compact-reload").resent, 400);
});

test("a tool's description is sent through compactions", () => {
  assert.equal(only([shown(0, "context-tool", 0), calls(5, { compacted: true }), calls(9)], "context-tool").resent, 900);
});

test("a cue followed under 5% of enough showings looks unused; one no act can show is not judged", () => {
  const many = (cue, from) => Array.from({ length: ENOUGH }, (_, i) => shown(from + i, cue, 0));
  const rows = [...many("session-note", 0), ...many("compact-trust", 100), ...many("meter", 200), { k: "used", n: 200, cue: "meter" }, shown(300, "pick-model", 0), calls(1)];
  const { unused, few, unjudged } = verdicts(summarize([rows]));
  assert.deepEqual([unused, few, unjudged].map((list) => list.map(({ cue }) => cue)), [["session-note"], ["pick-model"], ["compact-trust"]]);
});

test("the command prints one row per cue and names the unused ones", () => {
  const state = mkdtempSync(join(tmpdir(), "empstack-cues-"));
  mkdirSync(join(state, "ledger"));
  const rows = [{ k: "session", entry: "cli", cwd: "/work" }, ...Array.from({ length: ENOUGH }, (_, n) => shown(n, "session-note", 0)), calls(2)];
  writeFileSync(join(state, "ledger", "S1.jsonl"), rows.map((row) => JSON.stringify(row)).join("\n"));
  const run = (...args) => spawnSync(process.execPath, [tool, "--state", state, ...args], { encoding: "utf8" });
  const { stdout, status } = run();
  assert.equal(status, 0);
  assert.match(stdout, /^session-note\s+20\s+1\s+0 \(0%\)\s+2,000\s+4,000/m);
  assert.match(stdout, /Looks unused.*\n- session-note: 0 of 20/);
  assert.match(run("--exclude", "work").stdout, /^0 sessions/);
});

test("the summary shape goes out once, with the compaction's own request", () => {
  assert.equal(only([shown(0, "summary-shape", 2), calls(9)], "summary-shape").resent, 0);
});

test("a showing a forked session copied counts once", () => {
  const rows = [shown(0, "meter", 0, { at: 5 }), calls(1)];
  assert.equal(summarize([rows, rows])[0].shown, 1);
  assert.equal(summarize([[shown(0, "meter", 0), calls(1)], [shown(0, "meter", 0), calls(1)]])[0].shown, 2);
});

test("a Claude Code folder with no transcripts is an empty report", () => {
  const env = { ...process.env, CLAUDE_CONFIG_DIR: mkdtempSync(join(tmpdir(), "empstack-cues-")) };
  const { status, stdout } = spawnSync(process.execPath, [tool, "--transcripts", "1"], { encoding: "utf8", env });
  assert.equal(status, 0);
  assert.match(stdout, /^0 sessions/);
});
