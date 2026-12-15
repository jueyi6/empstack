// MCP server instructions whose every tool a deny rule hides, such as tool pruning's: Claude Code sends
// them once a session, at the first request, and not again when a rule is lifted (2.1.346), so they wait
// in the session's state and come back with the tools.
import { claim, facts, hasFacts, saveFact } from "./session.mjs";

const KIND = "mcp-instructions";
const STUB = "(Held while its tools are pruned; it comes back with them.)";

// How tool names spell a server: every character outside [a-zA-Z0-9_-] as `_`, and for a claude.ai
// connector runs of `_` made one and none at the ends. A prefix match keeps a `__` inside a name.
const keysOf = (server) => {
  const key = server.replace(/[^a-zA-Z0-9_-]/g, "_");
  return [key, key.replace(/_+/g, "_").replace(/^_|_$/g, "")];
};
const hasTool = (server, names) => keysOf(server).some((key) => names.some((name) => name.startsWith(`mcp__${key}__`)));
const isDenied = (server, deny) => keysOf(server).some((key) => deny.includes(`mcp__${key}`)) || hasTool(server, deny);

// A block runs from its `## <server>` line to the next `## ` line, which may open another server's,
// so a heading inside a server's instructions and what follows it are never held.
export async function holdBack(text, input, io) {
  const deny = await io.deniedTools?.();
  if (!deny?.length) return text;
  const tools = await io.toolNames();
  // Each hold is new, so a conversation that saw the stub again gets the text again.
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const held = [];
  const blocks = text.split(/\n\n(?=## )/).map((block) => {
    const [, server, body] = /^## (.+)\n([^]*)$/.exec(block) ?? [];
    if (server === undefined || !isDenied(server, deny) || hasTool(server, tools)) return block;
    held.push({ server, body, id });
    return `## ${server}\n${STUB}`;
  });
  if (!held.length) return text;
  // One file per server, so no write loses another's.
  await Promise.all(held.map((h) => saveFact(input, io, KIND, undefined, keysOf(h.server)[0], h)));
  return blocks.join("\n\n");
}

// Each conversation, the main one or a subagent's, gets a server's instructions once its tools are listed;
// a claim settles hooks that run at once.
export async function handBack(input, io) {
  if (!(await hasFacts(input, io, KIND))) return undefined;
  const held = (await facts(input, io, KIND)).filter((h) => typeof h?.server === "string" && typeof h.body === "string");
  if (!held.length) return undefined;
  const tools = await io.toolNames();
  const who = input.agent_id ?? "main";
  const due = [];
  for (const h of held)
    if (hasTool(h.server, tools) && (await claim(input, io, KIND, `${keysOf(h.server)[0]}-${h.id}-${who}`))) due.push(h);
  if (!due.length) return undefined;
  return due.map((h) => `[empstack] Instructions of the MCP server ${h.server}, held while its tools were pruned:\n\n${h.body}`).join("\n\n");
}

// Tool pruning's lifts come through ToolSearch or a call of the pruned tool; the person's, before a prompt.
export async function heldInstructions(input, io) {
  const tool = String(input.tool_name ?? "");
  if (!io.toolNames || (input.hook_event_name !== "UserPromptSubmit" && tool !== "ToolSearch" && !tool.startsWith("mcp__"))) return undefined;
  const context = await handBack(input, io);
  return context ? { context } : undefined;
}
