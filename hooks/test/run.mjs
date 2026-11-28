// Runs guard.mjs as Claude Code does: hook input on stdin, output on stdout.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const guard = fileURLToPath(new URL("../guard.mjs", import.meta.url));
export const events = JSON.parse(readFileSync(new URL("fixtures/events.json", import.meta.url), "utf8"));

export function runGuard(stdin, env = {}) {
  const input = typeof stdin === "string" ? stdin : JSON.stringify(stdin);
  const r = spawnSync(process.execPath, [guard], { input, env: { ...process.env, ...env }, encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}
