#!/usr/bin/env node
// What a change costs in tokens: each changed file the model reads, base vs
// now, and the text every session or task pays for: the listed skills'
// descriptions (LISTED in dev/tools/check.mjs), the agents' descriptions, the
// session-start note (made for real in scratch state), the adaptive-autocompact
// tool's description and the entry skill.
//   node dev/tools/token-report.mjs [--base HEAD] [--all] [--top 30] [--pins]
//                               [--ledger <file>] [--save <name>] [--compare <name>]
// --all counts every changed text file, not only plugin/skills/ and plugin/agents/. --pins
// adds the tracked upstream files' sizes at the old pin (dev/UPSTREAM.json at the
// base) and the new one, beside the empstack files the update ledger landed
// each in (the newest .empstack/update/*.md, or --ledger). It needs
// GITHUB_TOKEN=$(gh auth token) against rate limits.
// --save/--compare keep a baseline under os.tmpdir()/empstack-bench.
// Tokens come from the count_tokens API when ANTHROPIC_API_KEY is set
// (EMPSTACK_TOKEN_MODEL, default claude-haiku-5-5), else chars/4, marked est.
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { frontmatter } from "./frontmatter.mjs";
import {
  count, events, fmt, git, hookCommands, hookContext, hookEnv, isMain, loadBaseline, modelReads, parseSet, readOr, root, runHook, saveBaseline, showAt, signed, table, tokenCounter, worktree,
} from "./measure.mjs";

// The environment the session-start hooks run in here. TE_DISABLE keeps TokenEconomizer, which they would
// start as a background process, from writing its Python bytecode and state into the machine's temp folder.
export const measuredEnv = (plugin, scratch) => ({ ...hookEnv(plugin, scratch), TE_DISABLE: "1" });

// The adaptive-autocompact tool, registered at session start under the default `adaptive autocompact: on`; a base
// from before the tool has no such file.
async function toolDescription(dir) {
  const file = join(dir, "plugin", "hooks", "lib", "compaction.mjs");
  return existsSync(file) ? ((await import(pathToFileURL(file).href)).CONTEXT_TOOL_DESCRIPTION ?? "") : "";
}

export async function alwaysOnTexts(dir) {
  const description = (file) => frontmatter(readOr(file, "") ?? "")?.description ?? "";
  const listed = parseSet(readOr(join(dir, "dev", "tools", "check.mjs"), ""), "LISTED", { ENTRY: "empstack" });
  const agents = readdirSync(join(dir, "plugin", "agents")).filter((f) => f.endsWith(".md"));
  const scratch = mkdtempSync(join(tmpdir(), "empstack-tokens-"));
  try {
    const env = measuredEnv(join(dir, "plugin"), scratch);
    const input = { ...events().SessionStart, cwd: join(scratch, "repo") };
    const commands = hookCommands(join(dir, "plugin")).filter((c) => c.event === "SessionStart");
    // Runs one event through the hooks module's checks; an older `dir` has only commands.
    const module = join(dir, "dev", "tests", "hooks", "module-run.mjs").replace(/\\/g, "/");
    if (existsSync(module)) commands.push({ command: `node "${module}"` });
    const notes = commands.map((c) => hookContext(runHook(c.command, input, env).stdout)).filter(Boolean);
    return [
      [`skill listing (${listed.length} LISTED)`, listed.map((n) => `- empstack:${n}: ${description(join(dir, "plugin", "skills", n, "SKILL.md"))}`).join("\n")],
      [`agent descriptions (${agents.length})`, agents.map((f) => `- empstack:${f.slice(0, -3)}: ${description(join(dir, "plugin", "agents", f))}`).join("\n")],
      ["session-start note", notes.join("\n")],
      ["adaptive-autocompact tool", await toolDescription(dir)],
      ["entry skill SKILL.md", readOr(join(dir, "plugin", "skills", "empstack", "SKILL.md"), "")],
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
      ledger: { type: "string" },
      save: { type: "string" },
      compare: { type: "string" },
    },
  });
  const top = count("top", opt.top);
  const counter = tokenCounter();
  const sha = git(["rev-parse", "--short", opt.base]).trim();
  console.log(`token-report: ${opt.base} (${sha}) vs working tree. Tokens: ${counter.label}.`);

  const tree = worktree(opt.base);
  let baseTexts;
  try {
    baseTexts = new Map((await alwaysOnTexts(tree.dir)).map(([n, t]) => [rowKey(n), t]));
  } finally {
    tree.remove();
  }
  const nowTexts = await alwaysOnTexts(root);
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
  const shown = fileRows.slice(0, top).map((r) => [r.path, r.b == null ? "new" : fmt(r.b), r.n == null ? "gone" : fmt(r.n), signed(r.d)]);
  const rest = fileRows.slice(top);
  if (rest.length) shown.push([`... ${rest.length} more`, "", "", signed(rest.reduce((s, r) => s + r.d, 0))]);
  shown.push(["= all", fmt(fileRows.reduce((s, r) => s + (r.b ?? 0), 0)), fmt(fileRows.reduce((s, r) => s + (r.n ?? 0), 0)), signed(fileRows.reduce((s, r) => s + r.d, 0))]);
  const others = files.length - scoped.length;
  console.log(`\nChanged files${opt.all ? "" : " the model reads (plugin/skills/, plugin/agents/)"}: ${fileRows.length}${others ? `; ${others} other changed file(s), --all counts them` : ""}`);
  if (fileRows.length) console.log(table(["file", "base", "now", "Δ"], shown));

  if (opt.pins) await pinRows(opt, counter, fileRows);

  if (opt.save) console.log(`\nsaved ${saveBaseline("tokens", opt.save, { base: opt.base, sha, counter: counter.label, totals, files: Object.fromEntries(fileRows.map((r) => [r.path, r.n])) })}`);
  if (opt.compare) {
    const saved = loadBaseline("tokens", opt.compare);
    const cmp = Object.entries(totals).map(([k, n]) => [k, fmt(saved.totals[k]), fmt(n), saved.totals[k] == null ? "-" : signed(n - saved.totals[k])]);
    console.log(`\nAgainst baseline "${opt.compare}" (${saved.savedAt}, ${saved.counter})\n${table(["item", "saved", "now", "Δ"], cmp)}`);
  }
}

// What an upstream file and the empstack files its ledger block landed in did
// to the count. "Δ ours" sums the block's destinations among the changed files.
export function landed(entry, ours) {
  if (!entry) return { where: "no ledger block", d: null };
  if (entry.decision === "do not take") return { where: `not taken: ${entry.reason}`, d: null };
  return { where: entry.destinations.join(", "), d: entry.destinations.reduce((s, p) => s + (ours.get(p) ?? 0), 0) };
}

async function pinRows(opt, counter, fileRows) {
  const { compare, fileAt, pins, tracked } = await import("./upstream.mjs");
  const { findEntry, latestLedger, readLedger } = await import("./port-review.mjs");
  const ledgerFile = opt.ledger ?? latestLedger();
  const entries = ledgerFile ? readLedger(readOr(ledgerFile, "")) : [];
  const basePins = JSON.parse(showAt(opt.base, "dev/UPSTREAM.json") ?? "{}");
  const ours = new Map(fileRows.map((r) => [r.path, r.d]));
  const rows = [];
  for (const key of Object.keys(pins)) {
    const pin = pins[key];
    const from = basePins[key]?.commit ?? pin.commit;
    const to = pin.commit;
    if (from === to) {
      rows.push([`${key}: pin unchanged since ${opt.base}`, "", "", "", "", ""]);
      continue;
    }
    // Upstream text the model would read: skill and agent files, not vendored code.
    const { files } = await compare(key, from, to);
    const read = files.filter((f) => tracked(key, f.filename) && (opt.all || (!pin.vendor && /\.(md|txt|json|ya?ml)$/.test(f.filename))));
    for (const f of read) {
      const [a, b] = await Promise.all([fileAt(pin.repo, from, f.filename), fileAt(pin.repo, to, f.filename)]);
      const [ta, tb] = await Promise.all([counter.count(a), counter.count(b)]);
      const { where, d } = landed(findEntry(entries, key, f.filename), ours);
      rows.push([`${key} ${pin.path ? f.filename.slice(pin.path.length + 1) : f.filename}`, fmt(ta), fmt(tb), signed(tb - ta), d == null ? "-" : signed(d), where]);
    }
  }
  console.log(
    `\nUpstream files, old pin -> new pin, beside empstack's own Δ where the ledger${ledgerFile ? ` (${ledgerFile})` : " (none found)"} landed them\n${table(["file", "pin old", "pin new", "Δ up", "Δ ours", "landed in"], rows)}`,
  );
}

if (isMain(import.meta.url)) await main();
