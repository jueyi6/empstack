import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, events, lab, runGuard, testIo } from "./run.mjs";
import { handle } from "../../../plugin/hooks/lib/events.mjs";

const sessionStartBefore = readFileSync(new URL("fixtures/session-start.expected", import.meta.url), "utf8");
const noteBefore = JSON.parse(sessionStartBefore).hookSpecificOutput.additionalContext;

function sessionStartWith(board, model) {
  const file = join(mkdtempSync(join(tmpdir(), "empstack-entry-")), "switches.md");
  writeFileSync(file, board);
  return runGuard({ ...events.SessionStart, source: "startup", ...(model && { model }) }, { EMPSTACK_SWITCHES_FILE: file }).stdout;
}
const noteWith = (board, model) => JSON.parse(sessionStartWith(board, model)).hookSpecificOutput.additionalContext;
const NOTE = /^empstack is this user's engineering workflow\. How you work is your choice, but for these tasks the user wants the Skill `empstack:empstack` opened first, however small the code looks: .* Start `claude -p` at `--model haiku --effort low`\. .*$/;
const APPROVAL = "subagent approval on, so show the delegation plan and spawn; the first spawn of each request asks the person in a dialog";

// The switchboard drops a `workflow:` line by its name, whatever its value.
test("a leftover `workflow:` line gives the same session note as none", () => {
  const off = "adaptive autocompact: off\n";
  assert.equal(noteWith(`workflow: lite\n${off}`), noteWith(off));
});

test("SessionStart sends one note whatever the model", () => {
  const off = "adaptive autocompact: off\n";
  assert.match(noteBefore, NOTE);
  assert.doesNotMatch(noteBefore, /Sonnet|lite|guided/);
  assert.doesNotMatch(noteBefore, /first tool call|When unsure, invoke/, "the model calls the skill by its own judgment");
  assert.equal(noteWith(off, "claude-opus-5-5"), noteBefore, "a model in the input changes nothing");
});

test("SessionStart names subagent approval only when the person set one; mode and autonomous scope are read where they apply", () => {
  const fixed = "adaptive autocompact: off\n";
  assert.equal(sessionStartWith(`mode: solo\nautonomous scope: nearby\napproval: off\nnested subagents: on\nbug-fix: opus high\n${fixed}`), sessionStartBefore);
  assert.equal(noteWith(`subagent approval: on\n${fixed}`), `${noteBefore} empstack switches: ${APPROVAL}.`);
  assert.equal(noteWith(`mode: solo\napproval: on\n${fixed}`), `${noteBefore} empstack switches: ${APPROVAL}.`);
});

test("SessionStart says how to pick a `claude -p` model only while the person left that to the model", () => {
  const without = noteBefore.slice(0, noteBefore.indexOf(" Start `claude -p`"));
  for (const value of ["haiku low", "inherit"]) assert.equal(noteWith(`claude -p: ${value}\n`), without, value);
  assert.equal(noteWith("default: opus high\n"), noteBefore);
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
    assert.doesNotMatch(noteBefore, /compact/);
});

// The summary keeps what is unfinished, so Stop sends nothing back.
test("Stop runs no handler while an adaptive compaction is queued; other events still run", () => {
  const plan = [call("TodoWrite", { todos: [{ content: "step 1", status: "in_progress", activeForm: "x" }] })];
  const ask = call("mcp__empstack__adaptive-autocompact", { compact: "keep the parser work", next: "design the budget CLI" });
  const compacting = lab(undefined, { TEST_COMPACTING: "1" });
  compacting.prompt("Now something else entirely.", "p1");
  assert.equal(compacting.stop([...plan, ask]), undefined);
  assert.ok(compacting.subStop([{ type: "user", message: { role: "user", content: "Go." } }], { agent_id: "w1", last_assistant_message: "" }));
  const free = lab();
  free.prompt("Now something else entirely.", "p1");
  assert.match(free.stop([...plan, ask]), /Your plan still has open items/);
});

for (const source of ["startup", "resume", "clear", "fork"]) {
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

test("an event the module has no check for is answered with nothing", () => {
  assert.deepEqual(runGuard({ hook_event_name: "NoSuchEvent" }), { code: 0, stdout: "", stderr: "" });
});

// A file where TokenEconomizer's folder should be makes its writes throw.
test("a check that fails at SessionStart is reported, and the others still answer", async () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-fail-"));
  writeFileSync(join(dir, "not-a-folder"), "");
  const reports = [];
  const io = testIo({ ...process.env, EMPSTACK_STATE_DIR: dir, EMPSTACK_SWITCHES_FILE: join(dir, "none.md"), TE_DISABLE: "", TE_SIDECALL: "", TOKENECONOMIZER_HOME: join(dir, "not-a-folder") });
  const answers = await handle(events.SessionStart, { ...io, report: (where, error) => reports.push([where, error instanceof Error]) });
  assert.deepEqual(answers, [{ context: noteBefore }]);
  assert.deepEqual(reports, [["TokenEconomizer's defaults", true], ["SessionStart te", true]]);
});

// Each command is a process the person waits for. The one exception is the environment script,
// which only a SessionStart command can write: one shell running builtins, once per start.
test("hooks.json registers the hooks module and only the environment script command", () => {
  const hooksJson = JSON.parse(readFileSync(new URL("../../../plugin/hooks/hooks.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(hooksJson).sort(), ["hooks", "modules"]);
  assert.deepEqual(hooksJson.modules, ["./module.tsx"]);
  assert.deepEqual(Object.keys(hooksJson.hooks), ["SessionStart"]);
  const [command, ...others] = hooksJson.hooks.SessionStart.flatMap((m) => m.hooks);
  assert.equal(others.length, 0);
  assert.match(command.command, /CLAUDE_ENV_FILE/);
  assert.doesNotMatch(command.command, /(?:^|[;&|(]\s*)(?:sh|bash|cat|sed|mkdir|find|node|python)\s/, "builtins only, no process past the hook's own shell");
});
