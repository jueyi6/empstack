// The answer side of Claude's Messages API for a guest model: its refusals, and the events of one answer.

export class Refusal extends Error {
  constructor(status, type, message, details) {
    super(message);
    Object.assign(this, { status, type, details });
  }
}

// On this one Claude Code sends the whole conversation again.
export const lost = () => new Refusal(404, "not_found_error", "empstack does not hold this conversation", { error_code: "thread_not_found" });
// The refusals after which Claude answers the step (guest-turns.mjs). Overloaded is the one on which Claude Code goes over to its own fallback model,
// where the person set one; not found has /model turn the name down.
const final = (refusal) => Object.assign(refusal, { isFinal: true });
export const unavailable = (message) => final(new Refusal(529, "overloaded_error", message));
export const noModel = (name, why) => final(new Refusal(404, "not_found_error", `model: ${name}; ${why}`));
// Claude Code compacts on this wording; the numbers only have to read as over the limit.
export const tooLong = () => new Refusal(400, "invalid_request_error", "prompt is too long: 200001 tokens > 200000 maximum");

const NO_TOKENS = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

// Emits one answer as the events of Claude's stream. `signature` is asked when a thinking block closes.
export function answerIn(emit, { id, model, signature }) {
  const whole = collector();
  const tell = (type, data) => {
    whole.emit(type, data);
    emit(type, data);
  };
  let index = -1;
  let kind;
  let isOpen = false;
  const begin = () => {
    if (isOpen) return;
    isOpen = true;
    tell("message_start", { message: { id, type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: NO_TOKENS } });
  };
  const close = () => {
    if (kind === "thinking") tell("content_block_delta", { index, delta: { type: "signature_delta", signature: signature() } });
    if (kind) tell("content_block_stop", { index });
    kind = undefined;
  };
  const into = (next, block) => {
    begin();
    if (kind === next) return;
    close();
    kind = next;
    index++;
    tell("content_block_start", { index, content_block: block });
  };
  return {
    isThinking: () => kind === "thinking",
    close,
    write(piece) {
      into("text", { type: "text", text: "" });
      tell("content_block_delta", { index, delta: { type: "text_delta", text: piece } });
    },
    think(piece) {
      into("thinking", { type: "thinking", thinking: "", signature: "" });
      if (piece) tell("content_block_delta", { index, delta: { type: "thinking_delta", thinking: piece } });
    },
    // `calls` are { id, name, json }. Gives the whole message.
    end(reason, usage, calls = []) {
      begin();
      close();
      for (const call of calls) {
        index++;
        tell("content_block_start", { index, content_block: { type: "tool_use", id: call.id, name: call.name, input: {} } });
        tell("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: call.json } });
        tell("content_block_stop", { index });
      }
      tell("message_delta", { delta: { stop_reason: reason, stop_sequence: null }, usage });
      tell("message_stop", {});
      return whole.message();
    },
  };
}

// /model tries a model with a request for one token; this answers it without asking the model.
export function answerTry(emit, { id, model }) {
  emit("message_start", { message: { id, type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } });
  emit("message_delta", { delta: { stop_reason: "max_tokens", stop_sequence: null }, usage: { input_tokens: 1, output_tokens: 1 } });
  emit("message_stop", {});
}

// The events of one answer as the message a request without `stream` gets.
export function collector() {
  let message;
  const blocks = [];
  return {
    emit(type, data) {
      if (type === "message_start") message = data.message;
      else if (type === "content_block_start") blocks[data.index] = { ...data.content_block, ...(data.content_block.type === "tool_use" && { json: "" }) };
      else if (type === "content_block_delta") {
        const block = blocks[data.index];
        const { delta } = data;
        if (delta.type === "text_delta") block.text += delta.text;
        else if (delta.type === "thinking_delta") block.thinking += delta.thinking;
        else if (delta.type === "signature_delta") block.signature = delta.signature;
        else block.json += delta.partial_json;
      } else if (type === "message_delta") message = { ...message, stop_reason: data.delta.stop_reason, usage: { ...message.usage, ...data.usage } };
    },
    message: () => ({ ...message, content: blocks.map(({ json, ...block }) => (block.type === "tool_use" ? { ...block, input: JSON.parse(json) } : block)) }),
  };
}

export function isObject(json) {
  if (!json) return true;
  try {
    const value = JSON.parse(json);
    return typeof value === "object" && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}
