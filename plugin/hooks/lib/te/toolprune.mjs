// plugin/denylist.py and controller.py: the tools the plugin's deny rules took out of a checkout, and the lines about them.
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const slashed = (path) => path.replace(/\\/g, "/");

// What an untool_applied.json says of the checkout at `root`: the tools the plugin removed there, and the ones the person gave back.
export async function appliedIn(doc, root, io) {
  const by = isObject(doc?.by_path) ? Object.entries(doc.by_path) : doc?.tools ? [[doc.path ?? "", doc.tools]] : [];
  const kept = isObject(doc?.kept) ? Object.entries(doc.kept) : [];
  if (!by.length && !kept.length) return { removed: [], kept: [] };
  const real = async (path) => path && slashed((await io.realPath(path)) ?? path);
  const mine = `${await real(root)}/.claude/settings.local.json`;
  const of = async (entries) => {
    const paths = await Promise.all(entries.map(([path]) => real(path)));
    return [...(entries[paths.indexOf(mine)]?.[1] ?? entries[paths.indexOf("")]?.[1] ?? [])];
  };
  return { removed: await of(by), kept: await of(kept) };
}

// A server stands for its tools: 250 MCP tool names cost 6,293 prompt tokens a request (Claude Code 2.1.332).
export function prunedLine(tools, lead) {
  const servers = new Map();
  const named = [];
  for (const tool of [...tools].sort()) {
    const [kind, server, name] = tool.split("__");
    if (kind === "mcp" && name !== undefined) servers.set(server, (servers.get(server) ?? 0) + 1);
    else named.push(tool);
  }
  const parts = [...(named.length ? [named.join(", ")] : []), ...(servers.size ? [`the tools of these MCP servers: ${[...servers].map(([server, n]) => `${server} (${n})`).join(", ")}`] : [])];
  if (!parts.length) return;
  return `[empstack] ${lead}: ${parts.join("; ")}. A ToolSearch with the server's name, plus words from a tool's name if you know them, gives the tools back; then search again.`;
}
