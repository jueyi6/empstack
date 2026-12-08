import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ADAPTIVE } from "../../../plugin/hooks/handlers/entry.mjs";
import { call, events, lab, runGuard } from "./run.mjs";

const sessionStartBefore = readFileSync(new URL("fixtures/session-start.expected", import.meta.url), "utf8");
const noteBefore = JSON.parse(sessionStartBefore).hookSpecificOutput.additionalContext;
// The fixture is the entry output with adaptive autocompact off. With no board, or a
// board with no adaptive autocompact line, it is on and ADAPTIVE follows the note.
const sessionStartDefault = sessionStartBefore.replace(JSON.stringify(noteBefore), JSON.stringify(noteBefore + ADAPTIVE));

function sessionStartWith(board, model) {
  const file = join(mkdtempSync(join(tmpdir(), "empstack-entry-")), "switches.md");
  writeFileSync(file, board);
  return runGuard({ ...events.SessionStart, source: "startup", ...(model && { model }) }, { EMPSTACK_SWITCHES_FILE: file }).stdout;
}
const noteWith = (board, model) => JSON.parse(sessionStartWith(board, model)).hookSpecificOutput.additionalContext;
const LITE = /^empstack is this user's engineering workflow, and yours is lite: .* Unattended runs in `\.\.\/empstack\/SKILL\.md`\.$/;

const GUIDED = /^empstack is this user's engineering workflow\. For any non-trivial .*your first tool call is the Skill `empstack:empstack`\. Follow it\. .* Unattended runs in `\.\.\/empstack\/SKILL\.md`\.$/;
// No hook input names the model (Claude Code 2.1.332, measured), so under auto the model picks its branch.
const AUTO = /^empstack is this user's engineering workflow\. [^\n]*`empstack:empstack`\.\n- If you are a stronger model than Sonnet: [^\n]*before your first edit\. Its Contract section binds\.[^\n]*\n- Otherwise: [^\n]*first tool call[^\n]*\nIn an unattended run [^\n]*`\.\.\/empstack\/SKILL\.md`\.$/;

test("under auto, SessionStart sends one note whose branch the model picks by whether it is stronger than Sonnet", () => {
  const off = "adaptive autocompact: off\n";
  assert.match(noteWith(off), AUTO);
  assert.equal(noteWith(off, "claude-haiku-5-5"), noteWith(off), "a model in the input changes nothing");
  const solo = noteWith("mode: solo\n");
  assert.match(solo, /SKILL\.md`\. empstack switches: mode solo\. empstack compaction is yours/);
  assert.ok(solo.endsWith(ADAPTIVE), "the compaction rule is the same in every workflow");
});

test("`workflow: guided` or `lite` sets that note for every model, and a bad value reads as auto", () => {
  const off = "adaptive autocompact: off\n";
  assert.match(noteWith(`workflow: guided\n${off}`, "claude-opus-5-5"), GUIDED);
  assert.match(noteWith(`workflow: lite\n${off}`, "claude-haiku-5-5"), LITE);
  assert.match(noteWith(`workflow: lite\n${off}`), LITE, "with no model in the input");
  assert.match(noteWith(`workflow: turbo\n${off}`), AUTO);
  assert.match(noteWith(`workflow: auto\n${off}`), AUTO);
});

test("SessionStart names the delegation switches only when they are off their defaults", () => {
  const fixed = "adaptive autocompact: off\n";
  assert.equal(sessionStartWith(`mode: balanced\napproval: off\nnested subagents: on\nside fixes: goal\nbug-fix: opus high\n${fixed}`), sessionStartBefore);
  assert.equal(noteWith(`mode: focused\n${fixed}`), `${noteBefore} empstack switches: mode focused.`);
  assert.equal(noteWith(`autonomous scope: nearby\n${fixed}`), `${noteBefore} empstack switches: autonomous scope nearby.`);
  assert.equal(noteWith(`side fixes: nearby\n${fixed}`), `${noteBefore} empstack switches: autonomous scope nearby.`, "a legacy line reads under its new name");
  assert.equal(
    noteWith(`subagent approval: on\n${fixed}`),
    `${noteBefore} empstack switches: subagent approval on, so show the delegation plan and wait for the person's yes before the first subagent.`,
  );
  assert.equal(
    noteWith(`mode: solo\nside fixes: nearby\napproval: on\n${fixed}`),
    `${noteBefore} empstack switches: mode solo, autonomous scope nearby, subagent approval on, so show the delegation plan and wait for the person's yes before the first subagent.`,
  );
});

test("SessionStart adds the adaptive autocompact rule unless it is off, a board with no adaptive autocompact line included", () => {
  assert.equal(sessionStartWith("adaptive autocompact: off\n"), sessionStartBefore);
  assert.equal(sessionStartWith("mode: balanced\n"), sessionStartDefault);
  assert.equal(noteWith("adaptive autocompact: on\n"), noteBefore + ADAPTIVE);
  assert.equal(noteWith("mode: solo\nadaptive autocompact: on\n"), `${noteBefore} empstack switches: mode solo.${ADAPTIVE}`);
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
  test(`SessionStart(${source}) with no switchboard prints the entry output and the adaptive autocompact rule, byte for byte`, () => {
    const r = runGuard({ ...events.SessionStart, source });
    assert.equal(r.code, 0);
    assert.notEqual(sessionStartDefault, sessionStartBefore);
    assert.equal(r.stdout, sessionStartDefault);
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
const TE_EVENTS = ["SessionEnd", "SessionStart", "Stop", "UserPromptSubmit"];
const commandsOf = (event) => (hooksJson.hooks[event] ?? []).flatMap((g) => g.hooks);

test("hooks.json sends every fixture event but the tool call ones, which the hooks module checks, to guard.mjs with a short timeout, and TokenEconomizer's events to te-hook", () => {
  const events_ = Object.keys(hooksJson.hooks);
  const toGuard = Object.keys(events).filter((e) => !["PreToolUse", "PostToolUse", "PostToolUseFailure"].includes(e));
  assert.deepEqual(events_.filter((e) => commandsOf(e).some((h) => h.command === GUARD)).sort(), toGuard.sort());
  assert.deepEqual(events_.filter((e) => commandsOf(e).some((h) => h.command === TE)).sort(), TE_EVENTS);
  for (const event of events_)
    for (const h of commandsOf(event)) {
      assert.ok([GUARD, TE].includes(h.command), event);
      if (h.command === GUARD) assert.ok(h.timeout > 0 && h.timeout <= 10, event);
    }
  assert.equal(hooksJson.hooks.SessionStart[0].matcher, "startup|resume|clear|compact|fork");
});
