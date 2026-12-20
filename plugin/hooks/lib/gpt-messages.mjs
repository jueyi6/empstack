// Claude's Messages API on one side, the Codex app-server's items on the other.
import { createHash } from "node:crypto";

import { GUIDE, MARK, listOf, loadedTools, offeredTools, partsOf, promptFor, resultParts, shortName } from "./guest-messages.mjs";

// On thinking a GPT model wrote. OpenAI keeps the real signature, so this only says whose the block is.
export const SIGNATURE = `${MARK}gpt`;

const MCP = /^mcp__/;
// Codex keeps names that start with mcp__ for its own MCP servers.
const nameOf = (full) => shortName(full.replace(MCP, "mcp-"));

const spoken = (role, content) => {
  const parts = partsOf(content);
  return parts.length ? [{ type: "message", role, content: parts.map(({ text, image }) => (image ? { type: "input_image", image_url: image } : { type: "input_text", text })) }] : [];
};

// The conversation as the items a Codex thread starts from.
export function historyItems(messages) {
  return messages.flatMap(({ role, content }) => {
    if (role === "system") return spoken("developer", content);
    if (role === "assistant")
      return listOf(content).flatMap((block) => {
        if (block.type === "text" && block.text) return [{ type: "message", role: "assistant", content: [{ type: "output_text", text: block.text }] }];
        if (block.type === "tool_use") return [{ type: "function_call", call_id: block.id, name: nameOf(block.name), arguments: JSON.stringify(block.input ?? {}) }];
        return [];
      });
    const results = listOf(content).filter((block) => block.type === "tool_result");
    return [
      ...results.map((result) => ({
        type: "function_call_output",
        call_id: result.tool_use_id,
        output: resultParts(result).map(({ text, image }) => (image ? { type: "input_image", image_url: image } : { type: "input_text", text })),
      })),
      ...spoken("user", listOf(content).filter((block) => block.type !== "tool_result")),
    ];
  });
}

// The answers to the tool calls a Codex turn waits on, by call id, or undefined when one has no result. What the person or Claude Code said
// beside them goes after the last result, since a running turn takes nothing else.
export function callResults(messages, ids) {
  const blocks = messages.flatMap(({ content }) => listOf(content));
  const found = new Map();
  for (const block of blocks) if (block.type === "tool_result") found.set(block.tool_use_id, block);
  if (!ids.every((id) => found.has(id))) return undefined;
  const beside = partsOf(blocks.filter((block) => block.type !== "tool_result"));
  return new Map(
    ids.map((id, at) => [
      id,
      {
        success: !found.get(id).is_error,
        contentItems: [...resultParts(found.get(id)), ...(at === ids.length - 1 ? beside : [])].map(({ text, image }) => (image ? { type: "inputImage", imageUrl: image } : { type: "inputText", text })),
      },
    ]),
  );
}

// The tools as Codex takes them, and Claude Code's name for each.
export function toolsOf(body, messages) {
  const offered = offeredTools(body, messages, nameOf);
  return {
    specs: offered.map(({ name, description, schema }) => ({ type: "function", name, description, inputSchema: schema })),
    names: new Map(offered.map(({ name, full }) => [name, full])),
  };
}

// True when a message names a tool the thread was not started with.
export const needsTool = (messages, names) => {
  const has = new Set(names.values());
  return [...loadedTools(messages)].some((name) => !has.has(name));
};

const MCP_GUIDE = "A tool this conversation calls mcp__<server>__<tool> is mcp-<server>__<tool> in your tool list.";

export const instructions = (system, model, names) => ({
  baseInstructions: promptFor(system, model, "OpenAI"),
  developerInstructions: [GUIDE, ...([...names.values()].some((name) => MCP.test(name)) ? [MCP_GUIDE] : [])].join("\n"),
});

// What the model has said so far, to tell whether a whole request goes on from a live thread.
export const saidIn = (messages) => messages.flatMap(({ role, content }) => (role === "assistant" ? listOf(content).flatMap(saidBlock) : askedIn(content)));
// The person's own words and pictures: Claude Code's reminders beside them come and go.
function askedIn(content) {
  return listOf(content).flatMap(({ type, text, source }) => {
    if (type === "image") return [`shown: ${createHash("sha256").update(JSON.stringify(source)).digest("hex")}`];
    const words = type === "text" && text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
    return words ? [`asked: ${words}`] : [];
  });
}
export const saidBlock = (block) => (block.type === "text" && block.text?.trim() ? [`t:${block.text.trim()}`] : block.type === "tool_use" ? [`c:${block.id}`] : []);

// OpenAI counts cached tokens inside the input; Claude counts them beside it.
export const usageOf = ({ inputTokens: input = 0, cachedInputTokens: read = 0, cacheWriteInputTokens: written = 0, outputTokens: output = 0 } = {}) => ({
  input_tokens: Math.max(0, input - read - written),
  cache_read_input_tokens: read,
  cache_creation_input_tokens: written,
  output_tokens: output,
});
