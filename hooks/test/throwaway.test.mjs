import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { events, runGuard } from "./run.mjs";

const lab = () => mkdtempSync(join(tmpdir(), "empstack-throwaway-"));
const ignore = (dir) => join(dir, ".empstack", ".gitignore");
const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });
const toolCallIn = (cwd) => runGuard({ ...events.PostToolUse, cwd });

test("after a tool call from a subfolder, git lists no .empstack folder there or at the root", () => {
  const repo = lab();
  git(repo, "init", "-q");
  for (const dir of [repo, join(repo, "src")]) {
    mkdirSync(join(dir, ".empstack"), { recursive: true });
    writeFileSync(join(dir, ".empstack", "notes.md"), "x\n");
  }
  assert.notEqual(git(repo, "status", "--porcelain").stdout, "");
  toolCallIn(join(repo, "src"));
  assert.equal(git(repo, "status", "--porcelain").stdout, "");
});

test("a worktree's .git file marks the checkout root", () => {
  const worktree = lab();
  writeFileSync(join(worktree, ".git"), "gitdir: /elsewhere/.git/worktrees/wt\n");
  mkdirSync(join(worktree, ".empstack"));
  toolCallIn(worktree);
  assert.equal(readFileSync(ignore(worktree), "utf8"), "*\n");
});

test("no .empstack folder is made, and an existing .empstack/.gitignore stays as it is", () => {
  const repo = lab();
  mkdirSync(join(repo, ".git"));
  toolCallIn(repo);
  assert.equal(existsSync(join(repo, ".empstack")), false);
  mkdirSync(join(repo, ".empstack"));
  writeFileSync(ignore(repo), "own\n");
  toolCallIn(repo);
  assert.equal(readFileSync(ignore(repo), "utf8"), "own\n");
});
