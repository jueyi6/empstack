// MCP server instructions whose every tool a deny rule hides, such as tool pruning's: Claude Code sends
// them once a session, at the first request, and not again when a rule is lifted (2.1.346), so they wait
// in a session document and come back with the tools.
import { readDoc, saveDoc } from "./session.mjs";

const DOC = "mcp-instructions";
const STUB = "(Held while its tools are pruned; it comes back with them.)";

// The server part of a tool name: Claude Code spells `claude.ai Docs` as `claude_ai_Docs`.
const serverKey = (name) => name.replace(/[^a-zA-Z0-9_-]/g, "_");
const serverOf = (rule) => /^mcp__(.+?)(?:__.*)?$/.exec(rule)?.[1];

// A block runs from its `## <server>` line to the next `## ` line, which may open another server's,
// so a heading inside a server's instructions and what follows it are never held.
export async function holdBack(text, input, io) {
  const deny = await io.deniedTools?.();
  if (!deny?.length) return text;
  const denied = new Set(deny.map(serverOf).filter(Boolean));
  const tools = await io.toolNames();
  const listed = new Set(tools.map((tool) => /^mcp__(.+?)__/.exec(tool)?.[1]).filter(Boolean));
  const held = [];
  const blocks = text.split(/\n\n(?=## )/).map((block) => {
    const [, server, body] = /^## (.+)\n([^]*)$/.exec(block) ?? [];
    if (server === undefined || !denied.has(serverKey(server)) || listed.has(serverKey(server))) return block;
    held.push({ server, body });
    return `## ${server}\n${STUB}`;
  });
  if (!held.length) return text;
  const doc = (await readDoc(input, io, DOC)) ?? { held: [] };
  const kept = doc.held.filter((h) => !held.some((n) => n.server === h.server));
  await saveDoc(input, io, DOC, { held: [...kept, ...held.map((h) => ({ ...h, to: [] }))] });
  return blocks.join("\n\n");
}

// Each conversation, the main one or a subagent's, gets a server's instructions once its tools are listed.
export async function handBack(input, io) {
  const doc = await readDoc(input, io, DOC);
  if (!doc?.held?.length) return undefined;
  const listed = new Set((await io.toolNames()).map((tool) => /^mcp__(.+?)__/.exec(tool)?.[1]).filter(Boolean));
  const who = input.agent_id ?? "main";
  const due = doc.held.filter((h) => listed.has(serverKey(h.server)) && !h.to.includes(who));
  if (!due.length) return undefined;
  await saveDoc(input, io, DOC, { held: doc.held.map((h) => (due.includes(h) ? { ...h, to: [...h.to, who] } : h)) });
  return due.map((h) => `[empstack] Instructions of the MCP server ${h.server}, held while its tools were pruned:\n\n${h.body}`).join("\n\n");
}
