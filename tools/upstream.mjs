#!/usr/bin/env node
// Read-only upstream check. Compares the pins in UPSTREAM.json with each
// upstream's default branch and lists the changed files empstack tracks.
//   node tools/upstream.mjs                    summary
//   node tools/upstream.mjs --diff <path>      print one upstream file's diff
// Uses the public GitHub API. Set GITHUB_TOKEN to raise the rate limit.
// tools/port-review.mjs and tools/token-report.mjs import its functions.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const pins = JSON.parse(readFileSync(resolve(root, "UPSTREAM.json"), "utf8"));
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

export function target(key, file) {
  const pin = pins[key];
  if (pin.vendor) {
    const from = Object.keys(pin.vendor).find((f) => file.startsWith(f + "/"));
    return from ? `${pin.vendor[from]}/${file.slice(from.length + 1)}` : null;
  }
  if (!file.startsWith(pin.path + "/")) return null;
  const rest = file.slice(pin.path.length + 1);
  if (key === "pstack") {
    if (pin.skip.some((s) => rest.startsWith(s))) return null;
    const m = /^skills\/([^/]+)\/(.*)$/.exec(rest);
    if (m) return `skills/${pin.rename[m[1]] ?? m[1]}/${m[2]}`;
    if (rest.startsWith("agents/")) return rest;
    return null;
  }
  // A take value ending in .md is the one file the upstream SKILL.md lands in.
  for (const [from, to] of Object.entries(pin.take)) {
    if (!rest.startsWith(from + "/")) continue;
    if (to.endsWith(".md")) return rest === `${from}/SKILL.md` ? `skills/${to}` : null;
    return `skills/${to}/${rest.slice(from.length + 1)}`;
  }
  return null;
}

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
export async function compare(key, from = pins[key].commit, to) {
  const pin = pins[key];
  const head = to ?? (await api(`repos/${pin.repo}/commits/HEAD`)).sha;
  if (from === head) return { pin, total: 0, from, head, files: [] };
  const data = await api(`repos/${pin.repo}/compare/${from}...${head}?per_page=1`);
  let files = data.files ?? [];
  if (files.length >= FILE_CAP) files = await treeDiff(pin.repo, from, head);
  return { pin, total: data.total_commits, from, head, files };
}

async function main() {
  const diffArg = process.argv.indexOf("--diff");
  let changed = false;
  for (const key of Object.keys(pins)) {
    const { pin, total, head, files } = await compare(key);
    if (diffArg > 0) {
      const want = process.argv[diffArg + 1];
      const hit = files.find((f) => f.filename === want || f.filename.endsWith("/" + want));
      if (hit) console.log(`--- ${pin.repo} ${hit.filename} (${hit.status})\n${hit.patch ?? "(no text patch; fetch the file)"}`);
      continue;
    }
    const tracked = files.map((f) => ({ ...f, to: target(key, f.filename) })).filter((f) => f.to);
    // Matt skills empstack does not take, listed so a new useful one is noticed.
    const untaken = key === "matt" ? files.filter((f) => f.status === "added" && /SKILL\.md$/.test(f.filename) && !target(key, f.filename)) : [];
    if (!tracked.length && !untaken.length) {
      console.log(`${key}: up to date for tracked files (pin ${pin.version} @ ${pin.commit.slice(0, 8)}, ${total} upstream commit(s) since)`);
      continue;
    }
    changed = true;
    console.log(`${key}: ${tracked.length} tracked file(s) changed since ${pin.version} @ ${pin.commit.slice(0, 8)}. Upstream head ${head.slice(0, 8)} (${total} commits).`);
    for (const f of tracked) console.log(`  ${f.status.padEnd(8)} ${f.filename}\n           -> ${f.to}`);
    for (const f of untaken) console.log(`  new upstream skill, not taken: ${f.filename}`);
  }
  if (diffArg < 0) process.exit(changed ? 2 : 0);
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) await main();
