// One session's state (layout.mjs): named documents, and facts, one file each, so hooks that run at once share none.
import { docName, factParts, segment, sessionParts } from "./layout.mjs";
import { json } from "./lines.mjs";

const at = async (input, io, ...parts) => [await io.stateRoot(), ...sessionParts(input.session_id), ...parts].join("/");

export const readDoc = async (input, io, name) => json(await io.read(await at(input, io, docName(name))));
export const saveDoc = async (input, io, name, value) => io.write(await at(input, io, docName(name)), JSON.stringify(value));

// The kinds of fact a session has none of yet, and those it was given here: only this process writes them, and every tool call asks.
const none = new Set();
const made = new Set();
export async function hasFacts(input, io, kind) {
  const dir = await at(input, io, ...factParts(kind));
  if (made.has(dir)) return true;
  if (none.has(dir)) return false;
  const has = await io.exists(dir);
  (has ? made : none).add(dir);
  return has;
}
export async function saveFact(input, io, kind, key, id, value) {
  made.add(await at(input, io, ...factParts(kind)));
  return io.write(await at(input, io, ...factParts(kind, key), docName(id)), JSON.stringify(value));
}
export async function facts(input, io, kind, key) {
  const dir = await at(input, io, ...factParts(kind, key));
  const names = (await io.list(dir)).map(({ name }) => name).filter((n) => n.endsWith(".json") && !n.startsWith(".")).sort();
  const values = await Promise.all(names.map(async (n) => json(await io.read(`${dir}/${n}`))));
  return values.filter((v) => v !== undefined);
}

// True once per session for each `kind` and `id`.
export const claim = async (input, io, kind, id) => io.claim(await at(input, io, "claims", segment(kind), segment(id)));
