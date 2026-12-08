// Adaptive autocompact: the Lead calls CONTEXT_TOOL to compact once its turn ends or to move its window. A tool call shows as a folded row;
// answer text, an HTML comment included, shows as text.

import { autocompactKey } from "./model-key.mjs";

export const CONTEXT_TOOL = "mcp__empstack__adaptive-autocompact";
// The tool exists only under `adaptive autocompact: on`, so when to compact lives in its description, not in the session-start note.
export const CONTEXT_TOOL_DESCRIPTION =
  "Compacts this conversation as your turn ends, or moves where it auto-compacts on your own judgment; a size the person asks for goes to Skill empstack:adaptive-autocompact. When a request doesn't build on your context (another subject or files), call it with compact and next before you work on that request, at any size. Kept context is re-read every turn, so judge by relevance, not room. compact: what the summary must keep, unfinished work too. next: the request to answer once compacted; empstack sends it. autocompact: a size like 400k, at most 25% above the person's, or default, until compacted. Call it last, then end your turn in one line.";

// Set in the session's process while an adaptive compaction waits for the turn to end; command hooks inherit it.
export const COMPACTING = "EMPSTACK_COMPACTING";

export const asksCompaction = (line) =>
  line?.type === "assistant" &&
  Array.isArray(line.message?.content) &&
  line.message.content.some((b) => b?.type === "tool_use" && b.name === CONTEXT_TOOL && typeof b.input?.compact === "string" && b.input.compact.trim() !== "");

// Claude Code takes no compaction window under 100,000 tokens.
const MIN_WINDOW = 100_000;

export function windowOf(raw) {
  const v = raw.trim().toLowerCase();
  if (v === "default") return "default";
  const m = /^(\d+(?:\.\d+)?)\s*([km]?)$/.exec(v);
  if (!m) return undefined;
  const tokens = Math.round(Number(m[1]) * (m[2] === "m" ? 1_000_000 : m[2] === "k" ? 1_000 : 1));
  return tokens >= MIN_WINDOW ? tokens : undefined;
}

// The window Claude Code compacts at: CLAUDE_CODE_AUTO_COMPACT_WINDOW, then modelSettings for the model, then autoCompactWindow; none or "auto" is the model's own `max`.
export function windowFrom(max, env, model, byModel, general) {
  const key = autocompactKey(byModel, model);
  const own = key === undefined ? undefined : byModel[key];
  for (const value of [env, own?.autoCompactWindow, general]) {
    if (value === undefined || value === null || value === "") continue;
    const w = windowOf(String(value));
    if (typeof w === "number") return Math.min(w, max);
    if (String(value).trim().toLowerCase() === "auto") break;
  }
  return max;
}

// Claude Code auto-compacts this many tokens short of the compaction window
// (measured on 2.1.332 at windows of 300k, 600k and 1M).
const HEADROOM = 33_000;

// Past this share of the compaction point the size line comes with every prompt; "If the work ahead needs this context" made every single-subject run raise the window.
const NEAR = 0.75;
export const isNear = (tokens, window) => tokens >= NEAR * (window - HEADROOM);
// At this share the size line carries the checkpoint note once per compaction cycle, early enough to write it before the summary has to carry everything.
const HALF = 0.5;
export const isHalf = (tokens, window) => tokens >= HALF * (window - HEADROOM);
export const CHECKPOINT_NOTE = "Context is half full. Saving a checkpoint is recommended.";
export const NEAR_NOTE = `Raise autocompact (the autocompact argument of ${CONTEXT_TOOL}) only if the work left is short and needs details that live only in this chat, not in files you can read again; otherwise let it compact.`;

// The Lead may raise the window at most this share of its base; the next compaction restores the base, so raises cannot stack.
const RAISE = 1.25;
export const mostOf = (base, max) => Math.min(Math.round(RAISE * base), max);
export const raiseNote = (most, base) => `${NEAR_NOTE} At most ${k(most)}, back to ${k(base)} once compacted.`;
export const onceNote = (base) => `Until the next compaction, then back to ${k(base)}.`;

const k = (n) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(2)}M` : `${Math.round(n / 1_000)}k`);

export function sizeNote(tokens, window) {
  const near = `auto-compacts near ${k(window - HEADROOM)} (autocompact ${k(window)}).`;
  return typeof tokens === "number" ? `empstack context: ${k(tokens)} tokens in use; ${near}` : `empstack context: ${near}`;
}

