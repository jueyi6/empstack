#!/usr/bin/env node
// How often the model goes back for a tool output that the tool output fold took out
// of its context, from the person's real Claude Code transcripts. A fold leaves its
// full text in <project>/<session>/tool-results/empstack-fold-<id>.txt, so those files
// say which results were folded; a later tool call whose input names one is a
// recovery. Partial: a search or a line range of the copy. Whole: Read with no range
// or a bare cat. Each recovery is one more API call that re-reads the whole context,
// so a size or tool whose folds are often recovered is folded too eagerly.
//   node dev/tools/fold-recovery.mjs [--days 14] [--project <substring>] [--exclude <substring>] [--json]
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { claudeDir } from "../../plugin/hooks/lib/home.mjs";
import { fmt, isMain, table } from "./measure.mjs";
import { findTranscripts } from "./session-overhead.mjs";

const PREFIX = "empstack-fold-";
export const BUCKETS = [2000, 4000, 8000, 16000];
export const bucketOf = (chars) => {
  const i = BUCKETS.findLastIndex((b) => chars >= b);
  return i < 0 ? `<${BUCKETS[0] / 1000}k` : i === BUCKETS.length - 1 ? `${BUCKETS[i] / 1000}k+` : `${BUCKETS[i] / 1000}-${BUCKETS[i + 1] / 1000}k`;
};

// A whole read takes the copy as it is; anything that narrows it is partial.
export function howRead(name, input) {
  if (name === "Read") return input?.offset || input?.limit ? "partial" : "whole";
  const command = String(input?.command ?? "");
  return /^\s*(cat|type|Get-Content)\s+\S+\s*$/.test(command) ? "whole" : "partial";
}

// folded: id -> chars of its saved copy. lines: the session's transcript lines, parsed.
// Returns each folded result's tool and every call that went back to a copy.
export function recoveries(folded, lines) {
  const tools = new Map();
  const calls = [];
  for (const e of lines) {
    if (e?.type !== "assistant" || !Array.isArray(e.message?.content)) continue;
    for (const b of e.message.content) {
      if (b?.type !== "tool_use") continue;
      tools.set(b.id, b.name);
      const input = JSON.stringify(b.input ?? {});
      if (!input.includes(PREFIX)) continue;
      for (const id of folded.keys())
        if (id !== b.id && input.includes(`${PREFIX}${id}`)) calls.push({ id, by: b.name, how: howRead(b.name, b.input) });
    }
  }
  return [...folded].map(([id, chars]) => ({ id, chars, tool: tools.get(id) ?? "?", calls: calls.filter((c) => c.id === id) }));
}

const parse = (file) =>
  readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });

// A session is its main transcript plus its subagents' (<session>/subagents/*.jsonl).
export function sessionsOf(found) {
  const sessions = new Map();
  for (const f of found) {
    const dir = /[\\/]subagents[\\/]/.test(f.file) ? dirname(dirname(f.file)) : f.file.replace(/\.jsonl$/, "");
    if (!sessions.has(dir)) sessions.set(dir, { dir, project: f.project, files: [] });
    sessions.get(dir).files.push(f.file);
  }
  return [...sessions.values()];
}

function foldedIn(dir) {
  const folded = new Map();
  let names = [];
  try {
    names = readdirSync(join(dir, "tool-results")).filter((n) => n.startsWith(PREFIX) && n.endsWith(".txt"));
  } catch {}
  for (const n of names) folded.set(basename(n, ".txt").slice(PREFIX.length), readFileSync(join(dir, "tool-results", n), "utf8").length);
  return folded;
}

export function summarize(folds) {
  const group = (key) => {
    const m = new Map();
    for (const f of folds) {
      const k = key(f);
      const g = m.get(k) ?? { folds: 0, recovered: 0, partial: 0, whole: 0 };
      g.folds++;
      if (f.calls.length) g.recovered++;
      for (const c of f.calls) g[c.how]++;
      m.set(k, g);
    }
    return m;
  };
  return { all: group(() => "all").get("all") ?? { folds: 0, recovered: 0, partial: 0, whole: 0 }, bySize: group((f) => bucketOf(f.chars)), byTool: group((f) => f.tool) };
}

const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "-");
const rows = (m, order) => [...m].sort(order).map(([k, g]) => [k, g.folds, g.recovered, pct(g.recovered, g.folds), g.partial, g.whole]);
const HEADER = ["", "folds", "recovered", "rate", "partial calls", "whole calls"];

async function main() {
  const { values } = parseArgs({
    options: { days: { type: "string", default: "14" }, project: { type: "string", default: "" }, exclude: { type: "string", default: "" }, json: { type: "boolean", default: false } },
  });
  const found = findTranscripts(join(claudeDir(), "projects"), { days: Number(values.days), project: values.project, exclude: values.exclude });
  const folds = [];
  let sessions = 0;
  for (const s of sessionsOf(found)) {
    const folded = foldedIn(s.dir);
    if (!folded.size) continue;
    sessions++;
    for (const f of recoveries(folded, s.files.flatMap(parse))) folds.push({ ...f, session: basename(s.dir), project: s.project });
  }
  if (values.json) return console.log(JSON.stringify(folds));
  const { all, bySize, byTool } = summarize(folds);
  const size = (k) => (k.startsWith("<") ? 0 : parseFloat(k));
  console.log(`fold-recovery: ${sessions} sessions with folds, --days ${values.days}${values.project ? `, --project ${values.project}` : ""}${values.exclude ? `, --exclude ${values.exclude}` : ""}.`);
  console.log(`${fmt(all.folds)} folds, ${fmt(all.recovered)} recovered (${pct(all.recovered, all.folds)}), ${all.partial} partial and ${all.whole} whole recovery calls.\n`);
  console.log(`By size of the folded output\n${table(HEADER, rows(bySize, ([a], [b]) => size(a) - size(b)))}\n`);
  console.log(`By tool\n${table(HEADER, rows(byTool, ([, a], [, b]) => b.folds - a.folds))}`);
}

if (isMain(import.meta.url))
  main().catch((e) => {
    console.error(e?.stack ?? e);
    process.exit(1);
  });
