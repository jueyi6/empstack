import { test } from "node:test";
import assert from "node:assert/strict";
import { unavailable } from "../../../plugin/hooks/lib/guest-answer.mjs";
import { inTime, serve } from "../../../plugin/hooks/lib/guest-server.mjs";

test("a request refused after its answer had begun is refused at once when Claude Code sends it again, with the status and the reason", async (t) => {
  let asked = 0;
  const { port, token, close } = await serve(async () => {
    asked++;
    await new Promise((done) => setTimeout(done, 60));
    throw unavailable("Slow refusal");
  }, { headersMs: 10 });
  t.after(close);
  const send = (content) => fetch(`http://127.0.0.1:${port}/v1/messages`, { method: "POST", headers: { "x-empstack-token": token }, body: JSON.stringify({ model: "gpt-a", stream: true, messages: [{ role: "user", content }] }) });
  const late = await send("Hi");
  assert.deepEqual([late.status, /event: error\n.*Slow refusal/.test(await late.text())], [200, true]);
  await (await send("Another conversation")).text();
  const again = await send("Hi");
  assert.deepEqual([again.status, decodeURIComponent(again.headers.get("x-empstack-reason") ?? ""), asked], [529, "Slow refusal", 2]);
  await again.text();
  assert.equal((await send("Hi")).status, 529);
  assert.equal(asked, 2, "Claude Code sends that refusal's request again too");
  await (await send("Hi")).text();
  assert.equal(asked, 3, "and no more than that is answered for it");
});

test("a refusal sent as a status stands when Claude Code sends the request again at once, and nothing is asked twice", async (t) => {
  let asked = 0;
  const { port, token, close } = await serve(async () => {
    asked++;
    throw unavailable("your limit is reached");
  });
  t.after(close);
  const send = (text, agent = "a1") => fetch(`http://127.0.0.1:${port}/v1/messages`, { method: "POST", headers: { "x-empstack-token": token, "x-empstack-agent": agent }, body: JSON.stringify({ model: "gpt-one", stream: true, messages: [{ role: "user", content: text }] }) });
  const twice = [await send("Hi"), await send("Hi")];
  assert.deepEqual(twice.map(({ status, headers }) => [status, decodeURIComponent(headers.get("x-empstack-reason"))]), [[529, "your limit is reached"], [529, "your limit is reached"]]);
  assert.equal(asked, 1);
  await send("Hi");
  assert.equal(asked, 2, "a later try is asked anew");
  await send("Hi", "a2");
  assert.equal(asked, 3, "another subagent with the same brief is asked for itself");
});

test("an answer that a passing failure cut off is asked for once more when Claude Code sends it again, and refused if that fails too", async (t) => {
  let asked = 0;
  const { port, token, close } = await serve(async (_, emit) => {
    asked++;
    emit("message_start", {});
    throw Object.assign(unavailable("Dropped"), { isPassing: true });
  });
  t.after(close);
  const send = async () => {
    const response = await fetch(`http://127.0.0.1:${port}/v1/messages`, { method: "POST", headers: { "x-empstack-token": token }, body: JSON.stringify({ model: "gemini-a", stream: true, messages: [] }) });
    await response.text();
    return [response.status, asked];
  };
  assert.deepEqual([await send(), await send(), await send()], [[200, 1], [200, 2], [529, 2]]);
});

test("a bridge that a dead network keeps from starting gives up and says so", async () => {
  await assert.rejects(inTime(new Promise(() => undefined), "Google", 20), /Google did not answer in 0\.02 s/);
  assert.equal(await inTime(Promise.resolve(1), "Google", 20), 1);
});

test("a try of a model, which asks the company nothing, does not say that a refused sign-in works again", async (t) => {
  const said = [];
  // The test runner's reports go the same way.
  const write = process.stdout.write.bind(process.stdout);
  t.mock.method(process.stdout, "write", (line, ...rest) => (String(line).includes('"lost"') ? said.push(line) : write(line, ...rest)));
  const { port, token, close } = await serve(async (body) => {
    if (body.max_tokens !== 1) throw Object.assign(unavailable("Sign in again"), { isSignIn: true });
  });
  t.after(close);
  for (const max_tokens of [9, 1]) await (await fetch(`http://127.0.0.1:${port}/v1/messages`, { method: "POST", headers: { "x-empstack-token": token }, body: JSON.stringify({ model: "gpt-a", stream: true, max_tokens, messages: [] }) })).text();
  t.mock.restoreAll();
  assert.deepEqual(said.map((line) => JSON.parse(line)), [{ lost: "Sign in again" }]);
});

test("a reason whose cut falls inside an emoji is still a refusal, and the bridge goes on", async (t) => {
  const { port, token, close } = await serve(async () => {
    throw new Error("a".repeat(299) + "😀 and more");
  });
  t.after(close);
  for (const stream of [true, false]) {
    const got = await fetch(`http://127.0.0.1:${port}/v1/messages`, { method: "POST", headers: { "x-empstack-token": token }, body: JSON.stringify({ model: "gpt-a", stream, messages: [] }), signal: AbortSignal.timeout(5000) });
    assert.deepEqual([got.status, decodeURIComponent(got.headers.get("x-empstack-reason"))], [529, `${"a".repeat(299)}\ufffd`]);
    await got.text();
  }
});

// Any program on the computer can reach the port, and an answer is paid for with the person's own account or key.
test("a caller without the bridge's token, or with another, is refused and nothing is asked of the company", async (t) => {
  let asked = 0;
  const { port, token, close } = await serve(async () => void asked++);
  t.after(close);
  const send = async (headers, method = "POST") => {
    const got = await fetch(`http://127.0.0.1:${port}/v1/messages`, { method, headers, ...(method === "POST" && { body: JSON.stringify({ model: "gpt-a", messages: [] }) }) });
    return [got.status, await got.text()];
  };
  for (const headers of [{}, { "x-empstack-token": "" }, { "x-empstack-token": token.slice(1) }, { "x-empstack-token": "undefined" }, { authorization: `Bearer ${token}` }])
    assert.deepEqual(await send(headers), [403, ""], JSON.stringify(Object.keys(headers)));
  assert.deepEqual(await send({}, "GET"), [403, ""]);
  assert.equal(asked, 0);
  await send({ "x-empstack-token": token });
  assert.equal(asked, 1);
});
