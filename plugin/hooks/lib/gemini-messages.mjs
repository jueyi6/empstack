// Claude's Messages API on one side, Google's Interactions API on the other, asked with the whole conversation every time.
import { GUIDE, MARK, effortOf, listOf, offeredTools, partsOf, promptFor, resultParts, shortName } from "./guest-messages.mjs";

// On thinking a Gemini model wrote. Behind it stand Google's own signatures, which must go back with the thought and the calls after it.
export const SIGNATURE = `${MARK}gemini:`;
// `calls` are the signatures of calls that follow, by call id.
export const signatureOf = (signatures) => SIGNATURE + JSON.stringify(signatures);

// Google refuses a call of the turn going on that has neither a signature nor a signed thought before it, and names this value for calls another
// model made (docs/thought-signatures, FAQ 1). In an answer with several calls the first one stands for all.
const ANOTHERS = "skip_thought_signature_validator";

const textPart = (text) => ({ type: "text", text });

// Content as Gemini takes it; a PDF it opens itself.
const contentOf = (content) =>
  listOf(content).flatMap((block) => {
    const { source } = block;
    if (source?.type === "base64" && (block.type === "image" || block.type === "document")) return [{ type: block.type, data: source.data, mime_type: source.media_type }];
    return partsOf([block]).map(({ text, image }) => (image ? { type: "image", uri: image } : textPart(text)));
  });

function stepsOf(messages) {
  const names = new Map();
  const steps = [];
  // Whether the answer being read holds a signature of Google's.
  let isSigned = false;
  const heard = (content) => {
    if (!content.length) return;
    if (steps.at(-1)?.type === "user_input") steps.at(-1).content.push(...content);
    else steps.push({ type: "user_input", content });
  };
  for (const { role, content } of messages) {
    if (role === "system") {
      const text = partsOf(content).map((part) => part.text).join("\n");
      heard(text ? [textPart(`<system-reminder>\n${text}\n</system-reminder>`)] : []);
    } else if (role === "assistant") {
      const signed = {};
      for (const block of listOf(content)) {
        if (block.type === "thinking" && block.signature?.startsWith(SIGNATURE)) {
          const { thought, calls } = JSON.parse(block.signature.slice(SIGNATURE.length));
          Object.assign(signed, calls);
          isSigned = true;
          if (thought) steps.push({ type: "thought", signature: thought, ...(block.thinking && { summary: [textPart(block.thinking)] }) });
        } else if (block.type === "text" && block.text) steps.push({ type: "model_output", content: [textPart(block.text)] });
        else if (block.type === "tool_use") {
          names.set(block.id, shortName(block.name));
          const signature = signed[block.id] ?? (isSigned ? undefined : ANOTHERS);
          isSigned = true;
          steps.push({ type: "function_call", id: block.id, name: shortName(block.name), arguments: block.input ?? {}, ...(signature && { signature }) });
        }
      }
    } else {
      isSigned = false;
      const blocks = listOf(content);
      for (const result of blocks.filter((block) => block.type === "tool_result")) {
        const name = names.get(result.tool_use_id);
        const parts = resultParts(result, contentOf(result.content)).map((part) => (part.type ? part : textPart(part.text)));
        steps.push({ type: "function_result", call_id: result.tool_use_id, ...(name && { name }), ...(result.is_error && { is_error: true }), result: parts });
      }
      heard(contentOf(blocks.filter((block) => block.type !== "tool_result")));
    }
  }
  return steps;
}

const PLAIN = ["type", "format", "title", "description", "enum", "minItems", "maxItems", "minimum", "maximum", "required"];
const ONE = ["items", "additionalProperties"];
const MANY = ["prefixItems", "anyOf", "oneOf"];
const each = (schemas) => Object.fromEntries(Object.entries(schemas).map(([name, schema]) => [name, cut(schema)]));

// A schema with the keywords Google's documentation names, since it may refuse a request over any other. The tool checks its input itself.
function cut(schema) {
  if (typeof schema !== "object" || schema === null) return {};
  if (schema.$ref) return { $ref: schema.$ref.replace("#/definitions/", "#/$defs/") };
  const kept = {};
  for (const key of PLAIN) if (schema[key] !== undefined) kept[key] = schema[key];
  for (const key of ONE) if (schema[key] !== undefined) kept[key] = typeof schema[key] === "boolean" && key !== "items" ? schema[key] : cut(schema[key]);
  for (const key of MANY) if (Array.isArray(schema[key])) kept[key] = schema[key].map(cut);
  if (schema.const !== undefined) kept.enum = [schema.const];
  if (schema.properties) kept.properties = each(schema.properties);
  const shared = { ...schema.definitions, ...schema.$defs };
  if (Object.keys(shared).length) kept.$defs = each(shared);
  return kept;
}
export const schemaOf = (schema) => ({ ...cut(schema), type: "object", properties: each(schema.properties ?? {}) });

const DEEP = /^gemini-(?:helium|4-neon|4-hydrogen)/;
const levelsOf = (id) => ["low", "medium", "high", ...(DEEP.test(id) ? ["xhigh"] : [])];

function choiceOf(choice) {
  if (choice?.type === "any") return "any";
  return choice?.type === "tool" ? { allowed_tools: { mode: "any", tools: [shortName(choice.name)] } } : undefined;
}

// A request of Claude Code's as the body Google is sent. Nothing of it is kept there for later requests (`store`).
export function requestOf(body, model) {
  const tools = offeredTools(body, body.messages);
  // Gemma thinks at its own depth: Google refuses a level for it.
  const level = model.id.startsWith("gemma-") ? undefined : effortOf(body.output_config?.effort, levelsOf(model.id));
  const choice = tools.length ? choiceOf(body.tool_choice) : undefined;
  const format = body.output_config?.format;
  return {
    model: model.id,
    store: false,
    stream: true,
    system_instruction: `${promptFor(body.system, model.name, "Google")}\n\n${GUIDE}`,
    input: stepsOf(body.messages),
    ...(tools.length && { tools: tools.map(({ name, description, schema }) => ({ type: "function", name, description, parameters: schemaOf(schema) })) }),
    generation_config: { thinking_summaries: "auto", ...(level && { thinking_level: level }), ...(choice && { tool_choice: choice }) },
    ...(format?.type === "json_schema" && { response_format: { type: "text", mime_type: "application/json", schema: cut(format.schema) } }),
  };
}

// Google counts cached tokens inside the input and thinking beside the output; Claude the other way round.
export const usageOf = ({ total_input_tokens: input = 0, total_cached_tokens: read = 0, total_output_tokens: output = 0, total_thought_tokens: thought = 0 } = {}) => ({
  input_tokens: Math.max(0, input - read),
  cache_read_input_tokens: read,
  cache_creation_input_tokens: 0,
  output_tokens: output + thought,
});
