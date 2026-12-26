import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import "../tests/temp.mjs";
import { ENOUGH, SESSIONS, summarize, verdicts } from "./cue-report.mjs";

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
  const { unused, few, unjudged } = verdicts(summarize(Array(SESSIONS).fill(rows)));
  assert.deepEqual([unused, few, unjudged].map((list) => list.map(({ cue }) => cue)), [["session-note"], ["pick-model"], ["compact-trust"]]);
});

test("showings from one session are no ground to call a cue unused", () => {
  const rows = Array.from({ length: 2 * ENOUGH }, (_, i) => shown(i, "session-note", 0));
  const { unused, few } = verdicts(summarize([rows]));
  assert.deepEqual([unused, few].map((list) => list.map(({ cue }) => cue)), [[], ["session-note"]]);
});

test("--entry takes one kind of session, and the window cuts by a showing's own date", () => {
  const state = mkdtempSync(join(tmpdir(), "empstack-cues-"));
  mkdirSync(join(state, "ledger"));
  const day = 24 * 60 * 60 * 1000;
  const write = (name, entry, ...rows) => writeFileSync(join(state, "ledger", `${name}.jsonl`), [{ k: "session", entry, cwd: "/work" }, ...rows].map((row) => JSON.stringify(row)).join("\n"));
  write("S1", "cli", ...Array.from({ length: 30 }, (_, n) => shown(n, "meter", 0, { at: Date.now() - 60 * day - n })), shown(30, "meter", 0, { at: Date.now() - day }), { k: "used", n: 30, cue: "meter" });
  write("S2", "sdk-cli", shown(0, "meter", 0, { at: Date.now() - 2 * day }));
  const run = (...args) => spawnSync(process.execPath, [tool, "--state", state, ...args], { encoding: "utf8" }).stdout;
  assert.match(run("--entry", "cli", "--days", "14"), /^1 session.*\(cli 1\), --days 14 --entry cli;[^]*^meter\s+1\s+1\s+1 \(100%\)/m);
  assert.match(run("--days", "14"), /^2 sessions.*\(cli 1, sdk-cli 1\)[^]*^meter\s+2\s+2\s+1 \(50%\)/m);
});

test("the command prints one row per cue and names the unused ones", () => {
  const state = mkdtempSync(join(tmpdir(), "empstack-cues-"));
  mkdirSync(join(state, "ledger"));
  const rows = [{ k: "session", entry: "cli", cwd: "/work" }, ...Array.from({ length: ENOUGH }, (_, n) => shown(n, "session-note", 0)), calls(2)];
  for (let i = 0; i < SESSIONS; i++) writeFileSync(join(state, "ledger", `S${i}.jsonl`), rows.map((row) => JSON.stringify(row)).join("\n"));
  const run = (...args) => spawnSync(process.execPath, [tool, "--state", state, ...args], { encoding: "utf8" });
  const { stdout, status } = run();
  assert.equal(status, 0);
  assert.match(stdout, /^session-note\s+100\s+5\s+0 \(0%\)\s+10,000\s+20,000/m);
  assert.match(stdout, /Looks unused.*\n- session-note: 0 of 100/);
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
