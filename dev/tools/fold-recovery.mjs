#!/usr/bin/env node
// How often the model goes back for a tool output that the tool output fold took out
// of its context, from the person's real Claude Code transcripts. A fold leaves its
// full text in <project>/<session>/tool-results/empstack-fold-<id>.txt, so those files
// say which results were folded; a later tool call whose input names one is a
// recovery. Partial: a search or a line range of the copy. Whole: Read with no range
// or a bare cat. Each recovery is one more API call that re-reads the whole context,
// so a size or tool whose folds are often recovered is folded too eagerly.
//   node dev/tools/fold-recovery.mjs [--days 14] [--project <substring>] [--exclude <substring>] [--json]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { claudeDir } from "../../plugin/hooks/lib/home.mjs";
import { PREFIX } from "../../plugin/hooks/lib/tool-output-fold.mjs";
import { count, fmt, isMain, table } from "./measure.mjs";
import { findTranscripts } from "./session-overhead.mjs";

const COPY = new RegExp(`${PREFIX}([\\w-]+)\\.txt`, "g");
export const BUCKETS = [2000, 4000, 8000, 16000];
export const bucketOf = (chars) => {
  const i = BUCKETS.findLastIndex((b) => chars >= b);
  return i < 0 ? `<${BUCKETS[0] / 1000}k` : i === BUCKETS.length - 1 ? `${BUCKETS[i] / 1000}k+` : `${BUCKETS[i] / 1000}-${BUCKETS[i + 1] / 1000}k`;
};

const WHOLE = /^\s*(cat|type|Get-Content)(\s+-\w+)*\s+("[^"]*"|'[^']*'|\S+)\s*$/;
export function howRead(name, input) {
  if (name === "Read") return input?.offset || input?.limit ? "partial" : "whole";
  return WHOLE.test(String(input?.command ?? "")) ? "whole" : "partial";
}

export function recoveries(folded, lines) {
  const tools = new Map();
  const calls = new Map();
  for (const e of lines) {
    if (e?.type !== "assistant" || !Array.isArray(e.message?.content)) continue;
    for (const b of e.message.content) {
      // A transcript can hold the same call twice.
      if (b?.type !== "tool_use" || tools.has(b.id)) continue;
      tools.set(b.id, b.name);
      for (const [, id] of JSON.stringify(b.input ?? {}).matchAll(COPY))
        if (folded.has(id) && id !== b.id) calls.set(id, [...(calls.get(id) ?? []), { id, by: b.name, how: howRead(b.name, b.input) }]);
    }
  }
  return [...folded].map(([id, chars]) => ({ id, chars, tool: tools.get(id) ?? "?", calls: calls.get(id) ?? [] }));
}

// Only assistant lines carry tool calls; the rest hold the large results themselves.
const toolLines = (file) =>
  readFileSync(file, "utf8").split("\n").flatMap((l) => {
    if (!l.includes('"tool_use"')) return [];
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });

// A session is the folder after its project's: <project>/<session>.jsonl, and its subagents,
// workflow ones included, anywhere under <project>/<session>/subagents/.
export function sessionsOf(found) {
  const sessions = new Map();
  for (const f of found) {
    const project = f.project.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const dir = new RegExp(`^(.*[\\\\/]${project}[\\\\/][^\\\\/]+?)(\\.jsonl$|[\\\\/]subagents[\\\\/])`).exec(f.file)?.[1] ?? f.file.replace(/\.jsonl$/, "");
    if (!sessions.has(dir)) sessions.set(dir, { dir, project: f.project });
  }
  return [...sessions.values()];
}

// The date window picks sessions by any one file; a session is then read whole.
export function filesOf(dir) {
  const walk = (d) =>
    (existsSync(d) ? readdirSync(d, { withFileTypes: true }) : []).flatMap((e) =>
      e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith(".jsonl") ? [join(d, e.name)] : [],
    );
  return [...(existsSync(`${dir}.jsonl`) ? [`${dir}.jsonl`] : []), ...walk(join(dir, "subagents"))];
}

function foldedIn(dir) {
  const folded = new Map();
  const results = join(dir, "tool-results");
  for (const n of existsSync(results) ? readdirSync(results) : []) {
    const id = n.startsWith(PREFIX) && n.endsWith(".txt") && n.slice(PREFIX.length, -4);
    if (id) folded.set(id, readFileSync(join(results, n), "utf8").length);
  }
  return folded;
}

const zero = () => ({ folds: 0, recovered: 0, partial: 0, whole: 0 });
export function summarize(folds) {
  const group = (key) => {
    const m = new Map();
    for (const f of folds) {
      const g = m.get(key(f)) ?? zero();
      g.folds++;
      if (f.calls.length) g.recovered++;
      for (const c of f.calls) g[c.how]++;
      m.set(key(f), g);
    }
    return m;
  };
  return { all: group(() => "all").get("all") ?? zero(), bySize: group((f) => bucketOf(f.chars)), byTool: group((f) => f.tool) };
}

const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "-");
const rows = (m, order) => [...m].sort(order).map(([k, g]) => [k, g.folds, g.recovered, pct(g.recovered, g.folds), g.partial, g.whole]);
const HEADER = ["", "folds", "recovered", "rate", "partial calls", "whole calls"];

async function main() {
  const { values } = parseArgs({
    options: { days: { type: "string", default: "14" }, project: { type: "string", default: "" }, exclude: { type: "string", default: "" }, json: { type: "boolean", default: false } },
  });
  const found = findTranscripts(join(claudeDir(), "projects"), { days: count("days", values.days), project: values.project, exclude: values.exclude });
  const folds = [];
  let sessions = 0;
  for (const s of sessionsOf(found)) {
    const folded = foldedIn(s.dir);
    if (!folded.size) continue;
    sessions++;
    for (const f of recoveries(folded, filesOf(s.dir).flatMap(toolLines))) folds.push({ ...f, session: basename(s.dir), project: s.project });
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
