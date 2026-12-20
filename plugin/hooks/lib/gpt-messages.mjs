// Claude's Messages API on one side, the Codex app-server's items on the other. Claude Code sends every request whole, so nothing here reads its files.

// Marks thinking a GPT model wrote. Claude refuses thinking it did not sign, so the hook takes these blocks out of a request that goes to Claude.
export const SIGNATURE = "empstack-gpt";

const NAME_MAX = 64;
const MCP = /^mcp__/;
// Codex keeps names that start with mcp__ for its own MCP servers, and OpenAI takes names of up to 64 characters; an MCP tool's can be longer.
function nameOf(full) {
  const name = full.replace(MCP, "mcp-");
  if (name.length <= NAME_MAX) return name;
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const tail = `_${hash.toString(36)}`;
  return name.slice(0, NAME_MAX - tail.length) + tail;
}

const listOf = (content) => (typeof content === "string" ? [{ type: "text", text: content }] : (content ?? []));

const imageUrl = ({ source }) => (source?.type === "base64" ? `data:${source.media_type};base64,${source.data}` : source?.type === "url" ? source.url : undefined);

// What a content block says, as text; an image is undefined, since it goes as one.
function textOf(block) {
  if (block.type === "text") return block.text;
  if (block.type === "image") return imageUrl(block) === undefined ? "[an image that could not be passed on]" : undefined;
  if (block.type === "tool_reference") return `The tool ${block.tool_name} is loaded and can be called.`;
  if (block.type === "document") return block.source?.type === "text" ? block.source.data : `[${block.title ?? "a document"}: a PDF this model cannot open; read it as text or as page images]`;
  return block.text ?? "";
}

const partsOf = (content) =>
  listOf(content).flatMap((block) => {
    const text = textOf(block);
    return text === undefined ? [{ image: imageUrl(block) }] : text === "" ? [] : [{ text }];
  });

const spoken = (role, content) => {
  const parts = partsOf(content);
  return parts.length ? [{ type: "message", role, content: parts.map(({ text, image }) => (image ? { type: "input_image", image_url: image } : { type: "input_text", text })) }] : [];
};

const failed = (result) => (result.is_error ? [{ text: "[This tool call failed or was refused; it did not do its work.]" }] : []);
const resultParts = (result) => {
  const parts = [...failed(result), ...partsOf(result.content)];
  return parts.length ? parts : [{ text: "(no output)" }];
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

const loadedTools = (messages) =>
  new Set(messages.flatMap(({ content }) => listOf(content)).flatMap((block) => (block.type === "tool_reference" ? [block.tool_name] : block.type === "tool_result" ? listOf(block.content).flatMap((inner) => (inner.type === "tool_reference" ? [inner.tool_name] : [])) : [])));

// The tools the model may call: those Claude Code loads at once, and a deferred one after ToolSearch named it.
export function toolsOf({ tools = [], tool_choice: choice }, messages) {
  if (choice?.type === "none") return { specs: [], names: new Map() };
  const loaded = loadedTools(messages);
  const offered = tools.filter((tool) => tool.input_schema && (!tool.defer_loading || loaded.has(tool.name)));
  return {
    specs: offered.map((tool) => ({ type: "function", name: nameOf(tool.name), description: tool.description ?? "", inputSchema: tool.input_schema })),
    names: new Map(offered.map((tool) => [nameOf(tool.name), tool.name])),
  };
}

// True when a message names a tool the thread was not started with.
export const needsTool = (messages, names) => {
  const has = new Set(names.values());
  return [...loadedTools(messages)].some((name) => !has.has(name));
};

const GUIDE = [
  "A tool call that failed or was refused did not run: say so, and never state a result you did not see.",
  "When the refusal says the safety check gave no verdict and the action may be tried again, make the same call once more before you say it failed. Any other refusal stands: do not repeat the call or reach the same end another way.",
].join("\n");
const MCP_GUIDE = "A tool this conversation calls mcp__<server>__<tool> is mcp-<server>__<tool> in your tool list.";

export function instructions(system, model, names) {
  const texts = listOf(system).map(({ text }) => text ?? "").filter((text) => text && !text.startsWith("x-anthropic-billing-header"));
  return {
    baseInstructions: [`You are ${model}, a model by OpenAI, working in Claude Code. Where this prompt calls you Claude or names another model as you, it means you.`, ...texts].join("\n\n"),
    developerInstructions: [GUIDE, ...([...names.values()].some((name) => MCP.test(name)) ? [MCP_GUIDE] : [])].join("\n"),
  };
}

// Measured on Luna (2026-12-20): 4.1 to 4.6 characters a token in English, code and tool schemas, 0.83 tokens a Korean character, and 157 and
// 1,921 tokens for pictures of 0.12 and 1.6 megapixels.
const ASCII_PER_TOKEN = 4.1;
const TOKENS_PER_OTHER = 0.83;
const TOKENS_PER_IMAGE = 1500;
// About how many tokens a request is to GPT. Codex has no call that counts them.
export function countOf(body) {
  const { specs } = toolsOf(body, body.messages);
  const parts = [...partsOf(body.system), ...specs.map((spec) => ({ text: JSON.stringify(spec) }))];
  for (const { content } of body.messages)
    for (const block of listOf(content))
      parts.push(...(block.type === "tool_use" ? [{ text: block.name + JSON.stringify(block.input) }] : block.type === "tool_result" ? resultParts(block) : partsOf([block])));
  const tokens = parts.map(({ text, image }) => {
    if (image) return TOKENS_PER_IMAGE;
    const others = text.replace(/[\x00-\x7f]+/g, "").length;
    return (text.length - others) / ASCII_PER_TOKEN + others * TOKENS_PER_OTHER;
  });
  return Math.ceil(tokens.reduce((sum, one) => sum + one, 0));
}

// What the model has said so far, to tell whether a whole request goes on from a live thread.
export const saidIn = (messages) => messages.filter(({ role }) => role === "assistant").flatMap(({ content }) => listOf(content).flatMap(saidBlock));
export const saidBlock = (block) => (block.type === "text" && block.text?.trim() ? [`t:${block.text.trim()}`] : block.type === "tool_use" ? [`c:${block.id}`] : []);

const LEVELS = ["low", "medium", "high", "xhigh", "max"];
// The level asked for, else the nearest lower one the model has, else its lowest.
export function effortOf(asked, supported) {
  if (asked === undefined || !supported?.length || supported.includes(asked)) return asked;
  const below = LEVELS.slice(0, LEVELS.indexOf(asked) + 1).reverse().find((level) => supported.includes(level));
  return below ?? supported[0];
}

// OpenAI counts cached tokens inside the input; Claude counts them beside it.
export const usageOf = ({ inputTokens: input = 0, cachedInputTokens: read = 0, cacheWriteInputTokens: written = 0, outputTokens: output = 0 } = {}) => ({
  input_tokens: Math.max(0, input - read - written),
  cache_read_input_tokens: read,
  cache_creation_input_tokens: written,
  output_tokens: output,
});

const oneLine = (text) => text.replace(/\s+/g, " ").trim().slice(0, 300);

// OpenAI's error is sometimes JSON inside the message.
export function reasonOf(message) {
  if (typeof message !== "string" || !message.trim()) return "Codex gave no reason";
  try {
    const { detail, error } = JSON.parse(message);
    const inner = typeof detail === "string" ? detail : error?.message;
    if (typeof inner === "string") return oneLine(inner);
  } catch {}
  return oneLine(message);
}

// A request without thinking a GPT model wrote; undefined when it holds none.
export function withoutGptThinking(body) {
  const isOurs = (block) => block?.type === "thinking" && block.signature === SIGNATURE;
  if (!body.messages?.some(({ content }) => Array.isArray(content) && content.some(isOurs))) return undefined;
  const messages = body.messages.map((message) => (Array.isArray(message.content) ? { ...message, content: message.content.filter((block) => !isOurs(block)) } : message));
  return { ...body, messages: messages.filter(({ content }) => content.length > 0) };
}
