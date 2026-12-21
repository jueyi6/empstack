// What every Claude Code session on this computer used, added up from its transcripts for the sidebar's Totals tab.
// The ledger keeps how far each transcript was read and the daily sums, so a later run reads only what was added, and the sums
// outlive transcripts Claude Code deletes. A session can be deleted before a run reads it, so totals.tsx keeps a copy of each
// call's usage (`usage-kept/<session>.<n>.jsonl`), read after the transcripts for the calls they no longer hold.
import { existsSync } from "node:fs";
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { posix } from "node:path";

const VERSION = 2;
const CHUNK = 4 * 1024 * 1024;
const AT_ONCE = 8;
// Message ids are kept this many days; an older message in a file not read before is a copy (a fork, a resume) and is skipped.
const ID_DAYS = 40;
// A call that writes this much and more than it reads, past a transcript's first, found its cache gone.
const BROKEN_WRITE = 50_000;
const SHOWN_DAYS = 60;
// Two runs at once: the ledger that lands last stands, so a copy stays until later runs have read it too.
const KEPT_MS = 2 * 24 * 60 * 60_000;

const ledgerOf = (state) => `${slashed(state)}/usage-totals.json`;
const keptIn = (state) => `${slashed(state)}/usage-kept`;

// USD per million tokens, from platform.claude.com/docs/en/about-claude/pricing on 2026-12-22: input, output, and a cache read as a
// share of input. A cache write is 1.25 times input for five minutes and 2 times for an hour. The first match wins.
const PRICES = [
  [/^claude-(fable|mythos)-5-2/, 8, 40, 0.025],
  [/^claude-(fable|mythos)-5-1/, 10, 50, 0.025],
  [/^claude-(fable|mythos)-5/, 10, 50, 0.1],
  [/^claude-opus-5-[56]/, 4, 20, 0.05],
  [/^claude-opus-(5|4-[5-8])(?!\d)/, 5, 25, 0.1],
  [/^claude-opus-4/, 15, 75, 0.1],
  [/^claude-sonnet-5-[56]/, 2, 10, 0.05],
  [/^claude-sonnet-5/, 2, 10, 0.1],
  [/^claude-sonnet-4/, 3, 15, 0.1],
  [/^claude-haiku-5-5/, 0.1, 0.5, 0.1],
  [/^claude-haiku-4-5/, 1, 5, 0.1],
];
const HAIKU_LONG = { model: /^claude-haiku-5-5/, over: 100_000, times: 5 };
const FAST_TIMES = 2;

const tokensOf = (usage) => {
  const write = usage.cache_creation_input_tokens ?? 0;
  const hour = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  return { input: usage.input_tokens ?? 0, minutes: write - hour, hour, read: usage.cache_read_input_tokens ?? 0, out: usage.output_tokens ?? 0 };
};

// USD per token of each kind for this call, undefined for a model with no price here.
function ratesOf(model, usage) {
  const price = PRICES.find(([pattern]) => pattern.test(model));
  if (!price) return undefined;
  const { input, minutes, hour, read } = tokensOf(usage);
  const isLong = HAIKU_LONG.model.test(model) && input + minutes + hour + read > HAIKU_LONG.over;
  const times = ((isLong ? HAIKU_LONG.times : 1) * (usage.speed === "fast" ? FAST_TIMES : 1)) / 1e6;
  const [, base, out, readShare] = price;
  return { input: base * times, minutes: base * times * 1.25, hour: base * times * 2, read: base * times * readShare, out: out * times };
}

export function costOf(model, usage) {
  const rates = ratesOf(model, usage);
  return rates && Object.entries(tokensOf(usage)).reduce((sum, [kind, count]) => sum + count * rates[kind], 0);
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

const FIELDS = ["calls", "input", "write", "read", "out", "cost", "saved", "broken", "brokenCost"];
const zero = () => FIELDS.map(() => 0);

// `kept` holds, per session with a copy, the calls counted from either side: a copy has no message id.
const fresh = () => ({ version: VERSION, floor: "", files: {}, ids: {}, kept: {}, rows: {} });
async function ledgerAt(path) {
  try {
    const ledger = JSON.parse(await readFile(path, "utf8"));
    return ledger.version === VERSION ? ledger : fresh();
  } catch {
    return fresh();
  }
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

// Whole lines added since `from`; gives where the last one ended.
async function readLines(path, from, take) {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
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
const sessionOf = (path) => (/\/([^/]+)\/subagents\//.exec(path)?.[1] ?? posix.basename(path, ".jsonl"));

function rowOf(ledger, day, ...key) {
  const row = ((ledger.rows[day] ??= {})[key.join("\n")] ??= zero());
  return (field, by) => {
    row[FIELDS.indexOf(field)] += by;
  };
}

function countCall(add, model, usage, isFirst) {
  const tokens = tokensOf(usage);
  const rates = ratesOf(model, usage);
  const write = tokens.minutes + tokens.hour;
  add("calls", 1);
  add("input", tokens.input);
  add("write", write);
  add("read", tokens.read);
  add("out", tokens.out);
  if (rates) {
    add("cost", costOf(model, usage));
    add("saved", tokens.read * (rates.input - rates.read));
  }
  if (!isFirst && write > BROKEN_WRITE && write > tokens.read) {
    add("broken", 1);
    add("brokenCost", rates ? tokens.minutes * rates.minutes + tokens.hour * rates.hour : 0);
  }
}

// One transcript or copy, from where the last run stopped. `take` gets each entry with its day.
async function readEntries(ledger, path, take) {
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
  });
  ledger.files[path] = known;
}

const addTranscript = (ledger, path, projectOf) =>
  readEntries(ledger, path, (entry, day, known) => {
    const { id, model, usage } = entry.message ?? {};
    if (entry.type !== "assistant" || !usage || !id || !model || model === "<synthetic>") return;
    known.project ??= projectOf(entry.cwd);
    const isFirst = !known.isStarted;
    known.isStarted = true;
    if (day < ledger.floor) return;
    const add = rowOf(ledger, day, known.project, model, whoOf(entry, path));
    const out = usage.output_tokens ?? 0;
    const counted = ledger.ids[id];
    if (counted) {
      // A message has a line per content block, each with its usage; a later one can hold more output than the first said.
      const more = out - counted[0];
      if (more <= 0) return;
      counted[0] = out;
      add("out", more);
      add("cost", more * (ratesOf(model, usage)?.out ?? 0));
      return;
    }
    const taken = ledger.kept[sessionOf(path)];
    const prompt = promptOf(tokensOf(usage));
    // The copy was counted first, with the message's whole output.
    const isTaken = taken?.[prompt] === 1;
    ledger.ids[id] = [isTaken ? Number.MAX_SAFE_INTEGER : out, day];
    if (taken) taken[prompt] = 1;
    if (!isTaken) countCall(add, model, usage, isFirst);
  });

const addCopy = (ledger, path, projectOf) => {
  const taken = ledger.kept[sessionOf(path).split(".")[0]];
  return readEntries(ledger, path, (entry, day) => {
    const prompt = promptOf(tokensOf(entry.usage));
    if (taken[prompt] === 1) return;
    taken[prompt] = 1;
    countCall(rowOf(ledger, day, projectOf(entry.cwd), entry.model, whoOf(entry, "")), entry.model, entry.usage, entry.isFirst === true);
  });
};

const sum = (rows) => {
  const total = zero();
  for (const row of rows) row.forEach((value, i) => (total[i] += value));
  return Object.fromEntries(FIELDS.map((field, i) => [field, total[i]]));
};
const hitOf = ({ input, write, read }) => (input + write + read === 0 ? 0 : read / (input + write + read));

function periodOf(rows, since, projects) {
  const inside = Object.entries(rows).flatMap(([day, byKey]) => (day >= since ? Object.entries(byKey).map(([key, row]) => {
    const [project, model, who] = key.split("\n");
    return { key: [projects.get(project), model, who], row };
  }) : []));
  const by = (part) => {
    const groups = new Map();
    for (const { key, row } of inside) groups.set(key[part], [...(groups.get(key[part]) ?? []), row]);
    return [...groups].map(([key, members]) => ({ key, ...sum(members) }));
  };
  const shown = ({ key, calls, cost, ...rest }) => ({ key, calls, cost, hit: hitOf(rest) });
  const ranked = (groups) => groups.sort((a, b) => b.cost - a.cost || b.calls - a.calls).map(shown);
  const isPriced = ({ key }) => PRICES.some(([pattern]) => pattern.test(key));
  const models = by(1);
  const total = sum(inside.map(({ row }) => row));
  return {
    calls: total.calls,
    cost: total.cost,
    hit: hitOf(total),
    saved: total.saved,
    broken: { count: total.broken, cost: total.brokenCost },
    who: ranked(by(2)),
    models: ranked(models.filter(isPriced)),
    projects: ranked(by(0)),
    unpriced: models.filter((model) => !isPriced(model)).sort((a, b) => b.calls - a.calls).map(({ key, calls, input, write, read, out }) => ({ key, calls, tokens: input + write + read + out })),
  };
}

export async function refresh({ projects, state, temp = tmpdir(), home = homedir(), now = Date.now(), exists = existsSync }) {
  const path = ledgerOf(state);
  const ledger = await ledgerAt(path);
  const files = await transcripts(slashed(projects));
  const copies = await transcripts(keptIn(state));
  for (const copy of copies) ledger.kept[sessionOf(copy).split(".")[0]] ??= {};
  const projectOf = projectsOf([slashed(temp).toLowerCase(), "/tmp", "/private/tmp"], exists);
  // A file deleted or locked since the listing waits for the next run.
  const each = async (paths, add) => {
    const queue = [...paths];
    const worker = async () => {
      for (let file = queue.shift(); file !== undefined; file = queue.shift()) await add(ledger, file, projectOf).catch(() => undefined);
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
  };
  await each(files, addTranscript);
  await each(copies, addCopy);
  const here = new Set([...files, ...copies]);
  for (const file of Object.keys(ledger.files)) if (!here.has(file)) delete ledger.files[file];
  ledger.floor = daysBefore(now, ID_DAYS);
  for (const [id, [, day]] of Object.entries(ledger.ids)) if (day < ledger.floor) delete ledger.ids[id];
  const gone = [];
  for (const copy of copies) if (now - (await stat(copy)).mtimeMs > KEPT_MS) gone.push(copy);
  const held = new Set(copies.filter((copy) => !gone.includes(copy)).map((copy) => sessionOf(copy).split(".")[0]));
  for (const session of Object.keys(ledger.kept)) if (!held.has(session)) delete ledger.kept[session];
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
    days: Object.entries(ledger.rows).filter(([day]) => day >= daysBefore(now, SHOWN_DAYS - 1)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, rows]) => [day, sum(Object.values(rows)).cost]),
  };
}
