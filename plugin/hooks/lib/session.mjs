// One session's state (layout.mjs): named documents, and facts, one file each, so hooks that run at once share none.
import { docName, factParts, segment, sessionParts } from "./layout.mjs";
import { json } from "./lines.mjs";

const at = async (input, io, ...parts) => [await io.stateRoot(), ...sessionParts(input.session_id), ...parts].join("/");

export const readDoc = async (input, io, name) => json(await io.read(await at(input, io, docName(name))));
export const saveDoc = async (input, io, name, value) => io.write(await at(input, io, docName(name)), JSON.stringify(value));

export const hasFacts = async (input, io, kind) => io.exists(await at(input, io, ...factParts(kind)));
export const saveFact = async (input, io, kind, key, id, value) => io.write(await at(input, io, ...factParts(kind, key), docName(id)), JSON.stringify(value));
export async function facts(input, io, kind, key) {
  const dir = await at(input, io, ...factParts(kind, key));
  const names = (await io.list(dir)).map(({ name }) => name).filter((n) => n.endsWith(".json") && !n.startsWith(".")).sort();
  const values = await Promise.all(names.map(async (n) => json(await io.read(`${dir}/${n}`))));
  return values.filter((v) => v !== undefined);
}

// True once per session for each `kind` and `id`.
export const claim = async (input, io, kind, id) => io.claim(await at(input, io, "claims", segment(kind), segment(id)));
