import { test } from "node:test";
import assert from "node:assert/strict";
import { runPrompt, runSession } from "../../../plugin/hooks/lib/model-calls.mjs";

const ID = "0b5f3c2e-1234-4abc-8def-0123456789ab";
const OTHER = "9d1e7a40-5b6c-4d7e-8f90-a1b2c3d4e5f6";

test("runPrompt reads the prompt the one model call is given as an argument", () => {
  assert.equal(runPrompt("Bash", 'claude -p "fix it" --model haiku'), "fix it");
  assert.equal(runPrompt("Bash", "claude --model haiku --effort low -p hi"), "hi");
  assert.equal(runPrompt("Bash", 'claude "say ok" -p'), "say ok");
  assert.equal(runPrompt("Bash", "cd sub && claude -p hi 2>&1 | tail -1"), "hi");
  assert.equal(runPrompt("PowerShell", "$out = claude -p 'hi there' --model haiku"), "hi there");
  assert.equal(runPrompt("Bash", 'bash -c "claude -p hi"'), "hi");
  assert.equal(runPrompt("Bash", `claude -r ${ID} -p hi`), "hi");
});

test("runPrompt is undefined where only the shell knows the whole prompt", () => {
  for (const command of ['claude -p "Read $HOME/x.md and sum it up"', "claude -p --model haiku < prompt.md", "claude -p --model haiku <prompt.md > out.txt", 'claude -p "Sum $(cat f) up"', "claude -p \"Sum `cat f` up\""]) assert.equal(runPrompt("Bash", command), undefined, command);
  assert.equal(runPrompt("Bash", "claude -p > out.txt 'fix it' --model haiku"), "fix it");
  assert.equal(runPrompt("Bash", "cd $DIR && claude -p 'say $5' --model haiku"), "say $5");
  assert.equal(runPrompt("Bash", 'claude -p "Review \\`a.mjs\\` and \\$HOME now"'), "Review `a.mjs` and $HOME now");
});

test("runPrompt is undefined where the prompt is not an argument or the call is not one", () => {
  for (const command of ["echo hi | claude -p --model haiku", "claude -p <<'EOF'\nhello\nEOF", 'claude -p "$PROMPT"', 'claude -p "$(cat f)"', 'claude -p "a" && claude -p "b"', "claude mcp list", "git status"])
    assert.equal(runPrompt("Bash", command), undefined, command);
  assert.equal(runPrompt("Read", "claude -p hi"), undefined);
});

test("runSession reads the session a call names, or the one --resume goes on with", () => {
  assert.equal(runSession("Bash", `claude -p hi --session-id ${ID}`), ID);
  assert.equal(runSession("Bash", `claude -p hi --session-id=${ID.toUpperCase()}`), ID);
  assert.equal(runSession("PowerShell", `claude -r ${OTHER} -p hi`), OTHER);
  assert.equal(runSession("Bash", `claude --resume ${OTHER} --fork-session -p hi`), undefined);
  assert.equal(runSession("Bash", "claude -p hi --session-id $ID"), undefined);
  assert.equal(runSession("Bash", "claude -p hi"), undefined);
});
