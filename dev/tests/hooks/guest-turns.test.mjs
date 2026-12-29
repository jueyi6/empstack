import { test } from "node:test";
import assert from "node:assert/strict";
import { gptBridge } from "../../../plugin/hooks/lib/gpt-bridge.mjs";
import { serve } from "../../../plugin/hooks/lib/guest-server.mjs";
import { guestTurns, isCount } from "../../../plugin/hooks/lib/guest-turns.mjs";

const BRIDGE = { port: 7, token: "secret" };
// A subagent's request names its agent in a header.
const engineRequest = (body, agentId) => ({ url: "https://api.anthropic.com/v1/messages?beta=true", init: { method: "POST", headers: { authorization: "[redacted]", ...(agentId && { "x-claude-code-agent-id": agentId }) }, body: JSON.stringify(body), compress: "gzip" } });
const ok = { value: { status: 200, headers: {}, isStreaming: true } };

function routes({ bridge = BRIDGE, answer = ok, named = () => undefined } = {}) {
  const turns = guestTurns();
  const went = { gpt: [], claude: [] };
  const companies = [];
  const ways = {
    bridge: async (company) => (companies.push(company), bridge),
    named,
    next: async (e) => {
      went.gpt.push(e);
      if (answer instanceof Error) throw answer;
      return answer;
    },
    toClaude: async (e) => (went.claude.push(e), ok),
  };
  return { turns, went, companies, send: (body, agentId) => turns.route(engineRequest(body, agentId), ways) };
}

test("a GPT model's request goes to the bridge with none of Claude Code's headers, any other to Claude as it came", async () => {
  const { went, send } = routes();
  assert.equal(await send({ model: "gpt-a", messages: [] }), ok);
  assert.equal(went.gpt[0].url, "http://127.0.0.1:7/v1/messages");
  assert.deepEqual(went.gpt[0].init.headers, { "content-type": "application/json", "x-empstack-token": "secret", "x-empstack-agent": "main" });
  assert.equal(went.gpt[0].init.compress, undefined);
  const claudes = { model: "claude-x", messages: [{ role: "user", content: 'say "gpt-a"' }] };
  await send(claudes);
  assert.deepEqual(went.claude, [engineRequest(claudes)]);
});

test("each company's models go to its own bridge", async () => {
  const { companies, went, send } = routes();
  await send({ model: "gemini-helium", messages: [] });
  await send({ model: "gemma-4-31b-it", messages: [] });
  await send({ model: "gpt-a", messages: [] });
  assert.deepEqual([companies, went.claude], [["gemini", "gemini", "gpt"], []]);
});

test("a name typed with capitals, as empstack shows it, goes to the bridge as the company writes it", async () => {
  const { went, companies, send } = routes();
  await send({ model: "GPT-6-Luna", messages: [] });
  await send({ model: "Gemini-Helium", messages: [] });
  assert.deepEqual([companies, went.gpt.map((e) => JSON.parse(e.init.body).model), went.claude], [["gpt", "gemini"], ["gpt-6-luna", "gemini-helium"], []]);
});

test("a company's name alone goes out as the model the person chose for it, a full name as it is", async () => {
  const { went, send } = routes({ named: (company) => (company === "gpt" ? "gpt-b" : undefined) });
  for (const model of ["gpt", "gpt-a", "gemini"]) await send({ model, messages: [], max_tokens: 9 });
  assert.deepEqual(went.gpt.map((e) => JSON.parse(e.init.body)), ["gpt-b", "gpt-a", "gemini"].map((model) => ({ model, messages: [], max_tokens: 9 })));
});

test("a request to Claude leaves the thinking Gemini wrote behind too", async () => {
  const { went, send } = routes();
  await send({ model: "claude-x", messages: [{ role: "assistant", content: [{ type: "thinking", thinking: "", signature: 'empstack-gemini:{"thought":"S"}' }, { type: "text", text: "hi" }] }] });
  assert.deepEqual(JSON.parse(went.claude[0].init.body).messages, [{ role: "assistant", content: [{ type: "text", text: "hi" }] }]);
});

test("a request to Claude leaves the thinking GPT wrote behind", async () => {
  const { went, send } = routes();
  await send({ model: "claude-x", messages: [{ role: "assistant", content: [{ type: "thinking", thinking: "t", signature: "empstack-gpt" }, { type: "text", text: "hi" }] }] });
  assert.deepEqual(JSON.parse(went.claude[0].init.body).messages, [{ role: "assistant", content: [{ type: "text", text: "hi" }] }]);
});

const countRequest = (body) => ({ ...engineRequest(body), url: "https://api.anthropic.com/v1/messages/count_tokens?beta=true" });

test("a token count for a GPT model is answered here, near what GPT counts, and neither Anthropic nor the bridge is asked", async () => {
  const turns = guestTurns();
  const nobody = async () => assert.fail("the count left this computer");
  const counted = async (body) => {
    const { value } = await turns.route(countRequest({ model: "gpt-a", ...body }), { bridge: nobody, next: nobody, toClaude: nobody });
    assert.equal(value.status, 200);
    return JSON.parse(value.text).input_tokens;
  };
  const says = (content) => ({ messages: [{ role: "user", content }] });
  // GPT-6 Luna counted 3,896 tokens for 16,000 characters of English and 8,543 for 8,047 ASCII and 7,953 Korean ones.
  const english = await counted(says("word ".repeat(3200)));
  assert.ok(Math.abs(english - 3896) < 200, String(english));
  const korean = await counted(says("a".repeat(8047) + "가".repeat(7953)));
  assert.ok(Math.abs(korean - 8543) < 450, String(korean));
  // A picture counts as a picture, not as the length of its data, and what GPT is not sent counts nothing.
  const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(400_000) } };
  assert.ok((await counted(says([image]))) < 2000);
  assert.ok((await counted(says([{ type: "tool_result", tool_use_id: "c", content: [image, { type: "text", text: "word ".repeat(820) }] }]))) > 1000);
  const schema = { type: "object", properties: { path: { type: "string", description: "word ".repeat(820) } } };
  assert.ok((await counted({ ...says("hi"), tools: [{ name: "Read", input_schema: schema }] })) > 1000);
  assert.ok((await counted({ ...says("hi"), tools: [{ name: "Later", defer_loading: true, input_schema: schema }] })) < 10);
});

test("a token count for a Claude model goes to Claude, without the thinking GPT wrote", async () => {
  const turns = guestTurns();
  const went = [];
  const send = (body) => turns.route(countRequest(body), { bridge: assert.fail, next: assert.fail, toClaude: async (e) => (went.push(e), ok) });
  const plain = { model: "claude-x", messages: [{ role: "user", content: "hi" }] };
  assert.equal(await send(plain), ok);
  assert.deepEqual(went[0], countRequest(plain));
  await send({ model: "claude-x", messages: [{ role: "assistant", content: [{ type: "thinking", thinking: "t", signature: "empstack-gpt" }, { type: "text", text: "hi" }] }] });
  assert.deepEqual(JSON.parse(went[1].init.body).messages, [{ role: "assistant", content: [{ type: "text", text: "hi" }] }]);
});

test("a token count is told from the other engine requests", () => {
  const post = { method: "POST", body: "{}" };
  assert.ok(isCount("https://api.anthropic.com/v1/messages/count_tokens?beta=true", post));
  assert.equal(isCount("https://api.anthropic.com/v1/messages?beta=true", post), false);
  assert.equal(isCount("https://api.anthropic.com/v1/messages/count_tokens", { method: "POST" }), false);
});

// Runs a step whose GPT request is refused, as the engine shows it, and gives what reached the person.
async function stepped({ turns, send }, { body, ...e }, { aborted = false, canFall = true } = {}) {
  const asked = [];
  const next = Object.assign(
    async function* (input) {
      asked.push(input.model);
      if (input.model.startsWith("gpt")) {
        const got = await send({ model: input.model, messages: [], ...body }, input.agentId);
        yield { kind: "engine", ref: 1 };
        if (got.value.status !== 200) return { answer: "", toolUses: [], stopReason: null };
      }
      yield { kind: "text", text: "Done." };
      return { answer: "Done.", toolUses: [], stopReason: "end_turn" };
    },
    { signal: { aborted } },
  );
  const falls = [];
  const stream = turns.step({ model: "gpt-a", turnId: "T1", ...e }, next, { canFall, onFall: (reason) => falls.push(reason) });
  const pieces = [];
  for (;;) {
    const piece = await stream.next();
    if (piece.done) return { asked, falls, pieces, answer: piece.value.answer };
    pieces.push(piece.value);
  }
}

test("a step GPT answers passes as it came", async () => {
  const { asked, pieces, falls } = await stepped(routes(), {});
  assert.deepEqual([asked, pieces, falls], [["gpt-a"], [{ kind: "engine", ref: 1 }, { kind: "text", text: "Done." }], []]);
});

test("a step GPT cannot answer is answered by the conversation's Claude model, which says why once and keeps the turn", async () => {
  const world = routes({ answer: { value: { status: 529, headers: { "x-empstack-reason": encodeURIComponent("한도 reached.") } } } });
  world.turns.fallsBackOn("a1", "opus");
  const first = await stepped(world, { agentId: "a1" });
  assert.deepEqual([first.asked, first.falls], [["gpt-a", "opus"], ["한도 reached"]]);
  assert.deepEqual(first.pieces, [{ kind: "text", text: "[empstack] gpt-a could not answer: 한도 reached. Claude (opus) answers instead.\n\nDone." }], "the failed request's error does not show");
  assert.match(first.answer, /^\[empstack\] .*\n\nDone\.$/);
  const second = await stepped(world, { agentId: "a1" });
  assert.deepEqual([second.asked, second.answer], [["opus"], "Done."]);
  assert.deepEqual((await stepped(world, { agentId: "a1", turnId: "T2" })).asked, ["gpt-a", "opus"], "the next turn tries GPT again");
});

test("the main conversation falls back on the Claude model it last ran on, else Sonnet; every way to have no bridge counts", async () => {
  const gone = routes({ bridge: { reason: "the Codex CLI is not signed in" } });
  assert.deepEqual((await stepped(gone, {})).asked, ["gpt-a", "sonnet"]);
  await stepped(gone, { model: "claude-opus-5-5", turnId: "T2" });
  assert.deepEqual((await stepped(gone, { turnId: "T3" })).asked, ["gpt-a", "claude-opus-5-5"]);
  assert.match((await stepped(routes({ answer: new Error("refused") }), {})).answer, /could not answer: refused\./);
});

test("a refusal counts for its own conversation alone, so one beside it neither makes another's error a refusal nor gives it its reason", async () => {
  const turns = guestTurns();
  const answers = { "gpt-a": { value: { status: 400, headers: {} } }, "gpt-b": { value: { status: 529, headers: { "x-empstack-reason": "B%20is%20out" } } }, "gpt-c": { value: { status: 529, headers: { "x-empstack-reason": "C%20is%20out" } } } };
  // Every request is under way before the first is answered.
  let waiting = 3;
  let answer;
  const all = new Promise((resolve) => (answer = resolve));
  const next = async (e) => {
    if (--waiting <= 0) answer();
    await all;
    return answers[JSON.parse(e.init.body).model];
  };
  const send = (body, agentId) => turns.route(engineRequest(body, agentId), { bridge: async () => BRIDGE, next, toClaude: assert.fail });
  const ran = await Promise.all([stepped({ turns, send }, { model: "gpt-b", agentId: "b" }), stepped({ turns, send }, { model: "gpt-c" }), stepped({ turns, send }, { agentId: "a" })]);
  assert.deepEqual(ran.map(({ asked, falls }) => [asked, falls]), [[["gpt-b", "sonnet"], ["B is out"]], [["gpt-c", "sonnet"], ["C is out"]], [["gpt-a"], []]]);
});

test("a model the account does not have is refused as one that does not exist, so /model turns it down, and a step on it goes to Claude; a lost thread stays Claude Code's to send again", async (t) => {
  const { port, token, close } = await serve(gptBridge({ rpc: {}, models: [{ model: "gpt-a" }], newId: () => "m" }).ask);
  t.after(close);
  const turns = guestTurns();
  const statuses = [];
  const next = async ({ url, init }) => {
    const got = await fetch(url, init);
    statuses.push(got.status);
    return { value: { status: got.status, headers: Object.fromEntries(got.headers), text: await got.text() } };
  };
  const send = (body, agentId) => turns.route(engineRequest(body, agentId), { bridge: async () => ({ port, token }), next, toClaude: assert.fail });
  const typo = await stepped({ turns, send }, { model: "gpt-typo", agentId: "a1" });
  assert.deepEqual([typo.asked, typo.falls], [["gpt-typo", "sonnet"], ["model: gpt-typo; this ChatGPT account has gpt-a"]]);
  const lost = await stepped({ turns, send }, { agentId: "a2", body: { thread: { type: "continue", previous_message_id: "gone" } } });
  assert.deepEqual([lost.asked, lost.falls, statuses], [["gpt-a"], [], [404, 404]]);
});

test("a gateway that serves a company's models gets their requests while the company is not connected here; one to Anthropic, which has none, is still refused with the reason", async () => {
  const connected = new Set(["gemini"]);
  const went = [];
  const ways = { isConnected: async (company) => connected.has(company), bridge: async (company) => (company === "gpt" ? { reason: "no Codex" } : BRIDGE), next: async (e) => (went.push(e.url), ok), toClaude: async (e) => (went.push(e.url), ok) };
  const { route } = guestTurns();
  const to = (url, model) => route({ ...engineRequest({ model, messages: [] }), url }, ways);
  const gateway = "https://gateway.example/v1/messages";
  assert.equal(await to(gateway, "gpt-a"), ok);
  assert.equal(await to(`${gateway}/count_tokens`, "gpt-a"), ok);
  assert.equal((await to("https://api.anthropic.com/v1/messages", "gpt-a")).value.status, 529);
  await to(gateway, "gemini-a");
  assert.deepEqual(went, [gateway, `${gateway}/count_tokens`, "http://127.0.0.1:7/v1/messages"]);
});

test("with the fallback off, a step GPT cannot answer shows the engine's error and Claude is not asked, in a turn Claude had taken over too", async () => {
  const world = routes({ bridge: { reason: "no Codex" } });
  const { asked, falls, pieces, answer } = await stepped(world, {}, { canFall: false });
  assert.deepEqual([asked, falls, pieces, answer], [["gpt-a"], [], [{ kind: "engine", ref: 1 }], ""]);
  await stepped(world, {});
  assert.deepEqual((await stepped(world, {}, { canFall: false })).asked, ["gpt-a"]);
});

test("an interrupt is no failure, and Claude is not asked", async () => {
  const world = routes({ answer: new Error("aborted") });
  assert.deepEqual((await stepped(world, {}, { aborted: true })).asked, ["gpt-a"]);
});

test("each step of the main conversation tells its model, and a subagent's does not", async () => {
  const { step } = guestTurns();
  const told = [];
  const next = Object.assign(async function* () { return { answer: "", stopReason: "end_turn" }; }, { signal: { aborted: false } });
  for (const e of [{ model: "gpt-a" }, { model: "opus" }, { model: "gpt-b", agentId: "a1" }])
    for await (const _ of step({ turnId: "T1", ...e }, next, { canFall: true, onFall: () => undefined, onMain: (model) => told.push(model) }));
  assert.deepEqual(told, ["gpt-a", "opus"]);
});
