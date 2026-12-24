// Adaptive autocompact: the Lead calls CONTEXT_TOOL to compact once its turn ends or to move its window. A tool call shows as a folded row;
// answer text, an HTML comment included, shows as text.

import { autocompactKey, modelKey } from "./model-key.mjs";

export const CONTEXT_TOOL = "mcp__empstack__adaptive-autocompact";
// The tool exists only under `adaptive autocompact: on`, so when to compact lives in its description, not in the session-start note.
export const CONTEXT_TOOL_DESCRIPTION =
  "Compacts this chat, or moves where this session auto-compacts. When a request doesn't build on your context (another subject or files), call it with compact and next before working on it, at any size. Kept context is re-read every turn, so judge by relevance, not room. compact: what the summary must keep, unfinished work too. next: the task and their open questions, not a 'yes'; empstack sends it. None if told to wait. autocompact: a size the person asked for (400k) or default, lasting, or with once: true until compacted. raise: your own move, up to 25% above theirs, until compacted. To compact, say so in one line, then call it last: it ends your turn.";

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

// What "auto" is on a Claude model whose own window is 1M (code.claude.com/docs/en/model-config); the 4.6 models reach 1M only as `[1m]`.
const AUTO = 400_000;
const autoOf = (max, model) => (max >= 1_000_000 && /^claude-(?!(?:opus|sonnet)-4-[0-6]$)/.test(modelKey(String(model ?? ""))) ? AUTO : max);

// The window Claude Code compacts at, as its settings and docs tell it: CLAUDE_CODE_AUTO_COMPACT_WINDOW, then modelSettings for the model, then autoCompactWindow, else "auto".
export function windowFrom(max, env, model, byModel, general) {
  const key = autocompactKey(byModel, model);
  const own = key === undefined ? undefined : byModel[key];
  for (const value of [env, own?.autoCompactWindow, general]) {
    if (value === undefined || value === null || value === "") continue;
    const w = windowOf(String(value));
    if (typeof w === "number") return Math.min(w, max);
    if (String(value).trim().toLowerCase() === "auto") break;
  }
  return autoOf(max, model);
}

// Claude Code auto-compacts this many tokens short of the compaction window
// (measured on 2.1.332 at windows of 300k, 600k and 1M).
const HEADROOM = 33_000;
export const pointOf = (window) => window - HEADROOM;

// Past this share of the compaction point the size line comes with every prompt; "If the work ahead needs this context" made every single-subject run raise the window.
export const NEAR = 0.75;
export const isNear = (tokens, window) => tokens >= NEAR * pointOf(window);
// At this share the size line carries the checkpoint note once per compaction cycle, early enough to write it before the summary has to carry everything.
export const HALF = 0.5;
export const isHalf = (tokens, window) => tokens >= HALF * pointOf(window);
export const CHECKPOINT_NOTE = "Context is half full. Saving a checkpoint is recommended.";
export const NEAR_NOTE = `Raise it (the raise argument of ${CONTEXT_TOOL}) only if the work left is short and needs details that live only in this chat, not in files you can read again; otherwise let it compact.`;

// The Lead may raise the window at most this share of its base; the next compaction restores the base, so raises cannot stack.
const RAISE = 1.25;
export const mostOf = (base, max) => Math.min(Math.round(RAISE * base), max);
export const raiseNote = (most, base) => `${NEAR_NOTE} At most ${k(most)}, back to ${k(base)} once compacted.`;
export const onceNote = (base) => `Until the next compaction, then back to ${k(base)}.`;

const k = (n) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(2)}M` : `${Math.round(n / 1_000)}k`);

// The meter beside every prompt and finished step. Three fresh Haiku runs of three read `ctx 153k/317k` as the model's window.
export const meterNote = (tokens, window) => `Context: ${k(tokens)} tokens in use, auto-compacts at ${k(pointOf(window))}`;

const usdOf = (usd) => (usd < 0.01 ? "under $0.01" : `about $${usd.toFixed(usd < 10 ? 2 : 0)}`);
function timeOf(ms) {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  const minutes = Math.round(ms / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
const counted = (n, name) => `${n} ${name}${n === 1 ? "" : "s"}`;

// `isLate`: the conversation had answers before the count began, so its sum is not the whole.
export function spentNote({ last, turns, usd, ms, isLate }) {
  if (!last) return undefined;
  const turn = `Last turn: ${counted(last.requests, "model request")}, ${k(last.tokens)} tokens processed (re-read cache included), ${usdOf(last.usd)}, ${timeOf(last.ms)}.`;
  return `${turn} This conversation ${isLate ? "since counting began" : "so far"}: ${counted(turns, "turn")}, ${usdOf(usd)}, ${timeOf(ms)} of work.`;
}

export function sizeNote(tokens, window) {
  const near = `auto-compacts near ${k(pointOf(window))} (autocompact ${k(window)}).`;
  return typeof tokens === "number" ? `empstack context: ${k(tokens)} tokens in use; ${near}` : `empstack context: ${near}`;
}

