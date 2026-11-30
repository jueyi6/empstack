// The switch a brief names. Nothing here needs Node, so the hooks module reads
// briefs with it too.
const SWITCH_LINE = /^[ \t]*Switch:[ \t]*(.+)$/m;

export const switchName = (s) =>
  s
    .replace(/[`*]/g, "")
    .replace(/\.$/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

// The name on a brief's `Switch:` line, lowercased with backticks, asterisks and
// a closing period dropped. A panel seat stays on the end: "arena runners 2".
export function switchLine(prompt) {
  const line = SWITCH_LINE.exec(String(prompt ?? ""))?.[1];
  return line && switchName(line);
}
