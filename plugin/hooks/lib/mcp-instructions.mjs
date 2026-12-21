// MCP server instructions whose every tool a deny rule or tool pruning hides: Claude Code sends
// them once a session, at the first request, and not again when the tools come back (2.1.346), so they wait
// in the session's state and come back with the tools.
import { claim, facts, hasFacts, saveFact } from "./session.mjs";

const KIND = "mcp-instructions";
const STUB = "(Held while its tools are pruned; it comes back with them.)";

// How tool names spell a server: every character outside [a-zA-Z0-9_-] as `_`, and for a claude.ai
// connector runs of `_` made one and none at the ends. A prefix match keeps a `__` inside a name.
export const keysOf = (server) => {
  const key = server.replace(/[^a-zA-Z0-9_-]/g, "_");
  return [key, key.replace(/_+/g, "_").replace(/^_|_$/g, "")];
};
const hasTool = (server, names) => keysOf(server).some((key) => names.some((name) => name.startsWith(`mcp__${key}__`)));
// A file name per server, apart from another that differs only in case, as Windows paths ignore case.
const fileOf = (server) => `${keysOf(server)[0]}-${[...server].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36)}`;
const isDenied = (server, deny) => keysOf(server).some((key) => deny.includes(`mcp__${key}`)) || hasTool(server, deny);

// A block runs from its `## <server>` line to the next `## ` line, which may open another server's,
// so a heading inside a server's instructions and what follows it are never held.
export async function holdBack(text, input, io) {
  const deny = await io.deniedTools?.();
  if (!deny?.length) return text;
  const tools = await io.toolNames();
  // Each hold is new, so a conversation that saw the stub again gets the text again.
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const blocks = text.split(/\n\n(?=## )/).map((block) => {
    const [, server, body] = /^## (.+)\n([^]*)$/.exec(block) ?? [];
    return { block, server, body, isDenied: server !== undefined && isDenied(server, deny), isBack: server !== undefined && hasTool(server, tools) };
  });
  // One file per server, so no write loses another's. A server whose record did not save keeps its text,
  // and one sent whole again, its tools back, leaves a record with no text, which voids the earlier one.
  const held = await Promise.all(
    blocks.map(async ({ server, body, isDenied, isBack }) => {
      // Claude Code can send a delta again as it was changed here: the text is in the record of the first time.
      if (!isDenied || body === STUB) return false;
      const record = isBack ? { server, id } : { server, body, id };
      return saveFact(input, io, KIND, undefined, fileOf(server), record).then(() => !isBack, () => false);
    }),
  );
  if (!held.some(Boolean)) return text;
  return blocks.map((b, i) => (held[i] ? `## ${b.server}\n${STUB}` : b.block)).join("\n\n");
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
    if (hasTool(h.server, tools) && (await claim(input, io, KIND, `${fileOf(h.server)}-${h.id}-${who}`))) due.push(h);
  if (!due.length) return undefined;
  return due.map((h) => `[empstack] Instructions of the MCP server ${h.server}, held while its tools were pruned:\n\n${h.body}`).join("\n\n");
}

// The person's lift of a rule shows at a ToolSearch, a call of the tool or a prompt; tool pruning's hands its own back (../pruning.ts).
export async function heldInstructions(input, io) {
  const tool = String(input.tool_name ?? "");
  if (!io.toolNames || (input.hook_event_name !== "UserPromptSubmit" && tool !== "ToolSearch" && !tool.startsWith("mcp__"))) return undefined;
  const context = await handBack(input, io);
  return context ? { context } : undefined;
}
