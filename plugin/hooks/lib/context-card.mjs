// The sidebar's context card, ported from the traffic-light plugin: lights loaded (a whole definition in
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
// The engine drops a tree past its bounds and the app keeps the old drawing, so a heavy session's lists stop here.
export const MAX_ITEMS = 150;
export const MAX_KIDS = 50;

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

// `names` are built-in tool names read apart, for an engine whose breakdown lists none.
export function readingOf(b, names) {
  if (!b) return { cuts: [], rows: [] };
  const cuts = (b.categories ?? [])
    .filter((c) => c.kind === "used" || c.kind === "deferred")
    .map((c) => ({ key: c.id ?? IDS[c.name] ?? c.name, name: c.name, tokens: c.tokens, kind: c.kind }));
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
  fileNames(memory.map((m) => m.path)).forEach((label, i) => rows.push({ group: "memory", label, tokens: { ...zero(), loaded: memory[i].tokens } }));
  const listed = b.systemTools !== undefined || b.deferredBuiltinTools !== undefined;
  const builtins = [...(b.systemTools ?? []).map((t) => ({ ...t, isLoaded: true })), ...(b.deferredBuiltinTools ?? [])];
  for (const [key, labelKey, light] of SYSTEM) {
    const tokens = cuts.find((c) => c.key === key)?.tokens ?? 0;
    if (tokens <= 0) continue;
    const isLoaded = light === "loaded";
    const kids = listed
      ? builtins.filter((t) => t.isLoaded === isLoaded).map((t) => ({ label: t.name, tokens: t.tokens, isLoaded }))
      : names?.[light]?.map((n) => bare(n, isLoaded));
    rows.push({ group: "system", label: labelKey, labelKey, tokens: { ...zero(), [light]: tokens }, ...(kids && { kids }) });
  }
  return { cuts: cuts.filter((c) => !IN_LIGHTS.has(c.key)).sort((a, b) => b.tokens - a.tokens), rows };
}

// What each number held at the session's first reading; undefined while the reading is empty.
export function startOf({ cuts, rows }) {
  if (cuts.length === 0 && rows.length === 0) return undefined;
  return new Map([
    ...cuts.map((c) => [`cat:${c.key}`, c.tokens]),
    ...rows.flatMap((r) => LIGHTS.filter((l) => r.tokens[l] > 0).map((l) => [`${l}/${r.group}:${r.label}`, r.tokens[l]])),
  ]);
}

// The start value when it reads differently from now.
const wasOf = (start, key, tokens) => {
  const was = start?.get(key);
  return was !== undefined && was > 0 && sizeText(was) !== sizeText(tokens) ? was : undefined;
};

// The card's rows, top to bottom, for the folds in `opened`; kids only with `detail`.
export function linesOf({ reading, hidden, start, opened, detail, point }) {
  const lines = reading.cuts.map((c) => ({
    kind: "cut",
    key: c.key,
    name: c.name,
    tokens: c.tokens,
    was: wasOf(start, `cat:${c.key}`, c.tokens),
    isDeferred: c.kind === "deferred",
    tail: c.kind === "used" && point > 0 ? `${((100 * c.tokens) / point).toFixed(1)}%` : "",
  }));
  let itemsLeft = MAX_ITEMS;
  let kidsLeft = MAX_KIDS;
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
      const shown = inGroup.slice(0, itemsLeft);
      itemsLeft -= shown.length;
      for (const r of shown) {
        const tokens = r.tokens[light];
        lines.push({ kind: "item", light, group, label: r.label, ...(r.labelKey && { labelKey: r.labelKey }), tokens, was: wasOf(start, `${light}/${group}:${r.label}`, tokens) });
        if (!detail || !r.kids) continue;
        const kids = r.kids.slice(0, kidsLeft);
        kidsLeft -= kids.length;
        lines.push(...kids.map((k) => ({ kind: "kid", light, ...k })));
        if (kids.length < r.kids.length) lines.push({ kind: "more", under: "kids", count: r.kids.length - kids.length });
      }
      if (shown.length < inGroup.length) lines.push({ kind: "more", under: "items", count: inGroup.length - shown.length });
    }
  }
  if (hidden && hidden.count > 0) {
    const isOpen = opened.has("hidden");
    lines.push({ kind: "hidden", count: hidden.count, isOpen });
    if (isOpen) {
      const shown = hidden.items.slice(0, itemsLeft);
      lines.push(...shown.map((item) => ({ kind: "hiddenItem", ...item })));
      if (shown.length < hidden.items.length) lines.push({ kind: "more", under: "items", count: hidden.items.length - shown.length });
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

// Tools denied by name, tool pruning's rules among them, are in no breakdown row. A rule with a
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
