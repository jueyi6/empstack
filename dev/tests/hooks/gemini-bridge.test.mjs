import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

import { geminiBridge } from "../../../plugin/hooks/lib/gemini-bridge.mjs";
import { signatureOf } from "../../../plugin/hooks/lib/gemini-messages.mjs";
import { collector } from "../../../plugin/hooks/lib/guest-answer.mjs";

const MODELS = [{ id: "gemini-a", name: "Gemini A" }, { id: "gemini-b", name: "Gemini B" }];
const READ = { name: "Read", description: "r", input_schema: { type: "object" } };
const text = (words) => ({ type: "text", text: words });
const request = (more) => ({ model: "gemini-a", stream: true, system: "Be good.", tools: [READ], thread: { type: "create" }, messages: [{ role: "user", content: "Hi" }], ...more });
// As Claude Code 2.1.353 sends it: of the system prompt only its billing line, and tools only when they changed.
const goesOn = (id, content, more) => ({ model: "gemini-a", stream: true, system: [text("x-anthropic-billing-header: a")], thread: { type: "continue", previous_message_id: id }, messages: [{ role: "user", content }], ...more });
const result = (id, content) => ({ type: "tool_result", tool_use_id: id, content });


const step = (index, type, deltas = [], more) => [{ event_type: "step.start", index, step: { type, ...more } }, ...deltas.map((delta) => ({ event_type: "step.delta", index, delta })), { event_type: "step.stop", index }];
const thinks = (index, summary, signature) => step(index, "thought", [...(summary ? [{ type: "thought_summary", content: text(summary) }] : []), { type: "thought_signature", signature }]);
const says = (index, ...pieces) => step(index, "model_output", pieces.map((piece) => ({ type: "text", text: piece })));
const calls = (index, id, args, more) => step(index, "function_call", [{ type: "arguments_delta", arguments: args }], { id, name: "Read", arguments: {}, ...more });
const ends = (status = "completed", usage = {}) => [{ event_type: "interaction.completed", interaction: { status, usage } }];
const apiError = (more) => Object.assign(new Error(more.message ?? "no"), more);

// Google, whose answers play `turns` in order; an error among them is thrown where it stands.
function world(turns) {
  const sent = [];
  const waited = [];
  let messages = 0;
  const bridge = geminiBridge({
    models: MODELS,
    first: MODELS[0],
    newId: () => `msg_${++messages}`,
    wait: async (ms) => void waited.push(ms),
    async *send(body) {
      sent.push(body);
      for (const event of turns.shift()) {
        if (event instanceof Error) throw event;
        yield event;
      }
    },
  });
  const ask = async (body, signal) => {
    const whole = collector();
    await bridge.ask(body, whole.emit, signal);
    return whole.message();
  };
  return { ask, sent, waited };
}
const refusal = (status, type, message) => (error) => error.status === status && error.type === type && message.test(error.message);

test("an answer carries the Gemini model's name, thinking, words and tokens", async () => {
  const { ask, sent } = world([[{ event_type: "interaction.created" }, ...thinks(0, "Hm.", "S1"), ...says(1, "Hel", "lo"), ...ends("completed", { total_input_tokens: 12, total_cached_tokens: 2, total_output_tokens: 3, total_thought_tokens: 4 })]]);
  const message = await ask(request());
  assert.deepEqual([message.model, message.stop_reason], ["gemini-a", "end_turn"]);
  assert.deepEqual(message.content, [{ type: "thinking", thinking: "Hm.", signature: signatureOf({ thought: "S1" }) }, text("Hello")]);
  assert.deepEqual(message.usage, { input_tokens: 10, output_tokens: 7, cache_read_input_tokens: 2, cache_creation_input_tokens: 0 });
  assert.deepEqual([sent[0].model, sent[0].store], ["gemini-a", false]);
});

test("calls made together come as one answer, and the next request carries them back with their signatures", async () => {
  const { ask, sent } = world([
    [...thinks(0, "", "S1"), ...says(1, "Reading."), ...calls(2, "c1", '{"f":1}', { signature: "S2" }), ...calls(3, "c2", "", { arguments: { f: 2 } }), ...ends("requires_action")],
    [...says(0, "42"), ...ends()],
  ]);
  const first = await ask(request());
  assert.equal(first.stop_reason, "tool_use");
  assert.deepEqual(first.content.filter(({ type }) => type === "tool_use"), [{ type: "tool_use", id: "c1", name: "Read", input: { f: 1 } }, { type: "tool_use", id: "c2", name: "Read", input: { f: 2 } }]);
  assert.deepEqual((await ask(goesOn(first.id, [result("c1", "17"), result("c2", "25")]))).content, [text("42")]);
  assert.deepEqual(sent[1].input, [
    { type: "user_input", content: [text("Hi")] },
    { type: "thought", signature: "S1" },
    { type: "model_output", content: [text("Reading.")] },
    { type: "function_call", id: "c1", name: "Read", arguments: { f: 1 }, signature: "S2" },
    { type: "function_call", id: "c2", name: "Read", arguments: { f: 2 } },
    { type: "function_result", call_id: "c1", name: "Read", result: [text("17")] },
    { type: "function_result", call_id: "c2", name: "Read", result: [text("25")] },
  ]);
  assert.deepEqual([sent[1].tools, sent[1].system_instruction], [sent[0].tools, sent[0].system_instruction]);
});

test("a forced tool holds for its own request, and a system prompt sent anew replaces the one held", async () => {
  const { ask, sent } = world([[...says(0, "One"), ...ends()], [...says(0, "Two"), ...ends()], [...says(0, "Three"), ...ends()]]);
  const first = await ask(request({ tool_choice: { type: "any" } }));
  const second = await ask(goesOn(first.id, "Next"));
  await ask(goesOn(second.id, "Next", { system: [text("x-anthropic-billing-header: a"), text("Be brief.")] }));
  assert.deepEqual(sent.map(({ generation_config: { tool_choice } }) => tool_choice), ["any", undefined, undefined]);
  assert.deepEqual(sent.map(({ system_instruction }) => /Be \w+\./.exec(system_instruction)?.[0]), ["Be good.", "Be good.", "Be brief."]);
});

test("a tool loaded on the way is offered from the next request on", async () => {
  const later = { ...READ, name: "Later", defer_loading: true };
  const { ask, sent } = world([[...calls(0, "c1", "{}"), ...ends("requires_action")], [...says(0, "ok"), ...ends()]]);
  const first = await ask(request({ tools: [READ, later] }));
  await ask(goesOn(first.id, [result("c1", [{ type: "tool_reference", tool_name: "Later" }])]));
  assert.deepEqual(sent.map(({ tools }) => tools.map(({ name }) => name)), [["Read"], ["Read", "Later"]]);
});

test("a conversation it does not hold is refused as a lost thread, so Claude Code sends it whole", async () => {
  const isLost = (error) => error.status === 404 && error.details.error_code === "thread_not_found";
  const { ask } = world([[...says(0, "One"), ...ends()], [...says(0, "Two"), ...ends()]]);
  await assert.rejects(ask(goesOn("msg_other", "Hi")), isLost);
  const first = await ask(request());
  await ask(goesOn(first.id, "Next"));
  await assert.rejects(ask(goesOn(first.id, "Another")), isLost);
});

test("a full answer is told as such, broken arguments leave the call to its tool, and an id Claude would refuse is replaced", async () => {
  const { ask } = world([[...says(0, "Hal"), ...ends("incomplete")], [...calls(0, "a/b", '{"f":'), ...ends("requires_action")]]);
  assert.equal((await ask(request())).stop_reason, "max_tokens");
  const [call] = (await ask(request())).content;
  assert.deepEqual([call.input, /^[\w-]+$/.test(call.id)], [{}, true]);
});

test("a limit a minute long is waited out, a day's is told at once, and then for a while without asking", async () => {
  const minute = apiError({ status: 429, code: "rate_limit_exceeded", message: "Slow down", retryAfter: 12 });
  const { ask, waited, sent } = world([[minute], [...says(0, "ok"), ...ends()]]);
  assert.deepEqual((await ask(request())).content, [text("ok")]);
  assert.deepEqual([waited, sent.length], [[12_000], 2]);
  for (const day of [apiError({ status: 429, code: "quota_exceeded", message: "Daily quota is spent" }), apiError({ status: 429, message: "limit: 0, model: gemini-a" }), apiError({ status: 429, message: "GenerateRequestsPerDayPerProject" }), apiError({ status: 429, message: "x", retryAfter: 4000 })]) {
    const spent = world([[day]]);
    await assert.rejects(spent.ask(request()), refusal(529, "overloaded_error", new RegExp(day.message)));
    assert.deepEqual(spent.waited, []);
    await assert.rejects(spent.ask(request()), refusal(529, "overloaded_error", new RegExp(day.message)));
    assert.equal(spent.sent.length, 1, "Claude Code's own retry of it asks Google nothing");
  }
  const always = world(Array.from({ length: 20 }, () => [minute]));
  await assert.rejects(always.ask(request()), refusal(529, "overloaded_error", /Slow down/));
  assert.ok(always.waited.reduce((sum, ms) => sum + ms, 0) <= 75_000);
});

test("one model's limit stands for that model alone", async () => {
  const day = apiError({ status: 429, code: "quota_exceeded", message: "Spent" });
  const { ask, sent } = world([[day], [...says(0, "ok"), ...ends()]]);
  await assert.rejects(ask(request()), refusal(529, "overloaded_error", /Spent/));
  assert.deepEqual((await ask(request({ model: "gemini-b" }))).content, [text("ok")]);
  await assert.rejects(ask(request()), refusal(529, "overloaded_error", /Spent/));
  assert.equal(sent.length, 2);
});

test("a connection that drops is tried again", async () => {
  const { ask, waited } = world([[apiError({ code: "ECONNRESET", message: "socket hang up" })], [...says(0, "ok"), ...ends()]]);
  assert.deepEqual((await ask(request())).content, [text("ok")]);
  assert.deepEqual(waited, [1000]);
});

test("a limit for which Google names no wait to speak of is asked again a few times, ever later", async () => {
  const now = apiError({ status: 429, code: "rate_limit_exceeded", message: "Slow down", retryAfter: 0 });
  const { ask, waited, sent } = world(Array.from({ length: 200 }, () => [now]));
  await assert.rejects(ask(request()), refusal(529, "overloaded_error", /Slow down/));
  assert.deepEqual([waited, sent.length], [[1000, 2000, 4000, 8000, 16_000, 32_000], 7]);
});

test("a passing failure is tried again while nothing was said, and not after", async () => {
  const down = apiError({ status: 503, code: "service_unavailable", message: "Overloaded" });
  const { ask, sent } = world([[down], [{ event_type: "error", error: { code: "malformed_function_call", message: "Bad call" } }], [...says(0, "ok"), ...ends()]]);
  assert.deepEqual((await ask(request())).content, [text("ok")]);
  assert.equal(sent.length, 3);
  const cut = world([[...says(0, "Hal"), down]]);
  await assert.rejects(cut.ask(request()), refusal(529, "overloaded_error", /Overloaded/));
  assert.equal(cut.sent.length, 1);
  await assert.rejects(world(Array.from({ length: 9 }, () => says(0))).ask(request()), refusal(529, "overloaded_error", /broke off/));
});

test("a connection lost after the first words is told as that, and marked as one that may pass; a limit is not", async () => {
  const refused = (error) => world([[...says(0, "Hal"), apiError(error)]]).ask(request()).catch(({ message, isPassing }) => [message, isPassing]);
  assert.deepEqual(await refused({ code: "ECONNRESET", message: "aborted" }), ["the connection to Google dropped", true]);
  assert.deepEqual(await refused({ code: "rate_limit_exceeded", message: "Slow down" }), ["Slow down", false]);
});

test("each failure is refused in the form Claude Code acts on", async () => {
  const failing = (error) => world([[apiError(error)]]).ask(request());
  await assert.rejects(failing({ status: 400, code: "invalid_request", message: "The input token count (1100000) exceeds the maximum number of tokens allowed (1048576)." }), refusal(400, "invalid_request_error", /^prompt is too long: \d+ tokens > \d+ maximum$/));
  await assert.rejects(failing({ status: 400, message: "API key not valid. Please pass a valid API key." }), refusal(529, "overloaded_error", /^API key not valid/));
  await assert.rejects(world([]).ask(request({ model: "gemini-z" })), refusal(404, "not_found_error", /this key has gemini-a, gemini-b$/));
});

test("hanging up ends the request without another try, /model's one-token try spends nothing, and gemini is the default model", async () => {
  const hungUp = new AbortController();
  const { ask, sent } = world([[apiError({ name: "AbortError", message: "aborted" })], []]);
  hungUp.abort();
  await assert.rejects(ask(request(), hungUp.signal));
  assert.equal(sent.length, 1);
  assert.equal((await ask(request({ model: "gemini", max_tokens: 1 }))).model, "gemini-a");
  assert.equal(sent.length, 1);
});

test("the process asks Google's address with the person's key and streams the answer on; a refused key is its reason", async (t) => {
  const asked = [];
  let isRevoked = false;
  const google = createServer(async (req, res) => {
    let body = "";
    for await (const piece of req) body += piece;
    asked.push([req.method, req.url, req.headers["x-goog-api-key"]]);
    if (req.headers["x-goog-api-key"] !== "k" || isRevoked) return res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: 400, message: "API key not valid.", status: "INVALID_ARGUMENT" } }));
    if (req.method === "GET") return res.end(JSON.stringify({ models: ["embedding-1", "gemma-4", "gemini-old", "gemini-voice", "gemini-small", "gemini-robot", "gemini-robot-image", "gemini-nano-banana-3", "gemini-helium"].map((id) => ({ name: `models/${id}`, displayName: id.toUpperCase(), inputTokenLimit: id === "gemini-small" ? 65536 : id.startsWith("gemini-robot") ? 131072 : 1048576, thinking: id !== "gemini-voice", supportedGenerationMethods: [id.startsWith("gem") ? "generateContent" : "embedContent"] })) }));
    if (JSON.parse(body).input.at(-1).content[0].text === "Limit") return res.writeHead(429).end(JSON.stringify([{ error: { code: 429, message: "Spent", details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "9000s" }] } }]));
    if (JSON.parse(body).input.at(-1).content[0].text === "Day") return res.writeHead(429).end(JSON.stringify({ error: { code: 429, message: "You exceeded your current quota.", details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }, { retryDelay: "3s" }] } }));
    if (JSON.parse(body).input.at(-1).content[0].text === "Break" && breaks++ === 0) return res.write(`data: ${JSON.stringify(says(0, "Hal")[0])}\n\n`, () => res.destroy());
    const events = [...says(0, "안녕 [DONE]"), ...ends()].map((event) => `event: ${event.event_type}\ndata: ${JSON.stringify(event)}\n\n`).join("") + "event: done\ndata: [DONE]\n\n";
    const bytes = Buffer.from(events);
    const half = bytes.indexOf(Buffer.from("안")) + 1;
    res.write(bytes.subarray(0, half));
    setTimeout(() => res.end(bytes.subarray(half)), 30);
  });
  await new Promise((resolve) => google.listen(0, "127.0.0.1", resolve));
  t.after(() => google.close());
  let breaks = 0;
  const start = async (key) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL("../../../plugin/hooks/gemini-bridge.mjs", import.meta.url))], { env: { ...process.env, GEMINI_API_KEY: key, GOOGLE_GEMINI_BASE_URL: `http://127.0.0.1:${google.address().port}` }, stdio: ["pipe", "pipe", "inherit"] });
    t.after(() => child.kill());
    const next = async () => JSON.parse(await new Promise((resolve, reject) => {
      child.stdout.once("data", resolve);
      child.once("exit", (code) => reject(new Error(`gemini-bridge.mjs ended with ${code}`)));
    }));
    return { next, ...(await next()) };
  };
  const { reason, isSignIn } = await start("bad");
  assert.deepEqual([reason, isSignIn], ["API key not valid.", true]);
  const { next, port, token, model, models, images } = await start("k");
  assert.deepEqual(images.map(({ id }) => id), ["gemini-nano-banana-3", "gemini-robot-image"], "the ones that draw are told apart");
  assert.deepEqual(model, { id: "gemini-helium", name: "GEMINI-HELIUM", window: 1048576 });
  assert.deepEqual(models.map(({ id }) => id), ["gemini-helium", "gemini-old", "gemini-robot", "gemma-4"], "a model with a small window or no thinking, such as a speech model, or one that draws, cannot run Claude Code's tools");
  const ask = (content, model = "gemini") => fetch(`http://127.0.0.1:${port}/v1/messages`, { method: "POST", headers: { "x-empstack-token": token }, body: JSON.stringify({ model, messages: [{ role: "user", content }] }) });
  assert.deepEqual((await (await ask("Hi")).json()).content, [text("안녕 [DONE]")]);
  assert.deepEqual(asked.at(-1), ["POST", "/v1beta/interactions", "k"]);
  assert.deepEqual((await (await ask("Break")).json()).content, [text("안녕 [DONE]")], "a broken connection is asked again, and does not end the process");
  isRevoked = true;
  const lost = next();
  await ask("Hi");
  assert.deepEqual(await lost, { lost: "API key not valid." }, "a refused key is told once, and told gone when it works again");
  isRevoked = false;
  const found = next();
  await ask("Hi");
  await ask("Hi");
  assert.deepEqual(await found, { lost: null });
  const before = asked.length;
  const day = await ask("Day", "gemini-old");
  assert.deepEqual([day.status, asked.length - before], [529, 1], "a day's limit named only in the details is not waited out");
  const limited = await ask("Limit");
  assert.deepEqual([limited.status, decodeURIComponent(limited.headers.get("x-empstack-reason"))], [529, "Spent"]);
});
