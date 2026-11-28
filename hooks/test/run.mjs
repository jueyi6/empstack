// Runs guard.mjs as Claude Code does: hook input on stdin, output on stdout.
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const guard = fileURLToPath(new URL("../guard.mjs", import.meta.url));
export const events = JSON.parse(readFileSync(new URL("fixtures/events.json", import.meta.url), "utf8"));

// Each call gets a fresh state dir and no models file unless the test passes
// its own, so runs never see state from earlier runs or the user's config.
export function runGuard(stdin, env = {}) {
  const input = typeof stdin === "string" ? stdin : JSON.stringify(stdin);
  const isolated = {
    MPSTACK_STATE_DIR: mkdtempSync(join(tmpdir(), "mpstack-test-")),
    MPSTACK_MODELS_FILE: join(tmpdir(), "mpstack-test-no-models-file.md"),
  };
  const r = spawnSync(process.execPath, [guard], { input, env: { ...process.env, ...isolated, ...env }, encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}
