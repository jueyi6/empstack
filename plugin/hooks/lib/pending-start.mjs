// What a starting session leaves for the session it starts, found by the hash of the brief: the app hands the brief on
// unchanged inside the new session's first prompt, so the starter never rewrites the call, which in auto mode would cost
// a second review and a resend.
import { json } from "./lines.mjs";
import { sha256 } from "./prompt-overlay.mjs";

// A session left with a question waits until someone opens it.
export const UNWATCHED = "Nobody may be watching this session. Make each choice you can undo yourself and say what you chose. Stop and ask only before a step that cannot be undone.";

const MAX_AGE_MS = 10 * 60_000;
// A started session sends its first prompt within seconds of the answer, so an unfinished raise answered longer ago is another session's, or a dead starter's.
const OWN_AGE_MS = 2 * 60_000;
const dirOf = async (io) => `${await io.stateRoot()}/pending-starts`;
// A brief's facts sit in `<hash>.json`; each raise of it in a file of its own, `<hash>-<token>.json`, so starts of one brief keep apart.
const stemOf = async (io, brief) => `${await dirOf(io)}/${(await sha256(brief.trim())).slice(0, 32)}`;

// An unreadable file (one mid-write) is judged by its time on disk, so a write in flight is not taken for stale.
async function clearStale(io, keep, now) {
  const dir = await dirOf(io);
  const stale = await Promise.all(
    (await io.list(dir)).map(async ({ name, mtime }) => {
      const at = json(await io.read(`${dir}/${name}`))?.at;
      return now - (typeof at === "number" ? at : (mtime ?? now)) < MAX_AGE_MS ? undefined : `${dir}/${name}`;
    }),
  );
  await Promise.all(stale.filter((path) => path && path !== keep).map((path) => io.remove(path)));
}

export async function markStart(io, brief, fact, now = Date.now()) {
  const file = `${await stemOf(io, brief)}.json`;
  await clearStale(io, file, now);
  await io.write(file, JSON.stringify({ ...json(await io.read(file)), ...fact, at: now }));
}

// The file of one raise, which only its own start finishes or drops.
let raises = 0;
export async function markRaise(io, brief, fact, now = Date.now()) {
  const file = `${await stemOf(io, brief)}-${now.toString(36)}${(raises++).toString(36)}${Math.random().toString(36).slice(2, 8)}.json`;
  await clearStale(io, file, now);
  await io.write(file, JSON.stringify({ ...fact, unanswered: true, at: now }));
  return file;
}

// The app answered the start, so a session now exists that may wait on this raise.
export async function answerStart(io, file, now = Date.now()) {
  const { unanswered, ...record } = json(await io.read(file)) ?? {};
  if (unanswered) await io.write(file, JSON.stringify({ ...record, at: now }));
}

export async function dropStart(io, file) {
  await io.remove(file);
}

// Marks a raise finished, failed or not; false when the new session had already taken the record and sent its first request.
export async function finishStart(io, file, raisedModel) {
  const record = json(await io.read(file));
  if (record === undefined) return false;
  await io.write(file, JSON.stringify({ ...record, done: true, ...(raisedModel && { raisedModel }) }));
  return true;
}

// The briefs a first prompt can hold: the app writes `Background ...\n\nTask:\n<brief>\n\nShared notes folder ...`, and a
// background may itself hold a Task line, so each split is tried.
function briefsIn(text) {
  const notes = text.lastIndexOf("\n\nShared notes folder");
  const body = notes < 0 ? text : text.slice(0, notes);
  const briefs = [body];
  for (let at = body.indexOf("\n\nTask:\n"); at >= 0; at = body.indexOf("\n\nTask:\n", at + 1)) briefs.push(body.slice(at + "\n\nTask:\n".length));
  return briefs;
}

// The record a first prompt's brief was started with. A raise whose start has no answer yet belongs to another session
// while an answered one is there (this session's own answer lands within moments); each raise this session may own is
// waited for until done, dropped, or `wait` (given its file) resolves false, and `pick` chooses this session's among
// those left. Only that raise is taken, so a second session of the brief finds its own, and the brief's facts stay until
// no raise of it is left.
export async function takeStart(io, text, wait, pick, now = Date.now()) {
  const dir = await dirOf(io);
  const paths = (await io.list(dir)).map(({ name }) => `${dir}/${name}`);
  const isRaise = (record) => Boolean(record.model || record.effort);
  for (const brief of briefsIn(text)) {
    const stem = await stemOf(io, brief);
    const found = [];
    for (const file of paths.filter((path) => path === `${stem}.json` || (path.startsWith(`${stem}-`) && path.endsWith(".json")))) {
      const record = json(await io.read(file));
      if (record !== undefined) found.push({ file, record });
    }
    if (found.length === 0) continue;
    const raises = found.filter(({ record }) => isRaise(record) && (record.done || now - record.at < (record.unanswered ? MAX_AGE_MS : OWN_AGE_MS)));
    const answered = raises.filter(({ record }) => !record.unanswered);
    const mayBeMine = [];
    for (const raise of answered.length > 0 ? answered : raises) {
      let record = raise.record;
      while (record && !record.done && (await wait(raise.file))) record = json(await io.read(raise.file));
      if (record) mayBeMine.push({ file: raise.file, record });
    }
    const mine = mayBeMine.length > 0 ? (mayBeMine[await pick(mayBeMine.map(({ record }) => record))] ?? mayBeMine[0]) : undefined;
    const facts = found.find(({ file, record }) => file === `${stem}.json` && !isRaise(record));
    if (raises.length > 0 && !mine) continue;
    await Promise.all([mine, raises.length <= 1 && facts].filter(Boolean).map(({ file }) => io.remove(file)));
    return { ...facts?.record, ...mine?.record };
  }
}
