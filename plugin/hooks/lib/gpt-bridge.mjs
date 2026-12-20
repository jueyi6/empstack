// Answers Claude Code's requests for a GPT model from the Codex app-server. Each conversation is one Codex thread, and a tool call leaves the
// thread's turn open until the next request brings its result. A conversation this does not hold is refused as a lost thread: Claude Code then
// sends all of it again, and a new thread starts from that.
import { SIGNATURE, callResults, effortOf, historyItems, instructions, needsTool, reasonOf, saidBlock, saidIn, toolsOf, usageOf } from "./gpt-messages.mjs";

// Conversations kept for the next request; the one unused longest goes first.
const KEPT = 32;

export class Refusal extends Error {
  constructor(status, type, message, details) {
    super(message);
    Object.assign(this, { status, type, details });
  }
}

const lost = () => new Refusal(404, "not_found_error", "empstack does not hold this conversation", { error_code: "thread_not_found" });
// Overloaded is the one refusal on which Claude Code goes over to its own fallback model, where the person set one.
const unavailable = (message) => new Refusal(529, "overloaded_error", message);

function refusalOf({ message, codexErrorInfo: info } = {}, model) {
  // Claude Code compacts on this wording; the numbers only have to read as over the limit.
  if (info === "contextWindowExceeded") return new Refusal(400, "invalid_request_error", "prompt is too long: 200001 tokens > 200000 maximum");
  if (info === "modelNotFound") return new Refusal(404, "not_found_error", `model: ${model}`);
  return unavailable(reasonOf(message));
}

// Events of one thread, in order, for whichever request reads them.
function queue() {
  const events = [];
  let wake;
  return {
    push(event) {
      events.push(event);
      wake?.();
    },
    async next() {
      while (!events.length) await new Promise((resolve) => (wake = resolve));
      wake = undefined;
      return events.shift();
    },
  };
}

// `rpc` is the app-server connection: call(method, params), reply(id, result). Its notifications and requests come in through `heard`.
export function gptBridge({ rpc, models, newId }) {
  const threads = new Map();
  const byMessage = new Map();

  const modelOf = (name) => models.find((model) => (name === "gpt" ? model.isDefault : model.model === name || model.id === name));

  function drop(conversation) {
    if (!threads.delete(conversation.thread)) return;
    conversation.events.push({ method: "stopped", params: { reason: "the conversation was closed" } });
    if (byMessage.get(conversation.lastId) === conversation) byMessage.delete(conversation.lastId);
    const isOpen = conversation.calls.size > 0 || conversation.isBusy;
    const stopped = isOpen && conversation.turn ? rpc.call("turn/interrupt", { threadId: conversation.thread, turnId: conversation.turn }) : Promise.resolve();
    void stopped.catch(() => undefined).then(() => rpc.call("thread/unsubscribe", { threadId: conversation.thread })).catch(() => undefined);
  }

  function trim() {
    const idle = [...threads.values()].filter((conversation) => !conversation.isBusy);
    for (const conversation of idle.sort((a, b) => a.usedAt - b.usedAt).slice(0, Math.max(0, threads.size - KEPT))) drop(conversation);
  }

  async function open(body, model) {
    const { specs, names } = toolsOf(body, body.messages);
    const { thread } = await rpc.call("thread/start", {
      model: model.model,
      ephemeral: true,
      isolatedDynamicTools: true,
      environments: [],
      approvalPolicy: "never",
      experimentalRawEvents: true,
      ...instructions(body.system, model.displayName ?? model.model, names),
      dynamicTools: specs,
    });
    const conversation = { thread: thread.id, model, toolKey: JSON.stringify(specs), names, said: [], calls: new Map(), answers: new Map(), events: queue(), isBusy: true, usedAt: Date.now() };
    threads.set(thread.id, conversation);
    trim();
    return conversation;
  }

  async function start(conversation, messages, body) {
    const items = historyItems(messages);
    if (items.length) await rpc.call("thread/inject_items", { threadId: conversation.thread, items });
    const format = body.output_config?.format;
    // Injected items come back as events of no turn; only what follows this turn's start is the model's.
    conversation.isStarted = false;
    const { turn } = await rpc.call("turn/start", {
      threadId: conversation.thread,
      input: [],
      effort: effortOf(body.output_config?.effort, conversation.model.supportedReasoningEfforts?.map((level) => level.reasoningEffort)),
      summary: "auto",
      ...(format?.type === "json_schema" && { outputSchema: format.schema }),
    });
    conversation.turn = turn.id;
  }

  // The thread takes the results of the calls it waits on, or a new turn. False when the request does not fit what it waits on.
  async function goOn(conversation, messages, body) {
    const waiting = [...conversation.calls.keys()];
    if (waiting.length === 0) {
      await start(conversation, messages, body);
      return true;
    }
    const results = callResults(messages, waiting);
    if (!results) return false;
    for (const [id, result] of results) {
      const request = conversation.calls.get(id);
      if (request === undefined) conversation.answers.set(id, result);
      else rpc.reply(request, result);
    }
    conversation.calls.clear();
    return true;
  }

  async function conversationFor(body, model) {
    const { thread, messages } = body;
    if (thread?.type === "continue") {
      const held = byMessage.get(thread.previous_message_id);
      const isSame = held && !held.isBusy && held.model === model && !needsTool(messages, held.names) && (!body.tools || JSON.stringify(toolsOf(body, messages).specs) === held.toolKey);
      if (!isSame) throw lost();
      held.isBusy = true;
      if (await goOn(held, messages, body)) return held;
      drop(held);
      throw lost();
    }
    const said = saidIn(messages);
    if (said.length) {
      const toolKey = JSON.stringify(toolsOf(body, messages).specs);
      const held = [...threads.values()].find((one) => !one.isBusy && one.model === model && one.toolKey === toolKey && one.said.length === said.length && one.said.every((text, at) => text === said[at]));
      if (held) {
        held.isBusy = true;
        if (await goOn(held, messages.slice(messages.findLastIndex(({ role }) => role === "assistant") + 1), body)) return held;
        drop(held);
      }
    }
    const conversation = await open(body, model);
    conversation.said = said;
    await start(conversation, messages, body);
    return conversation;
  }

  // Emits one answer as the events of Claude's stream.
  async function answer(conversation, emit) {
    const id = newId();
    let index = -1;
    let kind;
    let text = "";
    let usage = usageOf();
    let isOpen = false;
    const calls = [];
    const begin = () => {
      if (isOpen) return;
      isOpen = true;
      emit("message_start", { message: { id, type: "message", role: "assistant", model: conversation.model.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
    };
    const close = () => {
      if (kind === "thinking") emit("content_block_delta", { index, delta: { type: "signature_delta", signature: SIGNATURE } });
      if (kind) emit("content_block_stop", { index });
      if (kind === "text") conversation.said.push(...saidBlock({ type: "text", text }));
      kind = undefined;
      text = "";
    };
    const into = (next, block) => {
      begin();
      if (kind === next) return;
      close();
      kind = next;
      index++;
      emit("content_block_start", { index, content_block: block });
    };
    const write = (piece) => {
      into("text", { type: "text", text: "" });
      text += piece;
      emit("content_block_delta", { index, delta: { type: "text_delta", text: piece } });
    };
    const think = (piece) => {
      into("thinking", { type: "thinking", thinking: "", signature: "" });
      emit("content_block_delta", { index, delta: { type: "thinking_delta", thinking: piece } });
    };
    const end = (reason) => {
      begin();
      close();
      for (const call of calls) {
        index++;
        emit("content_block_start", { index, content_block: { type: "tool_use", id: call.id, name: call.name, input: {} } });
        emit("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: call.json } });
        emit("content_block_stop", { index });
        conversation.said.push(...saidBlock({ type: "tool_use", id: call.id }));
      }
      byMessage.delete(conversation.lastId);
      conversation.lastId = id;
      byMessage.set(id, conversation);
      conversation.isBusy = false;
      conversation.usedAt = Date.now();
      emit("message_delta", { delta: { stop_reason: reason, stop_sequence: null }, usage });
      emit("message_stop", {});
    };

    let paragraph = false;
    for (;;) {
      const { method, params, id: request } = await conversation.events.next();
      if (method === "stopped") throw unavailable(params.reason);
      if (method === "turn/started") conversation.isStarted = true;
      if (!conversation.isStarted) continue;
      if (method === "item/agentMessage/delta") write(params.delta);
      else if (method === "item/reasoning/summaryPartAdded") paragraph = kind === "thinking";
      else if (method === "item/reasoning/summaryTextDelta") {
        think(paragraph ? `\n\n${params.delta}` : params.delta);
        paragraph = false;
      } else if (method === "rawResponseItem/completed" && params.item?.type === "function_call") {
        // A call to no tool of ours is answered by Codex, one with broken arguments below; the model then goes on.
        const { call_id: call, name, arguments: json } = params.item;
        if (conversation.names.has(name) && isObject(json)) calls.push({ id: call, name: conversation.names.get(name), json: json || "{}" });
      } else if (method === "item/tool/call") {
        const early = conversation.answers.get(params.callId);
        conversation.answers.delete(params.callId);
        if (early) rpc.reply(request, early);
        else if (calls.some((call) => call.id === params.callId)) conversation.calls.set(params.callId, request);
        else rpc.reply(request, { success: false, contentItems: [{ type: "inputText", text: "The arguments are not a JSON object." }] });
      } else if (method === "rawResponse/completed") {
        const now = usageOf(params.usage);
        usage = { ...now, output_tokens: usage.output_tokens + now.output_tokens };
        if (calls.length) {
          for (const call of calls) if (!conversation.calls.has(call.id)) conversation.calls.set(call.id, undefined);
          return end("tool_use");
        }
      } else if (method === "turn/completed") {
        if (params.turn.status === "completed") return end("end_turn");
        throw params.turn.error ? refusalOf(params.turn.error, conversation.model.model) : unavailable("Codex stopped the turn");
      }
    }
  }

  return {
    // A notification or a request of the app-server. One that comes while no request of Claude Code's is open waits in the thread's queue.
    heard(message) {
      const conversation = threads.get(message.params?.threadId);
      if (!conversation) return;
      conversation.events.push(message);
    },
    // The app-server is gone: every request fails with the reason.
    stopped(reason) {
      for (const conversation of threads.values()) conversation.events.push({ method: "stopped", params: { reason } });
      threads.clear();
      byMessage.clear();
    },
    // `emit` gets the events of the answer; a refusal is thrown. `signal` aborts when Claude Code hangs up.
    async ask(body, emit, signal) {
      const model = modelOf(body.model);
      if (!model) throw new Refusal(404, "not_found_error", `model: ${body.model}; this ChatGPT account has ${models.filter((one) => !one.hidden).map((one) => one.model).join(", ")}`);
      // /model tries a model with a request for one token.
      if (body.max_tokens === 1) {
        emit("message_start", { message: { id: newId(), type: "message", role: "assistant", model: model.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } });
        emit("message_delta", { delta: { stop_reason: "max_tokens", stop_sequence: null }, usage: { input_tokens: 1, output_tokens: 1 } });
        emit("message_stop", {});
        return;
      }
      let conversation;
      try {
        conversation = await conversationFor(body, model);
      } catch (error) {
        throw error instanceof Refusal ? error : unavailable(reasonOf(error.message));
      }
      const leave = () => drop(conversation);
      if (signal?.aborted) return leave();
      signal?.addEventListener("abort", leave, { once: true });
      try {
        await answer(conversation, emit);
      } catch (error) {
        drop(conversation);
        throw error instanceof Refusal ? error : unavailable(reasonOf(error.message));
      } finally {
        signal?.removeEventListener("abort", leave);
      }
    },
  };
}

function isObject(json) {
  if (!json) return true;
  try {
    const value = JSON.parse(json);
    return typeof value === "object" && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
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
