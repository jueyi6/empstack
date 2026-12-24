#!/usr/bin/env node
// How subagent work is split and routed today, from the local Claude Code
// transcripts, so a routing policy can rest on data. Read-only.
//   node dev/tools/subagent-routing.mjs [--days 30] [--project <substring>] [--exclude <substring>] [--top 40] [--json]
// Reads <claude dir>/projects/*/<session>.jsonl and each agent-<id>.jsonl under <session>/subagents/,
// a workflow's included, with its .meta.json. A forked session copies its parent's messages: each counts once. --days keeps sessions written in that many days, --project
// and --exclude match the project folder's name or its label. --json prints one
// row per subagent, without brief or report text.
// From the call that spawned a subagent: the switch the switchboard hook reads, subagent_type,
// the model and effort it asked for, and the spawner's own model. From its own
// transcript: the model and effort it ran on, its first request's input, token
// totals, API calls, tool calls, wall time and end status. Cost is estimated
// as in the sidebar's Totals tab (plugin/hooks/lib/usage-totals.mjs); an agent on
// a model with no price there is left out of the medians.
// Redone signals, each counted apart:
// - lead edit: the spawner edits a file this agent edited, after it ended and
//   before the person's next prompt. Misses Bash edits; counts a planned
//   follow-up edit too.
// - respawn: an agent with the same switch (the same subagent_type when neither
//   has one) is spawned in the session after this one ended, on the same task
//   (sameTask). Counts a planned second round too, such as a re-review after
//   fixes or a bench repeat. Escalated: it ran on a stronger model.
// - verifier: a verifier (switch naming verif or review, or the finish check's
//   bug brief) spawned after this agent ended, before the next prompt or naming
//   one of its files, reports a file:line and does not open with a clean verdict.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename as nameOf, join } from "node:path";
import { parseArgs } from "node:util";
import { claudeDir } from "../../plugin/hooks/lib/home.mjs";
import { switchLine } from "../../plugin/hooks/lib/switch-line.mjs";
import { costOf } from "../../plugin/hooks/lib/usage-totals.mjs";
import { filesOf } from "./fold-recovery.mjs";
import { count as countOption, isMain } from "./measure.mjs";

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const SPAWN_TOOLS = new Set(["Agent", "Task"]);
// The first line of BUG_BRIEF in plugin/hooks/lib/finish.mjs.
const BUG_BRIEF_START = "The tests in a change usually cover";
const NOTICE = /<task-id>([^<]+)<\/task-id>[\s\S]*?<status>([^<]+)<\/status>/g;
const CLEAN = [/\b(PASS|LGTM)\b/, /\bno (real |new )?(bugs?|issues|findings|problems)\b|\bfound no (real )?(bugs?|issues)\b/i];
const INTERNAL = Symbol("internal");
const FILE_LINE = /[\w./\\-]+\.[a-z0-9]{1,6}:\d+/i;

export const shortModel = (m) => (m ? m.replace(/^claude-/, "").replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, "").replace(/-(\d+)-(\d+)$/, " $1.$2").replace(/-(\d+)$/, " $1") : "(none)");
export const tier = (m) => (/fable|mythos/.test(m ?? "") ? 4 : /opus/.test(m ?? "") ? 3 : /sonnet/.test(m ?? "") ? 2 : /haiku/.test(m ?? "") ? 1 : 0);

// The switch the switchboard hook reads from a brief; a placeholder such as <name> is none.
export function switchOf(prompt) {
  const name = switchLine(prompt);
  return name && !name.startsWith("<") ? name : null;
}
// Panel seats carry `Switch: <name> <n>`; they group under <name>.
const switchGroup = (s) => s?.replace(/ \d+$/, "") ?? null;

export const normPath = (p) =>
  String(p).replace(/\\/g, "/").replace(/^\/\/[?.]\//, "").replace(/^\/(?:mnt\/)?([a-z])\//i, "$1:/").replace(/\/+$/, "").toLowerCase();

export function projectLabel(cwd, folder) {
  if (!cwd) return folder;
  const p = String(cwd).replace(/\\/g, "/");
  if (/\/AppData\/Local\/Temp\//i.test(p) || /\/scratch/i.test(p)) return "(temp)";
  if (/\/\.claude\/spares\//i.test(p)) return "(spare)";
  return p.replace(/\/\.claude\/worktrees\/.*$/, "").replace(/\/+$/, "").split("/").pop() || folder;
}

function* records(file) {
  let text;
  try {
    text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return;
  }
  for (let start = 0; start < text.length; ) {
    let end = text.indexOf("\n", start);
    if (end < 0) end = text.length;
    const line = text.slice(start, end);
    start = end + 1;
    if (!line.trim()) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row && typeof row === "object" && !Array.isArray(row)) yield row;
  }
}

const blocks = (c) => (Array.isArray(c) ? c : []);
function isHumanPrompt(r) {
  if (r.type !== "user" || r.isMeta || r.toolUseResult) return false;
  if (r.origin) return r.origin.kind === "human";
  const c = r.message?.content;
  const text = typeof c === "string" ? c : blocks(c).some((b) => b?.type === "tool_result") ? null : blocks(c).find((b) => b?.type === "text")?.text;
  return typeof text === "string" && !text.trimStart().startsWith("<");
}
function noticeTexts(r) {
  if (r.type === "queue-operation" && typeof r.content === "string") return [r.content];
  if (r.type !== "user") return [];
  const c = r.message?.content;
  return typeof c === "string" ? [c] : blocks(c).map((b) => (typeof b?.text === "string" ? b.text : typeof b?.content === "string" ? b.content : ""));
}

// One pass over a transcript, lead or subagent. A request is the stretch between
// two prompts the person typed.
export function scan(rows) {
  const t = {
    first: null, last: null, cwd: null, lineEffort: null, paramEffort: null, report: null, lastText: null,
    calls: new Map(), tools: {}, edits: [], spawns: new Map(), results: new Map(), errors: new Set(), notices: new Map(),
  };
  const seen = new Set();
  let request = 0;
  for (const r of rows) {
    const at = r.timestamp ? Date.parse(r.timestamp) : NaN;
    if (Number.isFinite(at)) {
      t.first = t.first == null ? at : Math.min(t.first, at);
      t.last = t.last == null ? at : Math.max(t.last, at);
    }
    t.cwd ??= typeof r.cwd === "string" ? r.cwd : null;
    if (isHumanPrompt(r)) request++;
    for (const s of noticeTexts(r)) if (s.includes("<task-notification>")) for (const m of s.matchAll(NOTICE)) t.notices.set(m[1].trim(), m[2].trim());
    if (r.type === "user") {
      const u = r.toolUseResult;
      for (const b of blocks(r.message?.content)) {
        if (b?.type !== "tool_result") continue;
        if (b.is_error) t.errors.add(b.tool_use_id);
        if (u && typeof u === "object" && u.agentId) t.results.set(String(u.agentId), { status: u.status ?? null, toolUseId: b.tool_use_id });
      }
    }
    if (r.type === "api-request") t.paramEffort ??= r.params?.output_config?.effort ?? null;
    if (r.type !== "assistant") continue;
    const m = r.message ?? {};
    if (typeof r.effort === "string") t.lineEffort ??= r.effort;
    if (m.id && m.usage && m.model && m.model !== "<synthetic>") t.calls.set(m.id, { model: m.model, usage: m.usage });
    for (const b of blocks(m.content)) {
      if (b?.type === "text" && b.text?.trim()) t.lastText = b.text;
      if (b?.type !== "tool_use" || seen.has(b.id)) continue;
      seen.add(b.id);
      t.tools[b.name] = (t.tools[b.name] ?? 0) + 1;
      const input = b.input ?? {};
      const file = EDIT_TOOLS.has(b.name) ? (input.file_path ?? input.notebook_path) : null;
      if (file) t.edits.push({ file: normPath(file), at, request });
      if (SPAWN_TOOLS.has(b.name)) t.spawns.set(b.id, { input, model: m.model ?? null, at, request });
      if (b.name === "SubagentHandback" && typeof input.message === "string") t.report = input.message;
    }
  }
  return t;
}

const sum = (xs) => xs.reduce((n, x) => n + (x ?? 0), 0);
function totals(t) {
  const calls = [...t.calls.values()];
  const byModel = {};
  for (const c of calls) byModel[c.model] = (byModel[c.model] ?? 0) + 1;
  const costs = calls.map((c) => costOf(c.model, c.usage) ?? null);
  const u0 = calls[0]?.usage;
  return {
    model: Object.entries(byModel).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    firstInput: u0 ? (u0.input_tokens ?? 0) + (u0.cache_creation_input_tokens ?? 0) + (u0.cache_read_input_tokens ?? 0) : 0,
    input: sum(calls.map((c) => c.usage.input_tokens)),
    cacheWrite: sum(calls.map((c) => c.usage.cache_creation_input_tokens)),
    cacheRead: sum(calls.map((c) => c.usage.cache_read_input_tokens)),
    output: sum(calls.map((c) => c.usage.output_tokens)),
    apiCalls: calls.length,
    cost: costs.some((c) => c == null) ? (costs.every((c) => c == null) ? null : sum(costs)) : sum(costs),
    pricedAll: costs.every((c) => c != null),
  };
}

const grams = (s) => {
  const w = String(s ?? "").toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
  const g = new Set();
  for (let i = 0; i + 2 < w.length; i++) g.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
  return g;
};
export function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / (a.size + b.size - n);
}
export function findings(report) {
  if (!report) return 0;
  const body = report.replace(/^\s*Status:[^\n]*\n/i, "");
  if (CLEAN.some((re) => re.test(body.slice(0, 400)))) return 0;
  return body.split("\n").filter((l) => FILE_LINE.test(l)).length;
}
const basename = (f) => f.split("/").pop();

// Takes the model calls counted before off a scan; true when that leaves none of them.
function dropCopies(t, counted) {
  const had = t.calls.size;
  for (const id of [...t.calls.keys()]) counted.has(id) ? t.calls.delete(id) : counted.add(id);
  return had > 0 && t.calls.size === 0;
}

// Every subagent of one session, with its spawn, totals and redone signals. Nothing for a session whose
// project `keep` refuses. `counted` holds the message ids of the sessions read before, whose copies here are left out.
export function readSession(projectDir, session, folder = "", { keep = () => true, counted = new Set() } = {}) {
  const leadFile = join(projectDir, `${session}.jsonl`);
  const lead = existsSync(leadFile) ? scan(records(leadFile)) : null;
  const project = projectLabel(lead?.cwd, folder);
  if (!keep(project)) return null;
  const files = new Map(filesOf(join(projectDir, session)).filter((f) => /^agent-.+\.jsonl$/.test(nameOf(f))).map((f) => [nameOf(f).slice(6, -6), f]));
  const scans = new Map();
  if (lead) dropCopies(lead, counted);
  for (const [id, file] of files) {
    const t = scan(records(file));
    const isCopy = dropCopies(t, counted);
    if (!isCopy) scans.set(id, t);
  }
  const spawners = [...(lead ? [lead] : []), ...scans.values()];
  const spawnOf = (id) => {
    for (const s of spawners) if (s.spawns.has(id)) return { spawn: s.spawns.get(id), by: s };
    return null;
  };
  const agents = [];
  for (const [agentId, t] of scans) {
    let meta = {};
    try {
      const parsed = JSON.parse(readFileSync(files.get(agentId).replace(/\.jsonl$/, ".meta.json"), "utf8").replace(/^\uFEFF/, ""));
      if (parsed && typeof parsed === "object") meta = parsed;
    } catch {}
    const result = spawners.map((s) => s.results.get(agentId)).find(Boolean);
    const toolUseId = meta.toolUseId ?? result?.toolUseId ?? null;
    const found = toolUseId ? spawnOf(toolUseId) : null;
    const input = found?.spawn.input ?? {};
    const notice = spawners.map((s) => s.notices.get(agentId) ?? s.notices.get(toolUseId)).find(Boolean);
    const errored = toolUseId && spawners.some((s) => s.errors.has(toolUseId));
    const status = errored ? "error"
      : result?.status && result.status !== "async_launched" ? result.status
      : notice ?? (meta.finished ? "completed" : result ? "unfinished" : "unknown");
    const report = t.report ?? t.lastText;
    const sw = switchOf(input.prompt);
    agents.push({
      session, project, agentId, depth: meta.spawnDepth ?? (found && found.by !== lead ? 2 : 1),
      description: meta.description ?? input.description ?? null,
      switch: sw, subagentType: input.subagent_type ?? meta.agentType ?? null,
      askedModel: input.model ?? null, askedEffort: input.effort ?? null, leadModel: found?.spawn.model ?? null,
      ...totals(t), effort: t.lineEffort ?? t.paramEffort ?? meta.effort ?? null,
      tools: t.tools, toolCalls: sum(Object.values(t.tools)),
      wallMs: t.first != null && t.last != null ? t.last - t.first : null,
      status, reported: /^\s*Status:\s*(done|partial|blocked)\b/im.exec(report ?? "")?.[1]?.toLowerCase() ?? null,
      edited: [...new Set(t.edits.map((e) => e.file))],
      findings: findings(report),
      linked: Boolean(found),
      spawnAt: found?.spawn.at ?? t.first, endAt: t.last, request: found?.spawn.request ?? null,
      [INTERNAL]: { by: found?.by ?? null, grams: grams(input.prompt), brief: String(input.prompt ?? "").toLowerCase(), verifier: /verif|review/.test(sw ?? "") || String(input.prompt ?? "").includes(BUG_BRIEF_START) },
    });
  }
  for (const a of agents) a.redone = redone(a, agents);
  return { session, project, leadCost: lead ? totals(lead).cost : null, agents };
}
// The same description, or briefs at least 80% the same, unless the descriptions
// number different items ("batch 3", "batch 6"): those are a series.
const desc = (a) => String(a.description ?? "").trim().toLowerCase();
const ids = (a) => desc(a).split(/[^\p{L}\p{N}]+/u).filter((w) => /\d/.test(w)).sort().join(" ");
export function sameTask(a, b) {
  if (ids(a) !== ids(b)) return false;
  return (desc(a) !== "" && desc(a) === desc(b)) || jaccard(a[INTERNAL].grams, b[INTERNAL].grams) >= 0.8;
}

function redone(a, agents) {
  const own = a[INTERNAL];
  const edited = new Set(a.edited);
  const later = agents.filter((b) => b !== a && a.endAt != null && b.spawnAt != null && b.spawnAt > a.endAt);
  const sameRequest = (b) => a.request != null && b.request === a.request && b[INTERNAL].by === own.by;
  const key = (x) => switchGroup(x.switch) ?? `type:${x.subagentType}`;
  const again = later.filter((b) => key(b) === key(a) && sameTask(a, b));
  const names = a.edited.map(basename).filter((n) => n.length >= 4);
  return {
    leadEdit: edited.size && own.by ? Boolean(own.by?.edits.some((e) => e.request === a.request && e.at > a.endAt && edited.has(e.file))) : null,
    respawn: again.length > 0,
    escalated: again.some((b) => tier(b.model) > tier(a.model)),
    verifier: edited.size
      ? later.some((v) => v[INTERNAL].verifier && v.findings > 0 && (sameRequest(v) || names.some((n) => v[INTERNAL].brief.includes(n))))
      : null,
  };
}

export function findSessions(projectsDir, { days } = {}) {
  const since = days ? Date.now() - days * 86_400_000 : 0;
  const out = [];
  for (const folder of existsSync(projectsDir) ? readdirSync(projectsDir) : []) {
    const dir = join(projectsDir, folder);
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.isDirectory() || !existsSync(join(dir, e.name, "subagents"))) continue;
      const mtime = Math.max(...[join(dir, `${e.name}.jsonl`), join(dir, e.name, "subagents")].map((p) => statSync(p, { throwIfNoEntry: false })?.mtimeMs ?? 0));
      if (mtime < since) continue;
      out.push({ dir, folder, session: e.name });
    }
  }
  return out;
}

export function collect(projectsDir, opt = {}) {
  const counted = new Set();
  return findSessions(projectsDir, opt).flatMap(({ dir, folder, session }) => {
    const has = (project, sub) => [folder, project].some((name) => name.toLowerCase().includes(sub.toLowerCase()));
    const keep = (project) => (!opt.project || has(project, opt.project)) && (!opt.exclude || !has(project, opt.exclude));
    const read = readSession(dir, session, folder, { keep, counted });
    return read ? [{ folder, ...read }] : [];
  });
}

const quantile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] : null);
const rate = (xs, pick) => {
  const known = xs.map(pick).filter((v) => v != null);
  return { hits: known.filter(Boolean).length, of: known.length };
};
const count = (xs, pick) => {
  const out = {};
  for (const x of xs) {
    const k = pick(x) ?? "(none)";
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
};

export function aggregate(agents, keyOf = (a) => [a.switch ?? "(none)", shortModel(a.model), a.effort ?? "-"]) {
  const total = sum(agents.map((a) => a.cost));
  const groups = new Map();
  for (const a of agents) {
    const key = keyOf(a);
    const k = JSON.stringify(key);
    if (!groups.has(k)) groups.set(k, { key, agents: [] });
    groups.get(k).agents.push(a);
  }
  return [...groups.values()]
    .map(({ key, agents: xs }) => {
      const costs = xs.filter((a) => a.cost != null && a.pricedAll).map((a) => a.cost).sort((x, y) => x - y);
      const cost = xs.every((a) => a.cost == null) ? null : sum(xs.map((a) => a.cost));
      return {
        key, n: xs.length, cost, share: cost == null ? null : total ? cost / total : 0, median: quantile(costs, 0.5), p90: quantile(costs, 0.9),
        firstInput: quantile(xs.map((a) => a.firstInput).sort((x, y) => x - y), 0.5),
        apiCalls: quantile(xs.map((a) => a.apiCalls).sort((x, y) => x - y), 0.5),
        leadModels: count(xs, (a) => (a.leadModel ? shortModel(a.leadModel) : null)),
        notCompleted: xs.filter((a) => a.status !== "completed").length,
        partial: xs.filter((a) => a.reported === "partial" || a.reported === "blocked").length,
        leadEdit: rate(xs, (a) => a.redone.leadEdit),
        respawn: rate(xs, (a) => a.redone.respawn),
        escalated: rate(xs, (a) => a.redone.escalated),
        verifier: rate(xs, (a) => a.redone.verifier),
        anyRedone: rate(xs, (a) => Boolean(a.redone.leadEdit || a.redone.respawn || a.redone.verifier)),
      };
    })
    .sort((x, y) => (y.cost ?? 0) - (x.cost ?? 0));
}

export const usd = (n) => (n == null ? "no price" : n < 0.1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);
const pct = (x) => (x == null ? "no price" : `${Math.round(x * 100)}%`);
const ratio = ({ hits, of }) => (of ? `${hits}/${of}` : "-");
const k = (n) => (n == null ? "-" : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const counts = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([m, n]) => `${m} ${n}`).join(", ");
const md = (header, rows) => [`| ${header.join(" | ")} |`, `|${header.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");

export function render(sessions, { top = 40 } = {}) {
  const agents = sessions.flatMap((s) => s.agents);
  const subCost = sum(agents.map((a) => a.cost));
  const leadCost = sum(sessions.map((s) => s.leadCost));
  const unpriced = agents.filter((a) => !a.pricedAll && a.apiCalls).length;
  const times = agents.map((a) => a.spawnAt).filter(Number.isFinite).sort((a, b) => a - b);
  const day = (t) => (t ? new Date(t).toISOString().slice(0, 10) : "?");
  const out = [
    `# Subagent routing, measured from local transcripts`,
    "",
    `${sessions.length} sessions, ${agents.length} subagents, ${day(times[0])} to ${day(times.at(-1))}. ${agents.filter((a) => !a.linked).length} could not be tied to the call that spawned them.`,
    `Cost is estimated from list prices${unpriced ? `; ${unpriced} subagents ran on a model with no price, which the medians leave out and the sums count partly` : ""}. Subagents ${usd(subCost)}, the leads of these sessions ${usd(leadCost)}: subagents are ${subCost + leadCost ? pct(subCost / (subCost + leadCost)) : "-"} of their spend.`,
    "",
    "## By switch, model and effort",
    "",
    md(
      ["switch", "model", "effort", "n", "share", "median", "p90", "1st input", "calls", "lead models", "not completed", "partial", "lead edit", "respawn", "escalated", "verifier"],
      aggregate(agents).slice(0, top).map((g) => [
        ...g.key, g.n, pct(g.share), usd(g.median), usd(g.p90), k(g.firstInput), g.apiCalls, counts(g.leadModels), g.notCompleted, g.partial,
        ratio(g.leadEdit), ratio(g.respawn), ratio(g.escalated), ratio(g.verifier),
      ]),
    ),
    "",
    "## By lead model and subagent model",
    "",
    md(
      ["lead", "subagent", "n", "share", "median", "p90", "any redone"],
      aggregate(agents, (a) => [a.leadModel ? shortModel(a.leadModel) : "(unlinked)", shortModel(a.model)]).map((g) => [
        ...g.key, g.n, pct(g.share), usd(g.median), usd(g.p90), ratio(g.anyRedone),
      ]),
    ),
    "",
    "## Asked model against the model it ran on",
    "",
    md(
      ["asked", "ran on", "n", "share"],
      aggregate(agents, (a) => [a.askedModel ?? "(none)", shortModel(a.model)]).map((g) => [...g.key, g.n, pct(g.share)]),
    ),
    "",
    "## By subagent_type",
    "",
    md(
      ["subagent_type", "n", "share", "median", "models"],
      aggregate(agents, (a) => [a.subagentType ?? "(none)"]).slice(0, top).map((g) => [
        ...g.key, g.n, pct(g.share), usd(g.median), counts(count(agents.filter((a) => (a.subagentType ?? "(none)") === g.key[0]), (a) => shortModel(a.model))),
      ]),
    ),
    "",
    "## By project",
    "",
    md(
      ["project", "n", "share", "median", "p90"],
      aggregate(agents, (a) => [a.project]).slice(0, top).map((g) => [...g.key, g.n, pct(g.share), usd(g.median), usd(g.p90)]),
    ),
    "",
    "## Flagged as redone, by cost",
    "",
    md(
      ["session", "agent", "switch", "model", "lead", "cost", "signals"],
      agents
        .filter((a) => a.redone.leadEdit || a.redone.respawn || a.redone.verifier)
        .sort((x, y) => (y.cost ?? 0) - (x.cost ?? 0))
        .slice(0, top)
        .map((a) => [
          a.session.slice(0, 8), a.agentId.slice(0, 8), a.switch ?? "(none)", shortModel(a.model), a.leadModel ? shortModel(a.leadModel) : "-", usd(a.cost),
          Object.entries(a.redone).filter(([, v]) => v).map(([s]) => s).join(", "),
        ]),
    ),
  ];
  return out.join("\n");
}

function main() {
  const { values: opt } = parseArgs({
    options: {
      days: { type: "string" }, project: { type: "string" }, exclude: { type: "string" }, top: { type: "string", default: "40" }, json: { type: "boolean", default: false },
    },
  });
  const days = opt.days === undefined ? 0 : countOption("days", opt.days);
  const top = countOption("top", opt.top);
  const sessions = collect(join(claudeDir(), "projects"), { days, project: opt.project, exclude: opt.exclude });
  if (opt.json) {
    const rows = sessions.flatMap((s) => s.agents.map(({ [INTERNAL]: _, ...row }) => row));
    console.log(JSON.stringify(rows, null, 1));
  } else console.log(render(sessions, { top }));
}

if (isMain(import.meta.url)) main();
