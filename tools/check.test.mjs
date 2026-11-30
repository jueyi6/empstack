// tools/check.mjs reports a broken tree as problems, not as a stack trace.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });

// A git repo holding the tree's files as they are now, with the same modes.
function copyTree() {
  const dir = mkdtempSync(join(tmpdir(), "empstack check-"));
  const files = git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0").filter(Boolean);
  for (const f of files) {
    try {
      cpSync(join(root, f), join(dir, f));
    } catch {} // a tracked file deleted in the working tree
  }
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  const executable = git(root, "ls-files", "--stage").split("\n").filter((l) => l.startsWith("100755 ")).map((l) => l.split("\t")[1]);
  git(dir, "update-index", "--chmod=+x", ...executable);
  return dir;
}

test("a renamed switch file, a skill with no description and agents/.DS_Store are reported", () => {
  const dir = copyTree();
  try {
    renameSync(join(dir, "skills/empstack/playbooks/hillclimb.md"), join(dir, "skills/empstack/playbooks/hill-climb.md"));
    const skill = join(dir, "skills/grill/SKILL.md");
    writeFileSync(skill, readFileSync(skill, "utf8").replace(/^description:.*\r?\n/m, ""));
    writeFileSync(join(dir, "agents/.DS_Store"), "\0\0\0\x01Bud1");
    const run = spawnSync(process.execPath, [join(dir, "tools/check.mjs"), "--lint-only"], { cwd: dir, encoding: "utf8" });
    assert.doesNotMatch(run.stderr, /\n\s+at /, "check.mjs crashed");
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout, /^skills\/empstack\/playbooks\/hillclimb\.md: missing/m);
    assert.match(run.stdout, /^skills\/grill\/SKILL\.md: no description$/m);
    assert.doesNotMatch(run.stdout, /DS_Store/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
