#!/usr/bin/env node
// What empstack's hooks cost inside the real Claude Code engine. Runs one fixed
// prompt (a Read, a Grep and two Bash calls, then a one-word reply) in N sessions
// with a copy of this checkout as the plugin and N without empstack, one at a
// time and alternating, after one uncounted warm-up session per side. The sessions are live-check.mjs's: haiku at effort low, scratch
// state, no user settings, so the installed empstack and other installed
// plugins stay out; Claude Code's built-in plugins run on both sides.
//   node dev/tools/engine-bench.mjs [--sessions 5] [--warmup 1] [--base <git ref>] [--language Korean] [--keep]
// --language sets empstack's reply language, whose check reads the transcript
// after every tool call; without it that check stops at once.
// The first Bash call is the third read-only call in a row, whose answer carries
// empstack's once-a-session note on that; "Bash-again" is a Bash call without it.
// --base puts empstack as that commit holds it on the other side in place of no
// empstack, so a change's before and after run in one machine state; runs
// minutes apart drift by more than most changes.
// Three readings, all in ms from the session's --debug-file and its transcript
// (both stamp to the millisecond):
// - hooks module events, with empstack only: each "hooks module empstack@...
//   <event> settled in <ms>ms" line less the same event's settled time of any
//   other module nested inside it, as next() includes them. tool.call is left
//   out: its next() runs the tool.
// - tool calls, both sides: before = the transcript's tool_use entry to
//   "[Stall] tool_dispatch_start" (permissionDecisionMs is part of it), tool =
//   the dispatch's durationMs, after = "tool_dispatch_end" to the transcript's
//   tool_result entry. Δ = with median less without median.
// - the session from outside, both sides: load = the log's first line to
//   "engine.create:", the plugins and hooks modules loaded; start = from there to
//   the first model request, so the first prompt's hooks too; stop = the final
//   reply's transcript entry to the log's turn end; end = the result event to the
//   process's exit, not the log's last line: without empstack the log stops
//   about half a second before the process does. A -p session's first prompt overlaps the engine's own
//   start-up work, so the prompt alone has no outside reading here.
// A run costs about $0.004 a session. Needs a signed-in claude CLI.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { release, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { settingsText } from "../../plugin/hooks/lib/language-names.mjs";
import { json } from "../../plugin/hooks/lib/lines.mjs";
import { stats } from "./hook-bench.mjs";
import { baseEnv, copyCheckout, forget, hostPath, session, transcriptOf, which } from "./live-check.mjs";
import { count as countOf, isMain, table } from "./measure.mjs";

export const EMPSTACK = /^empstack@/;
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TOOLS = ["Read", "Grep", "Bash", "Bash-again"];
const PHASES = ["before", "permission", "tool", "after"];
// When in a session each hooks module event runs.
const WHEN = {
  "session.start": "start", "classic.SessionStart": "start", "tool.describe": "start", "command.describe": "start",
  "prompt.submit": "prompt", "classic.UserPromptSubmit": "prompt", "turn.complete": "prompt", "classic.Stop": "prompt",
  "classic.PostToolUse": "tool call", "classic.PostToolUseFailure": "tool call",
  "session.end": "end", "classic.SessionEnd": "end",
};

const LINE = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z) \[\w+\] (.*)$/;
const SETTLED = /^hooks module (\S+) (\S+) settled in ([\d.]+)ms/;
const DISPATCH = /^\[Stall\] tool_dispatch_(start|end) tool=(\S+) toolUseId=(\S+)/;

export function parseDebug(text) {
  const log = { modules: [], dispatch: {}, first: undefined, engine: undefined, firstRequest: undefined, turnEnd: undefined, version: undefined };
  for (const raw of String(text).split(/\r?\n/)) {
    const m = LINE.exec(raw);
    if (!m) continue;
    const at = Date.parse(m[1]);
    const line = m[2];
    log.first ??= at;
    log.version ??= /cc_version=(\d+\.\d+\.\d+)/.exec(line)?.[1];
    if (line.startsWith("engine.create:")) log.engine ??= at;
    if (line.startsWith("[API REQUEST]")) log.firstRequest ??= at;
    if (/^\[engine\] turn \d+ end/.test(line)) log.turnEnd = at;
    const s = SETTLED.exec(line);
    if (s) log.modules.push({ plugin: s[1], event: s[2], ms: Number(s[3]), end: at });
    const d = DISPATCH.exec(line);
    if (d) {
      const call = (log.dispatch[d[3]] ??= { tool: d[2] });
      call[d[1]] = at;
      const n = (key) => Number(new RegExp(`${key}=(\\d+)`).exec(line)?.[1]);
      if (d[1] === "start") call.permission = n("permissionDecisionMs");
      else call.duration = n("durationMs");
    }
  }
  return log;
}

// The transcript's tool_use and tool_result times by tool use id, and the last
// assistant entry's time.
export function parseTranscript(text) {
  const out = { calls: {}, reply: undefined };
  for (const e of String(text).split("\n").flatMap((l) => json(l) ?? [])) {
    const at = Date.parse(e.timestamp);
    const content = e.message?.content;
    if (e.type === "assistant") out.reply = at;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (e.type === "assistant" && b.type === "tool_use") (out.calls[b.id] ??= {}).used = at;
      if (e.type === "user" && b.type === "tool_result") (out.calls[b.tool_use_id] ??= {}).result = at;
    }
  }
  return out;
}

// Each of the plugin's settled times less the settled times of other modules'
// runs of the same event that lie inside it (the outermost ones, each given to
// the tightest run that holds it). The log stamps whole ms, hence the 1 ms slack.
export function ownTimes(modules, plugin = EMPSTACK) {
  const span = (m) => ({ ...m, start: m.end - m.ms });
  const ours = modules.filter((m) => plugin.test(m.plugin) && m.event !== "tool.call").map((m) => ({ ...span(m), nested: [] }));
  const inside = (a, b) => a !== b && a.start >= b.start - 1 && a.end <= b.end + 1;
  const others = modules.filter((m) => !plugin.test(m.plugin)).map(span);
  for (const o of others) {
    const host = ours.filter((m) => m.event === o.event && inside(o, m)).sort((a, b) => a.ms - b.ms)[0];
    host?.nested.push(o);
  }
  return ours.map((m) => {
    const outer = m.nested.filter((o) => !m.nested.some((p) => inside(o, p)));
    return { event: m.event, ms: Math.max(0, m.ms - outer.reduce((n, o) => n + o.ms, 0)) };
  });
}

export function toolGaps(log, transcript) {
  const named = new Set();
  return Object.entries(log.dispatch).flatMap(([id, d]) => {
    const name = named.has(d.tool) ? `${d.tool}-again` : d.tool;
    named.add(d.tool);
    const t = transcript.calls[id];
    if (d.start === undefined || d.end === undefined || t?.used === undefined || t.result === undefined) return [];
    return [{ name, before: d.start - t.used, permission: d.permission, tool: d.duration, after: t.result - d.end }];
  });
}

// One session's readings.
export function sample(debugText, transcriptText, exit) {
  const log = parseDebug(debugText);
  const tr = parseTranscript(transcriptText);
  const gap = (a, b) => (a === undefined || b === undefined ? undefined : b - a);
  return {
    version: log.version,
    empstackLines: log.modules.filter((m) => EMPSTACK.test(m.plugin)).length,
    events: ownTimes(log.modules),
    tools: toolGaps(log, tr),
    outside: { load: gap(log.first, log.engine), start: gap(log.engine, log.firstRequest), stop: gap(tr.reply, log.turnEnd), end: exit },
  };
}

const median = (values) => (values.length ? stats(values).median : undefined);

// Per event across sessions: runs per session, median and p90 of every run, and
// the median of each session's sum.
export function eventRows(samples) {
  const names = [...new Set(samples.flatMap((s) => s.events.map((e) => e.event)))];
  return names.map((event) => {
    const per = samples.map((s) => s.events.filter((e) => e.event === event).map((e) => e.ms));
    const all = per.flat();
    return { event, when: WHEN[event] ?? "", perSession: median(per.map((p) => p.length)), ...stats(all), total: median(per.map((p) => p.reduce((n, v) => n + v, 0))) };
  });
}

// Base and head side by side: run medians, session total medians, and head less base in totals.
export function eventDeltas(base, head) {
  const of = (rows) => new Map(rows.map((r) => [r.event, r]));
  const [b, h] = [of(eventRows(base)), of(eventRows(head))];
  return [...new Set([...b.keys(), ...h.keys()])].map((event) => {
    const side = (r) => (r ? { median: r.median, total: r.total } : undefined);
    return { event, when: WHEN[event] ?? "", base: side(b.get(event)), head: side(h.get(event)), delta: (h.get(event)?.total ?? 0) - (b.get(event)?.total ?? 0) };
  });
}

// The plugin folder as a commit holds it.
function pluginAt(ref, to) {
  mkdirSync(to, { recursive: true });
  const tar = spawnSync("git", ["archive", "--format=tar", ref, "plugin"], { cwd: REPO, maxBuffer: 1 << 28, windowsHide: true });
  if (tar.status !== 0) throw new Error(`git archive ${ref}: ${String(tar.stderr).trim()}`);
  // Through cwd: Git for Windows' tar reads C:\ in -C as a remote host.
  const out = spawnSync("tar", ["-x", "-f", "-"], { cwd: to, input: tar.stdout, windowsHide: true });
  if (out.status !== 0) throw new Error(`tar: ${String(out.stderr).trim()}`);
  return join(to, "plugin");
}

export function compare(without, with_) {
  const pick = (samples, tool, phase) => samples.flatMap((s) => s.tools.filter((t) => t.name === tool).map((t) => t[phase])).filter((v) => v !== undefined);
  const row = (name, a, b) => ({ name, n: [a.length, b.length], without: a.length ? stats(a) : undefined, with: b.length ? stats(b) : undefined, delta: a.length && b.length ? median(b) - median(a) : undefined });
  const tools = TOOLS.flatMap((tool) => PHASES.map((phase) => row(`${tool} ${phase}`, pick(without, tool, phase), pick(with_, tool, phase))));
  const outside = ["load", "start", "stop", "end"].map((k) => {
    const get = (samples) => samples.map((s) => s.outside[k]).filter((v) => v !== undefined);
    return row(k, get(without), get(with_));
  });
  return { tools, outside };
}

const ms = (n) => (n == null ? "-" : n.toFixed(n < 10 && n % 1 ? 1 : 0));
const signed = (n) => (n == null ? "-" : `${n >= 0 ? "+" : ""}${ms(n)}`);
const LABEL = {
  before: "before: tool_use to dispatch",
  permission: "  of it, permission decision",
  tool: "tool: dispatch duration",
  after: "after: dispatch end to tool_result",
  load: "load: first log line to engine.create",
  start: "start: engine.create to first model request",
  stop: "stop: final reply to turn end",
  end: "end: result event to process exit",
};
const label = (name) => {
  const [a, b] = name.split(" ");
  return b ? `${a} ${LABEL[b]}` : LABEL[a];
};
const compareTable = (rows, [a, b] = ["w/o", "with"]) =>
  table(
    ["", `n ${a}`, `${a} med`, "p90", `n ${b}`, `${b} med`, "p90", "Δ med"],
    rows.map((r) => [label(r.name), r.n[0], ms(r.without?.median), ms(r.without?.p90), r.n[1], ms(r.with?.median), ms(r.with?.p90), signed(r.delta)]),
  );

async function main() {
  const { values: opt } = parseArgs({ options: { sessions: { type: "string", default: "5" }, warmup: { type: "string", default: "1" }, base: { type: "string" }, language: { type: "string" }, keep: { type: "boolean" } } });
  const count = countOf("sessions", opt.sessions);
  const warmup = countOf("warmup", opt.warmup, 0);
  const path = hostPath();
  const claude = which("claude", path);
  if (!claude) throw new Error("claude is not on the host PATH");
  const scratch = mkdtempSync(join(tmpdir(), "empstack-engine-"));
  const plugin = copyCheckout(join(scratch, "클로드 plugin", "empstack"));
  // The other side: empstack at --base, or none.
  const other = opt.base ? pluginAt(opt.base, join(scratch, "base plugin")) : null;
  const languageFile = join(scratch, "reply-language");
  if (opt.language) writeFileSync(languageFile, settingsText({ name: opt.language }));
  const ctx = { claude, plugin, scratch, env: baseEnv(path) };

  const run = async (name, withEmpstack) => {
    const cwd = join(scratch, name, "work");
    const debug = join(scratch, name, "debug.log");
    const r = await session(ctx, name, {
      plugin: withEmpstack ? plugin : other,
      env: { EMPSTACK_LANGUAGE_FILE: languageFile },
      files: { "notes.txt": "alpha\nbeta\ngamma\n" },
      prompt:
        "Make exactly these four tool calls, one at a time, in this order, and no others:\n" +
        `1. Read ${join(cwd, "notes.txt")}\n2. Grep for the pattern beta in ${cwd}\n3. Bash: echo engine-bench\n4. Bash: echo engine-bench again\n` +
        "Then reply with the one word: done.",
      args: ["--allowedTools", "Read", "Grep", "Bash", "--max-turns", "7", "--debug-file", debug],
    });
    if (!r.result) throw new Error(`${name}: no result event (exit ${r.code}) ${r.err.trim().slice(0, 300)}`);
    const s = { name, cost: r.cost, ...sample(readFileSync(debug, "utf8"), transcriptOf(r.sessionId), r.exit) };
    if ((withEmpstack || other !== null) !== s.empstackLines > 0) throw new Error(`${name}: ${s.empstackLines} empstack hooks module lines in ${debug}`);
    process.stderr.write(`${name}: ${r.calls.map((c) => c.name).join(", ")}; ${s.tools.length} tool calls timed\n`);
    return s;
  };

  const sides = { without: [], with: [] };
  let cost = 0;
  try {
    for (let i = 0; i < warmup; i++) for (const side of ["without", "with"]) cost += (await run(`warmup-${side}-${i + 1}`, side === "with")).cost;
    for (let i = 0; i < count; i++)
      for (const side of i % 2 ? ["with", "without"] : ["without", "with"]) {
        const s = await run(`${side}-${i + 1}`, side === "with");
        cost += s.cost;
        sides[side].push(s);
      }
  } finally {
    if (opt.keep) console.log(`scratch folders kept: ${scratch}`);
    else forget(scratch);
  }

  const version = [...sides.with, ...sides.without].map((s) => s.version).find(Boolean) ?? "unknown";
  const { tools, outside } = compare(sides.without, sides.with);
  const names = opt.base ? ["base", "head"] : ["w/o", "with"];
  console.log(`engine-bench: Claude Code ${version}, ${process.platform} ${release()}, Node ${process.version}, haiku at effort low.`);
  console.log(
    opt.base
      ? `${count} sessions with empstack as this checkout holds it (head) and ${count} with empstack at ${opt.base} (base), one at a time, alternating, after ${warmup} uncounted warm-up session(s) per side.`
      : `${count} sessions with empstack (a copy of this checkout) and ${count} without, one at a time, alternating, after ${warmup} uncounted warm-up session(s) per side.`,
  );
  console.log(`Reply language: ${opt.language ?? "none set"}.`);
  console.log("Each session: Read, Grep, Bash and Bash again, then a one-word reply. ms from --debug-file and transcript timestamps (1 ms steps).\n");
  console.log("Hooks module events, with empstack: settled time less other modules nested in it. tool.call is in the next table.");
  console.log("A session total adds up runs that overlap (the tool.describe runs start together); the last table has wall time.");
  if (opt.base)
    console.log(
      table(
        ["event", "when", "base med", "head med", "base total", "head total", "Δ total"],
        eventDeltas(sides.without, sides.with).map((r) => [r.event, r.when, ms(r.base?.median), ms(r.head?.median), ms(r.base?.total), ms(r.head?.total), signed(r.delta)]),
      ),
    );
  else console.log(
    table(
      ["event", "when", "per session", "med", "p90", "session total med"],
      eventRows(sides.with).map((r) => [r.event, r.when, ms(r.perSession), ms(r.median), ms(r.p90), ms(r.total)]),
    ),
  );
  console.log(opt.base ? "\nTool calls, base and head" : "\nTool calls, without and with empstack");
  console.log(compareTable(tools, names));
  console.log("\nThe session from outside");
  console.log(compareTable(outside, names));
  console.log(`\ncost $${cost.toFixed(4)} over ${2 * (count + warmup)} sessions`);
}

if (isMain(import.meta.url))
  main().catch((e) => {
    console.error(e?.stack ?? e);
    process.exit(2);
  });
