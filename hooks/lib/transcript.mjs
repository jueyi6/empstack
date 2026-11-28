// Reads Claude Code session transcripts (JSONL, one entry per line).
import { readFileSync } from "node:fs";
import { basename } from "node:path";

export function readJsonl(path) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  const lines = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      lines.push(JSON.parse(line));
    } catch {}
  }
  return lines;
}

function* toolUses(lines, from = 0) {
  for (let i = from; i < lines.length; i++) {
    const content = lines[i]?.type === "assistant" ? lines[i].message?.content : undefined;
    if (!Array.isArray(content)) continue;
    for (const block of content) if (block?.type === "tool_use") yield block;
  }
}

// Index of the last compaction boundary, or -1.
export function lastBoundaryIndex(lines) {
  for (let i = lines.length - 1; i >= 0; i--)
    if (lines[i]?.type === "system" && lines[i].subtype === "compact_boundary") return i;
  return -1;
}

// Skills used after line `sinceBoundary`, in first-use order: the `skill` of a
// Skill call, or the path of a SKILL.md file that was Read.
export function skillsUsed(lines, sinceBoundary = -1) {
  const used = new Set();
  for (const use of toolUses(lines, sinceBoundary + 1)) {
    if (use.name === "Skill" && use.input?.skill) used.add(use.input.skill);
    const path = use.name === "Read" && typeof use.input?.file_path === "string" && use.input.file_path.replace(/\\/g, "/");
    if (path && basename(path) === "SKILL.md") used.add(path);
  }
  return [...used];
}

const UPDATE_PLAN = "mcp__ccd_turn__update_plan";
const WRAP_UP = "mcp__ccd_turn__wrap_up";

// The current plan's open items, [{ content, status }]. The plan is the latest
// TodoWrite list, or the desktop app's plan replayed from its operations.
export function planState(lines) {
  let items = [];
  const at = (n) => items[n - 1];
  const copy = (list) => list.map((t) => ({ content: t.content, status: t.status }));
  for (const { name, input } of toolUses(lines)) {
    if (name === "TodoWrite" && Array.isArray(input?.todos)) {
      items = copy(input.todos);
    } else if (name === WRAP_UP) {
      items = [];
    } else if (name === UPDATE_PLAN && input) {
      if (Array.isArray(input.items)) items = copy(input.items);
      if (input.advance) {
        const current = items.findIndex((t) => t.status === "in_progress");
        if (current >= 0) items[current].status = "completed";
        const next = items.findIndex((t, i) => i > current && t.status === "pending");
        if (next >= 0) items[next].status = "in_progress";
      }
      for (const n of Array.isArray(input.done) ? input.done : []) if (at(n)) at(n).status = "completed";
      if (at(input.start)) at(input.start).status = "in_progress";
    }
  }
  return items.filter((t) => t.status !== "completed");
}
