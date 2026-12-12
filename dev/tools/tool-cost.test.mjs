import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const tool = join(dirname(fileURLToPath(import.meta.url)), "tool-cost.mjs");

test("tool-cost.mjs given any argument prints what it does and starts no paid session", () => {
  // A PATH with node and no claude: a session it tried to start would fail.
  const env = { ...process.env, PATH: dirname(process.execPath), Path: undefined };
  for (const [arg, code] of [["--help", 0], ["-h", 0], ["--run", 2]]) {
    const run = spawnSync(process.execPath, [tool, arg], { encoding: "utf8", env });
    assert.equal(run.status, code, run.stdout + run.stderr);
    assert.match(run.stdout, /^What each tool's schema costs per request/);
    assert.match(run.stdout, /About 30 sessions at \$0\.07 each/);
  }
});
