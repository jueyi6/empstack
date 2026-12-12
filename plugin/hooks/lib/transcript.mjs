// What a session's transcript lines say: the plan, the skills used, where it was compacted.
import { isBoundary, opensTurn, parseJsonl, TAIL_BYTES, toolUses } from "./lines.mjs";
import { emptyPlan, endTurn, planItems, planStep } from "./plan.mjs";

// The session's latest lines. An event's checks run at once on one `input` and share the read.
const reads = new WeakMap();
export function recentLines(input, io) {
  if (!reads.has(input)) reads.set(input, io.tail(input.transcript_path, TAIL_BYTES).then((text) => parseJsonl(text ?? "")));
  return reads.get(input);
}

// What Claude wrote in each turn.
export function replies(lines) {
  const out = [""];
  for (const line of lines) {
    if (opensTurn(line)) out.push("");
    else if (line?.type === "assistant" && Array.isArray(line.message?.content))
      for (const b of line.message.content) if (b?.type === "text" && typeof b.text === "string") out[out.length - 1] += `${b.text}\n`;
  }
  return out;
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
    if (path && (/(?:^|\/)SKILL\.md$/.test(path) || /\/playbooks\/[^/]+\.md$/.test(path))) used.add(path);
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
