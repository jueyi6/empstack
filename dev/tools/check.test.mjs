import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
