import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import "../tests/no-git-env.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });

function copyTree() {
  const dir = mkdtempSync(join(tmpdir(), "empstack check-"));
  const files = git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0").filter(Boolean);
  for (const f of files) {
    try {
      cpSync(join(root, f), join(dir, f));
    } catch {}
  }
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  const executable = git(root, "ls-files", "--stage").split("\n").filter((l) => l.startsWith("100755 ")).map((l) => l.split("\t")[1]).filter((f) => existsSync(join(root, f)));
  git(dir, "update-index", "--chmod=+x", ...executable);
  return dir;
}

test("a renamed switch file, a skill with no description and agents/.DS_Store are reported", () => {
  const dir = copyTree();
  try {
    renameSync(join(dir, "plugin/skills/empstack/playbooks/hillclimb.md"), join(dir, "plugin/skills/empstack/playbooks/hill-climb.md"));
    const skill = join(dir, "plugin/skills/grill/SKILL.md");
    writeFileSync(skill, readFileSync(skill, "utf8").replace(/^description:.*\r?\n/m, ""));
    writeFileSync(join(dir, "plugin/agents/.DS_Store"), "\0\0\0\x01Bud1");
    const run = spawnSync(process.execPath, [join(dir, "dev/tools/check.mjs"), "--lint-only"], { cwd: dir, encoding: "utf8" });
    assert.doesNotMatch(run.stderr, /\n\s+at /, "check.mjs crashed");
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout, /^plugin\/skills\/empstack\/playbooks\/hillclimb\.md: missing/m);
    assert.match(run.stdout, /^plugin\/skills\/grill\/SKILL\.md: no description$/m);
    assert.doesNotMatch(run.stdout, /DS_Store/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a reach rule that loses its measured phrase and a hyphenated child ticket are reported", () => {
  const dir = copyTree();
  try {
    const build = join(dir, "plugin/skills/empstack/references/build.md");
    writeFileSync(build, readFileSync(build, "utf8").replace(" A small diff that leaves a caller broken is unfinished.", ""));
    const grill = join(dir, "plugin/skills/grill/SKILL.md");
    writeFileSync(grill, readFileSync(grill, "utf8") + "\nSplit it into child-tickets.\n");
    const run = spawnSync(process.execPath, [join(dir, "dev/tools/check.mjs"), "--lint-only"], { cwd: dir, encoding: "utf8" });
    assert.doesNotMatch(run.stderr, /\n\s+at /, "check.mjs crashed");
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout, /^plugin\/skills\/empstack\/references\/build\.md: lacks the reach rule line/m);
    assert.match(run.stdout, /^plugin\/skills\/grill\/SKILL\.md\b.*forbidden term .*child/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a playbook path given from the skill's root, a PR body rule worker.md words apart, a stale skill or playbook count and an unlisted .mjs and .py tool are reported", () => {
  const dir = copyTree();
  try {
    const edit = (file, from, to) => writeFileSync(join(dir, file), readFileSync(join(dir, file), "utf8").replace(from, to));
    edit("plugin/skills/empstack/playbooks/babysit.md", "`../scripts/watch-pr/watch-pr`", "`scripts/watch-pr/watch-pr`");
    edit("plugin/skills/empstack/worker.md", "40 lines at most", "30 lines at most");
    edit("docs/features.md", /The other \d+ skills and commands/, "The other 0 skills and commands");
    edit("README.md", /one of \d+ playbooks/, "one of 23 playbooks");
    edit("README.md", /shows \d+ of/, "shows 0 of");
    edit("README.md", /All \d+ playbooks/, "All 0 playbooks");
    edit("README.ko.md", /\d+개만 보이고/, "0개만 보이고");
    edit("README.ko.md", /플레이북 \d+개 중/, "플레이북 0개 중");
    edit("README.ko.md", /플레이북 \d+개와/, "플레이북 0개와");
    edit("docs/features.md", /listing shows \d+ skills/, "listing shows 0 skills");
    edit("docs/features.ko.md", /나머지 스킬과 명령 \d+개/, "나머지 스킬과 명령 0개");
    edit("docs/features.ko.md", /목록에는 \d+개만/, "목록에는 0개만");
    edit("docs/playbooks-and-skills.md", /^\d+ short rules/m, "0 short rules");
    edit("docs/playbooks-and-skills.ko.md", /짧은 규칙 \d+개/, "짧은 규칙 0개");
    writeFileSync(join(dir, "dev/tools/new-tool.mjs"), "#!/usr/bin/env node\n");
    writeFileSync(join(dir, "dev/tools/new-tool.py"), "#!/usr/bin/env python3\n");
    const run = spawnSync(process.execPath, [join(dir, "dev/tools/check.mjs"), "--lint-only"], { cwd: dir, encoding: "utf8" });
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout, /^plugin\/skills\/empstack\/playbooks\/babysit\.md: line \d+: scripts\/watch-pr\/watch-pr is not there from this file's folder$/m);
    assert.match(run.stdout, /^plugin\/skills\/empstack\/worker\.md: its PR body rule \(30 lines at most: Why, What changed, Scope, Tradeoffs, Blast Radius, Verification\) differs from playbooks\/opening-a-pr\.md \(40 lines at most: /m);
    assert.match(run.stdout, /^docs\/features\.md: .+ gives 0; the plugin folder gives \d+$/m);
    assert.match(run.stdout, /^README\.md: .+ gives 23; the plugin folder gives \d+$/m);
    const stale = {};
    for (const [, file] of run.stdout.matchAll(/^(\S+): .+; the plugin folder gives /gm)) stale[file] = (stale[file] ?? 0) + 1;
    assert.deepEqual(stale, { "README.md": 3, "README.ko.md": 3, "docs/features.md": 2, "docs/features.ko.md": 2, "docs/playbooks-and-skills.md": 1, "docs/playbooks-and-skills.ko.md": 1 });
    assert.match(run.stdout, /^docs\/development\.md: the layout table lacks dev\/tools\/new-tool\.mjs$/m);
    assert.match(run.stdout, /^docs\/development\.ko\.md: the layout table lacks dev\/tools\/new-tool\.mjs$/m);
    assert.match(run.stdout, /^docs\/development\.md: the layout table lacks dev\/tools\/new-tool\.py$/m);
    assert.match(run.stdout, /^docs\/development\.ko\.md: the layout table lacks dev\/tools\/new-tool\.py$/m);
    assert.doesNotMatch(run.stdout, /lacks dev\/tools\/te-patterns\.py/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a token table the README's picture was not drawn from, or whose percentage is wrong, is reported", () => {
  const dir = copyTree();
  try {
    const lint = (file, from, to) => {
      const path = join(dir, file);
      const before = readFileSync(path, "utf8");
      assert.match(before, from);
      writeFileSync(path, before.replace(from, to));
      const run = spawnSync(process.execPath, [join(dir, "dev/tools/check.mjs"), "--lint-only"], { cwd: dir, encoding: "utf8" });
      writeFileSync(path, before);
      assert.equal(run.status, 1, run.stdout + run.stderr);
      return run.stdout;
    };
    const moved = lint("README.md", /\| ([\d,]+)( \(\d+% less\) \|)/, (_, n, rest) => `| ${(Number(n.replace(/,/g, "")) + 1).toLocaleString("en-US")}${rest}`);
    assert.match(moved, /^assets\/tokens-en-light\.svg: differs from the README's token table/m);
    assert.doesNotMatch(moved, /tokens-ko/);
    assert.match(lint("README.ko.md", /\(\d+% 적음\)/, "(1% 적음)"), /^README\.md: .+\(1% 적음\) is \d+% below \d+$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("a workflow that drops Node 24 or EMPSTACK_REQUIRE_TE is reported", () => {
  const dir = copyTree();
  try {
    const file = join(dir, ".github/workflows/check.yml");
    writeFileSync(file, readFileSync(file, "utf8").replace("node: [22.18.0, 24]", "node: [22.18.0]").replace(/^\s*EMPSTACK_REQUIRE_TE: 1\r?\n/m, ""));
    const run = spawnSync(process.execPath, [join(dir, "dev/tools/check.mjs"), "--lint-only"], { cwd: dir, encoding: "utf8" });
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout, /^\.github\/workflows\/check\.yml: the check job's matrix does not run Node 24$/m);
    assert.match(run.stdout, /^\.github\/workflows\/check\.yml: the check job does not set EMPSTACK_REQUIRE_TE: 1/m);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

// A claude on PATH that answers `--version` with FAKE_VERSION, `plugin test` with FAKE_CODE and FAKE_STDERR, and `plugin validate` so with no type error.
function fakeClaude(dir) {
  mkdirSync(dir, { recursive: true });
  if (process.platform === "win32") {
    writeFileSync(join(dir, "claude.cmd"), '@echo off\r\nif "%~1"=="--version" exit /b %FAKE_VERSION%\r\necho Validating hooks: x\r\necho %FAKE_STDERR% 1>&2\r\nexit /b %FAKE_CODE%\r\n');
  } else {
    writeFileSync(join(dir, "claude"), '#!/bin/sh\n[ "$1" = --version ] && exit "$FAKE_VERSION"\necho "Validating hooks: x"\necho "$FAKE_STDERR" >&2\nexit "$FAKE_CODE"\n', { mode: 0o755 });
  }
  return dir;
}

function gate(dir, bin, vars, args = ["--skip-node-tests"]) {
  // Its own temp folder, so the log of a real module test run stays as that run left it.
  const env = { ...process.env, TMPDIR: bin, TMP: bin, TEMP: bin, PATH: `${bin}${delimiter}${process.env.PATH}`, CI: "", EMPSTACK_REQUIRE_MODULE_TEST: "", FAKE_VERSION: "0", FAKE_CODE: "0", FAKE_STDERR: "", ...vars };
  return spawnSync(process.execPath, [join(dir, "dev/tools/check.mjs"), ...args], { cwd: dir, env, encoding: "utf8" });
}

test("a check that could not run is named on the last line, and EMPSTACK_REQUIRE_MODULE_TEST=1 or CI fails it", () => {
  const dir = copyTree();
  const bin = fakeClaude(join(dir, "fake-bin"));
  try {
    const noClaude = gate(dir, bin, { FAKE_VERSION: "1" });
    assert.equal(noClaude.status, 0, noClaude.stdout + noClaude.stderr);
    assert.match(noClaude.stdout.trim().split("\n").at(-1), /^ok: .*\(skipped, .*module test: claude is not on PATH/);

    const off = gate(dir, bin, { FAKE_CODE: "1", FAKE_STDERR: "hooks modules are turned off here" });
    assert.equal(off.status, 0, off.stdout + off.stderr);
    assert.match(off.stdout.trim().split("\n").at(-1), /^ok: .*Claude Code's type check: hooks modules are turned off here.*module test: hooks modules are turned off here/);

    const required = gate(dir, bin, { FAKE_VERSION: "1", EMPSTACK_REQUIRE_MODULE_TEST: "1" });
    assert.equal(required.status, 1, required.stdout + required.stderr);
    assert.match(required.stdout, /^module test did not run \(claude is not on PATH\) and EMPSTACK_REQUIRE_MODULE_TEST=1 is set$/m);

    // The copy has no node_modules, so no tsc.
    const ci = gate(dir, bin, { CI: "true" });
    assert.equal(ci.status, 1, ci.stdout + ci.stderr);
    assert.match(ci.stdout, /^hooks typecheck did not run \(tsc is not installed .*\) and CI is set$/m);

    const failed = gate(dir, bin, { FAKE_CODE: "1", FAKE_STDERR: "boom" });
    assert.equal(failed.status, 1, failed.stdout + failed.stderr);
    assert.match(failed.stdout, /^claude plugin test failed$/m);

    const passed = gate(dir, bin, {});
    assert.equal(passed.status, 0, passed.stdout + passed.stderr);
    assert.doesNotMatch(passed.stdout.trim().split("\n").at(-1), /module test/);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

const dropTests = (dir) => {
  for (const file of git(dir, "ls-files", "-z", "*.test.mjs", "*.test.ts").split("\0")) if (file && !file.startsWith("plugin/te/")) rmSync(join(dir, file));
};

test("a passing test that leaves a folder in the temp folder fails the check, by the folder's name", () => {
  const dir = copyTree();
  const bin = fakeClaude(join(dir, "fake-bin"));
  dropTests(dir);
  const write = (body) => writeFileSync(join(dir, "leaves.test.mjs"), `import { mkdirSync, rmSync } from "node:fs";\nimport { tmpdir } from "node:os";\nimport { join } from "node:path";\nimport { test } from "node:test";\ntest("makes a folder", () => {\n  mkdirSync(join(tmpdir(), "left-behind"));\n${body}});\n`);
  try {
    // Under this file's own `node --test`, that of the check would run no file.
    const check = () => gate(dir, bin, { NODE_TEST_CONTEXT: undefined }, []);
    write("");
    const left = check();
    assert.match(left.stdout, /^✓ node --test: 1 pass, 0 fail$/m, left.stdout + left.stderr);
    assert.equal(left.status, 1, left.stdout + left.stderr);
    assert.match(left.stdout, /^tests left 1 in the temp folder: left-behind\b/m);
    write('  rmSync(join(tmpdir(), "left-behind"), { recursive: true });\n');
    const clean = check();
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

// Windows ends a process without a signal it could answer; there the next check removes the folders.
test("a check that is stopped takes its temp folders and its tests with it", { skip: process.platform === "win32" }, async () => {
  const dir = copyTree();
  const temp = join(dir, "own-temp");
  mkdirSync(temp);
  const pids = join(dir, "test-pid");
  dropTests(dir);
  writeFileSync(join(dir, "slow.test.mjs"), `import { writeFileSync } from "node:fs";\nimport { test } from "node:test";\ntest("slow", async () => {\n  writeFileSync(${JSON.stringify(pids)}, String(process.pid));\n  await new Promise((done) => setTimeout(done, 60_000));\n});\n`);
  try {
    const { NODE_TEST_CONTEXT, ...env } = process.env;
    const check = spawn(process.execPath, [join(dir, "dev/tools/check.mjs")], { cwd: dir, env: { ...env, TMPDIR: temp }, stdio: "ignore" });
    const over = new Promise((done) => check.on("close", (code, signal) => done(signal ?? code)));
    while (!existsSync(pids) && check.exitCode === null) await new Promise((done) => setTimeout(done, 50));
    assert.equal(readdirSync(temp).filter((name) => name.startsWith("empstack ")).length, 2);
    check.kill("SIGTERM");
    assert.equal(await over, 143);
    assert.deepEqual(readdirSync(temp).filter((name) => name.startsWith("empstack ")), []);
    // A killed process stays listed until its new parent has taken note of it.
    const isRunning = () => /^[^Z\s]/.test(spawnSync("ps", ["-o", "stat=", "-p", readFileSync(pids, "utf8")], { encoding: "utf8" }).stdout.trim());
    for (let i = 0; i < 40 && isRunning(); i++) await new Promise((done) => setTimeout(done, 50));
    assert.equal(isRunning(), false);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
