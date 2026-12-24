#!/usr/bin/env node
// What each text empstack puts in front of the model cost, and how often the model followed it.
//   node dev/tools/cue-report.mjs                      the ledger of the installed plugin, kept once you make its folder
//   node dev/tools/cue-report.mjs --transcripts 14     the last 14 days of Claude Code's transcripts, judged now
//   --state <dir>      another state folder    --session <id>    one session
//   --days <n>         texts shown since then  --entry <text>    claude-desktop, cli or sdk-cli (`claude -p`)
//   --project <text>, --exclude <text>         by working folder --json   one object per cue
// shown: times it entered a context. followed: showings answered by the act plugin/hooks/lib/cues.mjs names for the cue.
// tokens: the text itself, chars/4. resent: those tokens times the later model calls that still carried them, until a
// compaction; Claude Code caches them, so one costs about a tenth of a fresh token.
// Followed says the act came after the text, not because of it: a cue at 0 is idle, and one at 40% may still change
// nothing. `weak` says where a match proves least. Only a run with the text taken out settles that.
// `--transcripts` finds no tool descriptions, which no transcript holds.
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { cueOf, tracker } from "../../plugin/hooks/lib/cues.mjs";
import { claudeDir } from "../../plugin/hooks/lib/home.mjs";
import { FOLDER, agentOf, folderOf, stubOf } from "../../plugin/hooks/lib/ledger.mjs";
import { json } from "../../plugin/hooks/lib/lines.mjs";
import { fmt, isMain, table } from "./measure.mjs";

const DAY = 24 * 60 * 60 * 1000;
// Below this many showings a rate of 0 says little: a cue followed 1 time in 10 shows none in 20 about 12% of the time.
// That holds for showings apart from each other, which those of one session are not.
export const ENOUGH = 20;
export const SESSIONS = 5;
const IDLE = 0.05;

export const parseRows = (text) => text.split("\n").map(json).filter(Boolean);

// The last model call that still carried each showing, by its row.
function lastCalls(rows) {
  const ends = new Map();
  const next = new Map();
  for (const row of rows.toReversed()) {
    if (row.k === "calls") next.set(row.who, { any: row.r, final: next.get(row.who)?.final ?? row.r });
    else if (row.k === "shown") ends.set(row, next.get(row.who)?.[cueOf(row.cue)?.tool === undefined ? "any" : "final"] ?? row.r);
  }
  return ends;
}

// One entry per cue over every session's rows. A forked session copies its parent's lines, times included, so those count once.
export function summarize(sessions) {
  const cues = new Map();
  const copied = new Set();
  for (const [at, rows] of sessions.entries()) {
    const used = new Set(rows.filter(({ k }) => k === "used").map(({ n }) => n));
    const ends = lastCalls(rows);
    const own = new Set();
    for (const row of rows) {
      if (row.k !== "shown") continue;
      const key = row.at === undefined ? undefined : `${row.at} ${row.cue} ${row.tokens}`;
      if (copied.has(key)) continue;
      if (key) own.add(key);
      if (!cues.has(row.cue)) cues.set(row.cue, { cue: row.cue, shown: 0, followed: 0, tokens: 0, resent: 0, in: new Set() });
      const c = cues.get(row.cue);
      c.shown++;
      c.tokens += row.tokens;
      if (!cueOf(row.cue)?.once) c.resent += row.tokens * Math.max(0, ends.get(row) - row.r);
      c.in.add(at);
      if (used.has(row.n)) c.followed++;
    }
    for (const key of own) copied.add(key);
  }
  return [...cues.values()]
    .map(({ in: seen, ...c }) => {
      const def = cueOf(c.cue) ?? {};
      return { ...c, sessions: seen.size, act: def.act, weak: def.weak };
    })
    .sort((a, b) => b.tokens + b.resent / 10 - (a.tokens + a.resent / 10));
}

export function verdicts(cues) {
  const judged = cues.filter(({ act }) => act);
  const isEnough = (c) => c.shown >= ENOUGH && c.sessions >= SESSIONS;
  return {
    unused: judged.filter((c) => isEnough(c) && c.followed / c.shown < IDLE),
    few: judged.filter((c) => !isEnough(c) && c.followed === 0),
    unjudged: cues.filter(({ act }) => !act),
  };
}

export function render(cues, entries, filters = "") {
  const rate = (c) => (c.act ? `${c.followed} (${Math.round((100 * c.followed) / c.shown)}%)` : "-");
  const names = (list) => list.map((c) => `- ${c.cue}: ${c.followed} of ${c.shown}, ${fmt(c.tokens)} tokens and ${fmt(c.resent)} resent${c.weak ? ` (${c.weak})` : ""}`);
  const { unused, few, unjudged } = verdicts(cues);
  const kinds = [...Map.groupBy(entries, (entry) => entry || "unknown")].map(([kind, { length }]) => `${kind} ${length}`).join(", ");
  return [
    `${entries.length} session${entries.length === 1 ? "" : "s"} with empstack's texts${kinds && ` (${kinds})`}${filters && `, ${filters}`}; tokens est (chars/4)`,
    "",
    table(["cue", "shown", "sessions", "followed", "tokens", "resent", "counts as followed"], cues.map((c) => [c.cue, fmt(c.shown), fmt(c.sessions), rate(c), fmt(c.tokens), fmt(c.resent), `${c.act ?? "no act shows it"}${c.weak ? " *" : ""}`])),
    "",
    "* weak evidence: see `weak` in plugin/hooks/lib/cues.mjs",
    "",
    `Looks unused (followed under ${100 * IDLE}% of ${ENOUGH}+ showings in ${SESSIONS}+ sessions):`,
    ...(unused.length ? names(unused) : ["- none"]),
    ...(few.length ? ["", `Not followed yet, under ${ENOUGH} showings or ${SESSIONS} sessions: ${few.map(({ cue, shown }) => `${cue} (${shown})`).join(", ")}`] : []),
    ...(unjudged.length ? ["", `No act shows whether these help: ${unjudged.map(({ cue }) => cue).join(", ")}`] : []),
  ].join("\n");
}

async function replay(path) {
  const folder = folderOf(path);
  const namesIn = (name) => (existsSync(join(folder, name)) ? readdirSync(join(folder, name)) : []);
  const t = tracker({ stubs: new Map(namesIn("tool-results").map((name) => stubOf(folder, name)).filter(Boolean)) });
  const read = async (who, file) => {
    for await (const raw of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) t.read(who, raw);
  };
  await read("main", path);
  for (const name of namesIn("subagents")) if (agentOf(name)) await read(agentOf(name), join(folder, "subagents", name));
  return [t.head, ...t.rows()];
}

const foldersIn = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []).filter((found) => found.isDirectory()).map(({ name }) => join(dir, name));
const jsonlIn = (dir) => (existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".jsonl")).map((name) => join(dir, name)) : []);

if (isMain(import.meta.url)) {
  const { values: o } = parseArgs({
    options: { transcripts: { type: "string" }, state: { type: "string" }, session: { type: "string" }, days: { type: "string" }, entry: { type: "string" }, project: { type: "string" }, exclude: { type: "string" }, json: { type: "boolean" } },
  });
  const days = Number(o.transcripts ?? o.days ?? Infinity);
  if (Number.isNaN(days)) throw new Error("--days and --transcripts take a number of days");
  const since = Date.now() - days * DAY;
  const state = o.state ?? process.env.EMPSTACK_STATE_DIR ?? join(claudeDir() ?? homedir(), "plugins", "data", "empstack-empstack");
  const projects = join(claudeDir() ?? homedir(), "projects");
  const files = (o.transcripts === undefined ? jsonlIn(join(state, FOLDER)) : foldersIn(projects).flatMap(jsonlIn)).filter(
    (file) => (!o.session || file.includes(o.session)) && statSync(file).mtimeMs >= since,
  );
  const sessions = [];
  const entries = [];
  for (const file of files) {
    // A session goes on for weeks, so what it showed before the window is left out.
    const rows = (o.transcripts === undefined ? parseRows(readFileSync(file, "utf8")) : await replay(file)).filter((row) => row.k !== "shown" || row.at === undefined || row.at >= since);
    const { entry = "", cwd = "" } = rows[0] ?? {};
    if (rows.some(({ k }) => k === "shown") && (!o.entry || entry === o.entry) && (!o.project || cwd.includes(o.project)) && (!o.exclude || !cwd.includes(o.exclude))) {
      sessions.push(rows);
      entries.push(entry);
    }
  }
  const cues = summarize(sessions);
  const filters = ["transcripts", "days", "entry", "session", "project", "exclude"].filter((name) => o[name] !== undefined).map((name) => `--${name} ${o[name]}`).join(" ");
  if (o.transcripts === undefined && !existsSync(join(state, FOLDER))) console.error(`The ledger is off. Make the folder ${join(state, FOLDER)} to keep one from the next turn on, or pass --transcripts 14.`);
  else if (!sessions.length) console.error(`No sessions with empstack's texts in ${o.transcripts === undefined ? join(state, FOLDER) : projects}`);
  console.log(o.json ? JSON.stringify(cues, null, 2) : render(cues, entries, filters));
}
