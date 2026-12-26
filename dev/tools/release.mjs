#!/usr/bin/env node
// empstack's release, from main with a clean tree: local checks, then a PR whose
// CI on three OSes gates main, then a fast-forward. It never force-pushes.
//   node dev/tools/release.mjs prepare [<version>] [--trailer <line>]...
//       moves CHANGELOG.md's "## Unreleased" under the version (the next one by default)
//       and today's date, sets it in plugin.json, runs check.mjs and commits
//       "chore(release): <version>". A failed check, or a module test that could not run, puts both files back. Before the commit it prints what the
//       system prompt overlay's table takes off this machine's Claude Code (dev/tools/overlay-drift.mjs); that only warns.
//   node dev/tools/release.mjs pr [--body-file <path>]
//       brings the installed plugin to HEAD, which must be the commit that set the version, pushes it to
//       release/<version> and opens a PR to main, or names the one open. The body defaults to the version's
//       CHANGELOG section. Once every check on that PR passes, .github/workflows/ship.yml runs "land".
//   node dev/tools/release.mjs land <sha> <branch>
//       in that workflow: fast-forwards GitHub's main to the PR's head, tags it v<version> and deletes every release
//       branch whose commits that took in: the PR's own, and any earlier release's still there. A draft PR does not land:
//       that holds a release after "pr". Marked ready again, it lands by a rerun of the ship workflow or by "ship".
//       A head that is not the commit that set the version does not land either: the module test, which CI cannot run, never saw it.
//   node dev/tools/release.mjs ship
//       by hand, for a release the workflow cannot land, such as one that changes a workflow: lands it from
//       local main, then confirms that local main, origin/main, GitHub's main, the installed copy and the tag
//       v<version> are all HEAD, and deletes those branches as land does. The tag is plain git: `claude plugin tag` refuses a version of four numbers.
// Needs git and a signed-in gh; pr and ship also need claude on PATH.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { claudeDir } from "../../plugin/hooks/lib/home.mjs";
import { isMain, root } from "./measure.mjs";
import { claudeSync } from "./routing/lib.mjs";

const MANIFEST = "plugin/.claude-plugin/plugin.json";
const CHANGELOG = "CHANGELOG.md";
const MARKETPLACE = "empstack";
const PLUGIN = `empstack@${MARKETPLACE}`;
const NOT_THE_RELEASE_COMMIT = `does not set a new version in ${MANIFEST}; run "prepare" after the last change`;
const PASSED = new Set(["SUCCESS", "SKIPPED", "NEUTRAL"]);

// pstack's version after a port, then <pstack>.1, .2 for releases of empstack's own changes.
export function nextVersion(current, pstack) {
  if (current === pstack) return `${pstack}.1`;
  if (current.startsWith(`${pstack}.`)) return `${pstack}.${Number(current.slice(pstack.length + 1)) + 1}`;
  return pstack;
}

export function stampChangelog(text, version, date) {
  if (text.includes(`\n## ${version} (`)) throw new Error(`CHANGELOG.md already has "## ${version}"`);
  const m = /^## Unreleased[ \t]*\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text);
  if (!m) throw new Error('CHANGELOG.md has no "## Unreleased" entry');
  if (!m[1].trim()) throw new Error('the "## Unreleased" entry in CHANGELOG.md is empty');
  return `${text.slice(0, m.index)}## ${version} (${date})${text.slice(m.index + "## Unreleased".length)}`;
}

export function setVersion(manifest, version) {
  const re = /("version"\s*:\s*)"[^"]*"/;
  if (!re.test(manifest)) throw new Error(`${MANIFEST} has no "version"`);
  return manifest.replace(re, `$1"${version}"`);
}

export function notesOf(changelog, version) {
  const start = changelog.indexOf(`\n## ${version} (`);
  if (start < 0) return "";
  const body = changelog.slice(changelog.indexOf("\n", start + 1) + 1);
  const end = body.search(/^## /m);
  return (end < 0 ? body : body.slice(0, end)).trim();
}

export const repoOf = (url) => /github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(url.trim())?.[1] ?? null;

// `rollup` is gh's statusCheckRollup: check runs and commit statuses.
export function checksOf(rollup) {
  const waiting = [];
  const failed = [];
  for (const c of rollup) {
    const status = c.__typename === "StatusContext";
    const done = status ? !["PENDING", "EXPECTED"].includes(c.state) : c.status === "COMPLETED";
    if (!done) waiting.push(c.name ?? c.context);
    else if (!PASSED.has(status ? c.state : c.conclusion)) failed.push(c.name ?? c.context);
  }
  if (!rollup.length) waiting.push("no check has started");
  return { waiting, failed };
}

const VIEW = "url,state,isDraft,headRefOid,statusCheckRollup";

// What keeps main from moving to `sha`, from gh pr view's VIEW fields.
export function blockers(view, sha) {
  const { failed, waiting } = checksOf(view.statusCheckRollup ?? []);
  return [
    ...(view.state === "OPEN" ? [] : [`the PR is ${String(view.state).toLowerCase()}`]),
    ...(view.isDraft ? ["the PR is a draft"] : []),
    ...(view.headRefOid === sha ? [] : [`the PR's head is ${String(view.headRefOid).slice(0, 7)}, not HEAD ${sha.slice(0, 7)}`]),
    ...failed.map((n) => `${n} failed`),
    ...waiting.map((n) => `${n} waiting`),
  ];
}

// What keeps the ship workflow from landing `sha`: also a branch not named for its version, a commit after the
// one that set it, and a change under .github/workflows, which GitHub takes from no workflow's token.
export function landBlockers({ version, branch, workflows, setsVersion }, view, sha) {
  return [
    ...(setsVersion ? [] : [`its head ${NOT_THE_RELEASE_COMMIT}`]),
    ...(branch === `release/${version}` ? [] : [`${branch} is not release/${version}`]),
    ...workflows.map((f) => `the release changes ${f}, which the workflow's token may not push; run node dev/tools/release.mjs ship`),
    ...blockers(view, sha),
  ];
}

// `existing` is the commit the tag names now, "" when there is none.
export function tagPlan(tag, existing, sha) {
  if (!existing) return "create";
  if (existing === sha) return "keep";
  throw new Error(`tag ${tag} already points at ${existing.slice(0, 7)}, not HEAD ${sha.slice(0, 7)}`);
}

// From `git ls-remote origin refs/tags/<tag> refs/tags/<tag>^{}`: only an annotated tag has the ^{} line.
export function taggedCommit(lsRemote) {
  const lines = lsRemote.split("\n").filter(Boolean).map((l) => l.split(/\s+/));
  return (lines.find(([, ref]) => ref.endsWith("^{}")) ?? lines[0])?.[0] ?? "";
}

export const installedShas = (installed, id) => (installed.plugins?.[id] ?? []).map((e) => e.gitCommitSha);

// Deletes the branch only while it is at `sha`, so a commit pushed to it since is not lost.
export const deleteArgs = (branch, sha) => ["push", `--force-with-lease=refs/heads/${branch}:${sha}`, "origin", `:refs/heads/${branch}`];

// GitHub marks the PR merged a moment after main takes its commits; a branch deleted before that would leave the PR closed instead.
export function dropBranch(branch, { state, remove, wait }, tries = 10) {
  for (let i = 0; i < tries; i++) {
    if (i) wait();
    if (state() === "MERGED") return remove() ? `deleted ${branch}` : `${branch} stays: GitHub did not delete it`;
  }
  return `${branch} stays: GitHub does not show its PR merged yet`;
}

// [branch, tip] of each release/* on origin whose tip `sha` holds: a later release lands an earlier one's commits too.
export function landedReleases(sha, cwd = root) {
  const git = (...args) => spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  return (git("ls-remote", "--heads", "origin", "refs/heads/release/*").stdout ?? "")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(/\s+/))
    .filter(([tip]) => git("merge-base", "--is-ancestor", tip, sha).status === 0)
    .map(([tip, ref]) => [ref.slice("refs/heads/".length), tip]);
}

function stop(message) {
  console.error(`release: ${message}`);
  process.exit(1);
}

function run(file, args, options = {}) {
  const r = spawnSync(file, args, { cwd: root, encoding: "utf8", windowsHide: true, maxBuffer: 1 << 26, ...options });
  if (r.error || r.status !== 0) stop(`${file} ${args.join(" ")} failed: ${(r.stderr || r.error?.message || "").trim()}`);
  return (r.stdout ?? "").trim();
}

function claude(args, after = "") {
  const r = claudeSync(args, { cwd: root, encoding: "utf8" });
  if (r.status !== 0) stop(`claude ${args.join(" ")} failed: ${(r.stderr || r.stdout || r.error?.message || "").trim()}${after}`);
}

const read = (path) => readFileSync(join(root, path), "utf8");
const versionAt = (rev) => JSON.parse(run("git", ["show", `${rev}:${MANIFEST}`])).version;
// False too for a merge that brings the release commit in: a parent has the version already.
const setsVersion = (rev, version) => run("git", ["rev-parse", `${rev}^@`]).split("\n").every((parent) => versionAt(parent) !== version);
const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};
const same = (shas, sha) => shas.length > 0 && shas.every((s) => s === sha);
const installed = () => installedShas(JSON.parse(readFileSync(join(claudeDir(), "plugins", "installed_plugins.json"), "utf8")), PLUGIN);

function onMain() {
  if (run("git", ["status", "--porcelain"])) stop("the working tree has changes; commit or stash them first");
  const branch = run("git", ["branch", "--show-current"]);
  if (branch !== "main") stop(`HEAD is on ${branch || "no branch"}; a release runs from main`);
}

// HEAD sets the version, so nothing came after the release commit (prepare's, or a port's), and GitHub's main is below it.
function release() {
  onMain();
  const version = JSON.parse(read(MANIFEST)).version;
  if (!setsVersion("HEAD", version)) stop(`HEAD ${NOT_THE_RELEASE_COMMIT}`);
  run("git", ["fetch", "origin"]);
  if (spawnSync("git", ["merge-base", "--is-ancestor", "origin/main", "HEAD"], { cwd: root }).status !== 0)
    stop("origin/main has commits HEAD lacks; take them in under the release commit and prepare again");
  const repo = repoOf(run("git", ["remote", "get-url", "origin"]));
  if (!repo) stop("origin is not a GitHub repository");
  return { version, repo, branch: `release/${version}`, sha: run("git", ["rev-parse", "HEAD"]) };
}

async function prepare(asked, trailers) {
  onMain();
  const manifest = read(MANIFEST);
  const changelog = read(CHANGELOG);
  const current = JSON.parse(manifest).version;
  const version = asked ?? nextVersion(current, JSON.parse(read("dev/UPSTREAM.json")).pstack.version);
  if (version === current) stop(`${MANIFEST} is already at ${version}`);
  let stamped;
  try {
    stamped = [setVersion(manifest, version), stampChangelog(changelog, version, today())];
  } catch (e) {
    stop(e.message);
  }
  const write = ([m, c]) => {
    writeFileSync(join(root, MANIFEST), m);
    writeFileSync(join(root, CHANGELOG), c);
  };
  write(stamped);
  // Ctrl+C reaches the program running then as well, which ends on it; this process stays to put the files back.
  let isStopped = false;
  const stay = () => (isStopped = true);
  process.on("SIGINT", stay);
  const check = spawnSync(process.execPath, [join(root, "dev", "tools", "check.mjs")], { cwd: root, stdio: "inherit", env: { ...process.env, EMPSTACK_REQUIRE_MODULE_TEST: "1" } });
  if (check.status !== 0) {
    write([manifest, changelog]);
    stop(`check.mjs failed; ${MANIFEST} and ${CHANGELOG} are back as they were`);
  }
  spawnSync(process.execPath, [join(root, "dev", "tools", "overlay-drift.mjs")], { cwd: root, stdio: "inherit" });
  // The handler of a Ctrl+C from while a program ran is called only now.
  await new Promise((resolve) => setImmediate(resolve));
  process.off("SIGINT", stay);
  if (isStopped) {
    write([manifest, changelog]);
    stop(`stopped; ${MANIFEST} and ${CHANGELOG} are back as they were`);
  }
  const commit = spawnSync("git", ["commit", "-m", `chore(release): ${version}`, ...trailers.flatMap((t) => ["--trailer", t]), "--", MANIFEST, CHANGELOG], { cwd: root, encoding: "utf8" });
  if (commit.status !== 0) {
    write([manifest, changelog]);
    stop(`git commit failed, and both files are back as they were: ${(commit.stderr || commit.stdout || "").trim()}`);
  }
  console.log(`committed chore(release): ${version}. Next: node dev/tools/release.mjs pr`);
}

function pr(bodyFile) {
  const { version, repo, branch, sha } = release();
  install(sha, "nothing is pushed");
  run("git", ["push", "origin", `${sha}:refs/heads/${branch}`]);
  const open = run("gh", ["pr", "list", "--repo", repo, "--head", branch, "--state", "open", "--json", "url", "--jq", ".[0].url"]);
  if (open) return console.log(`pushed ${sha.slice(0, 7)} to ${branch}; its PR is open: ${open}`);
  const body = `Release ${version}. Once the checks pass, .github/workflows/ship.yml fast-forwards main to ${sha.slice(0, 12)} and tags it; \`node dev/tools/release.mjs ship\` does it by hand where the workflow cannot. No squash or rebase merge.\n\n${notesOf(read(CHANGELOG), version)}\n`;
  const url = run("gh", ["pr", "create", "--repo", repo, "--base", "main", "--head", branch, "--title", `Release ${version}`, "--body-file", bodyFile ? resolve(bodyFile) : "-"], bodyFile ? {} : { input: body });
  console.log(url);
}

// Claude Code reinstalls only for a new version; a new commit under the same one takes a reinstall that keeps the data folder.
function install(sha, untouched) {
  claude(["plugin", "marketplace", "update", MARKETPLACE]);
  claude(["plugin", "update", PLUGIN]);
  if (!same(installed(), sha)) {
    claude(["plugin", "uninstall", PLUGIN, "--keep-data"]);
    claude(["plugin", "install", PLUGIN], `. ${PLUGIN} is uninstalled now, its data kept; claude plugin install ${PLUGIN} puts it back`);
  }
  const shas = installed();
  if (!same(shas, sha)) stop(`the installed ${PLUGIN} is at ${shas.join(", ") || "nothing"}, not HEAD ${sha}; ${untouched}`);
}

// Fast-forwards GitHub's main to `sha` and tags it, both or neither, so a failed run can run again; returns where GitHub's main and the tag ended.
function publish(repo, version, sha) {
  const tag = `v${version}`;
  const existing = spawnSync("git", ["rev-parse", "-q", "--verify", `refs/tags/${tag}^{commit}`], { cwd: root, encoding: "utf8" }).stdout.trim();
  let plan;
  try {
    plan = tagPlan(tag, existing, sha);
  } catch (e) {
    stop(`${e.message}; main is not pushed`);
  }
  if (plan === "create") run("git", ["tag", "-a", tag, sha, "-m", `empstack ${version}`]);
  const push = spawnSync("git", ["push", "--atomic", "origin", `${sha}:refs/heads/main`, `refs/tags/${tag}`], { cwd: root, encoding: "utf8", windowsHide: true });
  if (push.status !== 0) {
    if (plan === "create") run("git", ["tag", "-d", tag]);
    stop(`GitHub took neither main nor ${tag}: ${(push.stderr || push.error?.message || "").trim()}`);
  }
  run("git", ["fetch", "origin"]);
  return {
    "GitHub main": run("gh", ["api", `repos/${repo}/commits/main`, "--jq", ".sha"]),
    [`tag ${tag}`]: taggedCommit(run("git", ["ls-remote", "origin", `refs/tags/${tag}`, `refs/tags/${tag}^{}`])),
  };
}

function confirm(ends, version, sha) {
  for (const [name, value] of Object.entries(ends)) console.log(`${name.padEnd(16)} ${value}`);
  if (Object.values(ends).some((v) => v !== sha)) stop(`not all of them are ${sha}`);
  console.log(`released ${version} at ${sha.slice(0, 7)}`);
}

// The release is out by now, so nothing here stops it.
function drop(repo, sha) {
  const quiet = (file, args) => spawnSync(file, args, { cwd: root, encoding: "utf8", windowsHide: true });
  for (const [branch, tip] of landedReleases(sha)) {
    console.log(dropBranch(branch, {
      state: () => quiet("gh", ["pr", "view", branch, "--repo", repo, "--json", "state", "--jq", ".state"]).stdout?.trim(),
      remove: () => quiet("git", deleteArgs(branch, tip)).status === 0,
      wait: () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000),
    }));
  }
}

function ship() {
  const { version, repo, branch, sha } = release();
  const view = JSON.parse(run("gh", ["pr", "view", branch, "--repo", repo, "--json", VIEW]));
  const problems = blockers(view, sha);
  if (problems.length) stop(`${view.url}: ${problems.join(", ")}`);
  install(sha, "main is not pushed");
  const landed = publish(repo, version, sha);
  const ends = {
    "local main": run("git", ["rev-parse", "refs/heads/main"]),
    "origin/main": run("git", ["rev-parse", "refs/remotes/origin/main"]),
    ...landed,
    installed: same(installed(), sha) ? sha : installed().join(" ") || "nothing",
  };
  confirm(ends, version, sha);
  drop(repo, sha);
}

function land(sha, branch) {
  if (!sha || !branch) stop("land takes the PR's head commit and branch");
  const repo = repoOf(run("git", ["remote", "get-url", "origin"]));
  const version = versionAt(sha);
  const view = JSON.parse(run("gh", ["pr", "view", branch, "--repo", repo, "--json", VIEW]));
  // A re-run of the checks after the release landed.
  if (view.state === "MERGED" && view.headRefOid === sha) return console.log(`${view.url} has landed already`);
  const workflows = run("git", ["diff", "--name-only", "refs/remotes/origin/main", sha, "--", ".github/workflows"]).split("\n").filter(Boolean);
  const problems = landBlockers({ version, branch, workflows, setsVersion: setsVersion(sha, version) }, view, sha);
  if (problems.length) stop(`${view.url}: ${problems.join(", ")}`);
  confirm(publish(repo, version, sha), version, sha);
  drop(repo, sha);
}

if (isMain(import.meta.url)) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { trailer: { type: "string", multiple: true, default: [] }, "body-file": { type: "string" } } });
  const [step, ...rest] = positionals;
  if (step === "prepare") prepare(rest[0], values.trailer);
  else if (step === "pr") pr(values["body-file"]);
  else if (step === "land") land(rest[0], rest[1]);
  else if (step === "ship") ship();
  else {
    console.error("usage: node dev/tools/release.mjs prepare [<version>] [--trailer <line>]... | pr [--body-file <path>] | land <sha> <branch> | ship");
    process.exit(2);
  }
}
