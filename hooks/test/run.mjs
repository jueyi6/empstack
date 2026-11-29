import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const guard = fileURLToPath(new URL("../guard.mjs", import.meta.url));
export const events = JSON.parse(readFileSync(new URL("fixtures/events.json", import.meta.url), "utf8"));

export function runGuard(stdin, env = {}) {
  const input = typeof stdin === "string" ? stdin : JSON.stringify(stdin);
  const isolated = {
    EMPSTACK_STATE_DIR: env.EMPSTACK_STATE_DIR ?? mkdtempSync(join(tmpdir(), "empstack-test-")),
    TOKENECONOMIZER_HOME: env.TOKENECONOMIZER_HOME ?? mkdtempSync(join(tmpdir(), "empstack-te-home-")),
    EMPSTACK_SWITCHES_FILE: join(tmpdir(), "empstack-test-no-switches-file.md"),
    EMPSTACK_LANGUAGE_FILE: join(tmpdir(), "empstack-test-no-language.json"),
  };
  const r = spawnSync(process.execPath, [guard], { input, env: { ...process.env, ...isolated, ...env }, encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

let callId = 0;
export const call = (name, input) => ({ type: "assistant", message: { content: [{ type: "tool_use", id: `t${++callId}`, name, input }] } });
export const boundary = { type: "system", subtype: "compact_boundary", content: "Conversation compacted" };

export function writeTranscript(file, lines) {
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return file;
}
