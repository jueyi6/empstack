import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { basename } from "node:path";
import { isBoundary, parseJsonl, TAIL_BYTES, toolUses } from "./lines.mjs";
import { emptyPlan, endTurn, planItems, planStep } from "./plan.mjs";

export function readTail(path, tailBytes) {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - tailBytes);
    const buf = Buffer.allocUnsafe(size - start);
    readSync(fd, buf, 0, buf.length, start);
    const text = buf.toString("utf8");
    return start === 0 ? text : text.slice(text.indexOf("\n") + 1);
  } finally {
    closeSync(fd);
  }
}

// The whole lines past byte `from`, from at most the last `maxBytes`, and the byte after them. A `from` past the end (file replaced) reads from the tail.
export function readFrom(path, from, maxBytes) {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const at = from <= size ? from : 0;
    const start = Math.max(at, size - maxBytes);
    const buf = Buffer.allocUnsafe(size - start);
    const read = buf.subarray(0, readSync(fd, buf, 0, buf.length, start));
    const whole = read.lastIndexOf(10) + 1;
    const text = read.subarray(0, whole).toString("utf8");
    const lines = (start === at ? text : text.slice(text.indexOf("\n") + 1)).split("\n");
    return { lines: lines.filter((l) => l.trim()), end: start + whole };
  } finally {
    closeSync(fd);
  }
}

export function readJsonl(path, { match, tailBytes = TAIL_BYTES } = {}) {
  let text;
  try {
    text = readTail(path, tailBytes);
  } catch {
    return [];
  }
  return parseJsonl(text, match);
}

function createdTaskIds(lines) {
  const ids = new Map();
  for (const line of lines) {
    const taskId = line?.type === "user" ? line.toolUseResult?.task?.id : undefined;
    if (taskId === undefined || !Array.isArray(line.message?.content)) continue;
    for (const block of line.message.content) if (block?.type === "tool_result") ids.set(block.tool_use_id, String(taskId));
  }
  return ids;
}

export function boundaryIndexes(lines) {
  const found = [];
  lines.forEach((l, i) => isBoundary(l) && found.push(i));
  return found;
}

export const skillLine = (raw) => raw.includes("compact_boundary") || (raw.includes('"tool_use"') && /skill/i.test(raw));

export function skillsUsed(lines, sinceBoundary = -1) {
  const used = new Set();
  for (const use of toolUses(lines, sinceBoundary + 1)) {
    if (use.name === "Skill" && use.input?.skill) used.add(use.input.skill);
    const path = use.name === "Read" && typeof use.input?.file_path === "string" && use.input.file_path.replace(/\\/g, "/");
    if (path && (basename(path) === "SKILL.md" || /\/playbooks\/[^/]+\.md$/.test(path))) used.add(path);
  }
  return [...used];
}

const CLOSED = new Set(["completed", "deleted"]);

export function planState(lines) {
  const created = createdTaskIds(lines);
  const plan = emptyPlan();
  for (const { id, name, input } of toolUses(lines)) planStep(plan, name, input, created.get(id));
  return planItems(endTurn(plan)).filter((t) => !CLOSED.has(t.status));
}
