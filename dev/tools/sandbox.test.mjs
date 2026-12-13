import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { sandbox } from "./sandbox.mjs";

const inside = (dir, path) => path.toLowerCase().startsWith(dir.toLowerCase() + sep);

test("a process run with the sandbox's env keeps its home, config and temp folders in the sandbox, and remove() deletes them", () => {
  const box = sandbox();
  try {
    const run = spawnSync(process.execPath, ["-e", "const os = require('os'); console.log(JSON.stringify({ tmp: os.tmpdir(), home: os.homedir(), made: require('fs').mkdtempSync(os.tmpdir() + require('path').sep + 'x-') }))"], { env: box.env, encoding: "utf8" });
    const got = JSON.parse(run.stdout);
    assert.equal(got.tmp.toLowerCase(), box.temp.toLowerCase());
    assert.ok(inside(box.dir, got.home), `homedir() is ${got.home}`);
    assert.ok(inside(box.temp, got.made), `a temp folder was made at ${got.made}`);
    assert.ok(inside(box.dir, box.env.CLAUDE_CONFIG_DIR));
    assert.notEqual(tmpdir().toLowerCase(), got.tmp.toLowerCase());
  } finally {
    box.remove();
  }
  assert.equal(existsSync(box.dir) || existsSync(box.temp), false);
});

test("remove() deletes a sandbox that a test left files in", () => {
  const box = sandbox();
  const leftover = join(box.env.TMPDIR, "empstack-test-x", "deep");
  mkdirSync(leftover, { recursive: true });
  writeFileSync(join(leftover, "file"), "x");
  box.remove();
  assert.equal(existsSync(box.dir) || existsSync(box.temp), false);
});
