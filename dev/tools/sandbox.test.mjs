import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { removeLeftovers, sandbox } from "./sandbox.mjs";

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

test("the folders of a run that is gone are removed, those of a live one and anything else stay", () => {
  const temp = mkdtempSync(join(tmpdir(), "empstack-leftovers-"));
  const gone = spawnSync(process.execPath, ["-e", ""]).pid;
  const make = (name) => {
    mkdirSync(join(temp, name, "deep"), { recursive: true });
    return join(temp, name);
  };
  try {
    const dead = [`empstack temp-${gone}-a1B2c3`, `empstack 검사-${gone}-a1B2c3`, `empstack-module-${gone}-a1B2c3`].map(make);
    const kept = [`empstack temp-${process.pid}-a1B2c3`, "empstack temp-a1B2c3", `other-${gone}-a1B2c3`].map(make);
    removeLeftovers(temp);
    assert.deepEqual([dead, kept].map((dirs) => dirs.map((dir) => existsSync(dir))), [[false, false, false], [true, true, true]]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("a sandbox carries the id of the process that made it", () => {
  const box = sandbox();
  box.remove();
  for (const dir of [box.dir, box.temp]) assert.ok(dir.includes(`-${process.pid}-`), dir);
});
