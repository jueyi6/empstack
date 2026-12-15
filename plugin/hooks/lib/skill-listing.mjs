// A skill the model has not called in the repository's last SESSIONS sessions is listed by its name alone, as
// Claude Code lists one whose `skillOverrides` setting is `name-only`; Skill still runs it by that name.
import { json } from "./lines.mjs";
import { segment } from "./layout.mjs";
import { identity } from "./te/repo.mjs";

export const SESSIONS = 20;
const KEPT = SESSIONS * 2;
const HEAD = "The following skills are available for use with the Skill tool:\n\n";
const ENTRY = /^- ([^\s:]+(?::[^\s:]+)*): /;

// An entry's description runs to the next `- ` line or the blank line that ends the entries.
export function foldListing(text, isFolded) {
  if (!text.startsWith(HEAD)) return text;
  const body = text.slice(HEAD.length);
  const end = body.indexOf("\n\n");
  const lines = (end < 0 ? body : body.slice(0, end)).split("\n");
  if (!lines[0].startsWith("- ")) return text;
  let isDropping = false;
  const kept = lines.flatMap((line) => {
    if (!line.startsWith("- ")) return isDropping ? [] : [line];
    const name = ENTRY.exec(line)?.[1];
    isDropping = name !== undefined && isFolded(name);
    return [isDropping ? `- ${name}` : line];
  });
  return HEAD + kept.join("\n") + (end < 0 ? "" : body.slice(end));
}

// One repository's records however it is checked out, as TokenEconomizer files its state.
export async function skillsDir(cwd, io) {
  const { key } = await identity(cwd, await io.te.env(), io);
  return `${await io.stateRoot()}/repos/${key}/skills`;
}

const fileOf = (dir, sid) => `${dir}/${segment(sid)}.json`;
const isRecord = (r) => Number.isFinite(r?.at) && Array.isArray(r.calls);

async function records(dir, io) {
  const names = (await io.list(dir)).map(({ name }) => name).filter((n) => n.endsWith(".json"));
  const read = await Promise.all(names.map(async (name) => ({ name, record: json(await io.read(`${dir}/${name}`)) })));
  return read.filter(({ record }) => isRecord(record)).sort((a, b) => b.record.at - a.record.at);
}

// Each file's writes in order, so calls at once each add their name.
const queues = new Map();
function queued(path, work) {
  const done = (queues.get(path) ?? Promise.resolve()).then(work);
  const settled = done.catch(() => undefined);
  queues.set(path, settled);
  void settled.then(() => queues.get(path) === settled && queues.delete(path));
  return done;
}

export async function recordSession(dir, sid, io, now = Date.now()) {
  const path = fileOf(dir, sid);
  await queued(path, async () => {
    if (!(await io.exists(path))) await io.write(path, JSON.stringify({ at: now, calls: [] }));
  });
  const all = (await io.list(dir)).filter(({ name }) => name.endsWith(".json"));
  if (all.length <= KEPT) return;
  const old = (await records(dir, io)).slice(KEPT);
  await Promise.all(old.map(({ name }) => io.remove(`${dir}/${name}`)));
}

export function recordCall(dir, sid, io, skill, now = Date.now()) {
  const name = String(skill).trim().replace(/^\//, "");
  const path = fileOf(dir, sid);
  return queued(path, async () => {
    const found = json(await io.read(path));
    const record = isRecord(found) ? found : { at: now, calls: [] };
    if (record.calls.includes(name)) return;
    await io.write(path, JSON.stringify({ ...record, calls: [...record.calls, name] }));
  });
}

// `names`: the skills the session's commands list, so a line of a description is never taken for a skill.
export async function foldedListing(text, dir, sid, io, { names, own }) {
  const mine = `${segment(sid)}.json`;
  const last = (await records(dir, io)).filter(({ name }) => name !== mine).slice(0, SESSIONS);
  if (last.length < SESSIONS) return text;
  const called = last.flatMap(({ record }) => record.calls.map(String));
  const isCalled = (name) => called.some((c) => c === name || name.endsWith(`:${c}`) || c.endsWith(`:${name}`));
  return foldListing(text, (name) => names.has(name) && !name.startsWith(`${own}:`) && !isCalled(name));
}
