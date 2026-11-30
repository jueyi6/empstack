import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const guard = fileURLToPath(new URL("../guard.mjs", import.meta.url));
export const events = JSON.parse(readFileSync(new URL("fixtures/events.json", import.meta.url), "utf8"));

const isolated = (env) => ({
  ...process.env,
  EMPSTACK_STATE_DIR: env.EMPSTACK_STATE_DIR ?? mkdtempSync(join(tmpdir(), "empstack-test-")),
  TOKENECONOMIZER_HOME: env.TOKENECONOMIZER_HOME ?? mkdtempSync(join(tmpdir(), "empstack-te-home-")),
  EMPSTACK_SWITCHES_FILE: join(tmpdir(), "empstack-test-no-switches-file.md"),
  EMPSTACK_LANGUAGE_FILE: join(tmpdir(), "empstack-test-no-language.json"),
  ...env,
});

const asText = (stdin) => (typeof stdin === "string" ? stdin : JSON.stringify(stdin));

export function runGuard(stdin, env = {}) {
  const r = spawnSync(process.execPath, [guard], { input: asText(stdin), env: isolated(env), encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

// For hooks that Claude Code runs at the same time, as it does for parallel tool calls.
export function runGuardAsync(stdin, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [guard], { env: isolated(env) });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (d) => (stdout += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (stderr += d));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(asText(stdin));
  });
}

let callId = 0;
export const call = (name, input) => ({ type: "assistant", message: { content: [{ type: "tool_use", id: `t${++callId}`, name, input }] } });
export const boundary = { type: "system", subtype: "compact_boundary", content: "Conversation compacted" };

export function writeTranscript(file, lines) {
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return file;
}

// One session's state, for the hooks that keep it between events. A transcript
// may hold pairs of lines one level deep.
export function lab(report = "Status: done\n\nResult: fixed.") {
  const dir = mkdtempSync(join(tmpdir(), "empstack-lab-"));
  const env = { EMPSTACK_STATE_DIR: join(dir, "state") };
  let n = 0;
  const transcript = (lines) => writeTranscript(join(dir, `t${n++}.jsonl`), lines.flat());
  const context = (stdin) => {
    const r = runGuard(stdin, env);
    assert.equal(r.code, 0);
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : undefined;
  };
  const prompt = (prompt, prompt_id) => context({ ...events.UserPromptSubmit, prompt, prompt_id });
  const stop = (lines, extra = {}) => context({ ...events.Stop, transcript_path: transcript(lines), ...extra });
  const subStop = (lines, extra = {}) =>
    context({ ...events.SubagentStop, agent_transcript_path: transcript(lines), last_assistant_message: report, ...extra });
  return { prompt, stop, subStop, context };
}
