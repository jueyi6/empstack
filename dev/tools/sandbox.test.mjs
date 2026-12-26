import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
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

const git = (env, ...args) => spawnSync("git", args, { env, encoding: "utf8" });

test("a git hook's variables, a signed-commit setting, a proxy and TokenEconomizer's settings do not reach the tests", () => {
  const theirs = {
    GIT_DIR: "/real/.git", GIT_INDEX_FILE: "/real/.git/index", GIT_WORK_TREE: "/real", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "true",
    HTTP_PROXY: "http://127.0.0.1:9", https_proxy: "http://127.0.0.1:9", TE_DISABLE: "1", TOKENECONOMIZER_HOME: "/real/te",
  };
  const box = sandbox({ ...process.env, ...theirs, TE_PYTHON: "/a/python", EMPSTACK_REQUIRE_TE: "1" });
  const repo = mkdtempSync(join(box.temp, "repo-"));
  try {
    assert.deepEqual(Object.keys(theirs).filter((name) => box.env[name] === theirs[name] && name !== "GIT_CONFIG_COUNT"), []);
    assert.deepEqual([box.env.TE_PYTHON, box.env.EMPSTACK_REQUIRE_TE], ["/a/python", "1"], "what says how the tests run stays");
    assert.equal(git(box.env, "-C", repo, "init", "-q").status, 0);
    assert.ok(existsSync(join(repo, ".git")));
    assert.equal(git(box.env, "-C", repo, "config", "commit.gpgsign").stdout.trim(), "false");
  } finally {
    box.remove();
  }
});

test("a test file or bench run by hand from a git hook leaves the repository the hook runs in alone", () => {
  const real = mkdtempSync(join(tmpdir(), "empstack-hook-"));
  const clean = { ...process.env };
  for (const name of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"]) delete clean[name];
  try {
    git(clean, "init", "-q", real);
    const config = readFileSync(join(real, ".git", "config"), "utf8");
    for (const file of ["../tests/hooks/node-io.mjs", "../tests/no-git-env.mjs", "./long-session.mjs"]) {
      const code = `await import(${JSON.stringify(new URL(file, import.meta.url).href)}); (await import("node:child_process")).execFileSync("git", ["-C", ${JSON.stringify(tmpdir())}, "config", "--local", "user.name", "t"], { stdio: "ignore" });`;
      spawnSync(process.execPath, ["--input-type=module", "-e", code], { env: { ...clean, GIT_DIR: join(real, ".git") } });
      assert.equal(readFileSync(join(real, ".git", "config"), "utf8"), config, file);
    }
  } finally {
    rmSync(real, { recursive: true, force: true });
  }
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

test("a test file run by hand leaves nothing in the temp folder", () => {
  const temp = mkdtempSync(join(tmpdir(), "empstack-by-hand-"));
  // `node --test` runs no file under another `node --test`.
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  try {
    for (const file of ["../tests/hooks/model-calls.test.mjs", "../tests/hooks/te-launcher.test.mjs", "cue-report.test.mjs", "measure.test.mjs"]) {
      const run = spawnSync(process.execPath, ["--test", fileURLToPath(new URL(file, import.meta.url))], { env: { ...env, TMPDIR: temp, TEMP: temp, TMP: temp }, encoding: "utf8" });
      assert.equal(run.status, 0, run.stdout + run.stderr);
      const left = readdirSync(temp).filter((name) => name !== "node-compile-cache");
      assert.equal(left.length, 0, `${file} left ${left.length}: ${left.slice(0, 3).join(", ")}`);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("a sandbox carries the id of the process that made it", () => {
  const box = sandbox();
  box.remove();
  for (const dir of [box.dir, box.temp]) assert.ok(dir.includes(`-${process.pid}-`), dir);
});
