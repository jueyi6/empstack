import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, events, lab, runGuard } from "./run.mjs";

const sessionStartBefore = readFileSync(new URL("fixtures/session-start.expected", import.meta.url), "utf8");
const noteBefore = JSON.parse(sessionStartBefore).hookSpecificOutput.additionalContext;

function sessionStartWith(board, model) {
  const file = join(mkdtempSync(join(tmpdir(), "empstack-entry-")), "switches.md");
  writeFileSync(file, board);
  return runGuard({ ...events.SessionStart, source: "startup", ...(model && { model }) }, { EMPSTACK_SWITCHES_FILE: file }).stdout;
}
const noteWith = (board, model) => JSON.parse(sessionStartWith(board, model)).hookSpecificOutput.additionalContext;
const NOTE = /^empstack is this user's engineering workflow\. For any non-trivial .*your first tool call is the Skill `empstack:empstack`\. Skip it only for .* When unsure, invoke it\.$/;
const APPROVAL = "subagent approval on, so show the delegation plan and spawn; the first spawn of each request asks the person in a dialog";

test("SessionStart sends one note at every workflow, and the entry skill says how closely each model follows it", () => {
  const off = "adaptive autocompact: off\n";
  assert.match(noteBefore, NOTE);
  assert.doesNotMatch(noteBefore, /Sonnet|lite|guided/);
  assert.equal(noteWith(off, "claude-opus-5-5"), noteBefore, "a model in the input changes nothing");
  for (const workflow of ["auto", "turbo"]) assert.equal(noteWith(`workflow: ${workflow}\n${off}`), noteBefore, workflow);
  for (const workflow of ["guided", "lite"]) assert.equal(noteWith(`workflow: ${workflow}\n${off}`), `${noteBefore} empstack switches: workflow ${workflow}.`);
});

test("SessionStart names a workflow or subagent approval only when the person set one; mode and autonomous scope are read where they apply", () => {
  const fixed = "adaptive autocompact: off\n";
  assert.equal(sessionStartWith(`mode: solo\nautonomous scope: nearby\napproval: off\nnested subagents: on\nbug-fix: opus high\n${fixed}`), sessionStartBefore);
  assert.equal(noteWith(`subagent approval: on\n${fixed}`), `${noteBefore} empstack switches: ${APPROVAL}.`);
  assert.equal(noteWith(`workflow: lite\nmode: solo\napproval: on\n${fixed}`), `${noteBefore} empstack switches: workflow lite, ${APPROVAL}.`);
});

// A skill the person types runs without the entry skill, whose Contract holds the unattended-run rule.
test("a typed /empstack:<skill> other than the entry is told where the unattended-run rule is; no other prompt is", () => {
  const { prompt } = lab();
  const told = prompt("/empstack:figure-it-out fix all five failing suites, don't stop", "p1");
  const path = /read and follow Unattended runs in `([^`]+)`/.exec(told ?? "")?.[1];
  assert.ok(path && existsSync(path) && /### Unattended runs/.test(readFileSync(path, "utf8")), told);
  assert.match(prompt("  /empstack:help which skill draws diagrams?", "p2"), /Unattended runs/);
  for (const [i, typed] of ["/empstack:empstack fix the bug", "/empstack-adaptive-autocompact 400k", "fix it, then run /empstack:figure-it-out", "don't stop until it's done"].entries())
    assert.doesNotMatch(prompt(typed, `q${i}`) ?? "", /Unattended/, typed);
});

// The adaptive-autocompact tool's description carries when to compact, so the note holds none of it.
test("SessionStart sends the same note with adaptive autocompact on or off", () => {
  for (const board of ["adaptive autocompact: off\n", "adaptive autocompact: on\n", "mode: balanced\n"]) assert.equal(sessionStartWith(board), sessionStartBefore, board);
  assert.equal(noteWith("workflow: lite\nadaptive autocompact: on\n"), `${noteBefore} empstack switches: workflow lite.`);
  assert.doesNotMatch(noteBefore, /compact/);
});

// The hooks module sets EMPSTACK_COMPACTING while an adaptive compaction waits for
// the turn to end; the summary keeps what is unfinished, so Stop sends nothing back.
test("Stop runs no handler while an adaptive compaction is queued; other events still run", () => {
  const plan = [call("TodoWrite", { todos: [{ content: "step 1", status: "in_progress", activeForm: "x" }] })];
  const ask = call("mcp__empstack__adaptive-autocompact", { compact: "keep the parser work", next: "design the budget CLI" });
  const compacting = lab(undefined, { EMPSTACK_COMPACTING: "1" });
  compacting.prompt("Now something else entirely.", "p1");
  assert.equal(compacting.stop([...plan, ask]), undefined);
  assert.ok(compacting.subStop([{ type: "user", message: { role: "user", content: "Go." } }], { agent_id: "w1", last_assistant_message: "" }));
  const free = lab(undefined, { EMPSTACK_COMPACTING: "" });
  free.prompt("Now something else entirely.", "p1");
  assert.match(free.stop([...plan, ask]), /Your plan still has open items/);
});

const hooksJson = JSON.parse(readFileSync(new URL("../../../plugin/hooks/hooks.json", import.meta.url), "utf8"));

for (const source of ["startup", "resume", "clear"]) {
  test(`SessionStart(${source}) with no switchboard prints the entry output, byte for byte`, () => {
    const r = runGuard({ ...events.SessionStart, source });
    assert.equal(r.code, 0);
    assert.equal(r.stdout, sessionStartBefore);
  });
}

for (const event of Object.keys(events).filter((e) => !["SessionStart", "PreCompact", "PostCompact"].includes(e))) {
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

// A file where TokenEconomizer's folder should be makes the te handler's
// config write throw at SessionStart.
const debugLab = (debug) => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-debug-"));
  writeFileSync(join(dir, "not-a-folder"), "");
  const env = { EMPSTACK_STATE_DIR: dir, EMPSTACK_DEBUG: debug, TOKENECONOMIZER_HOME: join(dir, "not-a-folder") };
  return { log: join(dir, "hook-errors.log"), env };
};
const failures = ['{"hook_event_name":"SessionStart"', events.SessionStart];

test("EMPSTACK_DEBUG=1 appends each swallowed failure to hook-errors.log, writes nothing to stderr, and a failed run prints nothing", () => {
  const { log, env } = debugLab("1");
  for (const stdin of failures) {
    const r = runGuard(stdin, env);
    assert.deepEqual([r.code, r.stderr], [0, ""]);
  }
  assert.equal(runGuard(failures[0], env).stdout, "");
  const text = readFileSync(log, "utf8");
  assert.match(text, / guard\nSyntaxError/);
  assert.match(text, / SessionStart te\nError/);
});

test("without EMPSTACK_DEBUG=1 a failure writes no log", () => {
  const { log, env } = debugLab("");
  for (const stdin of failures) runGuard(stdin, env);
  assert.equal(existsSync(log), false);
});

const GUARD = 'node "${CLAUDE_PLUGIN_ROOT}/hooks/guard.mjs"';
const TE = '"${CLAUDE_PLUGIN_ROOT}/te/scripts/te-hook" --host claude';
const TE_EVENTS = ["SessionEnd", "SessionStart", "Stop"];
const commandsOf = (event) => (hooksJson.hooks[event] ?? []).flatMap((g) => g.hooks);

test("hooks.json sends every fixture event but the tool call ones, SubagentStart and UserPromptSubmit, which the hooks module checks, to guard.mjs with a short timeout, and TokenEconomizer's events to te-hook", () => {
  const events_ = Object.keys(hooksJson.hooks);
  const toGuard = Object.keys(events).filter((e) => !["PreToolUse", "PostToolUse", "PostToolUseFailure", "SubagentStart", "UserPromptSubmit"].includes(e));
  assert.deepEqual(events_.filter((e) => commandsOf(e).some((h) => h.command === GUARD)).sort(), toGuard.sort());
  assert.deepEqual(events_.filter((e) => commandsOf(e).some((h) => h.command === TE)).sort(), TE_EVENTS);
  for (const event of events_)
    for (const h of commandsOf(event)) {
      assert.ok([GUARD, TE].includes(h.command), event);
      if (h.command === GUARD) assert.ok(h.timeout > 0 && h.timeout <= 10, event);
    }
  assert.equal(hooksJson.hooks.SessionStart[0].matcher, "startup|resume|clear|compact|fork");
});
