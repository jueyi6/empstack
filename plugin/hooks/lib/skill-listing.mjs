// A skill the model has not called in the repository's last SESSIONS sessions is listed by its name alone, as
// Claude Code lists one whose `skillOverrides` setting is `name-only`; Skill still runs it by that name.
import { json } from "./lines.mjs";
import { segment } from "./layout.mjs";
import { identity } from "./te/repo.mjs";

export const SESSIONS = 20;
const kept = (sessions) => Math.max(SESSIONS, sessions) * 2;
const HEAD = "The following skills are available for use with the Skill tool:\n\n";
const NAME = "[^\\s:]+(?::[^\\s:]+)*";
const ENTRY = new RegExp(`^- (${NAME}): `);
const NAMED = new RegExp(`^- (${NAME})(?:: |$)`);
const bare = (name) => name.slice(name.lastIndexOf(":") + 1);

// An entry's description runs to the next `- ` line or the blank line that ends the entries. A name that starts
// two lines, alone, with a description or under another prefix, may be named in a description, so neither line is pruned.
export function pruneListing(text, isPruned) {
  if (!text.startsWith(HEAD)) return text;
  const body = text.slice(HEAD.length);
  const end = body.indexOf("\n\n");
  const lines = (end < 0 ? body : body.slice(0, end)).split("\n");
  if (!lines[0].startsWith("- ")) return text;
  const starts = new Map();
  for (const line of lines) {
    const name = NAMED.exec(line)?.[1];
    if (name !== undefined) starts.set(bare(name), (starts.get(bare(name)) ?? 0) + 1);
  }
  let isDropping = false;
  const kept = lines.flatMap((line) => {
    if (!line.startsWith("- ")) return isDropping ? [] : [line];
    const name = ENTRY.exec(line)?.[1];
    isDropping = name !== undefined && starts.get(bare(name)) === 1 && isPruned(name);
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
const HOUR = 60 * 60 * 1000;

// Newest first; one that cannot be read last, with no record.
async function records(dir, io) {
  const files = (await io.list(dir)).filter(({ name }) => name.endsWith(".json"));
  const read = await Promise.all(files.map(async ({ name, mtime }) => ({ name, mtime, record: json(await io.read(`${dir}/${name}`)) })));
  const at = ({ record }) => (isRecord(record) ? record.at : -Infinity);
  return read.sort((a, b) => at(b) - at(a)).map((r) => (isRecord(r.record) ? r : { name: r.name, mtime: r.mtime }));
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

export async function recordSession(dir, sid, io, now = Date.now(), sessions = SESSIONS) {
  const path = fileOf(dir, sid);
  await queued(path, async () => {
    if (!(await io.exists(path))) await io.replace(path, JSON.stringify({ at: now, calls: [] }));
  });
  const all = (await io.list(dir)).filter(({ name }) => name.endsWith(".json"));
  if (all.length <= kept(sessions)) return;
  // One that cannot be read may be another session's, caught mid-write.
  const old = (await records(dir, io)).filter(({ record, mtime }) => record || now - mtime > HOUR).slice(kept(sessions));
  await Promise.all(old.map(({ name }) => io.remove(`${dir}/${name}`)));
}

export function recordCall(dir, sid, io, skill, now = Date.now()) {
  const name = String(skill).trim().replace(/^\//, "");
  const path = fileOf(dir, sid);
  return queued(path, async () => {
    const found = json(await io.read(path));
    const record = isRecord(found) ? found : { at: now, calls: [] };
    if (record.calls.includes(name)) return;
    await io.replace(path, JSON.stringify({ ...record, calls: [...record.calls, name] }));
  });
}

// `skills`: the names the session's context breakdown gives its skills, so no line of a description is taken for
// an entry unless it starts with a skill's name. It names a synced skill without the prefix the listing gives it.
export async function prunedListing(text, dir, sid, io, { skills, own, sessions = SESSIONS }) {
  const mine = `${segment(sid)}.json`;
  const last = (await records(dir, io)).filter(({ name, record }) => record && name !== mine).slice(0, sessions);
  if (last.length < sessions) return text;
  const called = last.flatMap(({ record }) => record.calls.map(String));
  const isCalled = (name) => called.some((c) => c === name || name.endsWith(`:${c}`) || c.endsWith(`:${name}`));
  const isSkill = (name) => skills.has(name) || skills.has(bare(name));
  return pruneListing(text, (name) => isSkill(name) && !name.startsWith(`${own}:`) && !isCalled(name));
}
