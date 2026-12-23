// Which of a company's models are worth listing: the newest of each kind, since the companies go on serving every older one.

const VERSION = /-(\d+(?:\.\d+)*)(?=-|$)/;
// Made for a robot or for one way of calling tools, so no choice for this work.
const SPECIAL = /robotics|customtools/;
const versionOf = (id) => VERSION.exec(id)?.[1].split(".").map(Number);
const kindOf = (id) => id.replace(VERSION, "").replace(/-(?:preview|latest)(?=-|$)/g, "");

// A released model is newer than its preview; a name with no version (gemini-flash-latest) gives way to one that says it.
function isNewer(a, b) {
  const [x = [], y = []] = [versionOf(a), versionOf(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const by = (x[i] ?? -1) - (y[i] ?? -1);
    if (by !== 0) return by > 0;
  }
  return b.includes("-preview") && !a.includes("-preview");
}

// `kept` are listed however old: what the person uses or has set.
export function currentModels(ids, kept = []) {
  const newest = new Map();
  for (const id of ids) {
    if (SPECIAL.test(id)) continue;
    const kind = kindOf(id);
    if (!newest.has(kind) || isNewer(id, newest.get(kind))) newest.set(kind, id);
  }
  const shown = new Set([...newest.values(), ...kept]);
  return ids.filter((id) => shown.has(id));
}
