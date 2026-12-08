#!/usr/bin/env node
// Read-only upstream check. Compares the pins in dev/UPSTREAM.json with each
// upstream's default branch and lists the changed upstream files empstack
// tracks, with their status, and the upstream commit messages since the pin.
// It names no empstack path: which empstack document owns a change is the
// maintainer's call, made by meaning (.claude/skills/update-empstack/SKILL.md).
//   node dev/tools/upstream.mjs                    summary
//   node dev/tools/upstream.mjs --diff <path>      print one upstream file's diff
//   node dev/tools/upstream.mjs --show <path>      print its text at the pin and at the head
// Uses the public GitHub API. Set GITHUB_TOKEN to raise the rate limit.
// dev/tools/port-review.mjs and dev/tools/token-report.mjs import its functions.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const pins = JSON.parse(readFileSync(resolve(root, "dev", "UPSTREAM.json"), "utf8"));
const headers = { "User-Agent": "empstack-upstream-check", Accept: "application/vnd.github+json" };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

export async function api(path) {
  const res = await fetch(`https://api.github.com/${path}`, { headers });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

// One upstream file's text at a commit, or "" when it is not there. The
// contents API, not raw.githubusercontent.com, so GITHUB_TOKEN's limit holds.
export async function fileAt(repo, sha, path) {
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${sha}`, {
    headers: { ...headers, Accept: "application/vnd.github.raw" },
  });
  if (res.status === 404) return "";
  if (!res.ok) throw new Error(`${repo}@${sha.slice(0, 8)} ${path}: HTTP ${res.status}`);
  return res.text();
}

// Whether empstack follows an upstream file: everything but what dev/UPSTREAM.json
// leaves out. pstack: its skills/ and agents/ trees minus `skip`. Matt: the
// skills under `take`. TokenEconomizer: the `vendor` folders. `rename` and
// `take` values only name the empstack counterpart a maintainer starts from.
export function tracked(key, file, pin = pins[key]) {
  if (pin.vendor) return Object.keys(pin.vendor).some((f) => file.startsWith(f + "/"));
  if (!file.startsWith(pin.path + "/")) return false;
  const rest = file.slice(pin.path.length + 1);
  if (key === "pstack") return !pin.skip.some((s) => rest.startsWith(s)) && /^(skills|agents)\//.test(rest);
  return Object.keys(pin.take ?? {}).some((from) => rest.startsWith(from + "/"));
}

// A Matt skill added upstream that `take` leaves out, listed so a useful new one is noticed.
export const untaken = (key, f, pin = pins[key]) => key === "matt" && f.status === "added" && /SKILL\.md$/.test(f.filename) && !tracked(key, f.filename, pin);

// The changed file a --diff or --show argument names: its full upstream path or a tail of it.
export const named = (files, want) => files.find((f) => f.filename === want || f.filename.endsWith("/" + want));

// The compare API lists at most 300 changed files, all on its first page, and
// says nothing when it cuts the rest. At the cap, diff the two trees instead.
const FILE_CAP = 300;

async function blobs(repo, sha) {
  const { tree, truncated } = await api(`repos/${repo}/git/trees/${sha}?recursive=1`);
  if (truncated) throw new Error(`${repo} @ ${sha.slice(0, 8)}: the tree listing is truncated, so compare by hand`);
  return new Map(tree.filter((e) => e.type === "blob").map((e) => [e.path, e.sha]));
}

async function treeDiff(repo, from, to) {
  const [a, b] = await Promise.all([blobs(repo, from), blobs(repo, to)]);
  const files = [];
  for (const [filename, sha] of b)
    if (!a.has(filename)) files.push({ filename, status: "added" });
    else if (a.get(filename) !== sha) files.push({ filename, status: "modified" });
  for (const filename of a.keys()) if (!b.has(filename)) files.push({ filename, status: "removed" });
  return files.sort((x, y) => (x.filename < y.filename ? -1 : 1));
}

// The files changed between two commits of an upstream: `from` defaults to the
// pin, `to` to the default branch's head. Past the cap a file has no patch.
// `since` is the commit date of `from`, where the commit log starts.
export async function compare(key, from = pins[key].commit, to) {
  const pin = pins[key];
  const head = to ?? (await api(`repos/${pin.repo}/commits/HEAD`)).sha;
  if (from === head) return { pin, total: 0, from, head, files: [] };
  const data = await api(`repos/${pin.repo}/compare/${from}...${head}?per_page=1`);
  let files = data.files ?? [];
  if (files.length >= FILE_CAP) files = await treeDiff(pin.repo, from, head);
  return { pin, total: data.total_commits, from, head, files, since: data.merge_base_commit?.commit?.committer?.date };
}

// The upstream commits after the pin that touch the pin's folder, newest
// first, as { sha, subject }. Stops at `max`, and says so with `more`.
const COMMIT_CAP = 300;
export async function commitLog(key, { from, head, since }, max = COMMIT_CAP) {
  const pin = pins[key];
  const out = [];
  for (let page = 1; out.length < max; page++) {
    const query = new URLSearchParams({ sha: head, per_page: "100", page: String(page) });
    if (pin.path) query.set("path", pin.path);
    if (since) query.set("since", since);
    const batch = await api(`repos/${pin.repo}/commits?${query}`);
    out.push(...batch.filter((c) => c.sha !== from).map((c) => ({ sha: c.sha, subject: c.commit.message.split("\n")[0] })));
    if (batch.length < 100) return { commits: out, more: false };
  }
  return { commits: out.slice(0, max), more: true };
}

// Not the compare API's total: pstack's repository, cursor/plugins, is mostly other plugins.
const counted = ({ commits, more }, pin) => `${commits.length}${more ? "+" : ""} commit(s)${pin.path ? ` touching ${pin.path}` : ""}`;

export const upToDate = (key, { pin }, log) => `${key}: up to date for tracked files (pin ${pin.version} @ ${pin.commit.slice(0, 8)}, ${counted(log, pin)} since)`;

// The summary lines for one upstream: its tracked files with their status,
// new Matt skills not taken, and the commit subjects. Null when nothing tracked moved.
export function summary(key, { pin, head, files }, log = { commits: [], more: false }) {
  const changed = files.filter((f) => tracked(key, f.filename, pin));
  const fresh = files.filter((f) => untaken(key, f, pin));
  if (!changed.length && !fresh.length) return null;
  const lines = [`${key}: ${changed.length} tracked file(s) changed since ${pin.version} @ ${pin.commit.slice(0, 8)}. Upstream head ${head.slice(0, 8)} (${counted(log, pin)}).`];
  for (const f of changed) lines.push(`  ${f.status.padEnd(8)} ${f.filename}`);
  for (const f of fresh) lines.push(`  new upstream skill, not taken: ${f.filename}`);
  if (log.commits.length) {
    lines.push(`  newest first:`);
    for (const c of log.commits) lines.push(`    ${c.sha.slice(0, 8)} ${c.subject}`);
    if (log.more) lines.push(`    ... more; see https://github.com/${pin.repo}/compare/${pin.commit.slice(0, 12)}...${head.slice(0, 12)}`);
  }
  return lines.join("\n");
}

async function main() {
  const diffArg = process.argv.indexOf("--diff");
  const showArg = process.argv.indexOf("--show");
  let changed = false;
  for (const key of Object.keys(pins)) {
    const r = await compare(key);
    const { pin, total, head, files } = r;
    if (diffArg > 0) {
      const hit = named(files, process.argv[diffArg + 1]);
      if (hit) console.log(`--- ${pin.repo} ${hit.filename} (${hit.status})\n${hit.patch ?? "(no text patch; use --show)"}`);
      continue;
    }
    if (showArg > 0) {
      const hit = named(files, process.argv[showArg + 1]);
      if (!hit) continue;
      const [before, after] = await Promise.all([fileAt(pin.repo, pin.commit, hit.filename), fileAt(pin.repo, head, hit.filename)]);
      console.log(`=== ${pin.repo} ${hit.filename} (${hit.status})`);
      console.log(`--- at the pin ${pin.commit.slice(0, 8)}\n${before || "(not there)"}`);
      console.log(`--- at the head ${head.slice(0, 8)}\n${after || "(not there)"}`);
      continue;
    }
    // At the head already, commitLog has no `since` and would list the whole history.
    const log = total ? await commitLog(key, r) : { commits: [], more: false };
    const text = summary(key, r, log);
    if (!text) {
      console.log(upToDate(key, r, log));
      continue;
    }
    changed = true;
    console.log(text);
  }
  if (diffArg < 0 && showArg < 0) process.exit(changed ? 2 : 0);
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) await main();
