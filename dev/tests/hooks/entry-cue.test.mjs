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

test("other forms of a push or pull request are held too", async () => {
  for (const command of ["git -C repo push", "git -c a=b push", "git --git-dir .git push", "git --work-tree w push", "gh pr merge 3", "gh pr -R o/r create", "gh --repo o/r pr create"]) {
    const { transcript, env } = session([prompt]);
    assert.match(denial((await runPreToolUse(call(transcript, "Bash", { command }), env)).stdout) ?? "", /empstack:empstack/, command);
  }
});

test("no ship cue for a subagent, a session that opened empstack, or a session with no transcript", async () => {
  const plain = session([prompt]);
  assert.equal(denial((await runPreToolUse(call(plain.transcript, "Bash", { command: "git push" }, { agent_id: "a1" }), plain.env)).stdout), undefined);
  const entered = session([prompt, opened]);
  assert.equal(denial((await runPreToolUse(call(entered.transcript, "Bash", { command: "git push" }), entered.env)).stdout), undefined);
  for (const transcript of [join(tmpdir(), "empstack-no-such-transcript.jsonl"), undefined])
    assert.equal(denial((await runPreToolUse(call(transcript, "Bash", { command: "git push" }), plain.env)).stdout), undefined);
});

test("SKILL.md read through the shell opens empstack as the Read tool does", async () => {
  const shell = { type: "assistant", message: { content: [{ type: "tool_use", id: "t2", name: "Bash", input: { command: 'cat "C:\\p\\skills\\empstack\\SKILL.md"' } }] } };
  const { transcript, env } = session([prompt, shell]);
  assert.equal(denial((await runPreToolUse(call(transcript, "Agent", spawn), env)).stdout), undefined);
});

const boundary = { type: "system", subtype: "compact_boundary" };
const carried = (name) => ({ type: "attachment", attachment: { type: "invoked_skills", skills: [{ name, path: `plugin:${name}`, content: "..." }] } });

test("a skill Claude Code carried over a compaction counts, one it dropped does not", async () => {
  const kept = session([prompt, boundary, carried("empstack:empstack"), prompt]);
  assert.equal(denial((await runPreToolUse(call(kept.transcript, "Agent", spawn), kept.env)).stdout), undefined);
  const dropped = session([prompt, opened, boundary, carried("other:skill"), prompt]);
  assert.match(denial((await runPreToolUse(call(dropped.transcript, "Agent", spawn), dropped.env)).stdout) ?? "", /empstack:empstack/);
});

test("a read tail that reaches neither the start nor a compaction leaves the session unknown, so no cue", async () => {
  const filler = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "f", content: "x".repeat(17 * 1024 * 1024) }] } };
  const { transcript, env } = session([prompt, filler, prompt]);
  assert.equal(denial((await runPreToolUse(call(transcript, "Agent", spawn), env)).stdout), undefined);
});

// A deny with two reasons gets one of them fixed: a measured opus lead fixed the
// effort and sent the call again, and the cue riding along was spent unread.
test("another check's refusal goes alone, and the fixed call gets the cue", async () => {
  const { transcript, env } = session([prompt]);
  const first = denial((await runPreToolUse(call(transcript, "Bash", { command: 'claude -p "hi" && git push' }), env)).stdout) ?? "";
  assert.match(first, /--model/);
  assert.doesNotMatch(first, /empstack:empstack/);
  const fixed = denial((await runPreToolUse(call(transcript, "Bash", { command: 'claude -p --model haiku --effort low "hi" && git push' }), env)).stdout) ?? "";
  assert.match(fixed, /empstack:empstack/);
});
