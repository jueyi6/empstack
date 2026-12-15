// Tool results cut from the transcript at a compaction, the call and its place kept: the ones the model names through the context tool's prune (`adaptive prune: on`),
// and old big ones at an auto-compaction (`auto prune: on`).
// A session.compact hook hands back the messages; one rebuilt without the engine's handle loses its cache from there on, so only messages holding a cut result are rebuilt.
import { CONTEXT_TOOL } from "./compaction.mjs";

// A result over CUT_SIZE characters is cut unless it is among the KEPT_RESULTS newest. A subagent's report stays: running it again costs a whole agent.
export const CUT_SIZE = 5000;
export const KEPT_RESULTS = 10;
const HEAD = 300;
const REPORTS = new Set(["Agent", "Task"]);

const text = (value) => (typeof value === "string" ? value.trim() : undefined);

// A list of { call, keep? }, or that list as JSON text; undefined for none (null and an empty list included), null for one that does not read.
export function prunesOf(raw) {
  if (raw === undefined || raw === null) return undefined;
  let list = raw;
  if (typeof raw === "string") {
    try {
      list = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (Array.isArray(list) && list.length === 0) return undefined;
  if (!Array.isArray(list)) return null;
  const entries = list.map((item) => {
    const call = text(item?.call);
    const keep = item?.keep === undefined ? undefined : text(item.keep);
    return call && (item.keep === undefined || keep !== undefined) ? { call, ...(keep && { keep }) } : null;
  });
  return entries.includes(null) ? null : entries;
}

const strings = (value) => (typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : []);

// Per entry, the ids of the answered calls with its text in a string of their input; the context tool's own calls carry the very text, so they never match.
export function matching(messages, entries) {
  const answered = new Set(messages.flatMap((m) => (m.toolResults ?? []).map((r) => r.tool_use_id)));
  const uses = messages.flatMap((m) => (m.role === "assistant" ? m.toolUses : [])).filter((u) => u.tool !== CONTEXT_TOOL && answered.has(u.tool_use_id));
  return entries.map(({ call }) => uses.filter((u) => strings(u.input).some((s) => s.includes(call))).map((u) => u.tool_use_id));
}

export function cut(messages, stubs) {
  if (stubs.size === 0) return messages;
  return messages.map((m) =>
    m.role === "user" && m.toolResults?.some((r) => stubs.has(r.tool_use_id))
      ? { role: "user", text: m.text, toolUses: [], toolResults: m.toolResults.map((r) => (stubs.has(r.tool_use_id) ? { tool_use_id: r.tool_use_id, text: stubs.get(r.tool_use_id), isError: r.isError } : r)) }
      : m,
  );
}

export function cutCalls(messages, entries) {
  const stubs = new Map();
  matching(messages, entries).forEach((ids, i) => {
    const { keep } = entries[i];
    for (const id of ids) stubs.set(id, keep ? `[Result cut at your request. Your note: ${keep}]` : "[Result cut at your request.]");
  });
  return { messages: cut(messages, stubs), count: stubs.size };
}

export function cutAged(messages) {
  const tools = new Map(messages.flatMap((m) => (m.role === "assistant" ? m.toolUses.map((u) => [u.tool_use_id, u.tool]) : [])));
  const results = messages.flatMap((m) => (m.role === "user" ? (m.toolResults ?? []) : []));
  const stubs = new Map();
  let freed = 0;
  for (const r of results.slice(0, Math.max(0, results.length - KEPT_RESULTS))) {
    if (r.text.length <= CUT_SIZE || REPORTS.has(tools.get(r.tool_use_id))) continue;
    const stub = `[empstack cut this ${r.text.length.toLocaleString("en-US")}-character result at auto-compaction. Run the call again if you need it. It began:\n${r.text.slice(0, HEAD).replace(/[\uD800-\uDBFF]$/, "")}]`;
    stubs.set(r.tool_use_id, stub);
    freed += r.text.length - stub.length;
  }
  return { messages: cut(messages, stubs), count: stubs.size, freed };
}

// At 4 characters a token, an estimate. At most half the point leaves room before the next auto-compaction.
export const isEnough = (now, freed) => typeof now?.tokens === "number" && now.tokens - freed / 4 <= now.point / 2;
