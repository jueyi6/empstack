// What every model from another company needs of Claude's Messages API: its content as plain text and pictures, the tools on offer, a token
// estimate, and the marks on thinking such a model wrote. Claude Code sends every request whole, so nothing here reads its files.

// Opens the signature of thinking a guest model wrote. Claude refuses thinking it did not sign, so these blocks stay out of a request to Claude.
export const MARK = "empstack-";

export const listOf = (content) => (typeof content === "string" ? [{ type: "text", text: content }] : (content ?? []));

const imageUrl = ({ source }) => (source?.type === "base64" ? `data:${source.media_type};base64,${source.data}` : source?.type === "url" ? source.url : undefined);

// What a content block says, as text; an image is undefined, since it goes as one.
function textOf(block) {
  if (block.type === "text") return block.text;
  if (block.type === "image") return imageUrl(block) === undefined ? "[an image that could not be passed on]" : undefined;
  if (block.type === "tool_reference") return `The tool ${block.tool_name} is loaded and can be called.`;
  if (block.type === "document") return block.source?.type === "text" ? block.source.data : `[${block.title ?? "a document"}: a PDF this model cannot open; read it as text or as page images]`;
  return block.text ?? "";
}

export const partsOf = (content) =>
  listOf(content).flatMap((block) => {
    const text = textOf(block);
    return text === undefined ? [{ image: imageUrl(block) }] : text === "" ? [] : [{ text }];
  });

const failed = (result) => (result.is_error ? [{ text: "[This tool call failed or was refused; it did not do its work.]" }] : []);
export const resultParts = (result, parts = partsOf(result.content)) => {
  const all = [...failed(result), ...parts];
  return all.length ? all : [{ text: "(no output)" }];
};

const NAME_MAX = 64;
// An MCP tool's name can be longer than the other companies take.
export function shortName(name) {
  if (name.length <= NAME_MAX) return name;
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const tail = `_${hash.toString(36)}`;
  return name.slice(0, NAME_MAX - tail.length) + tail;
}

export const loadedTools = (messages) =>
  new Set(messages.flatMap(({ content }) => listOf(content)).flatMap((block) => (block.type === "tool_reference" ? [block.tool_name] : block.type === "tool_result" ? listOf(block.content).flatMap((inner) => (inner.type === "tool_reference" ? [inner.tool_name] : [])) : [])));

// The tools the model may call: those Claude Code loads at once, and a deferred one after ToolSearch named it. `full` is Claude Code's own name.
export function offeredTools({ tools = [], tool_choice: choice }, messages, nameOf = shortName) {
  if (choice?.type === "none") return [];
  const loaded = loadedTools(messages);
  return tools.filter((tool) => tool.input_schema && (!tool.defer_loading || loaded.has(tool.name))).map((tool) => ({ name: nameOf(tool.name), full: tool.name, description: tool.description ?? "", schema: tool.input_schema }));
}

export const GUIDE = [
  "A tool call that failed or was refused did not run: say so, and never state a result you did not see.",
  "When the refusal says the safety check gave no verdict and the action may be tried again, make the same call once more before you say it failed. Any other refusal stands: do not repeat the call or reach the same end another way.",
].join("\n");

// The texts of Claude Code's system prompt. A request that goes on with a conversation holds only its billing line.
export const promptTexts = (system) => listOf(system).map(({ text }) => text ?? "").filter((text) => text && !text.startsWith("x-anthropic-billing-header"));

// Claude Code's system prompt, opened with who reads it.
export function promptFor(system, model, maker) {
  return [`You are ${model}, a model by ${maker}, working in Claude Code. Where this prompt calls you Claude or names another model as you, it means you.`, ...promptTexts(system)].join("\n\n");
}

// Measured on Luna (2026-12-20): 4.1 to 4.6 characters a token in English, code and tool schemas, 0.83 tokens a Korean character, and 157 and
// 1,921 tokens for pictures of 0.12 and 1.6 megapixels. Gemini Helium counts 3.5 to 4.3 and 0.74, near enough for one set of rates.
const ASCII_PER_TOKEN = 4.1;
const TOKENS_PER_OTHER = 0.83;
const TOKENS_PER_IMAGE = 1500;
// About how many tokens a request is to a guest model. Asking its maker would take a call for every tool and memory file /context lists.
export function countOf(body) {
  const parts = [...partsOf(body.system), ...offeredTools(body, body.messages).map(({ name, description, schema }) => ({ text: JSON.stringify({ type: "function", name, description, inputSchema: schema }) }))];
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

const LEVELS = ["low", "medium", "high", "xhigh", "max"];
// The level asked for, else the nearest lower one the model has, else its lowest.
export function effortOf(asked, supported) {
  if (asked === undefined || !supported?.length || supported.includes(asked)) return asked;
  const below = LEVELS.slice(0, LEVELS.indexOf(asked) + 1).reverse().find((level) => supported.includes(level));
  return below ?? supported[0];
}

// The cut can fall inside an emoji, and half a one fits in no header.
const oneLine = (text) => text.replace(/\s+/g, " ").trim().slice(0, 300).toWellFormed();

// An error's words on one line. OpenAI's is sometimes JSON inside the message.
export function reasonOf(message, whose = "Codex") {
  if (typeof message !== "string" || !message.trim()) return `${whose} gave no reason`;
  try {
    const { detail, error } = JSON.parse(message);
    const inner = typeof detail === "string" ? detail : error?.message;
    if (typeof inner === "string") return oneLine(inner);
  } catch {}
  return oneLine(message);
}

// A request without thinking a guest model wrote; undefined when it holds none.
export function withoutGuestThinking(body) {
  const isOurs = (block) => block?.type === "thinking" && block.signature?.startsWith(MARK);
  if (!body.messages?.some(({ content }) => Array.isArray(content) && content.some(isOurs))) return undefined;
  const messages = body.messages.map((message) => (Array.isArray(message.content) ? { ...message, content: message.content.filter((block) => !isOurs(block)) } : message));
  return { ...body, messages: messages.filter(({ content }) => content.length > 0) };
}
