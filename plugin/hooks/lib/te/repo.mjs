// plugin/repos.py and paths.py: which repository's state a session belongs to.
import { json } from "../pretool.mjs";

export const safe = (text) => String(text || "unknown").replace(/[^A-Za-z0-9._-]/gu, "_").slice(0, 200) || "unknown";

const pinFile = (home, sid) => `${home}/sessions/claude/${sid}.json`;
const HOPS = 8;

// The repository the session's first hook pinned it to, or undefined. A merge of that repository's state made after the pin is followed.
export async function pinned(home, sid, io) {
  const doc = json(await io.read(pinFile(home, sid)));
  if (!doc?.key || !doc.root) return;
  const { root, key, label = "", remote = "", how = "" } = doc;
  if (await io.exists(`${home}/repos/${key}`)) return { root, key, label, remote, how };
  const redirects = json(await io.read(`${home}/index.json`))?.redirects ?? {};
  let to = key;
  for (let hop = 0; hop < HOPS && redirects[to] && (Number(redirects[to].at) || 0) >= (Number(doc.at) || 0); hop++) to = redirects[to].to;
  return { root, key: to || key, label, remote, how };
}
