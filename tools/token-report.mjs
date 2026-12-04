#!/usr/bin/env node
// What a change costs in tokens: each changed file the model reads, base vs
// now, and the text every session or task pays for: the listed skills'
// descriptions (LISTED in tools/check.mjs), the agents' descriptions, the
// SessionStart hooks' notes (run for real in scratch state) and the entry skill.
//   node tools/token-report.mjs [--base HEAD] [--all] [--top 30] [--pins]
//                               [--save <name>] [--compare <name>]
// --all counts every changed text file, not only skills/ and agents/. --pins
// adds the upstream files' sizes at the old pin (UPSTREAM.json at the base)
// and the new one (needs GITHUB_TOKEN=$(gh auth token) against rate limits).
// --save/--compare keep a baseline under os.tmpdir()/empstack-bench.
// Tokens come from the count_tokens API when ANTHROPIC_API_KEY is set
// (EMPSTACK_TOKEN_MODEL, default claude-haiku-5-5), else chars/4, marked est.
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { frontmatter } from "./frontmatter.mjs";
import {
  events, fmt, git, hookCommands, hookContext, hookEnv, isMain, loadBaseline, modelReads, parseSet, readOr, root, runHook, saveBaseline, showAt, signed, table, tokenCounter, worktree,
} from "./measure.mjs";

export function alwaysOnTexts(dir) {
  const description = (file) => frontmatter(readOr(file, "") ?? "")?.description ?? "";
  const listed = parseSet(readOr(join(dir, "tools", "check.mjs"), ""), "LISTED", { ENTRY: "empstack" });
  const agents = readdirSync(join(dir, "agents")).filter((f) => f.endsWith(".md"));
  const scratch = mkdtempSync(join(tmpdir(), "empstack-tokens-"));
  try {
    const env = hookEnv(dir, scratch);
    const input = { ...events().SessionStart, cwd: join(scratch, "repo") };
    const notes = hookCommands(dir)
      .filter((c) => c.event === "SessionStart")
      .map((c) => [`session start: ${c.label}`, hookContext(runHook(c.command, input, env).stdout)]);
    return [
      [`skill listing (${listed.length} LISTED)`, listed.map((n) => `- empstack:${n}: ${description(join(dir, "skills", n, "SKILL.md"))}`).join("\n")],
      [`agent descriptions (${agents.length})`, agents.map((f) => `- empstack:${f.slice(0, -3)}: ${description(join(dir, "agents", f))}`).join("\n")],
      ...notes,
      ["entry skill SKILL.md", readOr(join(dir, "skills", "empstack", "SKILL.md"), "")],
    ];
  } finally {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

export const rowKey = (name) => name.replace(/ \(\d+[^)]*\)$/, "");

export function changedFiles(base) {
  const z = (out) => out.split("\0").filter(Boolean);
  return [...new Set([...z(git(["diff", "--name-only", "-z", base, "--"])), ...z(git(["ls-files", "--others", "--exclude-standard", "-z"]))])].sort();
}

const isText = (text) => text == null || !text.includes("\0");

async function main() {
  const { values: opt } = parseArgs({
    options: {
      base: { type: "string", default: "HEAD" },
      all: { type: "boolean", default: false },
      top: { type: "string", default: "30" },
      pins: { type: "boolean", default: false },
      save: { type: "string" },
      compare: { type: "string" },
    },
  });
  const counter = tokenCounter();
  const sha = git(["rev-parse", "--short", opt.base]).trim();
  console.log(`token-report: ${opt.base} (${sha}) vs working tree. Tokens: ${counter.label}.`);

  const tree = worktree(opt.base);
  let baseTexts;
  try {
    baseTexts = new Map(alwaysOnTexts(tree.dir).map(([n, t]) => [rowKey(n), t]));
  } finally {
    tree.remove();
  }
  const nowTexts = alwaysOnTexts(root);
  const totals = {};
  const rows = [];
  let sessionBase = 0;
  let sessionNow = 0;
  for (const [name, text] of nowTexts) {
    const key = rowKey(name);
    const [b, n] = await Promise.all([counter.count(baseTexts.get(key) ?? ""), counter.count(text)]);
    totals[key] = n;
    if (key !== "entry skill SKILL.md") (sessionBase += b), (sessionNow += n);
    rows.push([name, fmt(text.length), fmt(b), fmt(n), signed(n - b)]);
  }
  rows.splice(rows.length - 1, 0, ["= every session", "", fmt(sessionBase), fmt(sessionNow), signed(sessionNow - sessionBase)]);
  totals["every session"] = sessionNow;
  console.log(`\nAlways-on text\n${table(["item", "chars", "base", "now", "Δ"], rows)}`);

  const files = changedFiles(opt.base);
  const scoped = files.filter((f) => opt.all || modelReads(f));
  const fileRows = [];
  for (const path of scoped) {
    const before = showAt(opt.base, path);
    const after = readOr(join(root, path));
    if (!isText(before) || !isText(after)) continue;
    const [b, n] = await Promise.all([counter.count(before ?? ""), counter.count(after ?? "")]);
    fileRows.push({ path, b: before == null ? null : b, n: after == null ? null : n, d: n - b });
  }
  fileRows.sort((x, y) => Math.abs(y.d) - Math.abs(x.d) || (x.path < y.path ? -1 : 1));
  const top = Number(opt.top);
  const shown = fileRows.slice(0, top).map((r) => [r.path, r.b == null ? "new" : fmt(r.b), r.n == null ? "gone" : fmt(r.n), signed(r.d)]);
  const rest = fileRows.slice(top);
  if (rest.length) shown.push([`... ${rest.length} more`, "", "", signed(rest.reduce((s, r) => s + r.d, 0))]);
  shown.push(["= all", fmt(fileRows.reduce((s, r) => s + (r.b ?? 0), 0)), fmt(fileRows.reduce((s, r) => s + (r.n ?? 0), 0)), signed(fileRows.reduce((s, r) => s + r.d, 0))]);
  const others = files.length - scoped.length;
  console.log(`\nChanged files${opt.all ? "" : " the model reads (skills/, agents/)"}: ${fileRows.length}${others ? `; ${others} other changed file(s), --all counts them` : ""}`);
  if (fileRows.length) console.log(table(["file", "base", "now", "Δ"], shown));

  if (opt.pins) await pinRows(opt, counter, fileRows);

  if (opt.save) console.log(`\nsaved ${saveBaseline("tokens", opt.save, { base: opt.base, sha, counter: counter.label, totals, files: Object.fromEntries(fileRows.map((r) => [r.path, r.n])) })}`);
  if (opt.compare) {
    const saved = loadBaseline("tokens", opt.compare);
    const cmp = Object.entries(totals).map(([k, n]) => [k, fmt(saved.totals[k]), fmt(n), saved.totals[k] == null ? "-" : signed(n - saved.totals[k])]);
    console.log(`\nAgainst baseline "${opt.compare}" (${saved.savedAt}, ${saved.counter})\n${table(["item", "saved", "now", "Δ"], cmp)}`);
  }
}

async function pinRows(opt, counter, fileRows) {
  const { compare, fileAt, pins, target } = await import("./upstream.mjs");
  const basePins = JSON.parse(showAt(opt.base, "UPSTREAM.json") ?? "{}");
  const ours = new Map(fileRows.map((r) => [r.path, r.d]));
  const rows = [];
  for (const key of Object.keys(pins)) {
    const from = basePins[key]?.commit ?? pins[key].commit;
    const to = pins[key].commit;
    if (from === to) {
      rows.push([`${key}: pin unchanged since ${opt.base}`, "", "", "", ""]);
      continue;
    }
    const { files } = await compare(key, from, to);
    const tracked = files.map((f) => ({ ...f, to: target(key, f.filename) })).filter((f) => f.to && (opt.all || modelReads(f.to)));
    const repo = pins[key].repo;
    for (const f of tracked) {
      const [a, b] = await Promise.all([fileAt(repo, from, f.filename), fileAt(repo, to, f.filename)]);
      const [ta, tb] = await Promise.all([counter.count(a), counter.count(b)]);
      rows.push([`${key} ${f.to}`, fmt(ta), fmt(tb), signed(tb - ta), ours.has(f.to) ? signed(ours.get(f.to)) : "0"]);
    }
  }
  console.log(`\nUpstream files, old pin -> new pin, beside empstack's own Δ\n${table(["file", "pin old", "pin new", "Δ up", "Δ ours"], rows)}`);
}

if (isMain(import.meta.url)) await main();
