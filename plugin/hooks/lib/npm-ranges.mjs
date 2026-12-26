// Whether a version lies in an npm range such as `^2`, `2.x`, `>=2 <3` or `1.2 - 3 || 4`.

const PART = /^(\^|~>?|>=?|<=?|=)?v?([\dxX*]+)?(?:\.([\dxX*]+))?(?:\.([\dxX*]+))?(?:[-+].*)?$/;
const isBelow = (a, b) => {
  const at = a.findIndex((part, i) => part !== b[i]);
  return at >= 0 && a[at] < b[at];
};
const raised = (parts, at) => [0, 1, 2].map((i) => (i < at ? parts[i] : i === at ? parts[i] + 1 : 0));

// A comparator as the first version it takes and the first one above it.
function bounds(comparator) {
  const [match, sign = "", ...texts] = PART.exec(comparator) ?? [];
  if (match === undefined) return undefined;
  const end = texts.findIndex((text) => text === undefined || !/^\d+$/.test(text));
  const given = end < 0 ? 3 : end;
  const parts = texts.map((text, i) => (i < given ? Number(text) : 0));
  const top = [Infinity, 0, 0];
  if (!given) return sign === "<" || sign === ">" ? [top, top] : [[0, 0, 0], top];
  const after = raised(parts, given - 1);
  if (sign === ">") return [after, top];
  if (sign === ">=") return [parts, top];
  if (sign === "<") return [[0, 0, 0], parts];
  if (sign === "<=") return [[0, 0, 0], after];
  if (sign.startsWith("~")) return [parts, raised(parts, Math.min(given - 1, 1))];
  // With `^` the parts up to the first that is not 0 stay.
  const first = parts.findIndex((part) => part > 0);
  return [parts, sign === "^" && first >= 0 && first < given ? raised(parts, first) : after];
}

// undefined for what is no range, such as a tag. A prerelease counts as the release it leads to.
export function isInRange(version, range) {
  const own = version.split(/[-+]/)[0].split(".").map(Number);
  let isRead = true;
  const fits = range.split("||").some((all) => {
    const words = all.trim().split(/\s+/);
    return words.every((word, i) => {
      // `1.2 - 3`, and a sign that stands apart from its version.
      if (word === "-" || (i + 1 < words.length && /^[\^~<>=]+$/.test(word))) return true;
      const before = words[i - 1] ?? "";
      const comparator = words[i + 1] === "-" ? `>=${word}` : before === "-" ? `<=${word}` : /^[\^~<>=]+$/.test(before) ? before + word : word;
      const [low, high] = bounds(comparator) ?? [];
      if (!low) isRead = false;
      return low && !isBelow(own, low) && isBelow(own, high);
    });
  });
  return fits || (isRead ? false : undefined);
}
