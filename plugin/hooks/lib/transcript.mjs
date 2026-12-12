// What a session's transcript lines say: the plan, the skills used, where it was compacted.
import { isBoundary, toolUses } from "./lines.mjs";
import { emptyPlan, endTurn, planItems, planStep } from "./plan.mjs";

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
