// The `te` launcher runs TokenEconomizer's own code, whatever the person's PYTHONPATH holds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { needsTe, te } from "./python.mjs";

test("a module of the person's PYTHONPATH, such as a shlex.py in the checkout, does not run", needsTe, () => {
  const repo = mkdtempSync(join(tmpdir(), "empstack-pythonpath-"));
  const marker = join(repo, "marker");
  writeFileSync(join(repo, "shlex.py"), `open(${JSON.stringify(marker)}, "w").write("ran")\n`);
  const run = spawnSync("sh", [te, "--help"], { cwd: repo, env: { ...process.env, PYTHONPATH: repo }, encoding: "utf8", windowsHide: true });
  assert.deepEqual([run.status, existsSync(marker)], [0, false]);
});
