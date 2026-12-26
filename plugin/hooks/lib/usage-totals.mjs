// What every Claude Code session on this computer used, added up from its transcripts for the sidebar's Totals tab.
// The ledger keeps how far each transcript was read and the daily sums, so a later run reads only what was added, and the sums
// outlive transcripts Claude Code deletes. A session can be deleted before a run reads it, so totals.tsx keeps a copy of each
// call's usage (`usage-kept/<session>.<n>.jsonl`), read after the transcripts for the calls they no longer hold.
// The sums are tokens, priced when shown, so a corrected price reaches the days already counted.
import { existsSync } from "node:fs";
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { posix } from "node:path";
import { modelKey } from "./model-key.mjs";

const VERSION = 4;
const CHUNK = 4 * 1024 * 1024;
const AT_ONCE = 8;
// Message ids are kept this many days; an older message in a file not read before is a copy (a fork, a resume) and is skipped.
const ID_DAYS = 40;
// A call that writes this much and more than it reads, past a transcript's first, found its cache gone.
const BROKEN_WRITE = 50_000;
const SHOWN_DAYS = 60;
// Two runs at once: the ledger that lands last stands, so a copy stays until later runs have read it too.
const KEPT_DAYS = 2;
const KEPT_MS = KEPT_DAYS * 24 * 60 * 60_000;

// Named by its version: an empstack that does not know a ledger's version starts over and writes its own in its place, and a session can still run an older one.
const ledgerOf = (state) => `${slashed(state)}/usage-totals-${VERSION}.json`;
const olderOf = (state) => `${slashed(state)}/usage-totals.json`;
const keptIn = (state) => `${slashed(state)}/usage-kept`;

// USD per million tokens, from platform.claude.com/docs/en/about-claude/pricing on 2026-12-22: input, output, and a cache read as a
// share of input. A cache write is 1.25 times input for five minutes and 2 times for an hour. Each version is named: one that is
// not here shows as unpriced, since a new version's price is not its predecessor's.
export const PRICES = new Map(
  [
    ["fable-5-2 mythos-5-2", 8, 40, 0.025],
    ["fable-5-1 mythos-5-1", 10, 50, 0.025],
    ["fable-5 mythos-5", 10, 50, 0.1],
    ["opus-5-6 opus-5-5", 4, 20, 0.05],
    ["opus-5 opus-4-8 opus-4-7 opus-4-6 opus-4-5", 5, 25, 0.1],
    ["opus-4-1 opus-4-0 opus-4", 15, 75, 0.1],
    ["sonnet-5-6 sonnet-5-5", 2, 10, 0.05],
    ["sonnet-5", 2, 10, 0.1],
    ["sonnet-4-6 sonnet-4-5 sonnet-4-0 sonnet-4", 3, 15, 0.1],
    ["haiku-5-5", 0.1, 0.5, 0.1],
    ["haiku-4-5", 1, 5, 0.1],
  ].flatMap(([names, ...price]) => names.split(" ").map((name) => [`claude-${name}`, price])),
);
const LONG = 100_000;
const LONG_TIMES = new Map([["claude-haiku-5-5", 5]]);
const FAST_TIMES = 2;

const tokensOf = (usage) => {
  const write = usage.cache_creation_input_tokens ?? 0;
  const hour = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  return { input: usage.input_tokens ?? 0, minutes: write - hour, hour, read: usage.cache_read_input_tokens ?? 0, out: usage.output_tokens ?? 0 };
};

// What sets a call's price beside its model.
const tierOf = (usage) => {
  const { input, minutes, hour, read } = tokensOf(usage);
  return [input + minutes + hour + read > LONG && "long", usage.speed === "fast" && "fast"].filter(Boolean).join(" ");
};

// USD per token of each kind, undefined for a model with no price here.
function ratesOf(model, tier) {
  const id = modelKey(model);
  const price = model.startsWith("claude-") ? PRICES.get(id) : undefined;
  if (!price) return undefined;
  const times = ((tier.includes("long") ? (LONG_TIMES.get(id) ?? 1) : 1) * (tier.includes("fast") ? FAST_TIMES : 1)) / 1e6;
  const [base, out, readShare] = price;
  return { input: base * times, minutes: base * times * 1.25, hour: base * times * 2, read: base * times * readShare, out: out * times };
}

const priceOf = (tokens, rates) => Object.entries(rates).reduce((sum, [kind, rate]) => sum + tokens[kind] * rate, 0);

export function costOf(model, usage) {
  const rates = ratesOf(model, tierOf(usage));
  return rates && priceOf(tokensOf(usage), rates);
}

const two = (n) => String(n).padStart(2, "0");
const dayOf = (at) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
const daysBefore = (now, days) => {
  const at = new Date(now);
  at.setDate(at.getDate() - days);
  return dayOf(at);
};

const slashed = (path) => String(path).replaceAll("\\", "/").replace(/\/+$/, "").replace(/^[a-z]:/, (drive) => drive.toUpperCase());
// A worktree or a folder inside a repository counts as the repository, and every temp folder as one project.
function projectsOf(temps, exists) {
  const roots = new Map();
  const rootOf = (path) => {
    for (let at = path; at.includes("/"); at = at.slice(0, at.lastIndexOf("/"))) if (exists(`${at}/.git`)) return at;
    return path;
  };
  return (cwd) => {
    const path = slashed(cwd ?? "").replace(/\/\.claude\/worktrees\/.*$/, "");
    const low = path.toLowerCase();
    if (temps.some((temp) => low === temp || low.startsWith(`${temp}/`))) return "temp";
    if (!roots.has(path)) roots.set(path, rootOf(path));
    return roots.get(path);
  };
}

// Folders that hold unrelated projects.
const SHELVES = ["", "/documents", "/desktop", "/downloads"];
// Outside a repository nothing marks a project's root, so a folder counts under the highest folder above it that was used too.
function mergedInto(paths, home, exists) {
  const shelves = SHELVES.map((name) => `${slashed(home)}${name}`.toLowerCase());
  const isShelf = (path) => shelves.some((shelf) => shelf === path.toLowerCase() || shelf.startsWith(`${path.toLowerCase()}/`));
  const tops = paths.filter((path) => path !== "" && !isShelf(path)).sort((a, b) => a.length - b.length);
  return new Map(paths.map((path) => [path, exists(`${path}/.git`) ? path : (tops.find((top) => path.startsWith(`${top}/`)) ?? path)]));
}

const whoOf = (entry, path) => (entry.isSidechain || path.includes("/subagents/") ? "subagents" : /^sdk/.test(entry.entrypoint ?? "") ? "runs" : "sessions");

// A row of the ledger, per day and `project, model, who, tier`.
const FIELDS = ["calls", "input", "minutes", "hour", "read", "out", "broken", "brokenMinutes", "brokenHour"];
const zero = () => FIELDS.map(() => 0);
// A row as it shows. Version 2 kept its rows this way, in dollars: those whose transcripts are gone stay so, under this tier.
const SHOWN = ["calls", "input", "write", "read", "out", "cost", "saved", "broken", "brokenCost"];
const IN_DOLLARS = "in dollars";
const isInDollars = (key) => key.endsWith(`\n${IN_DOLLARS}`);

function shownOf([, model, , tier], row) {
  if (tier === IN_DOLLARS) return { values: row, isPriced: row[SHOWN.indexOf("cost")] > 0 };
  const tokens = Object.fromEntries(FIELDS.map((field, i) => [field, row[i]]));
  const rates = ratesOf(model, tier);
  const { calls, input, minutes, hour, read, out, broken, brokenMinutes, brokenHour } = tokens;
  const dollars = rates ? [priceOf(tokens, rates), read * (rates.input - rates.read), broken, brokenMinutes * rates.minutes + brokenHour * rates.hour] : [0, 0, broken, 0];
  return { values: [calls, input, minutes + hour, read, out, ...dollars], isPriced: rates !== undefined };
}

// A copy has no message id, as the engine gives a hook none. So `kept` counts, per session with a copy or a call of the last days (`day`), the calls
// of each loop (a subagent's id, or main), model and prompt size: [transcripts, copies].
const fresh = () => ({ version: VERSION, floor: "", files: {}, ids: {}, kept: {}, rows: {} });
async function ledgerAt(state) {
  for (const path of [ledgerOf(state), olderOf(state)])
    try {
      const ledger = JSON.parse(await readFile(path, "utf8"));
      if (ledger.version === 2) {
        const inDollars = (rows) => Object.fromEntries(Object.entries(rows).map(([key, row]) => [`${key}\n${IN_DOLLARS}`, row]));
        ledger.rows = Object.fromEntries(Object.entries(ledger.rows).map(([day, rows]) => [day, inDollars(rows)]));
      }
      if (ledger.version >= 2 && ledger.version <= VERSION) return ledger;
    } catch {}
  return fresh();
}

async function transcripts(folder, depth = 0) {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const found = await Promise.all(
    entries.map((entry) => {
      const path = `${folder}/${entry.name}`;
      if (entry.isDirectory()) return depth < 5 && entry.name !== "tool-results" ? transcripts(path, depth + 1) : [];
      return entry.name.endsWith(".jsonl") ? [path] : [];
    }),
  );
  return found.flat();
}

// Whole lines added since `from`, up to `limit`; gives where the last one ended.
async function readLines(path, from, take, limit = Infinity) {
  const file = await open(path, "r");
  try {
    const size = Math.min(limit, (await file.stat()).size);
    // A file that shrank was rewritten: read it again, and the ids keep its messages from counting twice.
    let at = size < from ? 0 : from;
    let end = at;
    let rest = Buffer.alloc(0);
    while (at < size) {
      const { bytesRead, buffer } = await file.read(Buffer.allocUnsafe(Math.min(CHUNK, size - at)), 0, undefined, at);
      if (bytesRead === 0) break;
      at += bytesRead;
      const data = rest.length > 0 ? Buffer.concat([rest, buffer.subarray(0, bytesRead)]) : buffer.subarray(0, bytesRead);
      let start = 0;
      for (let stop = data.indexOf(10); stop !== -1; stop = data.indexOf(10, start)) {
        const line = data.subarray(start, stop);
        if (line.includes('"usage"')) take(line.toString("utf8"));
        start = stop + 1;
      }
      end += start;
      rest = data.subarray(start);
    }
    return end;
  } finally {
    await file.close();
  }
}

const promptOf = ({ input, minutes, hour, read }) => `${input}.${minutes + hour}.${read}`;
const [TRANSCRIPT, COPY] = [0, 1];
// Whether the call `side` holds was counted from the other one.
function isTaken(kept, side, loop, model, tokens) {
  const prompt = promptOf(tokens);
  // Version 2 marked a prompt size, not how often it came.
  if (kept[prompt] === 1) return true;
  const loops = (kept[` ${model}.${prompt}`] ??= {});
  const isOpen = (name) => loops[name]?.[1 - side] > loops[name]?.[side];
  // A copy from before copies named the subagent, and a loop Claude Code labels (`acompact-1f…`), which may run under another id than its transcript's,
  // go with any loop that lacks this side.
  const isVague = (name) => !name || name.includes("-");
  const key = isOpen(loop) ? loop : (Object.keys(loops).find((name) => isOpen(name) && (isVague(loop) || isVague(name))) ?? loop ?? "");
  const tally = (loops[key] ??= [0, 0]);
  return ++tally[side] <= tally[1 - side];
}
const groupOf = (key) => key.split("\n").slice(1, 3).join("\n");
const sizesOf = ({ input, minutes, hour, read, out }) => [1, input, minutes + hour, read, out];
const loopOf = (path) => /\/agent-([^/]+)\.jsonl$/.exec(path)?.[1] ?? "main";
const sessionOf = (path) => (/\/([^/]+)\/subagents\//.exec(path)?.[1] ?? posix.basename(path, ".jsonl"));

function rowOf(ledger, day, ...key) {
  const row = ((ledger.rows[day] ??= {})[key.join("\n")] ??= zero());
  return (field, by) => {
    row[FIELDS.indexOf(field)] += by;
  };
}

function countCall(add, tokens, isFirst) {
  const write = tokens.minutes + tokens.hour;
  add("calls", 1);
  for (const [kind, count] of Object.entries(tokens)) add(kind, count);
  if (!isFirst && write > BROKEN_WRITE && write > tokens.read) {
    add("broken", 1);
    add("brokenMinutes", tokens.minutes);
    add("brokenHour", tokens.hour);
  }
}

// One transcript or copy, from where the last run stopped. `take` gets each entry with its day.
async function readEntries(ledger, path, take, limit) {
  const known = ledger.files[path] ?? { end: 0, isStarted: false };
  known.end = await readLines(path, known.end, (line) => {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    const at = new Date(entry.timestamp);
    if (!Number.isNaN(at.getTime())) take(entry, dayOf(at), known);
  }, limit);
  ledger.files[path] = known;
}

const addTranscript = (ledger, path, projectOf, recent, calls, limit) =>
  readEntries(ledger, path, (entry, day, known) => {
    const { id, model, usage } = entry.message ?? {};
    if (entry.type !== "assistant" || !usage || !id || !model || model === "<synthetic>") return;
    known.project ??= projectOf(entry.cwd);
    const isFirst = !known.isStarted;
    known.isStarted = true;
    if (day < ledger.floor) return;
    const add = rowOf(ledger, day, known.project, model, whoOf(entry, path), tierOf(usage));
    const out = usage.output_tokens ?? 0;
    const counted = ledger.ids[id];
    if (counted) {
      // A message has a line per content block, each with its usage; a later one can hold more output than the first said.
      const more = out - counted[0];
      if (more <= 0) return;
      counted[0] = out;
      add("out", more);
      return;
    }
    const tokens = tokensOf(usage);
    calls.push({ day, group: `${model}\n${whoOf(entry, path)}`, session: sessionOf(path), at: entry.timestamp, sizes: sizesOf(tokens), id });
    // A call of a turn still going on has its copy only later.
    const kept = day >= recent ? (ledger.kept[sessionOf(path)] ??= {}) : ledger.kept[sessionOf(path)];
    if (kept !== undefined && !(kept.day >= day)) kept.day = day;
    // The copy was counted first, with the message's whole output.
    const isDone = kept !== undefined && isTaken(kept, TRANSCRIPT, loopOf(path), model, tokens);
    ledger.ids[id] = [isDone ? Number.MAX_SAFE_INTEGER : out, day];
    if (!isDone) countCall(add, tokens, isFirst);
  }, limit);

const addCopy = async (ledger, path, projectOf, recent, calls, limit) => {
  // A copy only grows: a shorter one is being written, and waits for the next run.
  if ((await stat(path)).size < (ledger.files[path]?.end ?? 0)) return;
  const session = sessionOf(path).split(".")[0];
  const kept = ledger.kept[session];
  await readEntries(ledger, path, ({ cwd, model, usage, ...entry }, day) => {
    const tokens = tokensOf(usage);
    if (isTaken(kept, COPY, entry.agent ?? (entry.isSidechain ? undefined : "main"), model, tokens)) return;
    calls.push({ day, group: `${model}\n${whoOf(entry, "")}`, session, at: entry.timestamp, sizes: sizesOf(tokens) });
    countCall(rowOf(ledger, day, projectOf(cwd), model, whoOf(entry, ""), tierOf(usage)), tokens, entry.isFirst === true);
  }, limit);
};

// Whether `excess` is what the first calls of one session's day add up to, or of two sessions': the calls and each kind of token.
// Runs of one prompt can match in all but what they wrote.
function isCountedTwice(excess, calls) {
  const totals = new Map();
  const firsts = new Map();
  for (const { session, sizes } of calls.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))) {
    const total = (totals.get(session) ?? [0, 0, 0, 0, 0]).map((n, i) => n + sizes[i]);
    totals.set(session, total);
    firsts.set(total.join(), session);
  }
  if (firsts.has(excess.join())) return true;
  return [...firsts].some(([first, session]) => {
    const other = firsts.get(first.split(",").map((n, i) => excess[i] - n).join());
    return other !== undefined && other !== session;
  });
}

// `held` has what version 2 counted, in dollars of its day, and the calls since; `again` what the transcripts still here say up to the same place, with their
// `calls`. Each day's model and who that has dollars takes `again` where nothing is missing from it. Version 2 counted a session's first turn again from its copy where
// Totals was opened during it, so `held` can also be too high. The project is left out, as a folder deleted meanwhile counts under another name.
function settled(held, again, calls) {
  // A message's first line can say less than it came to write.
  for (const { id, sizes } of calls) if (id) sizes[4] = again.ids[id][0];
  const callsOf = Map.groupBy(calls, ({ day, group }) => `${day}\n${group}`);
  const totalOf = (entries, group) => {
    const sizes = entries.filter(([key]) => groupOf(key) === group).map(([key, [calls, input, write, ...rest]]) => [calls, input, ...(isInDollars(key) ? [write, ...rest] : [write + rest[0], ...rest.slice(1)])]);
    return [0, 1, 2, 3, 4].map((i) => sizes.reduce((total, row) => total + row[i], 0));
  };
  // How many of a day's messages are gone from the transcripts, less those that a copy still holds.
  const missing = {};
  const lack = (day, by) => (missing[day] = (missing[day] ?? 0) + by);
  for (const [id, [, day]] of Object.entries(held.ids)) if (!again.ids[id]) lack(day, 1);
  for (const { id, day } of calls) if (!id) lack(day, -1);
  const rows = {};
  for (const day of Object.keys(held.rows)) {
    const [before, now] = [held, again].map((ledger) => Object.entries(ledger.rows[day] ?? {}));
    const isWhole = new Map();
    for (const group of new Set(before.filter(([key]) => isInDollars(key)).map(([key]) => groupOf(key)))) {
      const [had, has] = [totalOf(before, group), totalOf(now, group)];
      const excess = had.map((n, i) => n - has[i]);
      // An excess no larger than what is missing may be just that.
      isWhole.set(group, excess[0] <= 0 || (excess[0] > (missing[day] ?? 0) && isCountedTwice(excess, callsOf.get(`${day}\n${group}`) ?? [])));
    }
    rows[day] = Object.fromEntries([...now.filter(([key]) => isWhole.get(groupOf(key))), ...before.filter(([key]) => !isWhole.get(groupOf(key)))]);
  }
  return { ...held, ids: { ...held.ids, ...again.ids }, kept: again.kept, rows };
}

const sum = (rows) => Object.fromEntries(SHOWN.map((field, i) => [field, rows.reduce((total, row) => total + row[i], 0)]));
const hitOf = ({ input, write, read }) => (input + write + read === 0 ? 0 : read / (input + write + read));

function periodOf(rows, since, projects) {
  const inside = Object.entries(rows).flatMap(([day, byKey]) => (day >= since ? Object.entries(byKey).map(([key, row]) => {
    const parts = key.split("\n");
    return { key: [projects.get(parts[0]), ...parts.slice(1)], ...shownOf(parts, row) };
  }) : []));
  const by = (part, members = inside) => {
    const groups = new Map();
    for (const { key, values } of members) groups.set(key[part], [...(groups.get(key[part]) ?? []), values]);
    return [...groups].map(([key, rows]) => ({ key, ...sum(rows) }));
  };
  const shown = ({ key, calls, cost, ...rest }) => ({ key, calls, cost, hit: hitOf(rest) });
  const ranked = (groups) => groups.sort((a, b) => b.cost - a.cost || b.calls - a.calls).map(shown);
  const total = sum(inside.map(({ values }) => values));
  return {
    calls: total.calls,
    cost: total.cost,
    hit: hitOf(total),
    saved: total.saved,
    broken: { count: total.broken, cost: total.brokenCost },
    who: ranked(by(2)),
    models: ranked(by(1, inside.filter(({ isPriced }) => isPriced))),
    projects: ranked(by(0)),
    unpriced: by(1, inside.filter(({ isPriced }) => !isPriced)).sort((a, b) => b.calls - a.calls).map(({ key, calls, input, write, read, out }) => ({ key, calls, tokens: input + write + read + out })),
  };
}

export async function refresh({ projects, state, temp = tmpdir(), home = homedir(), now = Date.now(), exists = existsSync }) {
  const path = ledgerOf(state);
  const old = await ledgerAt(state);
  const files = await transcripts(slashed(projects));
  const copies = await transcripts(keptIn(state));
  const projectOf = projectsOf([slashed(temp).toLowerCase(), "/tmp", "/private/tmp"], exists);
  const recent = daysBefore(now, KEPT_DAYS);
  // A file deleted or locked since the listing waits for the next run.
  const counted = async (ledger, calls = [], ends) => {
    for (const copy of copies) ledger.kept[sessionOf(copy).split(".")[0]] ??= {};
    const each = async (paths, add) => {
      const queue = [...paths];
      const worker = async () => {
        for (let file = queue.shift(); file !== undefined; file = queue.shift()) await add(ledger, file, projectOf, recent, calls, ends && (ends[file]?.end ?? 0)).catch(() => undefined);
      };
      await Promise.all(Array.from({ length: AT_ONCE }, worker));
    };
    await each(files, addTranscript);
    await each(copies, addCopy);
    return ledger;
  };
  const hasDollars = old.version < VERSION && Object.values(old.rows).some((rows) => Object.keys(rows).some(isInDollars));
  let ledger = await counted({ ...old, version: VERSION });
  if (hasDollars) {
    const calls = [];
    ledger = settled(ledger, await counted(fresh(), calls, ledger.files), calls);
  }
  const here = new Set([...files, ...copies]);
  for (const file of Object.keys(ledger.files)) if (!here.has(file)) delete ledger.files[file];
  ledger.floor = daysBefore(now, ID_DAYS);
  for (const [id, [, day]] of Object.entries(ledger.ids)) if (day < ledger.floor) delete ledger.ids[id];
  const gone = [];
  // Another session's count may have deleted one since the listing.
  for (const copy of copies) if (now - (await stat(copy).catch(() => ({ mtimeMs: 0 }))).mtimeMs > KEPT_MS) gone.push(copy);
  const copied = new Set(copies.filter((copy) => !gone.includes(copy)).map((copy) => sessionOf(copy).split(".")[0]));
  for (const [session, { day }] of Object.entries(ledger.kept)) if (!copied.has(session) && !(day >= recent)) delete ledger.kept[session];
  await mkdir(slashed(state), { recursive: true });
  const draft = `${path}.${process.pid}`;
  await writeFile(draft, JSON.stringify(ledger));
  await rename(draft, path).catch(async (error) => {
    await rm(draft, { force: true });
    throw error;
  });
  await Promise.all(gone.map((copy) => rm(copy, { force: true })));
  const used = new Set(Object.values(ledger.rows).flatMap((byKey) => Object.keys(byKey).map((key) => key.split("\n")[0])));
  const merged = mergedInto([...used], home, exists);
  const period = (since) => periodOf(ledger.rows, since, merged);
  return {
    at: now,
    periods: { 7: period(daysBefore(now, 6)), 30: period(daysBefore(now, 29)), all: period("") },
    days: Object.entries(ledger.rows).filter(([day]) => day >= daysBefore(now, SHOWN_DAYS - 1)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, rows]) => [day, sum(Object.entries(rows).map(([key, row]) => shownOf(key.split("\n"), row).values)).cost]),
  };
}
