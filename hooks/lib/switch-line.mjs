const SWITCH_LINE = /^[ \t]*Switch:[ \t]*(.+)$/m;

export const switchName = (s) =>
  s
    .replace(/[`*]/g, "")
    .replace(/\.$/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

// A panel seat stays on the end: "arena runners 2".
export function switchLine(prompt) {
  const line = SWITCH_LINE.exec(String(prompt ?? ""))?.[1];
  return line && switchName(line);
}
