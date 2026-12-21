// The tools tool pruning leaves out of a session (Claude Code). One that every request would carry in full, as built-in tools
// and some of the desktop app's do, is listed by name only: hidden and brought back, it joins the request's tool list, which
// rewrites the whole prompt cache (273,801 tokens once, 2.1.353). Any other tool is hidden, and comes back at the end of the cache.
import { facts, saveFact } from "./session.mjs";

const KIND = "shown-tools";

// The MCP tools the desktop app asks Claude Code to load in full.
export const LOADED_IN_FULL = [
  /^mcp__Claude_Browser__/,
  /^mcp__visualize__/,
  /^mcp__claude-artifacts__/,
  /^mcp__(claude_ai_Claude_Docs|1a59c906-04da-521d-bda7-7f71b9f9e01c)__/,
  /^mcp__ccd_session__(dismiss_task|hand_off_to_session|mark_chapter|read_widget_context)$/,
  /^mcp__terminal__read_terminal$/,
];
const isHideable = (tool) => tool.startsWith("mcp__") && !LOADED_IN_FULL.some((name) => name.test(tool));

export const NONE = { listed: [], hidden: new Set(), folded: new Set() };

// `hidden` changes as tools come back, which the session's facts remember for the process that resumes it.
export async function leaving(listed, input, io) {
  const shown = new Set((await facts(input, io, KIND)).map(({ tool }) => tool));
  return { listed, hidden: new Set(listed.filter((tool) => isHideable(tool) && !shown.has(tool))), folded: new Set(listed.filter((tool) => !isHideable(tool))) };
}

export const selected = (query) => {
  const q = String(query ?? "").trim();
  return q.startsWith("select:") ? q.slice(7).split(",").map((n) => n.trim()) : [];
};

function asked(query, tool) {
  const names = selected(query);
  if (names.length) return names.includes(tool);
  const words = String(query ?? "").trim().toLowerCase().replace(/\+/g, " ").split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => tool.toLowerCase().includes(w));
}

// A `__` inside a server or tool name makes the split ambiguous; splitting at the last one
// may miss a sibling but never brings back another server's tools.
const server = (tool) => (tool.startsWith("mcp__") && tool.lastIndexOf("__") > 4 ? tool.slice(0, tool.lastIndexOf("__")) : undefined);

const MOST = 5;

// What a ToolSearch that found `matches` brings back: `loads` belong in its result, and `lists` are only named to the model again.
// Another agent's search may have brought a tool back for that agent alone, so what was asked for is looked for in the whole list.
// `pool`: the tools there are now; a server may have gone since the list was written.
export function broughtBack({ listed, hidden }, { query, max_results }, matches, pool) {
  const found = new Set(matches);
  const missed = listed.filter((tool) => isHideable(tool) && pool.has(tool) && !found.has(tool));
  const wanted = missed.filter((tool) => asked(query, tool));
  const room = selected(query).length ? wanted.length : Math.max(0, (Number(max_results) || MOST) - found.size);
  const loads = wanted.slice(0, room);
  // A model that cannot see a tool's name believes the tool is missing.
  const servers = new Set([...found, ...loads].map(server).filter(Boolean));
  return { loads, lists: missed.filter((tool) => !loads.includes(tool) && (wanted.includes(tool) || (hidden.has(tool) && servers.has(server(tool))))) };
}

export async function show(left, tools, input, io) {
  const back = tools.filter((tool) => left.hidden.delete(tool));
  await Promise.all(back.map((tool) => saveFact(input, io, KIND, undefined, tool, { tool })));
}
