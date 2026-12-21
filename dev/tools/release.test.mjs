import { test } from "node:test";
import assert from "node:assert/strict";
import { blockers, checksOf, deleteArgs, dropBranch, installedShas, landBlockers, landedReleases, nextVersion, notesOf, repoOf, setVersion, stampChangelog, tagPlan, taggedCommit } from "./release.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("the next version adds to empstack's own number, or starts at pstack's after a port", () => {
  assert.equal(nextVersion("0.15.51.12", "0.15.51"), "0.15.51.13");
  assert.equal(nextVersion("0.15.51", "0.15.51"), "0.15.51.1");
  assert.equal(nextVersion("0.15.51.12", "0.15.52"), "0.15.52");
});

test("the release takes the Unreleased entry under its version and date", () => {
  const text = "# Changelog\n\n## Unreleased\n\n### Fixed\n\n- a fix\n\n## 0.1.1 (2026-01-01)\n\n- old\n";
  assert.equal(stampChangelog(text, "0.1.2", "2026-12-15"), "# Changelog\n\n## 0.1.2 (2026-12-15)\n\n### Fixed\n\n- a fix\n\n## 0.1.1 (2026-01-01)\n\n- old\n");
  assert.throws(() => stampChangelog("# Changelog\n\n## 0.1.1 (2026-01-01)\n\n- old\n", "0.1.2", "d"), /no "## Unreleased"/);
  assert.throws(() => stampChangelog("# Changelog\n\n## Unreleased\n\n## 0.1.1 (2026-01-01)\n", "0.1.2", "d"), /empty/);
  assert.throws(() => stampChangelog(text, "0.1.1", "d"), /already/);
  const crlf = text.replace(/\n/g, "\r\n");
  assert.equal(stampChangelog(crlf, "0.1.2", "2026-12-15"), stampChangelog(text, "0.1.2", "2026-12-15").replace(/\n/g, "\r\n"));
  assert.throws(() => stampChangelog("# Changelog\r\n\r\n## Unreleased\r\n\r\n## 0.1.1 (d)\r\n", "0.1.2", "d"), /empty/);
  assert.equal(stampChangelog("# Changelog\n\n## Unreleased\n\n- first\n", "0.1.0", "d"), "# Changelog\n\n## 0.1.0 (d)\n\n- first\n", "Unreleased as the only entry");
  assert.throws(() => stampChangelog("# Changelog\n\n## Unreleased\n\n", "0.1.0", "d"), /empty/);
});

test("only the manifest's version changes", () => {
  const manifest = '{\n  "name": "empstack",\n  "version": "0.15.51.12",\n  "keywords": ["version"]\n}\n';
  assert.equal(setVersion(manifest, "0.15.51.13"), manifest.replace("0.15.51.12", "0.15.51.13"));
  assert.throws(() => setVersion('{ "name": "x" }', "1"), /no "version"/);
});

test("a version's notes are its CHANGELOG section, up to the next version", () => {
  const text = "# Changelog\n\n## 0.1.2 (2026-12-15)\n\n### Fixed\n\n- a fix\n\n## 0.1.1 (2026-01-01)\n\n- old\n";
  assert.equal(notesOf(text, "0.1.2"), "### Fixed\n\n- a fix");
  assert.equal(notesOf(text, "0.1.1"), "- old");
  assert.equal(notesOf(text, "0.1"), "");
});

test("the GitHub repository comes from an https or ssh remote", () => {
  assert.equal(repoOf("https://github.com/jueyi6/empstack.git"), "jueyi6/empstack");
  assert.equal(repoOf("https://github.com/jueyi6/empstack\n"), "jueyi6/empstack");
  assert.equal(repoOf("git@github.com:jueyi6/empstack.git"), "jueyi6/empstack");
  assert.equal(repoOf("C:/repos/empstack"), null);
});

test("checks that have not finished wait, and finished ones fail unless they passed or were skipped", () => {
  const run = (name, status, conclusion) => ({ __typename: "CheckRun", name, status, conclusion });
  const green = [run("ubuntu", "COMPLETED", "SUCCESS"), run("lint", "COMPLETED", "SKIPPED"), { __typename: "StatusContext", context: "ci/x", state: "SUCCESS" }];
  assert.deepEqual(checksOf(green), { waiting: [], failed: [] });
  assert.deepEqual(checksOf([]), { waiting: ["no check has started"], failed: [] });
  assert.deepEqual(checksOf([...green, run("macos", "IN_PROGRESS", ""), run("windows", "COMPLETED", "FAILURE"), { __typename: "StatusContext", context: "ci/y", state: "PENDING" }]), {
    waiting: ["macos", "ci/y"],
    failed: ["windows"],
  });
  for (const conclusion of ["CANCELLED", "STALE", "TIMED_OUT", "ACTION_REQUIRED"]) assert.deepEqual(checksOf([run("x", "COMPLETED", conclusion)]).failed, ["x"]);
  assert.deepEqual(checksOf([{ __typename: "StatusContext", context: "ci/z", state: "ERROR" }]).failed, ["ci/z"]);
});

test("main moves only for the open PR whose head is HEAD and whose checks all passed", () => {
  const green = [{ __typename: "CheckRun", name: "ubuntu", status: "COMPLETED", conclusion: "SUCCESS" }];
  const view = { url: "u", state: "OPEN", headRefOid: "abc1234567", statusCheckRollup: green };
  assert.deepEqual(blockers(view, "abc1234567"), []);
  assert.deepEqual(blockers({ ...view, state: "CLOSED" }, "abc1234567"), ["the PR is closed"]);
  assert.deepEqual(blockers({ ...view, headRefOid: "def7654321" }, "abc1234567"), ["the PR's head is def7654, not HEAD abc1234"]);
  assert.deepEqual(blockers({ ...view, statusCheckRollup: [] }, "abc1234567"), ["no check has started waiting"]);
});

test("every installed copy of the plugin is read, any scope", () => {
  const installed = { version: 2, plugins: { "empstack@empstack": [{ scope: "user", gitCommitSha: "a" }, { scope: "project", gitCommitSha: "b" }], "x@y": [{ gitCommitSha: "c" }] } };
  assert.deepEqual(installedShas(installed, "empstack@empstack"), ["a", "b"]);
  assert.deepEqual(installedShas(installed, "nope@none"), []);
});

test("a release tag is made once and never moved", () => {
  assert.equal(tagPlan("v1.0.0.1", "", "abc1234567"), "create");
  assert.equal(tagPlan("v1.0.0.1", "abc1234567", "abc1234567"), "keep");
  assert.throws(() => tagPlan("v1.0.0.1", "def7654321", "abc1234567"), /v1\.0\.0\.1 already points at def7654/);
});

test("a tag on GitHub names its commit, peeled when the tag is annotated", () => {
  assert.equal(taggedCommit("d4ca2e3\trefs/tags/v2.40.0\n73876f4\trefs/tags/v2.40.0^{}\n"), "73876f4");
  assert.equal(taggedCommit("e297345\trefs/tags/v2.0.0\n"), "e297345");
  assert.equal(taggedCommit(""), "");
});

test("the ship workflow lands a release branch named for its version, unless the release changes a workflow", () => {
  const green = [{ __typename: "CheckRun", name: "ubuntu", status: "COMPLETED", conclusion: "SUCCESS" }];
  const view = { url: "u", state: "OPEN", headRefOid: "abc1234567", statusCheckRollup: green };
  const release = { version: "1.2.3", branch: "release/1.2.3", workflows: [] };
  assert.deepEqual(landBlockers(release, view, "abc1234567"), []);
  assert.deepEqual(landBlockers({ ...release, branch: "release/1.2.4" }, view, "abc1234567"), ["release/1.2.4 is not release/1.2.3"]);
  assert.deepEqual(landBlockers({ ...release, workflows: [".github/workflows/check.yml"] }, view, "abc1234567"), [
    "the release changes .github/workflows/check.yml, which the workflow's token may not push; run node dev/tools/release.mjs ship",
  ]);
  assert.deepEqual(landBlockers(release, { ...view, state: "MERGED" }, "abc1234567"), ["the PR is merged"]);
});

test("a landed release's branch goes only once GitHub shows its PR merged, and a branch that stays fails nothing", () => {
  const go = (states, removed = true) => {
    const did = [];
    const said = dropBranch("release/1.2.3", { state: () => (did.push("state"), states.length > 1 ? states.shift() : states[0]), remove: () => (did.push("remove"), removed), wait: () => did.push("wait") }, 3);
    return [did.join(" "), said];
  };
  assert.deepEqual(go(["OPEN", "MERGED"]), ["state wait state remove", "deleted release/1.2.3"]);
  assert.deepEqual(go(["OPEN"]), ["state wait state wait state", "release/1.2.3 stays: GitHub does not show its PR merged yet"]);
  assert.deepEqual(go(["MERGED"], false), ["state remove", "release/1.2.3 stays: GitHub did not delete it"]);
});

test("a release branch that moved past the landed commit is not deleted", () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-release-"));
  try {
    const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    git("init", "-q");
    git("init", "-q", "--bare", "origin.git");
    git("remote", "add", "origin", "./origin.git");
    git("commit", "-q", "--allow-empty", "-m", "landed");
    const landed = git("rev-parse", "HEAD");
    git("commit", "-q", "--allow-empty", "-m", "later");
    const remove = () => spawnSync("git", deleteArgs("release/1.2.3", landed), { cwd: dir }).status === 0;
    const heads = () => git("ls-remote", "--heads", "origin");
    git("push", "-q", "origin", "HEAD:refs/heads/release/1.2.3");
    assert.equal(remove(), false);
    assert.match(heads(), /release\/1\.2\.3$/);
    git("push", "-q", "--force", "origin", `${landed}:refs/heads/release/1.2.3`);
    assert.equal(remove(), true);
    assert.equal(heads(), "");
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("every release branch whose commits are in the landed one is up for deletion, and no other", () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-release-"));
  try {
    const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    git("init", "-q");
    git("init", "-q", "--bare", "origin.git");
    git("remote", "add", "origin", "./origin.git");
    const commit = (m) => (git("commit", "-q", "--allow-empty", "-m", m), git("rev-parse", "HEAD"));
    const first = commit("first");
    const landed = commit("landed");
    const later = commit("later");
    git("push", "-q", "origin", `${first}:refs/heads/release/1.2.2`, `${landed}:refs/heads/release/1.2.3`, `${later}:refs/heads/release/1.2.4`, `${first}:refs/heads/topic`);
    assert.deepEqual(landedReleases(landed, dir), [["release/1.2.2", first], ["release/1.2.3", landed]]);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("the ship workflow runs only after this repository's own release PR passed its checks", () => {
  const yml = readFileSync(new URL("../../.github/workflows/ship.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const guards = [
    "github.event.workflow_run.conclusion == 'success'",
    "github.event.workflow_run.event == 'pull_request'",
    "startsWith(github.event.workflow_run.head_branch, 'release/')",
    "github.event.workflow_run.head_repository.full_name == github.repository",
  ];
  assert.ok(yml.includes(`    if: >-\n      ${guards.join(" &&\n      ")}\n`));
  // The code that pushes main is main's own, never the PR's.
  assert.doesNotMatch(yml, /^\s*ref:/m);
});

test("a check run that failed or was cancelled runs again by itself while it is its branch's last commit", () => {
  const yml = readFileSync(new URL("../../.github/workflows/rerun.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.ok(yml.includes("    if: github.event.workflow_run.conclusion != 'success' && github.event.workflow_run.run_attempt < 5\n"));
  const script = yml.split("      - run: |\n")[1].replace(/^ {10}/gm, "");
  // One job failed and another found no runner; `gh` stands in for GitHub.
  const gh = `gh() {
    case "$*" in
      *git/ref/heads/*) [ -n "$TIP" ] && echo "$TIP" ;;
      *attempts/*) printf '1 failure 10\\n2 cancelled 0\\n' ;;
      "run rerun"*) echo "RERUN $*" ;;
    esac
  }
  `;
  const dir = mkdtempSync(join(tmpdir(), "empstack-rerun-"));
  try {
    writeFileSync(join(dir, "run.sh"), gh + script);
    const runs = (TIP) => spawnSync("sh", ["run.sh"], { cwd: dir, encoding: "utf8", env: { ...process.env, TIP, SHA: "aaa", RUN: "7", ATTEMPT: "1", BRANCH: "release/1.2.3", HEAD_REPO: "o/r", GH_REPO: "o/r" } });
    assert.match(runs("aaa").stdout, /^RERUN run rerun 7 --failed$/m);
    for (const tip of ["bbb", ""]) {
      const r = runs(tip);
      assert.deepEqual([r.status, /RERUN/.test(r.stdout)], [0, false]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
