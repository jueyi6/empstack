import { test } from "node:test";
import assert from "node:assert/strict";
import { blockers, checksOf, deleteArgs, dropBranch, installedShas, landBlockers, landedReleases, nextVersion, notesOf, repoOf, setVersion, stampChangelog, tagPlan, taggedCommit } from "./release.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import "../tests/no-git-env.mjs";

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
  assert.deepEqual(blockers({ ...view, isDraft: true }, "abc1234567"), ["the PR is a draft"]);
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
  const release = { version: "1.2.3", branch: "release/1.2.3", workflows: [], setsVersion: true };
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
  assert.ok(yml.includes("    if: contains(fromJSON('[\"failure\", \"cancelled\", \"timed_out\"]'), github.event.workflow_run.conclusion) && github.event.workflow_run.run_attempt < 5\n"));
  const script = yml.split("      - run: |\n")[1].split("\n  flaky:")[0].replace(/^ {10}/gm, "");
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

// release.mjs in a repository of its own, whose origin is a bare one beside it. `gh` is played by a stub that answers
// `pr view` with the fields asked for, and check.mjs by one that prints the environment it got.
function releaseRepo(use) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-release-"));
  const repo = join(dir, "repo");
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
  delete env.EMPSTACK_REQUIRE_MODULE_TEST;
  const put = (path, text) => (mkdirSync(dirname(join(repo, path)), { recursive: true }), writeFileSync(join(repo, path), text));
  const git = (...args) => execFileSync("git", args, { cwd: repo, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  try {
    for (const path of ["dev/tools/release.mjs", "dev/tools/measure.mjs", "dev/tools/frontmatter.mjs", "dev/tools/routing/lib.mjs", "plugin/hooks/lib/home.mjs", "plugin/hooks/lib/paths.mjs"]) {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      cpSync(new URL(`../../${path}`, import.meta.url), join(repo, path));
    }
    put("dev/tools/check.mjs", 'console.log(`module test required: ${process.env.EMPSTACK_REQUIRE_MODULE_TEST ?? "no"}`);\n');
    put("dev/tools/overlay-drift.mjs", "");
    put("dev/UPSTREAM.json", '{ "pstack": { "version": "0.1.0" } }\n');
    put("plugin/.claude-plugin/plugin.json", '{ "version": "0.1.0" }\n');
    put("CHANGELOG.md", "# Changelog\n\n## Unreleased\n\n- a fix\n");
    writeFileSync(join(dir, "gh.mjs"), `import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const real = cp.spawnSync;
const out = (stdout) => ({ status: 0, stdout, stderr: "" });
cp.spawnSync = (file, args, options) => {
  if (file !== "gh") return real(file, args, options);
  if (args[0] === "api") return out(real("git", ["ls-remote", "origin", "refs/heads/main"], options).stdout.split("\\t")[0]);
  const view = JSON.parse(process.env.VIEW);
  const asked = args[args.indexOf("--json") + 1].split(",");
  return out(args.includes("--jq") ? "MERGED" : JSON.stringify(Object.fromEntries(asked.map((k) => [k, view[k]]))));
};
syncBuiltinESMExports();
`);
    git("init", "-q", "-b", "main");
    git("init", "-q", "--bare", "-b", "main", join(dir, "origin.git"));
    git("remote", "add", "origin", "https://github.com/o/r.git");
    git("config", `url.${pathToFileURL(join(dir, "origin.git")).href}.insteadOf`, "https://github.com/o/r.git");
    git("add", "-A");
    git("commit", "-q", "-m", "first");
    git("push", "-q", "origin", "main");
    git("fetch", "-q", "origin");
    const release = (args, view, options) =>
      spawnSync(process.execPath, ["--import", pathToFileURL(join(dir, "gh.mjs")).href, join(repo, "dev", "tools", "release.mjs"), ...args], { cwd: repo, env: { ...env, VIEW: JSON.stringify(view ?? {}) }, encoding: "utf8", ...options });
    use({ put, git, release, origin: join(dir, "origin.git") });
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
const green = [{ __typename: "CheckRun", name: "ubuntu", status: "COMPLETED", conclusion: "SUCCESS" }];

test("prepare does not pass over a module test that could not run", () => {
  releaseRepo(({ release }) => {
    const r = release(["prepare"]);
    assert.match(r.stdout, /^module test required: 1$/m);
    assert.match(r.stdout, /^committed chore\(release\): 0\.1\.0\.1/m);
  });
});

test("Ctrl+C during prepare's check puts the version and the changelog back", { skip: process.platform === "win32" && "no process group to send it to" }, () => {
  releaseRepo(({ put, git, release }) => {
    // The terminal sends it to the whole group, release.mjs and the check alike.
    const slow = 'process.kill(0, "SIGINT");\nsetTimeout(() => {}, 10_000);\n';
    for (const [check, drift] of [[slow, ""], ["", slow]]) {
      put("dev/tools/check.mjs", check);
      put("dev/tools/overlay-drift.mjs", drift);
      git("add", "-A");
      git("commit", "-qm", "a slow program");
      const r = release(["prepare"], {}, { detached: true });
      assert.equal(git("status", "--porcelain"), "");
      assert.match(r.stderr, /are back as they were/);
    }
  });
});

test("a draft PR is held, and lands once it is ready", () => {
  releaseRepo(({ git, release }) => {
    release(["prepare"]);
    const sha = git("rev-parse", "HEAD");
    const view = { url: "u", state: "OPEN", isDraft: true, headRefOid: sha, statusCheckRollup: green };
    const main = () => git("ls-remote", "origin", "refs/heads/main").split("\t")[0];
    const held = release(["land", sha, "release/0.1.0.1"], view);
    assert.deepEqual([held.status, held.stderr.trim(), main() === sha], [1, "release: u: the PR is a draft", false]);
    const landed = release(["land", sha, "release/0.1.0.1"], { ...view, isDraft: false });
    assert.deepEqual([landed.status, landed.stderr, main() === sha], [0, "", true]);
  });
});

test("a commit on top of the release commit does not land, merged or not: the module test of prepare never saw it", () => {
  for (const merged of [false, true]) releaseRepo(({ put, git, release }) => {
    release(["prepare"]);
    put("plugin/hooks/running.ts", "// a fix after prepare\n");
    git("add", "-A");
    git("commit", "-q", "-m", "fix");
    if (merged) {
      git("branch", "fix");
      git("reset", "-q", "--hard", "HEAD~2");
      git("merge", "-q", "--no-ff", "-m", "merge", "fix");
    }
    const sha = git("rev-parse", "HEAD");
    const view = { url: "u", state: "OPEN", isDraft: false, headRefOid: sha, statusCheckRollup: green };
    const main = () => git("ls-remote", "origin", "refs/heads/main").split("\t")[0];
    const held = release(["land", sha, "release/0.1.0.1"], view);
    assert.deepEqual([held.status, held.stderr.trim(), main() === sha], [1, 'release: u: its head does not set a new version in plugin/.claude-plugin/plugin.json; run "prepare" after the last change', false]);
  });
});

test("a tag GitHub refuses keeps main where it was, so running land again releases both", () => {
  releaseRepo(({ git, release, origin }) => {
    release(["prepare"]);
    const sha = git("rev-parse", "HEAD");
    const view = { url: "u", state: "OPEN", isDraft: false, headRefOid: sha, statusCheckRollup: green };
    const remote = () => git("ls-remote", "origin", "refs/heads/main", "refs/tags/v0.1.0.1^{}").split("\n").map((l) => l.split("\t")[0]);
    const before = remote();
    writeFileSync(join(origin, "hooks", "update"), '#!/bin/sh\ncase "$1" in refs/tags/*) exit 1 ;; esac\n', { mode: 0o755 });
    const refused = release(["land", sha, "release/0.1.0.1"], view);
    assert.equal(refused.status, 1);
    assert.deepEqual(remote(), before);
    assert.equal(git("tag"), "", "a tag left here would block the version's next release commit");
    rmSync(join(origin, "hooks", "update"));
    const landed = release(["land", sha, "release/0.1.0.1"], view);
    assert.deepEqual([landed.status, landed.stderr, remote()], [0, "", [sha, sha]]);
  });
});

test("a check that passed only when run again names the failed jobs and tests in its summary", () => {
  const yml = readFileSync(new URL("../../.github/workflows/rerun.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const job = yml.split("\n  flaky:\n")[1];
  assert.match(job, /conclusion == 'success' &&[^]*run_attempt > 1/);
  const script = job.split("      - run: |\n")[1].replace(/^ {10}/gm, "");
  const stubs = `gh() {
    case "$*" in
      *attempts/1/jobs*) [ -n "$ONLY_CANCELLED" ] || printf '10\\tcheck (ubuntu-latest, 24)\\n' ;;
      *attempts/2/jobs*) [ -n "$ONLY_CANCELLED" ] || printf '20\\tshellcheck\\n' ;;
    esac
    return 0
  }
  curl() {
    case "$*" in */jobs/10/logs) printf '2026-12-21T14:44:43.8Z \\342\\234\\227 node --test: 9 pass, 1 fail\\n2026-12-21T14:44:43.8Z failed: a slow test | another\\n' ;; esac
  }
  `;
  const dir = mkdtempSync(join(tmpdir(), "empstack-flaky-"));
  try {
    writeFileSync(join(dir, "run.sh"), stubs + script);
    const said = (env) => spawnSync("sh", ["run.sh"], { cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: join(dir, "summary"), RUN: "5", ATTEMPT: "3", GH_REPO: "o/r", GH_TOKEN: "t", GITHUB_API_URL: "https://api", ONLY_CANCELLED: "", ...env } });
    const r = said({});
    assert.equal(r.status, 0, r.stderr);
    assert.match(readFileSync(join(dir, "summary"), "utf8"), /passed on attempt 3[^]*attempt 1: check \(ubuntu-latest, 24\)\n {2}a slow test \| another\nattempt 2: shellcheck\n/);
    // Runs that only waited for a runner in vain say nothing about a test.
    rmSync(join(dir, "failed"));
    assert.equal(said({ ONLY_CANCELLED: "1" }).stdout, "");
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("the workflow that may push main takes its actions by commit", () => {
  const yml = readFileSync(new URL("../../.github/workflows/ship.yml", import.meta.url), "utf8");
  const uses = [...yml.matchAll(/- uses: (.+)/g)].map((m) => m[1].trim());
  assert.ok(uses.length && uses.every((u) => /@[0-9a-f]{40} # v\d/.test(u)), uses.join(", "));
});
