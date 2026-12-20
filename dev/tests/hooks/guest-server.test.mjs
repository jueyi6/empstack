import { test } from "node:test";
import assert from "node:assert/strict";
import { unavailable } from "../../../plugin/hooks/lib/guest-answer.mjs";
import { serve } from "../../../plugin/hooks/lib/guest-server.mjs";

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
  await (await send("Hi")).text();
  assert.equal(asked, 3, "only Claude Code's first retry is answered for it");
});
