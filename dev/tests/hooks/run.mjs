import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { nodeIo } from "./node-io.mjs";
import { agentFile } from "../../../plugin/hooks/lib/lines.mjs";
import { preToolUse } from "../../../plugin/hooks/lib/pretool.mjs";

const moduleRun = fileURLToPath(new URL("module-run.mjs", import.meta.url));
// What the module says at session start with no switchboard, with this checkout as the plugin folder.
export const startOutput = readFileSync(new URL("fixtures/session-start.expected", import.meta.url), "utf8").replaceAll("<plugin>", fileURLToPath(new URL("../../../plugin", import.meta.url)).replaceAll("\\", "/"));
export const startNote = JSON.parse(startOutput).hookSpecificOutput.additionalContext;
export const events = JSON.parse(readFileSync(new URL("fixtures/events.json", import.meta.url), "utf8"));

const isolated = (env) => ({
  ...process.env,
  EMPSTACK_STATE_DIR: env.EMPSTACK_STATE_DIR ?? mkdtempSync(join(tmpdir(), "empstack-test-")),
  // A test about TokenEconomizer names its folder; in any other, a prompt would start Python.
  ...(!env.TOKENECONOMIZER_HOME && { TE_DISABLE: "1" }),
  EMPSTACK_SWITCHES_FILE: join(tmpdir(), "empstack-test-no-switches-file.md"),
  EMPSTACK_LANGUAGE_FILE: join(tmpdir(), "empstack-test-no-language.json"),
  // Whatever runs the tests, a person is at the session unless the test says not.
  CLAUDE_CODE_SESSION_ATTENDED: "1",
  ...env,
});

const asText = (stdin) => (typeof stdin === "string" ? stdin : JSON.stringify(stdin));

export const testIo = (vars) => ({ ...nodeIo(vars), wait: async () => {} });

export async function runPreToolUse(stdin, env = {}, ask) {
  const io = { ...testIo(isolated(env)), ...(ask && { ask }) };
  return { code: 0, stdout: format("PreToolUse", await preToolUse(stdin, io)) };
}

export function runGuard(stdin, env = {}) {
  const r = spawnSync(process.execPath, [moduleRun], { input: asText(stdin), env: isolated(env), encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

export function runGuardAsync(stdin, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [moduleRun], { env: isolated(env) });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (d) => (stdout += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (stderr += d));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(asText(stdin));
  });
}

// What Claude Code takes from a command hook's stdout, the form the recorded answers are in.
export function format(event, { deny, updatedInput, toolOutput, context }) {
  const out = {
    ...(deny ? { permissionDecision: "deny", permissionDecisionReason: deny } : updatedInput && { updatedInput }),
    ...(toolOutput && { updatedToolOutput: toolOutput }),
    ...(context && { additionalContext: context }),
  };
  return Object.keys(out).length ? JSON.stringify({ hookSpecificOutput: { hookEventName: event, ...out } }) : "";
}

let callId = 0;
export const call = (name, input) => ({ type: "assistant", message: { content: [{ type: "tool_use", id: `t${++callId}`, name, input }] } });
export const boundary = { type: "system", subtype: "compact_boundary", content: "Conversation compacted" };

export function writeTranscript(file, lines) {
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return file;
}

export function lab(report = "Status: done\n\nResult: fixed.", extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-lab-"));
  const env = { EMPSTACK_STATE_DIR: join(dir, "state"), ...extraEnv };
  let n = 0;
  const transcript = (lines) => writeTranscript(join(dir, `t${n++}.jsonl`), lines.flat());
  const context = (stdin) => {
    const r = runGuard(stdin, env);
    assert.equal(r.code, 0);
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : undefined;
  };
  const prompt = (prompt, prompt_id) => context({ ...events.UserPromptSubmit, prompt, prompt_id });
  // agents: { <agent id>: lines } written where Claude Code keeps each subagent's transcript.
  const stop = (lines, extra = {}, agents = {}) => {
    const transcript_path = transcript(lines);
    for (const [id, agentLines] of Object.entries(agents)) {
      const file = agentFile(transcript_path, id);
      mkdirSync(dirname(file), { recursive: true });
      writeTranscript(file, agentLines.flat());
    }
    return context({ ...events.Stop, transcript_path, ...extra });
  };
  const subStop = (lines, extra = {}) =>
    context({ ...events.SubagentStop, agent_transcript_path: transcript(lines), last_assistant_message: report, ...extra });
  return { prompt, stop, subStop, context };
}
