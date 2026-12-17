import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runPreToolUse } from "./run.mjs";

const prompt = { type: "user", promptId: "p1", message: { role: "user", content: "fix it" } };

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
const denial = (stdout) => (stdout ? JSON.parse(stdout).hookSpecificOutput?.permissionDecisionReason : undefined);

// Measured on opus under the desktop app prompt: no lead opened the entry skill after a held
// push or spawn (0 of 3), and entering bought no graded gain, so nothing holds a call for it.
test("a lead's push, pull request or spawn is not held for the entry skill", async () => {
  for (const [tool, input] of [
    ["Bash", { command: "git push -u origin feat" }],
    ["Bash", { command: 'gh pr create --title "x" --body y' }],
    ["PowerShell", { command: "git push origin HEAD" }],
    ["Agent", { subagent_type: "general-purpose", model: "haiku", effort: "low", description: "x", prompt: "do x" }],
  ]) {
    const { transcript, env } = session([prompt]);
    assert.doesNotMatch(denial((await runPreToolUse(call(transcript, tool, input), env)).stdout) ?? "", /empstack:empstack/, JSON.stringify(input));
  }
});
