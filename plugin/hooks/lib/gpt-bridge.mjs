// Answers Claude Code's requests for a GPT model from the Codex app-server. Each conversation is one Codex thread, and a tool call leaves the
// thread's turn open until the next request brings its result. A conversation this does not hold is refused as a lost thread: Claude Code then
// sends all of it again, and a new thread starts from that.
import { OLDEST_CODEX } from "./codex.mjs";
import { SIGNATURE, callResults, historyItems, instructions, needsTool, saidBlock, saidIn, toolsOf, usageOf } from "./gpt-messages.mjs";
import { Refusal, answerIn, answerTry, isObject, lost, noModel, tooLong, unavailable } from "./guest-answer.mjs";
import { effortOf, promptTexts, reasonOf } from "./guest-messages.mjs";

// Conversations kept for the next request; the one unused longest goes first.
const KEPT = 32;

function refusalOf({ message, codexErrorInfo: info } = {}, model) {
  if (info === "contextWindowExceeded") return tooLong();
  if (info === "modelNotFound") return noModel(model, "OpenAI does not offer it to this ChatGPT account");
  return Object.assign(unavailable(reasonOf(message)), info === "unauthorized" && { isSignIn: true });
}

// What a thread is started with and keeps: the system prompt and the tools.
const setupOf = (body, specs) => JSON.stringify([promptTexts(body.system), specs]);

// The tools a request lists, whatever the conversation has loaded of them since.
const listOf = (body) => JSON.stringify(toolsOf(body, []).specs);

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

  const modelOf = (name) => (name === "gpt" ? (models.find((model) => model.isDefault) ?? models[0]) : models.find((model) => model.model === name || model.id === name));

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
    const { thread, isolatedDynamicTools: isIsolated } = await rpc.call("thread/start", {
      model: model.model,
      ephemeral: true,
      isolatedDynamicTools: true,
      environments: [],
      approvalPolicy: "never",
      experimentalRawEvents: true,
      ...instructions(body.system, model.displayName ?? model.model, names),
      dynamicTools: specs,
    });
    // An older Codex drops the field without a word, and the person's own MCP tools then run in the thread outside Claude Code's permissions.
    if (isIsolated !== true) {
      void rpc.call("thread/unsubscribe", { threadId: thread.id }).catch(() => undefined);
      throw unavailable(`this Codex is too old for empstack; update it to ${OLDEST_CODEX} or newer`);
    }
    const conversation = { thread: thread.id, model, setup: setupOf(body, specs), listKey: listOf(body), names, said: [], calls: new Map(), answers: new Map(), events: queue(), isBusy: true, usedAt: Date.now() };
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
    conversation.isBusy = true;
    try {
      return await taken(conversation, messages, body);
    } catch (error) {
      // Busy for good, it would push the others out.
      drop(conversation);
      throw error;
    }
  }

  async function taken(conversation, messages, body) {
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
      const isSame = held && !held.isBusy && held.model === model && !needsTool(messages, held.names) && (!body.tools || listOf(body) === held.listKey);
      if (!isSame) throw lost();
      if (await goOn(held, messages, body)) {
        held.said.push(...saidIn(messages));
        return held;
      }
      drop(held);
      throw lost();
    }
    const last = messages.findLastIndex(({ role }) => role === "assistant");
    const said = saidIn(messages);
    if (last >= 0) {
      const before = saidIn(messages.slice(0, last + 1));
      const setup = setupOf(body, toolsOf(body, messages).specs);
      const held = [...threads.values()].find((one) => !one.isBusy && one.model === model && one.setup === setup && one.said.length === before.length && one.said.every((text, at) => text === before[at]));
      if (held) {
        if (await goOn(held, messages.slice(last + 1), body)) {
          held.said = said;
          return held;
        }
        drop(held);
      }
    }
    const conversation = await open(body, model);
    conversation.said = said;
    await goOn(conversation, messages, body);
    return conversation;
  }

  // Emits one answer as the events of Claude's stream.
  async function answer(conversation, emit) {
    const id = newId();
    const answering = answerIn(emit, { id, model: conversation.model.model, signature: () => SIGNATURE });
    let usage = usageOf();
    const calls = [];
    const end = (reason) => {
      // Before the last event goes out, since the next request may come on it.
      byMessage.delete(conversation.lastId);
      conversation.lastId = id;
      byMessage.set(id, conversation);
      conversation.isBusy = false;
      conversation.usedAt = Date.now();
      conversation.said.push(...answering.end(reason, usage, calls).content.flatMap(saidBlock));
    };

    let paragraph = false;
    for (;;) {
      const { method, params, id: request } = await conversation.events.next();
      if (method === "stopped") throw unavailable(params.reason);
      if (method === "turn/started") conversation.isStarted = true;
      if (!conversation.isStarted) continue;
      if (method === "item/agentMessage/delta") answering.write(params.delta);
      else if (method === "item/reasoning/summaryPartAdded") paragraph = answering.isThinking();
      else if (method === "item/reasoning/summaryTextDelta") {
        answering.think(paragraph ? `\n\n${params.delta}` : params.delta);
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
    // Throws why this Codex cannot be used. A thread without a turn asks no model.
    async ready() {
      drop(await open({ messages: [] }, modelOf("gpt")));
    },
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
      if (!model) throw noModel(body.model, `this ChatGPT account has ${models.filter((one) => !one.hidden).map((one) => one.model).join(", ")}`);
      if (body.max_tokens === 1) return answerTry(emit, { id: newId(), model: model.model });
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
