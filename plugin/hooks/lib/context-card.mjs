// The sidebar's context card, ported from the same author's traffic-light plugin (github.com/jueyi6/traffic-light): lights loaded (a whole definition in
// the context), listed (a name and a description) and waiting (outside the context until fetched), each
// split into groups and items. Categories no light covers are listed above them.
import { HALF, NEAR } from "./compaction.mjs";

export const sizeText = (n) => {
  if (n >= 999_500) return `${+(n / 1_000_000).toFixed(2)}M`;
  if (n >= 99_950) return `${Math.round(n / 1_000)}k`;
  if (n >= 999.5) return `${+(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
};

// How far the bar fills toward the point, as a Box width; the engine takes whole percentages.
export const fillOf = (tokens, point) => `${Math.min(100, Math.max(0, Math.round((100 * (tokens ?? 0)) / point)))}%`;

// The thresholds of the size line: a checkpoint is due at half, the raise note comes near the point.
export const levelOf = (tokens, point) => (typeof tokens !== "number" ? "low" : tokens >= NEAR * point ? "near" : tokens >= HALF * point ? "half" : "low");

export const LIGHTS = ["loaded", "listed", "waiting"];
export const GROUPS = ["skills", "plugins", "mcp", "agents", "system", "memory"];
export const DEFAULT_OPEN = ["loaded", ...GROUPS.map((g) => `loaded/${g}`)];
export const EVERY_KEY = ["parts", "hidden", ...LIGHTS, ...LIGHTS.flatMap((l) => GROUPS.map((g) => `${l}/${g}`))];
// The engine drops a tree past 100,000 serialized characters and the app keeps the old drawing; the
// rest of the sidebar takes about half. Items, kids and the notes on what was left out share MAX_ROWS.
export const MAX_ROWS = 100;
export const MAX_KIDS = 40;

// A category's id, for a breakdown from an engine that sends only names.
const IDS = {
  Messages: "messages",
  "System prompt": "system_prompt",
  "System tools": "system_tools",
  "System tools (deferred)": "system_tools_deferred",
  "MCP tools": "mcp_tools",
  "MCP tools (deferred)": "mcp_tools_deferred",
  "MCP server instructions": "mcp_instructions",
  "Custom agents": "custom_agents",
  "Memory files": "memory_files",
  Skills: "skills",
};
// What the lights show, so the categories above them leave it out and the two add up to the total.
const IN_LIGHTS = new Set(["system_tools", "system_tools_deferred", "mcp_tools", "mcp_tools_deferred", "skills", "memory_files", "custom_agents"]);
// A category's tokens its rows leave unaccounted for, shown as a row of their own: [category, groups that count, group, light].
const LEFTOVER = [
  ["skills", ["skills", "plugins"], "skills", "listed"],
  ["mcp_tools", ["mcp"], "mcp", "loaded"],
  ["mcp_tools_deferred", ["mcp"], "mcp", "waiting"],
  ["custom_agents", ["agents"], "agents", "listed"],
  ["memory_files", ["memory"], "memory", "loaded"],
];
const SYSTEM = [
  ["system_tools", "systemTools", "loaded"],
  ["system_tools_deferred", "systemToolsDeferred", "waiting"],
];

const pluginOf = (s) => s.pluginName ?? (s.source === "plugin" && s.name.includes(":") ? s.name.split(":")[0] : undefined);
function fileNames(paths) {
  const parts = paths.map((path) => path.split(/[\\/]/).filter(Boolean));
  const base = parts.map((p) => p.at(-1) ?? "");
  return parts.map((p, i) => (base.indexOf(base[i]) !== base.lastIndexOf(base[i]) && p.length > 1 ? p.slice(-2).join("/") : base[i]));
}
const zero = () => ({ loaded: 0, listed: 0, waiting: 0 });
const bare = (label, isLoaded) => ({ label, tokens: 0, isLoaded, bare: true });

const keyOf = (c) => c.id ?? IDS[c.name] ?? c.name;

// The breakdown as the model got it while the system prompt overlay rewrites requests. The engine counts the system
// prompt and tools from its own copy, and messages are what its measured total leaves, so the overlay's change lands
// in messages. `shrink` (shrinkOf on the main thread's request) scales each part by its characters before and after,
// messages get the difference back, and `overlay` holds each changed row's difference.
export function overlaidBreakdown(b, shrink) {
  const overlay = new Map();
  if (!b || !shrink) return { breakdown: b, overlay };
  const ratio = ([before, after]) => (before > 0 ? after / before : 1);
  const scaled = (tokens, r) => Math.round(tokens * r);
  const add = (key, d) => d !== 0 && overlay.set(key, (overlay.get(key) ?? 0) + d);
  const cat = (id) => b.categories?.find((c) => keyOf(c) === id)?.tokens ?? 0;
  const change = new Map();
  change.set("system_prompt", scaled(cat("system_prompt"), ratio(shrink.system)) - cat("system_prompt"));
  add("cat:system_prompt", change.get("system_prompt"));
  let systemTools = b.systemTools;
  if (systemTools) {
    systemTools = systemTools.map((t) => (shrink.tools[t.name] ? { ...t, tokens: scaled(t.tokens, ratio(shrink.tools[t.name])) } : t));
    change.set("system_tools", systemTools.reduce((n, t, i) => n + t.tokens - b.systemTools[i].tokens, 0));
  } else {
    // An engine that gives built-ins only as a total: the ratio of all built-ins the request held.
    const both = Object.entries(shrink.tools).filter(([name]) => !name.startsWith("mcp__")).reduce(([x, y], [, [p, q]]) => [x + p, y + q], [0, 0]);
    change.set("system_tools", scaled(cat("system_tools"), ratio(both)) - cat("system_tools"));
  }
  add("loaded/system:systemTools", change.get("system_tools"));
  const mcpTools = b.mcpTools?.map((t) => {
    if (!t.isLoaded || !shrink.tools[t.name]) return t;
    const tokens = scaled(t.tokens, ratio(shrink.tools[t.name]));
    add(`loaded/mcp:${t.serverName}`, tokens - t.tokens);
    return { ...t, tokens };
  });
  change.set("mcp_tools", (mcpTools ?? []).reduce((n, t, i) => n + t.tokens - b.mcpTools[i].tokens, 0));
  change.set("messages", -[...change.values()].reduce((n, d) => n + d, 0));
  const categories = b.categories?.map((c) => (change.get(keyOf(c)) ? { ...c, tokens: c.tokens + change.get(keyOf(c)) } : c));
  return { breakdown: { ...b, categories, ...(systemTools && { systemTools }), ...(mcpTools && { mcpTools }) }, overlay };
}

// `names` are built-in tool names read apart, for an engine whose breakdown lists none.
export function readingOf(b, names) {
  if (!b) return { cuts: [], rows: [] };
  const cuts = (b.categories ?? [])
    .filter((c) => c.kind === "used" || c.kind === "deferred")
    .map((c) => ({ key: keyOf(c), name: c.name, tokens: c.tokens, kind: c.kind }));
  const rows = [];
  const plugins = new Map();
  for (const s of b.skills?.skillFrontmatter ?? []) {
    const plugin = pluginOf(s);
    if (!plugin) {
      rows.push({ group: "skills", label: s.name, tokens: { ...zero(), listed: s.tokens } });
      continue;
    }
    const kid = { label: s.name.startsWith(`${plugin}:`) ? s.name.slice(plugin.length + 1) : s.name, tokens: s.tokens, isLoaded: true };
    plugins.set(plugin, [...(plugins.get(plugin) ?? []), kid]);
  }
  for (const [label, kids] of plugins) rows.push({ group: "plugins", label, tokens: { ...zero(), listed: kids.reduce((n, k) => n + k.tokens, 0) }, kids });
  const servers = new Map();
  for (const t of b.mcpTools ?? []) {
    const have = servers.get(t.serverName) ?? { tokens: zero(), kids: [] };
    have.tokens[t.isLoaded ? "loaded" : "waiting"] += t.tokens;
    have.kids.push({ label: t.name.replace(`mcp__${t.serverName}__`, ""), tokens: t.tokens, isLoaded: t.isLoaded });
    servers.set(t.serverName, have);
  }
  for (const [label, have] of servers) rows.push({ group: "mcp", label, tokens: have.tokens, kids: have.kids });
  for (const a of b.agents ?? []) rows.push({ group: "agents", label: a.agentType, tokens: { ...zero(), listed: a.tokens } });
  const memory = b.memoryFiles ?? [];
  fileNames(memory.map((m) => m.path)).forEach((label, i) => rows.push({ group: "memory", label, id: memory[i].path, tokens: { ...zero(), loaded: memory[i].tokens } }));
  const tokensOf = (key) => cuts.find((c) => c.key === key)?.tokens ?? 0;
  for (const [key, groups, group, light] of LEFTOVER) {
    const left = tokensOf(key) - rows.filter((r) => groups.includes(r.group)).reduce((n, r) => n + r.tokens[light], 0);
    if (left > 0) rows.push({ group, label: "other", labelKey: "other", tokens: { ...zero(), [light]: left } });
  }
  const listed = b.systemTools !== undefined || b.deferredBuiltinTools !== undefined;
  const builtins = [...(b.systemTools ?? []).map((t) => ({ ...t, isLoaded: true })), ...(b.deferredBuiltinTools ?? [])];
  for (const [key, labelKey, light] of SYSTEM) {
    const tokens = tokensOf(key);
    if (tokens <= 0) continue;
    const isLoaded = light === "loaded";
    const kids = listed
      ? builtins.filter((t) => t.isLoaded === isLoaded).map((t) => ({ label: t.name, tokens: t.tokens, isLoaded }))
      : names?.[light]?.map((n) => bare(n, isLoaded));
    rows.push({ group: "system", label: labelKey, labelKey, tokens: { ...zero(), [light]: tokens }, ...(kids && { kids }) });
  }
  // A label two rows share, such as an agent type from two sources, gets an id of its own for its start value.
  const seen = new Map();
  for (const r of rows) {
    const id = `${r.group}:${r.id ?? r.label}`;
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    if (n > 1) r.id = `${r.id ?? r.label}#${n}`;
  }
  return { cuts: cuts.filter((c) => !IN_LIGHTS.has(c.key)).sort((a, b) => b.tokens - a.tokens), rows };
}
const idOf = (r) => r.id ?? r.label;

// What each number held at the session's first reading; undefined while the reading is empty.
export function startOf({ cuts, rows }) {
  if (cuts.length === 0 && rows.length === 0) return undefined;
  return new Map([
    ...cuts.map((c) => [`cat:${c.key}`, c.tokens]),
    ...rows.flatMap((r) => LIGHTS.filter((l) => r.tokens[l] > 0).map((l) => [`${l}/${r.group}:${idOf(r)}`, r.tokens[l]])),
  ]);
}

// The start value when it reads differently from now.
const wasOf = (start, key, tokens) => {
  const was = start?.get(key);
  return was !== undefined && was > 0 && sizeText(was) !== sizeText(tokens) ? was : undefined;
};

// The card's rows, top to bottom, for the folds in `opened`; kids only with `detail`.
export function linesOf({ reading, hidden, start, opened, detail, point, overlay }) {
  const lines = reading.cuts.map((c) => ({
    kind: "cut",
    key: c.key,
    name: c.name,
    tokens: c.tokens,
    was: wasOf(start, `cat:${c.key}`, c.tokens),
    overlay: overlay?.get(`cat:${c.key}`),
    isDeferred: c.kind === "deferred",
    tail: c.kind === "used" && point > 0 ? `${((100 * c.tokens) / point).toFixed(1)}%` : "",
  }));
  let rowsLeft = MAX_ROWS;
  let kidsLeft = MAX_KIDS;
  // How many of `count` rows to draw, and whether a note on the rest fits after them.
  const fit = (count, cap = Infinity) => {
    let n = Math.min(count, cap, rowsLeft);
    if (n < count && n === rowsLeft) n = Math.max(0, n - 1);
    rowsLeft -= n;
    const note = n < count && rowsLeft > 0;
    if (note) rowsLeft -= 1;
    return { n, note };
  };
  for (const light of LIGHTS) {
    const items = reading.rows.filter((r) => r.tokens[light] > 0);
    const isOpen = opened.has(light);
    lines.push({ kind: "light", light, count: items.length, tokens: items.reduce((n, r) => n + r.tokens[light], 0), isOpen });
    if (!isOpen) continue;
    for (const group of GROUPS) {
      const inGroup = items.filter((r) => r.group === group);
      if (inGroup.length === 0) continue;
      const isGroupOpen = opened.has(`${light}/${group}`);
      lines.push({ kind: "group", light, group, count: inGroup.length, tokens: inGroup.reduce((n, r) => n + r.tokens[light], 0), isOpen: isGroupOpen });
      if (!isGroupOpen) continue;
      const shown = fit(inGroup.length);
      for (const r of inGroup.slice(0, shown.n)) {
        const tokens = r.tokens[light];
        lines.push({ kind: "item", light, group, label: r.label, ...(r.labelKey && { labelKey: r.labelKey }), tokens, was: wasOf(start, `${light}/${group}:${idOf(r)}`, tokens), overlay: overlay?.get(`${light}/${group}:${idOf(r)}`) });
        if (!detail || !r.kids) continue;
        // A server split between lights lists under each light the tools that light holds.
        const kids = light === "listed" ? r.kids : r.kids.filter((k) => k.isLoaded === (light === "loaded"));
        const drawn = fit(kids.length, kidsLeft);
        kidsLeft -= drawn.n;
        lines.push(...kids.slice(0, drawn.n).map((k) => ({ kind: "kid", light, ...k })));
        if (drawn.note) lines.push({ kind: "more", under: "kids", count: kids.length - drawn.n });
      }
      if (shown.note) lines.push({ kind: "more", under: "items", count: inGroup.length - shown.n });
    }
  }
  if (hidden && hidden.count > 0) {
    const isOpen = opened.has("hidden");
    lines.push({ kind: "hidden", count: hidden.count, isOpen });
    if (isOpen) {
      const shown = fit(hidden.items.length);
      lines.push(...hidden.items.slice(0, shown.n).map((item) => ({ kind: "hiddenItem", ...item })));
      if (shown.note) lines.push({ kind: "more", under: "items", count: hidden.items.length - shown.n });
    }
  }
  return lines;
}

// The transcript announces the tools behind ToolSearch in `deferred_tools_delta` attachments. `state`
// keeps the announced names and a line cut at the chunk's end for the next chunk.
const MAX_CARRY = 512 * 1024;
export function announce(state, chunk) {
  const lines = (state.carry + chunk).split("\n");
  state.carry = lines.pop() ?? "";
  if (state.carry.length > MAX_CARRY) state.carry = "";
  for (const line of lines) {
    if (!line.includes('"deferred_tools_delta"')) continue;
    try {
      const a = JSON.parse(line).attachment;
      if (a?.type !== "deferred_tools_delta") continue;
      for (const n of a.addedNames ?? []) state.names.add(n);
      for (const n of a.removedNames ?? []) state.names.delete(n);
      for (const n of a.wireHiddenNames ?? []) state.hidden.add(n);
    } catch {}
  }
}

// Built-in tools by name, loaded or deferred. A tool the engine hides from the model costs nothing and is in neither.
export function systemNames(tools, { names, hidden }) {
  const system = tools.filter((t) => !t.mcp && !hidden.has(t.name)).map((t) => t.name).sort();
  return { loaded: system.filter((n) => !names.has(n)), waiting: system.filter((n) => names.has(n)) };
}

// Tools denied by name or hidden by tool pruning are in no breakdown row. A rule with a
// pattern, such as Bash(rm:*), takes no whole tool out; `mcp__server` or `mcp__server__*` takes all of a
// server's (count 0), and so counts as one.
export function hiddenTools(deny) {
  const rules = [...new Set((Array.isArray(deny) ? deny : []).filter((rule) => typeof rule === "string" && /^[\w-]+(__\*)?$/.test(rule)))];
  const servers = new Map();
  const named = [];
  for (const rule of rules) {
    const [kind, server, tool] = rule.split("__");
    if (kind !== "mcp" || server === undefined) named.push({ name: rule, count: 1 });
    else if (server !== "") servers.set(server, !tool || tool === "*" || servers.get(server) === 0 ? 0 : (servers.get(server) ?? 0) + 1);
  }
  const items = [...[...servers].map(([name, count]) => ({ name, count })), ...named];
  return { count: items.reduce((n, item) => n + (item.count || 1), 0), items };
}
