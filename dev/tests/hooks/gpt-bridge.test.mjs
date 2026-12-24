import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gptBridge } from "../../../plugin/hooks/lib/gpt-bridge.mjs";
import { collector } from "../../../plugin/hooks/lib/guest-answer.mjs";

const MODELS = [
  { id: "gpt-a", model: "gpt-a", displayName: "GPT-A", isDefault: true, hidden: false, supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }] },
  { id: "gpt-b", model: "gpt-b", displayName: "GPT-B", isDefault: false, hidden: true },
];
const READ = { name: "Read", description: "r", input_schema: { type: "object" } };
const request = (more) => ({ model: "gpt-a", stream: true, system: [{ type: "text", text: "Be good." }], tools: [READ], output_config: { effort: "max" }, thread: { type: "create" }, messages: [{ role: "user", content: "Hi" }], ...more });
const goesOn = (id, content, more) => ({ model: "gpt-a", stream: true, thread: { type: "continue", previous_message_id: id }, messages: [{ role: "user", content }], ...more });
const result = (id, content) => ({ type: "tool_result", tool_use_id: id, content });

const says = (text) => [{ method: "item/agentMessage/delta", params: { delta: text } }];
const done = (usage = {}) => ({ method: "rawResponse/completed", params: { usage } });
const ends = (turn = { status: "completed" }) => ({ method: "turn/completed", params: { turn } });
const calls = (id, args = "{}", name = "Read") => ({ method: "rawResponseItem/completed", params: { item: { type: "function_call", call_id: id, name, arguments: args } } });
const asks = (id, request) => ({ method: "item/tool/call", id: request, params: { callId: id, tool: "Read", arguments: {} } });

// A Codex app-server whose turns play `turns` in order; `replied` plays what follows a tool's result.
function world(turns, replied = {}, { echo = { isolatedDynamicTools: true } } = {}) {
  const sent = [];
  let threads = 0;
  let messages = 0;
  const play = (threadId, events) => events.forEach((event) => bridge.heard({ ...event, params: { threadId, ...event.params } }));
  const owner = new Map();
  const rpc = {
    async call(method, params) {
      sent.push([method, params]);
      if (method === "thread/start") return { thread: { id: `t${++threads}` }, ...echo };
      // Codex echoes injected items, calls among them, as events of no turn.
      if (method === "thread/inject_items") play(params.threadId, params.items.filter((item) => item.type === "function_call").map((item) => ({ method: "rawResponseItem/completed", params: { item } })));
      if (method === "turn/start") {
        const events = turns.shift();
        for (const event of events) if (event.id !== undefined) owner.set(event.id, params.threadId);
        play(params.threadId, [{ method: "turn/started", params: {} }, ...events]);
        return { turn: { id: "turn" } };
      }
      return {};
    },
    reply(id, answer) {
      sent.push(["reply", id, answer]);
      const events = replied[id];
      if (events) play(owner.get(id), events);
    },
  };
  const bridge = gptBridge({ rpc, models: MODELS, newId: () => `msg_${++messages}` });
  const ask = async (body, signal) => {
    const whole = collector();
    await bridge.ask(body, whole.emit, signal);
    return whole.message();
  };
  return { bridge, ask, sent, count: (method) => sent.filter(([name]) => name === method).length };
}
const refusal = (status, type, message) => (error) => error.status === status && error.type === type && message.test(error.message);

test("a request starts a thread with Claude Code's own tools, and its answer carries the GPT model's name, thinking, words and tokens", async () => {
  const { ask, sent } = world([
    [{ method: "item/reasoning/summaryTextDelta", params: { delta: "One" } }, { method: "item/reasoning/summaryPartAdded", params: {} }, { method: "item/reasoning/summaryTextDelta", params: { delta: "Two" } }, ...says("Hel"), ...says("lo"), done({ inputTokens: 50, cachedInputTokens: 40, outputTokens: 7 }), ends()],
  ]);
  const message = await ask(request());
  assert.equal(message.model, "gpt-a");
  assert.equal(message.stop_reason, "end_turn");
  assert.deepEqual(message.content, [{ type: "thinking", thinking: "One\n\nTwo", signature: "empstack-gpt" }, { type: "text", text: "Hello" }]);
  assert.deepEqual(message.usage, { input_tokens: 10, output_tokens: 7, cache_read_input_tokens: 40, cache_creation_input_tokens: 0 });
  const [, start] = sent.find(([method]) => method === "thread/start");
  assert.deepEqual(start.dynamicTools, [{ type: "function", name: "Read", description: "r", inputSchema: { type: "object" } }]);
  assert.deepEqual([start.model, start.ephemeral, start.isolatedDynamicTools, start.environments], ["gpt-a", true, true, []]);
  assert.equal(sent.find(([method]) => method === "turn/start")[1].effort, "high");
});

test("a Codex too old to keep the person's own MCP tools out of the thread is given no turn, and says to update it", async () => {
  const { bridge, ask, count } = world([[...says("Hi"), done(), ends()]], {}, { echo: {} });
  await assert.rejects(ask(request()), refusal(529, "overloaded_error", /Codex is too old.*0\.179\.0/));
  await assert.rejects(bridge.ready(), /Codex is too old/);
  assert.deepEqual([count("turn/start"), count("thread/unsubscribe")], [0, 2]);
  const fit = world([]);
  await fit.bridge.ready();
  await new Promise(setImmediate);
  assert.deepEqual([fit.count("thread/start"), fit.count("turn/start"), fit.count("thread/unsubscribe")], [1, 0, 1]);
});

test("calls made together come as one answer, and the turn goes on with their results, however late Codex asks for one", async () => {
  const { ask, sent, count } = world([[...says("Reading."), calls("a", '{"f":1}'), calls("b"), asks("a", 0), done({ outputTokens: 3 }), asks("b", 1)]], { 1: [...says("42"), done(), ends()] });
  const first = await ask(request());
  assert.equal(first.stop_reason, "tool_use");
  assert.deepEqual(first.content.slice(1), [{ type: "tool_use", id: "a", name: "Read", input: { f: 1 } }, { type: "tool_use", id: "b", name: "Read", input: {} }]);
  const second = await ask(goesOn(first.id, [result("a", "17"), result("b", "25")]));
  assert.deepEqual(second.content, [{ type: "text", text: "42" }]);
  assert.deepEqual(sent.filter(([method]) => method === "reply").map(([, id, { contentItems }]) => [id, contentItems[0].text]), [[0, "17"], [1, "25"]]);
  assert.deepEqual([count("thread/start"), count("turn/start")], [1, 1]);
});

test("the next prompt goes into the same thread, with only what is new", async () => {
  const { ask, sent, count } = world([[...says("One"), done(), ends()], [...says("Two"), done(), ends()]]);
  const first = await ask(request());
  assert.equal((await ask(goesOn(first.id, "Next"))).content[0].text, "Two");
  assert.equal(count("thread/start"), 1);
  await assert.rejects(ask(goesOn(first.id, "Another")), (error) => error.details.error_code === "thread_not_found", "going on from before the last answer, as after /rewind");
  assert.deepEqual(sent.filter(([method]) => method === "thread/inject_items")[1][1].items, [{ type: "message", role: "user", content: [{ type: "input_text", text: "Next" }] }]);
});

test("a whole request goes on in the thread that said the same, and opens a new one where the history differs", async () => {
  const { ask, count } = world([[...says("One"), done(), ends()], [...says("Two"), done(), ends()], [...says("Three"), done(), ends()]]);
  await ask(request({ thread: undefined }));
  const history = [{ role: "user", content: "Hi" }, { role: "assistant", content: [{ type: "text", text: "One\n" }] }, { role: "user", content: "Next" }];
  assert.equal((await ask(request({ thread: undefined, messages: history }))).content[0].text, "Two");
  assert.equal(count("thread/start"), 1);
  const other = [history[0], { role: "assistant", content: [{ type: "text", text: "One" }] }, history[2], { role: "assistant", content: [{ type: "text", text: "2" }] }, history[2]];
  assert.equal((await ask(request({ thread: undefined, messages: other }))).content[0].text, "Three");
  assert.equal(count("thread/start"), 2);
});

test("a conversation that loaded a tool goes on in its thread when the request lists the tools again", async () => {
  const later = { name: "Later", description: "l", input_schema: { type: "object" }, defer_loading: true };
  const { ask, count } = world([[...says("One"), done(), ends()], [...says("Two"), done(), ends()], [...says("Three"), done(), ends()]]);
  const loaded = [{ role: "user", content: "Hi" }, { role: "assistant", content: [{ type: "tool_use", id: "s", name: "Read", input: {} }] }, { role: "user", content: [result("s", [{ type: "tool_reference", tool_name: "Later" }])] }];
  const first = await ask(request({ tools: [READ, later], messages: loaded }));
  assert.equal((await ask(goesOn(first.id, "Next", { tools: [READ, later] }))).content[0].text, "Two");
  assert.equal(count("thread/start"), 1);
  const second = world([[...says("One"), done(), ends()]]);
  const { id } = await second.ask(request({ tools: [READ] }));
  await assert.rejects(second.ask(goesOn(id, "Next", { tools: [READ, { ...READ, name: "New" }] })), (error) => error.details.error_code === "thread_not_found");
});

test("a conversation in which the person said something else is not taken for one with the same answers", async () => {
  const { ask, count } = world([[...says("Done."), done(), ends()], [...says("B"), done(), ends()], [...says("A"), done(), ends()]]);
  const whole = (first, reminder) => request({ thread: undefined, messages: [{ role: "user", content: [{ type: "text", text: `<system-reminder>${reminder}</system-reminder>` }, { type: "text", text: first }] }, { role: "assistant", content: [{ type: "text", text: "Done." }] }, { role: "user", content: "Next" }] });
  await ask(request({ thread: undefined, messages: [{ role: "user", content: "Fix a.ts" }] }));
  assert.equal((await ask(whole("Fix b.ts", "x"))).content[0].text, "B");
  assert.equal(count("thread/start"), 2);
  assert.equal((await ask(whole("Fix a.ts", "y"))).content[0].text, "A");
  assert.equal(count("thread/start"), 2, "a reminder that comes and goes is not the person's word");
});

test("a whole request with another system prompt, or another picture, is not taken for a conversation that otherwise said the same", async () => {
  const { ask, count } = world([[...says("One"), done(), ends()], [...says("Two"), done(), ends()], [...says("Three"), done(), ends()]]);
  const image = (data) => ({ type: "image", source: { type: "base64", media_type: "image/png", data } });
  const whole = (data, more) => request({ messages: [{ role: "user", content: [image(data), { type: "text", text: "Hi" }] }], ...more });
  const { content } = await ask(whole("AAAA"));
  const goingOn = (data, more) => ask(request({ messages: [...whole(data).messages, { role: "assistant", content }, { role: "user", content: "Next" }], ...more }));
  await goingOn("BBBB");
  assert.equal(count("thread/start"), 2, "another picture");
  await goingOn("AAAA", { system: "Be brief." });
  assert.equal(count("thread/start"), 3, "another system prompt");
});

test("a conversation whose turn Codex does not start is let go", async () => {
  const { ask, count } = world([undefined, undefined]);
  const first = { thread: undefined };
  await assert.rejects(ask(request(first)));
  await new Promise(setImmediate);
  assert.deepEqual([count("thread/start"), count("thread/unsubscribe")], [1, 1]);
});

test("a conversation it does not hold, or one that now needs another tool, is refused as a lost thread, so Claude Code sends it whole", async () => {
  const { ask } = world([[calls("a"), asks("a", 0), done()], [...says("ok"), done(), ends()]]);
  const isLost = (error) => error.status === 404 && error.details.error_code === "thread_not_found";
  await assert.rejects(ask(goesOn("msg_other", "Hi")), isLost);
  const first = await ask(request());
  await assert.rejects(ask(goesOn(first.id, [result("a", [{ type: "tool_reference", tool_name: "WebFetch" }])])), isLost);
  await assert.rejects(ask(goesOn(first.id, "no result for the open call")), isLost);
  const whole = [{ role: "user", content: "Hi" }, { role: "assistant", content: [{ type: "tool_use", id: "a", name: "Read", input: {} }] }, { role: "user", content: [result("a", "17")] }];
  const again = await ask(request({ messages: whole }));
  assert.deepEqual([again.stop_reason, again.content], ["end_turn", [{ type: "text", text: "ok" }]], "the call in the history is no new call");
});

test("a call to no tool of ours stays with Codex, and one with broken arguments is answered for it", async () => {
  const { ask, sent } = world([[calls("x", "{}", "Nope"), calls("y", "[1]"), asks("y", 5), done({ inputTokens: 10, outputTokens: 4 }), ...says("Sorry"), done({ inputTokens: 20, outputTokens: 2 }), ends()]]);
  const message = await ask(request());
  assert.deepEqual([message.usage.input_tokens, message.usage.output_tokens], [20, 6], "the context is the last request's, the words are both's");
  assert.deepEqual([message.stop_reason, message.content], ["end_turn", [{ type: "text", text: "Sorry" }]]);
  assert.equal(sent.find(([method]) => method === "reply")[2].success, false);
});

test("each failure is refused in the form Claude Code acts on", async () => {
  const failing = (codexErrorInfo, message = "Over the limit") => world([[ends({ status: "failed", error: { message, codexErrorInfo } })]]).ask(request());
  await assert.rejects(failing("usageLimitExceeded"), refusal(529, "overloaded_error", /^Over the limit$/));
  await assert.rejects(failing("contextWindowExceeded"), refusal(400, "invalid_request_error", /^prompt is too long: \d+ tokens > \d+ maximum$/));
  await assert.rejects(failing("modelNotFound"), refusal(404, "not_found_error", /^model: gpt-a; OpenAI does not offer it/));
  await assert.rejects(world([]).ask(request({ model: "gpt-z" })), refusal(404, "not_found_error", /this ChatGPT account has gpt-a$/));
  const { bridge, ask } = world([[...says("Hal")]]);
  const cut = ask(request());
  await new Promise(setImmediate);
  bridge.stopped("the Codex app-server ended");
  await assert.rejects(cut, refusal(529, "overloaded_error", /app-server ended/));
});

test("hanging up stops the turn and lets the conversation go", async () => {
  const { ask, count } = world([[...says("Hal")]]);
  const hungUp = new AbortController();
  const cut = ask(request(), hungUp.signal);
  await new Promise(setImmediate);
  hungUp.abort();
  await assert.rejects(cut);
  assert.deepEqual([count("turn/interrupt"), count("thread/unsubscribe")], [1, 1]);
});

test("/model's one-token try spends nothing, and gpt is the account's default", async () => {
  const { ask, sent } = world([]);
  assert.equal((await ask(request({ model: "gpt", max_tokens: 1 }))).model, "gpt-a");
  assert.deepEqual(sent, []);
});

test("the conversation unused longest is let go once there are too many", async () => {
  const { ask, count } = world(Array.from({ length: 33 }, () => [...says("x"), done(), ends()]));
  for (let at = 0; at < 33; at++) await ask(request());
  assert.equal(count("thread/unsubscribe"), 1);
});

test("the process tells where it listens, the account's models with their windows and the plan's limits, and answers a request from Codex", async (t) => {
  // Codex is this Node with scripts named as Codex's first arguments are.
  const cwd = mkdtempSync(join(tmpdir(), "empstack-gpt-bridge-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 5 }));
  writeFileSync(join(cwd, "debug"), `console.log(JSON.stringify({ models: [{ slug: "gpt-a", context_window: 272000 }] }));`);
  const models = [{ ...MODELS[1], hidden: false }, MODELS[0], { id: "o9", model: "o9", displayName: "O9" }, { ...MODELS[1], id: "gpt-old", model: "gpt-old" }];
  const events = [{ method: "turn/started", params: {} }, ...says("Hello"), done(), ends()];
  writeFileSync(
    join(cwd, "app-server"),
    `const say = (line) => console.log(JSON.stringify(line));
    const results = {
      "account/read": { account: { type: "chatgpt", planType: "plus" }, requiresOpenaiAuth: true },
      "model/list": { data: ${JSON.stringify(models)} },
      "modelProvider/capabilities/read": { imageGeneration: true },
      "thread/start": { thread: { id: "t" }, isolatedDynamicTools: true },
      "turn/start": { turn: { id: "turn" } },
    };
    require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
      const { id, method } = JSON.parse(line);
      if (id === undefined) return;
      say({ id, result: results[method] ?? {} });
      if (method === "turn/start") for (const { method, params } of ${JSON.stringify(events)}) say({ method, params: { threadId: "t", ...params } });
      if (method === "turn/start") say({ method: "account/rateLimits/updated", params: { rateLimits: { primary: { usedPercent: 7 }, secondary: null } } });
    });`,
  );
  const child = spawn(process.execPath, [fileURLToPath(new URL("../../../plugin/hooks/gpt-bridge.mjs", import.meta.url)), process.execPath], { cwd, stdio: ["pipe", "pipe", "inherit"] });
  t.after(() => child.kill());
  const lines = child.stdout.setEncoding("utf8").iterator({ destroyOnReturn: false });
  const next = async () => JSON.parse((await lines.next()).value);
  const { port, token, ...told } = await next();
  const [a, b] = [{ id: "gpt-a", name: "GPT-A", window: 272000 }, { id: "gpt-b", name: "GPT-B" }];
  assert.deepEqual(told, { model: a, models: [a, b], images: [{ id: "gpt", name: "GPT" }] });
  const response = await fetch(`http://127.0.0.1:${port}/v1/messages`, { method: "POST", headers: { "x-empstack-token": token }, body: JSON.stringify(request({ stream: false })) });
  assert.deepEqual((await response.json()).content, [{ type: "text", text: "Hello" }]);
  assert.deepEqual(await next(), { limits: [{ usedPercent: 7 }] });
  const ended = new Promise((resolve) => child.on("exit", resolve));
  child.stdin.end();
  assert.equal(await ended, 0, "it ends with its input");
});
