import { test } from "node:test";
import assert from "node:assert/strict";
import { runSession, withSessionId } from "../../../plugin/hooks/lib/model-calls.mjs";

const ID = "0b5f3c2e-1234-4abc-8def-0123456789ab";
const OTHER = "9d1e7a40-5b6c-4d7e-8f90-a1b2c3d4e5f6";
const given = (command, tool = "Bash") => withSessionId(tool, command, ID);

test("a Bash claude -p gets --session-id after its last word, before what ends the call", () => {
  assert.equal(given('claude -p "fix it" --model haiku'), `claude -p "fix it" --model haiku --session-id ${ID}`);
  assert.equal(given("cd sub && claude -p hi && git status"), `cd sub && claude -p hi --session-id ${ID} && git status`);
  assert.equal(given("echo hi | claude -p --model haiku"), `echo hi | claude -p --model haiku --session-id ${ID}`);
  assert.equal(given("claude -p <<'EOF'\nhello\nEOF"), `claude -p --session-id ${ID} <<'EOF'\nhello\nEOF`);
  assert.equal(given('bash -c "claude -p hi"'), `bash -c "claude -p hi --session-id ${ID}"`);
  assert.equal(given("echo $(claude -p hi)"), `echo $(claude -p hi --session-id ${ID})`);
  assert.equal(given("C:/x/claude.exe -p hi"), `C:/x/claude.exe -p hi --session-id ${ID}`);
});

test("--session-id goes before the redirections of the call, never inside one", () => {
  assert.equal(given('claude -p "hi" < /dev/null 2>&1 | node -e "x"'), `claude -p "hi" --session-id ${ID} < /dev/null 2>&1 | node -e "x"`);
  assert.equal(given("claude -p hi 2>&1"), `claude -p hi --session-id ${ID} 2>&1`);
  assert.equal(given("claude -p hi >out.txt"), `claude -p hi --session-id ${ID} >out.txt`);
  assert.equal(given("claude -p hi 2>/dev/null"), `claude -p hi --session-id ${ID} 2>/dev/null`);
  assert.equal(given("claude -p hi &>log"), `claude -p hi --session-id ${ID} &>log`);
  assert.equal(given("claude -p hi > o; echo d"), `claude -p hi --session-id ${ID} > o; echo d`);
  assert.equal(given("claude -p hi 2> err && echo ok"), `claude -p hi --session-id ${ID} 2> err && echo ok`);
  assert.equal(given("claude -p hi 2>&1", "PowerShell"), `claude -p hi --session-id ${ID} 2>&1`);
  assert.equal(given("claude -p hi *> log", "PowerShell"), `claude -p hi --session-id ${ID} *> log`);
});

test("a PowerShell claude -p gets --session-id, also inside powershell -Command", () => {
  const ps = (command) => given(command, "PowerShell");
  assert.equal(ps("$out = claude -p 'hi' --model haiku; $out"), `$out = claude -p 'hi' --model haiku --session-id ${ID}; $out`);
  assert.equal(ps('& "C:\\x\\claude.exe" -p hi'), `& "C:\\x\\claude.exe" -p hi --session-id ${ID}`);
  assert.equal(ps('powershell -NoProfile -Command "claude -p hi"'), `powershell -NoProfile -Command "claude -p hi --session-id ${ID}"`);
});

test("a call that names its session, runs more than once or cannot take the flag stays as it is", () => {
  for (const command of [
    `claude -p hi --session-id ${OTHER}`,
    `claude --resume ${OTHER} -p hi`,
    "claude -c -p hi",
    "claude --continue -p hi",
    "claude -p hi --no-session-persistence",
    "claude -p hi -- more",
    'claude -p "a" && claude -p "b"',
    'for f in a b; do claude -p "$f"; done',
    "bash -c 'while true; do claude -p x; done'",
    "ls | xargs -n1 claude -p",
    "claude mcp list",
    "git status",
  ])
    assert.equal(given(command), undefined, command);
  for (const command of ['1..3 | % { claude -p "hi" }', "foreach ($x in 1,2) { claude -p $x }", "Get-Item a | ForEach-Object { claude -p hi }"])
    assert.equal(given(command, "PowerShell"), undefined, command);
  assert.equal(given('claude -p "write a for loop"'), `claude -p "write a for loop" --session-id ${ID}`);
  assert.equal(withSessionId("Bash", "claude -p hi", "not-a-uuid"), undefined);
  assert.equal(withSessionId("Read", "claude -p hi", ID), undefined);
});

test("runSession reads the session a call names, or the one --resume goes on with", () => {
  assert.equal(runSession("Bash", `claude -p hi --session-id ${ID}`), ID);
  assert.equal(runSession("Bash", `claude -p hi --session-id=${ID.toUpperCase()}`), ID);
  assert.equal(runSession("PowerShell", `claude -r ${OTHER} -p hi`), OTHER);
  assert.equal(runSession("Bash", `claude --resume ${OTHER} --fork-session -p hi`), undefined);
  assert.equal(runSession("Bash", "claude -p hi --session-id $ID"), undefined);
  assert.equal(runSession("Bash", "claude -p hi"), undefined);
});
