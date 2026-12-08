import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { events, runGuard } from "./run.mjs";

// Budget: the 1209-character auto note (2026-12-08), which carries both workflow branches, plus 10%. A change that needs more raises it here, on purpose, so every session's cost is a choice.
const BUDGET = 1024;

const teHook = fileURLToPath(new URL("../../../plugin/te/scripts/te-hook", import.meta.url));
const hasSh = spawnSync("sh", ["-c", "exit 0"]).status === 0;

const context = (stdout) => {
  const line = String(stdout ?? "").trim().split("\n").at(-1);
  if (!line) return "";
  return JSON.parse(line).hookSpecificOutput?.additionalContext ?? "";
};

test(`the session-start note of guard.mjs and te-hook stays within ${BUDGET} characters`, { skip: !hasSh && "te-hook needs sh" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-note-"));
  const repo = join(dir, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  const env = {
    EMPSTACK_STATE_DIR: join(dir, "state"),
    TOKENECONOMIZER_HOME: join(dir, "te"),
    EMPSTACK_SWITCHES_FILE: join(dir, "no-switches.md"),
    EMPSTACK_LANGUAGE_FILE: join(dir, "no-language.json"),
  };
  const input = { ...events.SessionStart, source: "startup", cwd: repo };

  const guard = runGuard(input, env);
  assert.equal(guard.code, 0, guard.stderr);
  const all = { ...process.env, ...env };
  delete all.TE_DISABLE;
  const te = spawnSync("sh", [teHook, "--host", "claude"], { cwd: repo, input: JSON.stringify(input), env: all, encoding: "utf8" });
  assert.equal(te.status, 0, te.stderr);

  const note = context(guard.stdout) + context(te.stdout);
  assert.ok(note.length > 0, "guard.mjs gave no session-start note");
  assert.ok(note.length <= BUDGET, `the session-start note is ${note.length} characters, over the budget of ${BUDGET}:\n${note}`);
});
