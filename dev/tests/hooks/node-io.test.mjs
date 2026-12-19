import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeIo } from "./node-io.mjs";
import { needsTe, python, te } from "./python.mjs";

test("a restore on a busy machine, slower than the plugin's 4 s limit, still lifts the rule", needsTe, async () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-io-"));
  const repo = join(dir, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  const env = { ...process.env, TOKENECONOMIZER_HOME: join(dir, "te") };
  delete env.TE_DISABLE;
  const applied = spawnSync("sh", [te, "--cwd", repo, "toolprune", "apply", "CronList", "CronCreate"], { env, encoding: "utf8", windowsHide: true });
  assert.equal(applied.status, 0, applied.stderr);

  const slow = join(dir, "slow-python");
  writeFileSync(slow, '#!/bin/sh\nsleep 5\nexec "$REAL_PYTHON" "$@"\n', { mode: 0o755 });
  await nodeIo({ ...env, TE_PYTHON: slow, REAL_PYTHON: python }).restore(repo, ["CronList"]);
  assert.deepEqual(JSON.parse(readFileSync(join(repo, ".claude", "settings.local.json"), "utf8")).permissions.deny, ["CronCreate"]);
});
