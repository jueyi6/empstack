import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { basename, join } from "node:path";
import { readJson } from "./store.mjs";

// Hooks run under a 5 s timeout and transcripts reach hundreds of MB (a 763 MB
// one took 16.9 s to read whole).
export const TAIL_BYTES = 16 * 1024 * 1024;

function readTail(path, tailBytes) {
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

// The first line of a JSONL file, read from at most `maxBytes` at its start.
function readFirst(path, maxBytes = 256 * 1024) {
  try {
    const fd = openSync(path, "r");
    try {
      const buf = Buffer.allocUnsafe(maxBytes);
      const text = buf.subarray(0, readSync(fd, buf, 0, maxBytes, 0)).toString("utf8");
      const end = text.indexOf("\n");
      return JSON.parse(end < 0 ? text : text.slice(0, end));
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

// Claude Code keeps a subagent's own transcript and meta file in
// <session transcript without .jsonl>/subagents/agent-<id>.<ext>. The session
// transcript holds only the lead's lines.
export const agentFile = (transcriptPath, agentId, ext = "jsonl") =>
  join(String(transcriptPath).replace(/\.jsonl$/, ""), "subagents", `agent-${agentId}.${ext}`);

// A subagent's depth (1 for one the lead started) and the brief its lead wrote:
// `spawnDepth` in its meta file, the brief as the first line of its transcript.
// Undefined when the meta file is missing or has no depth.
export function subagent(transcriptPath, agentId) {
  const file = (ext) => agentFile(transcriptPath, agentId, ext);
  const depth = readJson(file("meta.json"))?.spawnDepth;
  if (typeof depth !== "number") return undefined;
  return { depth, brief: textOf(readFirst(file("jsonl"))?.message?.content) };
}

export function readJsonl(path, { match, tailBytes = TAIL_BYTES } = {}) {
  let text;
  try {
    text = readTail(path, tailBytes);
  } catch {
    return [];
  }
  const lines = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || (match && !match(line))) continue;
    try {
      lines.push(JSON.parse(line));
    } catch {}
  }
  return lines;
}

// The text blocks of a message or tool result content.
export function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b) => (b?.type === "text" && typeof b.text === "string" ? b.text : "")).join("\n");
}

// A message that starts a turn: one the person typed, one from another session
// or a task notification. Not a tool result, skill text or compaction summary.
// Claude Code marks a message from another session as meta, with an origin.
export const opensTurn = (line) => {
  if (line?.type !== "user" || line.isCompactSummary || (line.isMeta && !line.origin)) return false;
  const content = line.message?.content;
  return typeof content === "string" || (Array.isArray(content) && !content.some((b) => b?.type === "tool_result"));
};

// A message the person typed.
export const isPrompt = (line) => opensTurn(line) && !line.isMeta && (!line.origin || line.origin.kind === "human");

// A resumed or forked transcript can repeat a tool_use line.
export function* toolUses(lines, from = 0) {
  const seen = new Set();
  for (let i = from; i < lines.length; i++) {
    const content = lines[i]?.type === "assistant" ? lines[i].message?.content : undefined;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block?.type !== "tool_use" || (block.id && seen.has(block.id))) continue;
      if (block.id) seen.add(block.id);
      yield block;
    }
  }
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

export const isBoundary = (line) => line?.type === "system" && line.subtype === "compact_boundary";

export function boundaryIndexes(lines) {
  const found = [];
  lines.forEach((l, i) => isBoundary(l) && found.push(i));
  return found;
}

// The lines above a tool call on the conversation's live branch, nearest first,
// back to the last compaction. Lines chain by parentUuid, so a rewound branch,
// and a sibling call's result from the same reply, are never among them.
// Nothing when the call's tool_use line is not in `lines`.
export function* linesAbove(lines, toolUseId) {
  const byUuid = new Map();
  let call;
  for (const line of lines) {
    if (line?.uuid) byUuid.set(line.uuid, line);
    if ([...toolUses([line])].some((b) => b.id === toolUseId)) call = line;
  }
  for (let line = call && byUuid.get(call.parentUuid); line && !isBoundary(line); line = byUuid.get(line.parentUuid)) yield line;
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

const UPDATE_PLAN = "mcp__ccd_turn__update_plan";
const WRAP_UP = "mcp__ccd_turn__wrap_up";

const CLOSED = new Set(["completed", "deleted"]);

export function planState(lines) {
  let items = [];
  const tasks = new Map();
  const created = createdTaskIds(lines);
  const at = (n) => items[n - 1];
  const copy = (list) => list.map((t) => ({ content: t.content, status: t.status }));
  for (const { id, name, input } of toolUses(lines)) {
    if (name === "TaskCreate" && created.has(id)) {
      tasks.set(created.get(id), { content: input?.subject, status: "pending" });
    } else if (name === "TaskUpdate" && tasks.has(String(input?.taskId)) && input?.status) {
      tasks.get(String(input.taskId)).status = input.status;
    } else if (name === "TodoWrite" && Array.isArray(input?.todos)) {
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
  return [...items, ...tasks.values()].filter((t) => !CLOSED.has(t.status));
}
