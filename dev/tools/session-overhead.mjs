#!/usr/bin/env node
// How much text empstack puts in front of the model while a session runs, from
// the person's real Claude Code transcripts: what its hooks inject over a
// session's life, and the model's own reads of its instruction files. The
// every-session texts are budgeted in dev/tools/check.mjs and measured by
// dev/tools/token-report.mjs; this covers what those miss.
//   node dev/tools/session-overhead.mjs [--days 14] [--project <substring>] [--exclude <substring>] [--json]
// Transcripts are <claude dir>/projects/<project>/*.jsonl (main sessions) and
// <project>/<session>/subagents/*.jsonl (subagents); --days filters by file
// mtime, --project and --exclude by the project folder's name, --json prints
// one row per transcript instead of tables. Tokens are chars/4, marked est.
// Sessions in this repository read skill files to maintain them, not to follow
// them: `--exclude empstack` leaves them out. Reads through Bash (cat, sed)
// are not counted.
// A prompt is a person-typed user turn: not a tool result, not isMeta, not a
// skill body. In a subagent transcript the lead's brief is that turn.
// A main session's tier is the one its last session note gave (lite or guided),
// none without a note. Under the auto note the model picks its branch, so the
// tier follows the last model that answered. A Stop or SubagentStop hook that sends text back makes
// the model take one more turn: a forced turn. Its cost is its first API call,
// which re-reads the whole context (real usage tokens, not est); the calls after
// it may be work the person would have asked for anyway.
import { createReadStream, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { claudeDir } from "../../plugin/hooks/lib/home.mjs";
import { workflowFor } from "../../plugin/hooks/lib/switchboard.mjs";
import { estimate, fmt, isMain, table } from "./measure.mjs";

// Ordered: the first match wins. A string that mentions empstack near its
// start and matches nothing above is empstack-other, so a new message shows up.
export const SOURCES = [
  ["session-note", /^empstack is this user's engineering workflow/],
  ["te-manual", /^# repo operating manual \(/], // TokenEconomizer, part of empstack
  ["tool-pruning", /^\[empstack\] Tool pruning/],
  ["meter", /^empstack context:/],
  ["switches", /^\[empstack\] .*switches\.md changed/],
  ["language", /^\[empstack language\]/],
  ["finish", /^\[empstack finish check\]/],
  ["worker-contract", /^\[empstack worker contract\]/],
  ["compaction-reload", /^empstack skills and playbooks used before this compaction/],
];
export const OTHER = "empstack-other";
export const OUTSIDE = ["legacy", "foreign"]; // not empstack's: totals only

export function classify(text) {
  const t = text.trimStart();
  for (const [id, re] of SOURCES) if (re.test(t)) return id;
  const head = t.slice(0, 40);
  if (/empstack/i.test(head)) return OTHER;
  if (/^\W{0,3}m?pstack/i.test(head)) return "legacy";
  return "foreign";
}

export const kindOf = (file) => (/[\\/]subagents[\\/]/.test(file) ? "subagent" : "main");
export const tierOf = (note) => {
  if (/^empstack is this user's engineering workflow, and yours is lite\b/.test(note.trimStart())) return "lite";
  return /\n- If you are a stronger model than Sonnet:/.test(note) ? "auto" : "guided";
};

const STOP_EVENTS = new Set(["Stop", "SubagentStop"]);
const STOP_KINDS = new Set(["hook_additional_context", "hook_blocking_error"]);
const strings = (c) => (typeof c === "string" ? [c] : Array.isArray(c) ? c.filter((s) => typeof s === "string") : []);

// The plugin-root-relative label of a Markdown file inside an empstack plugin's
// skills/ or agents/ folder, or its GLOSSARY.md: the repo's plugin/ or old root
// layout, a worktree of it, or an installed copy under plugins/cache. Else null.
// A skill's scripts are code, not instructions.
const PLUGIN_FILE = /(?:^|\/)[^/]*empstack[^/]*\/(?:\.claude\/worktrees\/[^/]+\/)?(?:plugin\/|\d[\w.-]*\/|[0-9a-f]{12}\/)?((?:skills|agents)\/.+\.md|GLOSSARY\.md)$/i;
export const instructionLabel = (path) => PLUGIN_FILE.exec(String(path).replace(/\\/g, "/"))?.[1] ?? null;

const SKILL_BODY = "Base directory for this skill:";
const blocks = (content) => (Array.isArray(content) ? content : []);
const textOf = (content) => (typeof content === "string" ? content : blocks(content).map((b) => (b?.type === "text" && typeof b.text === "string" ? b.text : "")).join(""));
const add = (map, key, chars) => {
  const e = (map[key] ??= { count: 0, chars: 0 });
  e.count++;
  e.chars += chars;
};

// Feed one transcript's lines to feed(), then read row().
export function scanner(file, project = "") {
  const row = { file, project, kind: kindOf(file), tier: null, prompts: 0, toolCalls: 0, injected: {}, instructions: { count: 0, chars: 0, files: {} }, forced: {} };
  const calls = new Set();
  const reads = new Map(); // tool_use id -> label of the instruction file it reads
  const usage = new Map(); // first call's message id -> [forcing source, usage]; a message's last line carries its final usage
  let pending = null; // the source of a forced turn whose first call has not come yet
  let model; // the last model that answered
  const instruction = (label, chars) => {
    row.instructions.count++;
    row.instructions.chars += chars;
    add(row.instructions.files, label, chars);
  };
  function feed(line) {
    if (line.startsWith('{"type":"api-')) return;
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"') && !line.includes('"hook_additional_context"') && !line.includes('"hook_blocking_error"')) return;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      return;
    }
    if (o?.type === "attachment") {
      const a = o.attachment;
      if (!STOP_KINDS.has(a?.type)) return;
      const texts = a.type === "hook_additional_context" ? strings(a.content) : strings(a.blockingError?.blockingError);
      if (a.type === "hook_additional_context")
        for (const s of texts) {
          const id = classify(s);
          add(row.injected, id, s.length);
          if (id === "session-note") row.tier = tierOf(s);
        }
      if (STOP_EVENTS.has(a.hookEvent) && texts.length) {
        pending = classify(texts[0]);
        (row.forced[pending] ??= { turns: 0, input: 0, output: 0 }).turns++;
      }
    } else if (o?.type === "assistant") {
      if (typeof o.message?.model === "string" && o.message.model !== "<synthetic>") model = o.message.model;
      const id = o.message?.id;
      if (id && o.message.usage) {
        if (pending && !usage.has(id)) usage.set(id, [pending]), (pending = null);
        if (usage.has(id)) usage.get(id)[1] = o.message.usage;
      }
      for (const b of blocks(o.message?.content)) {
        if (b?.type !== "tool_use" || calls.has(b.id)) continue;
        calls.add(b.id);
        row.toolCalls++;
        const label = b.name === "Read" ? instructionLabel(b.input?.file_path) : null;
        if (label) reads.set(b.id, label);
      }
    } else if (o?.type === "user") {
      const content = o.message?.content;
      const results = blocks(content).filter((b) => b?.type === "tool_result");
      for (const r of results) {
        const label = reads.get(r.tool_use_id);
        if (label && !r.is_error) instruction(label, textOf(r.content).length);
      }
      if (results.length || o.isCompactSummary) return;
      const text = textOf(content);
      if (text.startsWith(SKILL_BODY)) {
        const label = instructionLabel(`${text.slice(SKILL_BODY.length).split(/\r?\n/, 1)[0].trim()}/SKILL.md`);
        if (label) instruction(label, text.length);
      } else if (!o.isMeta && text.trim()) {
        row.prompts++;
        pending = null;
      }
    }
  }
  function done() {
    for (const e of Object.values(row.forced)) Object.assign(e, { input: 0, output: 0 });
    for (const [src, u] of usage.values()) {
      const e = row.forced[src];
      e.input += (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      e.output += u.output_tokens ?? 0;
    }
    if (row.tier === "auto") row.tier = workflowFor(model, "auto");
    return row;
  }
  return { feed, row: done };
}

export async function scanFile(file, project) {
  const s = scanner(file, project);
  for await (const line of createInterface({ input: createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity })) s.feed(line);
  return s.row();
}

export function findTranscripts(projectsDir, { days = 14, project = "", exclude = "", now = Date.now() } = {}) {
  const found = [];
  const walk = (dir, name) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, e.name);
      if (e.isDirectory()) walk(path, name);
      else if (e.name.endsWith(".jsonl")) {
        const mtime = statSync(path).mtimeMs;
        if (mtime >= now - days * 864e5) found.push({ file: path, project: name, mtime });
      }
    }
  };
  let projects = [];
  try {
    projects = readdirSync(projectsDir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.includes(project) && !(exclude && e.name.includes(exclude)));
  } catch {}
  for (const p of projects) walk(join(projectsDir, p.name), p.name);
  return found.sort((a, b) => (a.file < b.file ? -1 : 1));
}

const sum = (xs) => xs.reduce((s, x) => s + x, 0);
const mean = (xs) => (xs.length ? sum(xs) / xs.length : null);
const tokens = (chars) => estimate({ length: chars }); // estimate() counts a text's length
const injectedChars = (r, ids) => sum(ids.map((id) => r.injected[id]?.chars ?? 0));
const ownIds = (rows) => [...new Set([...SOURCES.map(([id]) => id), OTHER, ...rows.flatMap((r) => Object.keys(r.injected))])].filter((id) => !OUTSIDE.includes(id));

// The numbers behind the tables.
export function summarize(rows) {
  const ids = ownIds(rows);
  const own = (r) => injectedChars(r, ids);
  const sources = ids.map((id) => {
    const has = rows.filter((r) => r.injected[id]);
    const count = sum(has.map((r) => r.injected[id].count));
    return { id, sessions: has.length, count, chars: sum(has.map((r) => r.injected[id].chars)) };
  });
  const outside = OUTSIDE.map((id) => ({
    id,
    sessions: rows.filter((r) => r.injected[id]).length,
    count: sum(rows.map((r) => r.injected[id]?.count ?? 0)),
    chars: sum(rows.map((r) => r.injected[id]?.chars ?? 0)),
  }));
  // Overhead is averaged over the sessions that read an empstack instruction:
  // over all sessions it would mostly measure how few sessions use empstack.
  const kinds = ["main", "subagent"].map((kind) => {
    const rs = rows.filter((r) => r.kind === kind);
    const reading = rs.filter((r) => r.instructions.count);
    const overhead = reading.map((r) => own(r) + r.instructions.chars);
    const calls = sum(reading.map((r) => r.toolCalls));
    return {
      kind,
      sessions: rs.length,
      reading: reading.length,
      readCount: mean(reading.map((r) => r.instructions.count)),
      readChars: mean(reading.map((r) => r.instructions.chars)),
      injectedChars: mean(reading.map(own)),
      overheadChars: mean(overhead),
      prompts: mean(reading.map((r) => r.prompts)),
      toolCalls: mean(reading.map((r) => r.toolCalls)),
      overheadPerCall: calls ? sum(overhead) / calls : null,
    };
  });
  const files = {};
  for (const r of rows) for (const [label, e] of Object.entries(r.instructions.files)) (files[label] ??= { label, count: 0, chars: 0 }), (files[label].count += e.count), (files[label].chars += e.chars);
  const forced = {};
  for (const r of rows)
    for (const [id, e] of Object.entries(r.forced)) {
      const f = (forced[id] ??= { id, sessions: 0, turns: 0, input: 0, output: 0 });
      f.sessions++;
      for (const k of ["turns", "input", "output"]) f[k] += e[k];
    }
  const ownTurns = (r) => sum(Object.entries(r.forced).map(([id, e]) => (OUTSIDE.includes(id) ? 0 : e.turns)));
  const tiers = ["lite", "guided", "none"].map((tier) => {
    const rs = rows.filter((r) => r.kind === "main" && (r.tier ?? "none") === tier);
    const reading = rs.filter((r) => r.instructions.count);
    return { tier, sessions: rs.length, reading: reading.length, overheadChars: mean(reading.map((r) => own(r) + r.instructions.chars)), forcedTurns: sum(rs.map(ownTurns)), prompts: sum(rs.map((r) => r.prompts)) };
  });
  return {
    sources,
    outside,
    kinds,
    tiers,
    forced: Object.values(forced).sort((a, b) => b.turns - a.turns || (a.id < b.id ? -1 : 1)),
    files: Object.values(files).sort((a, b) => b.chars - a.chars || (a.label < b.label ? -1 : 1)),
  };
}

const one = (n) => (n == null ? "-" : (Math.round(n * 10) / 10).toLocaleString("en-US"));
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

export function report(rows, found, opt) {
  const s = summarize(rows);
  const main = rows.filter((r) => r.kind === "main").length;
  const mtimes = found.map((f) => f.mtime);
  const out = [
    `session-overhead: ${rows.length} transcripts (${main} main, ${rows.length - main} subagent), ${mtimes.length ? `${day(Math.min(...mtimes))} to ${day(Math.max(...mtimes))}` : "no dates"}. --days ${opt.days}${opt.project ? `, --project ${opt.project}` : ""}${opt.exclude ? `, --exclude ${opt.exclude}` : ""}. Tokens: est (chars/4).`,
  ];
  const total = sum(s.sources.map((x) => x.chars));
  const srcRows = s.sources
    .filter((x) => x.count)
    .sort((a, b) => b.chars - a.chars)
    .map((x) => [x.id, x.sessions, fmt(x.count), one(x.count / x.sessions), fmt(tokens(x.chars)), total ? `${Math.round((100 * x.chars) / total)}%` : "-"]);
  srcRows.push(["= empstack injected", "", fmt(sum(s.sources.map((x) => x.count))), "", fmt(tokens(total)), total ? "100%" : "-"]);
  for (const x of s.outside) srcRows.push([`${x.id} (not empstack's)`, x.sessions, fmt(x.count), one(x.sessions ? x.count / x.sessions : null), fmt(tokens(x.chars)), ""]);
  out.push(`\nHook-injected text by source (sessions: transcripts containing it; mean: per session that has it)\n${table(["source", "sessions", "count", "mean", "est tokens", "share"], srcRows)}`);

  const kindRows = s.kinds.map((k) => [k.kind, `${k.reading} of ${k.sessions}`, one(k.readCount), fmt(k.readChars == null ? null : tokens(k.readChars))]);
  out.push(`\nInstruction reads (Read of an empstack skills/agents/GLOSSARY file, or a Skill load; mean: per session with any)\n${table(["kind", "with any", "mean reads", "mean est tokens"], kindRows)}`);
  const fileRows = s.files.slice(0, 15).map((f) => [f.label, f.count, fmt(tokens(f.chars))]);
  if (s.files.length) out.push(`\nTop ${fileRows.length} of ${s.files.length} instruction files by total est tokens\n${table(["file", "reads", "est tokens"], fileRows)}`);

  const perRows = s.kinds.map((k) => [k.kind, k.reading, one(k.prompts), one(k.toolCalls), fmt(k.injectedChars == null ? null : tokens(k.injectedChars)), fmt(k.overheadChars == null ? null : tokens(k.overheadChars)), one(k.overheadPerCall == null ? null : tokens(k.overheadPerCall))]);
  out.push(`\nPer-session overhead, empstack only (mean over sessions that read an empstack instruction; injected + instructions)\n${table(["kind", "n", "prompts", "tool calls", "injected est", "overhead est", "est per call"], perRows)}`);

  const tierRows = s.tiers.filter((t) => t.sessions).map((t) => [t.tier, t.sessions, t.reading, fmt(t.overheadChars == null ? null : tokens(t.overheadChars)), t.prompts, t.forcedTurns, one(t.prompts ? (100 * t.forcedTurns) / t.prompts : null)]);
  out.push(`\nMain sessions by tier (the last session note's; overhead: mean over sessions that read an instruction; forced: empstack's)\n${table(["tier", "sessions", "reading", "overhead est", "prompts", "forced turns", "per 100 prompts"], tierRows)}`);
  if (s.forced.length) {
    const forcedRows = s.forced.map((f) => [OUTSIDE.includes(f.id) ? `${f.id} (not empstack's)` : f.id, f.sessions, f.turns, fmt(f.input), fmt(f.output), fmt(f.turns ? f.input / f.turns : null)]);
    out.push(`\nForced turns (a Stop or SubagentStop hook sent text back; tokens: API usage of each forced turn's first call)\n${table(["source", "sessions", "turns", "input tokens", "output tokens", "input per turn"], forcedRows)}`);
  }
  return out.join("\n");
}

async function main() {
  const { values: opt } = parseArgs({
    options: {
      days: { type: "string", default: "14" },
      project: { type: "string", default: "" },
      exclude: { type: "string", default: "" },
      json: { type: "boolean", default: false },
    },
  });
  const days = Number(opt.days);
  if (!(days > 0)) throw new Error(`--days must be a positive number, got "${opt.days}"`);
  const found = findTranscripts(join(claudeDir(), "projects"), { days, project: opt.project, exclude: opt.exclude });
  const rows = [];
  for (const f of found) rows.push(await scanFile(f.file, f.project));
  console.log(opt.json ? JSON.stringify(rows, null, 2) : report(rows, found, { days, project: opt.project, exclude: opt.exclude }));
}

if (isMain(import.meta.url)) await main();
