import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runPreToolUse } from "./run.mjs";

const prompt = { type: "user", promptId: "p1", message: { role: "user", content: "fix it" } };
const opened = { type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Skill", input: { skill: "empstack:empstack" } }] } };

function session(lines) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-cue-"));
  const transcript = join(dir, "t.jsonl");
  writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return { transcript, env: { EMPSTACK_STATE_DIR: join(dir, "state") } };
}

const call = (transcript, tool_name, tool_input, extra = {}) => ({
  session_id: "cue",
  hook_event_name: "PreToolUse",
  cwd: tmpdir(),
  transcript_path: transcript,
  tool_name,
  tool_input,
  ...extra,
});
const spawn = { subagent_type: "general-purpose", model: "haiku", effort: "low", description: "x", prompt: "do x" };
const denial = (stdout) => (stdout ? JSON.parse(stdout).hookSpecificOutput?.permissionDecisionReason : undefined);

test("a lead's first spawn in a session that never opened empstack is held once for the entry skill", async () => {
  const { transcript, env } = session([prompt]);
  const first = denial((await runPreToolUse(call(transcript, "Agent", spawn), env)).stdout);
  assert.match(first ?? "", /empstack:empstack/);
  assert.match(first, /send the same call again/);
  assert.equal(denial((await runPreToolUse(call(transcript, "Agent", spawn), env)).stdout), undefined);
});

test("a session that opened empstack, or a subagent's spawn, gets no entry cue", async () => {
  const entered = session([prompt, opened]);
  assert.equal(denial((await runPreToolUse(call(entered.transcript, "Agent", spawn), entered.env)).stdout), undefined);
  const plain = session([prompt]);
  const nested = denial((await runPreToolUse(call(plain.transcript, "Agent", spawn, { agent_id: "a1" }), plain.env)).stdout);
  assert.doesNotMatch(nested ?? "", /empstack:empstack/);
});

test("the first push or pull request in a session that never opened empstack is held once", async () => {
  for (const [tool, command] of [
    ["Bash", 'cd repo && gh pr create --title "x" --body y'],
    ["Bash", "git push -u origin feat"],
    ["PowerShell", "git push origin HEAD"],
  ]) {
    const { transcript, env } = session([prompt]);
    assert.match(denial((await runPreToolUse(call(transcript, tool, { command }), env)).stdout) ?? "", /empstack:empstack/, command);
    assert.equal(denial((await runPreToolUse(call(transcript, tool, { command }), env)).stdout), undefined, command);
  }
  const { transcript, env } = session([prompt]);
  for (const command of ["git status", "gh pr view 3", "echo git push"])
    assert.equal(denial((await runPreToolUse(call(transcript, "Bash", { command }), env)).stdout), undefined, command);
});
