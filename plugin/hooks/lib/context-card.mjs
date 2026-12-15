// The sidebar's context card, in the colors of the traffic-light plugin it took over: loaded (a whole
// definition in the context), listed (a name and a description), deferred (outside the context until
// fetched, so the engine leaves it out of the total). `plain` is text that has no light.
import { HALF, NEAR } from "./compaction.mjs";

export const sizeText = (n) => {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(2)}M`;
  if (n >= 100_000) return `${Math.round(n / 1_000)}k`;
  if (n >= 1_000) return `${+(n / 1_000).toFixed(1)}k`;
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

export function contextGroups(b) {
  if (!b) return [];
  const of = (id) => b.categories?.find((c) => c.id === id)?.tokens ?? 0;
  const skills = b.skills?.skillFrontmatter;
  const own = (skills ?? []).filter((s) => !(s.pluginName ?? (s.name.includes(":") ? s.name.split(":")[0] : undefined)));
  const ofPlugins = (skills ?? []).filter((s) => !own.includes(s));
  const ownItems = heaviest(own.map((s) => ({ name: s.name, tokens: { listed: s.tokens } })));
  const pluginItems = byOwner(ofPlugins, (s) => s.pluginName ?? s.name.split(":")[0], () => "listed");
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
    { group: "skills", tokens: skills ? listedSum(ownItems) : { listed: of("skills") }, items: ownItems },
    { group: "plugins", tokens: listedSum(pluginItems), items: pluginItems },
    { group: "agents", tokens: { listed: of("custom_agents") }, items: heaviest((b.agents ?? []).map((a) => ({ name: a.agentType, tokens: { listed: a.tokens } }))) },
    {
      group: "memory",
      tokens: { loaded: of("memory_files") },
      items: heaviest((b.memoryFiles ?? []).map((m) => ({ name: m.path.split(/[\\/]/).pop() ?? m.path, tokens: { loaded: m.tokens } }))),
    },
  ];
  return groups.map((g) => ({ ...g, tokens: only(g.tokens) })).filter((g) => sum(g.tokens) > 0);
}

// Tools denied by name, tool pruning's rules among them, are in no breakdown row. A rule with a
// pattern, such as Bash(rm:*), takes no whole tool out; `mcp__server` takes all of a server's (count 0).
export function hiddenTools(deny) {
  const rules = [...new Set((Array.isArray(deny) ? deny : []).filter((rule) => typeof rule === "string" && /^[\w-]+$/.test(rule)))];
  const servers = new Map();
  const named = [];
  for (const rule of rules) {
    const [kind, server, tool] = rule.split("__");
    if (kind !== "mcp" || server === undefined) named.push({ name: rule, count: 1 });
    else servers.set(server, tool === undefined ? 0 : (servers.get(server) ?? 0) + 1);
  }
  return { count: rules.length, items: [...[...servers].map(([name, count]) => ({ name, count })), ...named] };
}
