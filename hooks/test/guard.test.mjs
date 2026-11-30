import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { events, runGuard } from "./run.mjs";

const sessionStartBefore = readFileSync(new URL("fixtures/session-start.expected", import.meta.url), "utf8");
const noteBefore = JSON.parse(sessionStartBefore).hookSpecificOutput.additionalContext;

function sessionStartWith(board) {
  const file = join(mkdtempSync(join(tmpdir(), "empstack-entry-")), "switches.md");
  writeFileSync(file, board);
  return runGuard({ ...events.SessionStart, source: "startup" }, { EMPSTACK_SWITCHES_FILE: file }).stdout;
}
const noteWith = (board) => JSON.parse(sessionStartWith(board)).hookSpecificOutput.additionalContext;

test("SessionStart names the delegation switches only when they are off their defaults", () => {
  assert.equal(sessionStartWith("mode: balanced\napproval: off\nnested subagents: on\nside fixes: goal\nbug-fix: opus high\n"), sessionStartBefore);
  assert.equal(noteWith("mode: focused\n"), `${noteBefore} empstack switches: mode focused.`);
  assert.equal(noteWith("side fixes: all\n"), `${noteBefore} empstack switches: side fixes all.`);
  assert.equal(
    noteWith("approval: on\n"),
    `${noteBefore} empstack switches: approval on, so show the delegation plan and wait for the person's yes before the first subagent.`,
  );
  assert.equal(
    noteWith("mode: solo\nside fixes: all\napproval: on\n"),
    `${noteBefore} empstack switches: mode solo, side fixes all, approval on, so show the delegation plan and wait for the person's yes before the first subagent.`,
  );
});

const hooksJson = JSON.parse(readFileSync(new URL("../hooks.json", import.meta.url), "utf8"));

for (const source of ["startup", "resume", "clear"]) {
  test(`SessionStart(${source}) prints the old entry output byte for byte`, () => {
    const r = runGuard({ ...events.SessionStart, source });
    assert.equal(r.code, 0);
    assert.equal(r.stdout, sessionStartBefore);
  });
}

for (const event of Object.keys(events).filter((e) => !["SessionStart", "PreCompact", "PostCompact", "SubagentStart"].includes(e))) {
  test(`${event} prints nothing`, () => {
    const r = runGuard(events[event]);
    assert.equal(r.code, 0);
    assert.equal(r.stdout, "");
  });
}

for (const [label, stdin] of [
  ["empty stdin", ""],
  ["truncated JSON", '{"hook_event_name":"SessionStart"'],
  ["JSON null", "null"],
  ["JSON array", "[]"],
  ["unknown event", { hook_event_name: "NoSuchEvent" }],
  ["no event name", { session_id: "x" }],
]) {
  test(`${label} exits 0 with no output`, () => {
    const r = runGuard(stdin);
    assert.equal(r.code, 0);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, "");
  });
}

const debugLab = (debug) => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-debug-"));
  mkdirSync(join(dir, "sessions", events.PreToolUse.session_id, "facts", "fail"), { recursive: true });
  return { log: join(dir, "hook-errors.log"), env: { EMPSTACK_STATE_DIR: dir, EMPSTACK_DEBUG: debug } };
};
// A number for cwd makes the repeat handler's path.resolve throw, in a session
// with a failure on record.
const failures = ['{"hook_event_name":"SessionStart"', { ...events.PreToolUse, cwd: 5, tool_input: { file_path: "a" } }];

test("EMPSTACK_DEBUG=1 appends each swallowed failure to hook-errors.log and still prints nothing", () => {
  const { log, env } = debugLab("1");
  for (const stdin of failures) {
    const r = runGuard(stdin, env);
    assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
  }
  const text = readFileSync(log, "utf8");
  assert.match(text, / guard\nSyntaxError/);
  assert.match(text, / PreToolUse repeat\nTypeError/);
});

test("without EMPSTACK_DEBUG=1 a failure writes no log", () => {
  const { log, env } = debugLab("");
  for (const stdin of failures) runGuard(stdin, env);
  assert.equal(existsSync(log), false);
});

const GUARD = 'node "${CLAUDE_PLUGIN_ROOT}/hooks/guard.mjs"';
const TE = '"${CLAUDE_PLUGIN_ROOT}/te/scripts/te-hook" --host claude';
const TE_EVENTS = ["PostToolUse", "PostToolUseFailure", "SessionEnd", "SessionStart", "Stop", "UserPromptSubmit"];
const commandsOf = (event) => (hooksJson.hooks[event] ?? []).flatMap((g) => g.hooks);

test("hooks.json sends every fixture event to guard.mjs with a short timeout, and TokenEconomizer's events to te-hook", () => {
  const events_ = Object.keys(hooksJson.hooks);
  assert.deepEqual(events_.filter((e) => commandsOf(e).some((h) => h.command === GUARD)).sort(), Object.keys(events).sort());
  assert.deepEqual(events_.filter((e) => commandsOf(e).some((h) => h.command === TE)).sort(), TE_EVENTS);
  for (const event of events_)
    for (const h of commandsOf(event)) {
      assert.ok([GUARD, TE].includes(h.command), event);
      if (h.command === GUARD) assert.ok(h.timeout > 0 && h.timeout <= 10, event);
    }
  assert.equal(hooksJson.hooks.SessionStart[0].matcher, "startup|resume|clear|compact|fork");
});
