// Follows the files that facts are tied to where Git says they have another name by now. Code alone, no model.
import { json } from "./lines.mjs";
import { isThere, parts, projectEntries } from "./memory.mjs";
import { isAbsolute } from "./paths.mjs";
import { PLAIN, readGit } from "./repository.mjs";

const GIT_MS = 20_000;

// Every renaming on the way to what is checked out, the first one first.
async function renamesIn({ roots: [dir] }, io) {
  const out = await readGit(dir, ["log", ...PLAIN, "--diff-filter=R", "-M", "--name-status", "--format=", "-z", "HEAD"], io, GIT_MS);
  if (out?.status !== 0) return [];
  const words = out.stdout.split("\0").map((word) => word.trim()).filter(Boolean);
  const pairs = [];
  for (let i = 0; i + 2 < words.length; ) {
    if (/^R\d+$/.test(words[i])) {
      pairs.push([words[i + 1], words[i + 2]]);
      i += 3;
    } else i++;
  }
  return pairs.reverse();
}
// Of a name that two files had one after the other, nobody knows which of them the fact is about.
function followed(path, renames) {
  let at = path;
  for (const [from, to] of renames) {
    if (at !== from) continue;
    if (renames.filter(([one]) => one === from).length > 1) return path;
    at = to;
  }
  return at;
}
// Where most of a folder's files went, some of which may have another name of their own too.
function folderNow(folder, renames) {
  const counts = new Map();
  for (const from of new Set(renames.map(([one]) => one).filter((one) => one.startsWith(folder)))) {
    const [below, to] = [from.slice(folder.length), followed(from, renames)].map((path) => path.slice(0, path.lastIndexOf("/") + 1));
    if (to.endsWith(below)) counts.set(to.slice(0, to.length - below.length), (counts.get(to.slice(0, to.length - below.length)) ?? 0) + 1);
  }
  return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0] || undefined;
}
async function pathNow(path, renames, place, io) {
  if (isAbsolute(path) || path.startsWith("~") || (await isThere(path, place, io))) return path;
  const at = /[*?]/.test(path) ? path.slice(0, path.search(/[*?]/)).lastIndexOf("/") + 1 : path.endsWith("/") ? path.length : 0;
  const folder = path.slice(0, at);
  const file = at ? path : followed(path, renames);
  const now = file !== path ? file : (() => {
    const to = folderNow(folder || `${path}/`, renames);
    return to && (folder ? to + path.slice(at) : to.slice(0, -1));
  })();
  return now && (await isThere(now, place, io)) ? now : path;
}

/** Ties each fact whose file has another name by now to that one. What Git cannot follow stays as it is. */
export async function retied(place, io, locked = (work) => work(), failed = () => {}) {
  const tied = async () => [...(await projectEntries(place, io)).values()].flat().map((file) => ({ ...file, files: parts(file.text).files })).filter(({ files }) => files.length);
  const isLost = async ({ files }) => (await Promise.all(files.map((path) => isAbsolute(path) || path.startsWith("~") || isThere(path, place, io)))).includes(false);
  const lost = [];
  for (const one of await tied()) if (await isLost(one)) lost.push(one);
  const renames = lost.length ? await renamesIn(place, io) : [];
  if (!renames.length) return;
  await locked(async () => {
    for (const { path, text, files } of lost) {
      const now = await Promise.all(files.map((one) => pathNow(one, renames, place, io)));
      // A list a person wrote over several lines is theirs to change.
      if (now.every((one, i) => one === files[i]) || !json(/^files:(.*)$/m.exec(text)?.[1])) continue;
      const { prints, head } = parts(text);
      const moved = Object.fromEntries(Object.entries(prints).map(([name, print]) => [now[files.indexOf(name)] ?? name, print]));
      const mended = head.replace(/^files:.*?(?=\r?$)/m, () => `files: ${JSON.stringify([...new Set(now)])}`).replace(/^prints:.*?(?=\r?$)/m, () => `prints: ${JSON.stringify(moved)}`) + text.slice(head.length);
      await io.put(path, text, mended).catch(failed);
    }
  }).catch(failed);
}
