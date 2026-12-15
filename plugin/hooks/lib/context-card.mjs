// The sidebar's context card, in the colors of the traffic-light plugin it took over: loaded (a whole
// definition in the context), listed (a name and a description), deferred (outside the context until
// fetched, so the engine leaves it out of the total). `plain` is text that has no light.
import { HALF, NEAR } from "./compaction.mjs";

export const sizeText = (n) => {
  if (n >= 999_500) return `${+(n / 1_000_000).toFixed(2)}M`;
  if (n >= 99_950) return `${Math.round(n / 1_000)}k`;
  if (n >= 999.5) return `${+(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
};

const CELLS = 10;
export const barOf = (tokens, point) => {
  const filled = Math.min(CELLS, Math.max(0, Math.round((CELLS * (tokens ?? 0)) / point)));
  return "▰".repeat(filled) + "▱".repeat(CELLS - filled);
};

// The thresholds of the size line: a checkpoint is due at half, the raise note comes near the point.
export const levelOf = (tokens, point) => (typeof tokens !== "number" ? "low" : tokens >= NEAR * point ? "near" : tokens >= HALF * point ? "half" : "low");

const only = (tokens) => Object.fromEntries(Object.entries(tokens).filter(([, n]) => n > 0));
const sum = (tokens) => Object.values(tokens).reduce((a, b) => a + b, 0);
const heaviest = (items) => items.sort((a, b) => sum(b.tokens) - sum(a.tokens));

function byOwner(list, owner, light) {
  const owners = new Map();
  for (const item of list) {
    const name = owner(item);
    const have = owners.get(name) ?? { name, tokens: { [light(item)]: 0 }, count: 0 };
    have.tokens[light(item)] = (have.tokens[light(item)] ?? 0) + item.tokens;
    have.count += 1;
    owners.set(name, have);
  }
  return heaviest([...owners.values()].map((item) => ({ ...item, tokens: only(item.tokens) })));
}

const listedSum = (items) => ({ listed: items.reduce((n, item) => n + item.tokens.listed, 0) });
// A row's label, for a breakdown from an engine on another machine that sends no ids.
const NAMES = {
  messages: "Messages",
  system_prompt: "System prompt",
  system_tools: "System tools",
  system_tools_deferred: "System tools (deferred)",
  mcp_tools: "MCP tools",
  mcp_tools_deferred: "MCP tools (deferred)",
  mcp_instructions: "MCP server instructions",
  custom_agents: "Custom agents",
  memory_files: "Memory files",
  skills: "Skills",
};
const pluginOf = (s) => s.pluginName ?? (s.source === "plugin" && s.name.includes(":") ? s.name.split(":")[0] : undefined);
function fileNames(paths) {
  const parts = paths.map((path) => path.split(/[\\/]/).filter(Boolean));
  const base = parts.map((p) => p.at(-1) ?? "");
  return parts.map((p, i) => (base.indexOf(base[i]) !== base.lastIndexOf(base[i]) && p.length > 1 ? p.slice(-2).join("/") : base[i]));
}

export function contextGroups(b) {
  if (!b) return [];
  const of = (id) => b.categories?.find((c) => c.id === id || (c.id === undefined && c.name === NAMES[id]))?.tokens ?? 0;
  const skills = b.skills?.skillFrontmatter ?? [];
  const own = skills.filter((s) => !pluginOf(s));
  const ownItems = heaviest(own.map((s) => ({ name: s.name, tokens: { listed: s.tokens } })));
  const pluginItems = byOwner(skills.filter(pluginOf), pluginOf, () => "listed");
  const memory = b.memoryFiles ?? [];
  const memoryNames = fileNames(memory.map((m) => m.path));
  const builtins = [
    ...(b.systemTools ?? []).map((t) => ({ ...t, isLoaded: true })),
    ...(b.deferredBuiltinTools ?? []),
  ];
  const groups = [
    { group: "messages", tokens: { plain: of("messages") }, items: [] },
    { group: "systemPrompt", tokens: { plain: of("system_prompt") }, items: [] },
    {
      group: "tools",
      tokens: { loaded: of("system_tools"), deferred: of("system_tools_deferred") },
      items: heaviest(builtins.map((t) => ({ name: t.name, tokens: { [t.isLoaded ? "loaded" : "deferred"]: t.tokens } }))),
    },
    {
      group: "mcp",
      tokens: { loaded: of("mcp_tools"), deferred: of("mcp_tools_deferred"), plain: of("mcp_instructions") },
      items: byOwner(b.mcpTools ?? [], (t) => t.serverName, (t) => (t.isLoaded ? "loaded" : "deferred")),
    },
    { group: "skills", tokens: skills.length ? listedSum(ownItems) : { listed: of("skills") }, items: ownItems },
    { group: "plugins", tokens: listedSum(pluginItems), items: pluginItems },
    { group: "agents", tokens: { listed: of("custom_agents") }, items: heaviest((b.agents ?? []).map((a) => ({ name: a.agentType, tokens: { listed: a.tokens } }))) },
    {
      group: "memory",
      tokens: { loaded: of("memory_files") },
      items: heaviest(memory.map((m, i) => ({ name: memoryNames[i], tokens: { loaded: m.tokens } }))),
    },
  ];
  return groups.map((g) => ({ ...g, tokens: only(g.tokens) })).filter((g) => sum(g.tokens) > 0);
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
