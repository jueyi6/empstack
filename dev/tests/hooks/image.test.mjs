import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { blocked } from "../../../plugin/hooks/lib/blocked.mjs";
import { byCodex, named } from "../../../plugin/hooks/lib/draw.mjs";

const PICTURE = Buffer.from("a picture").toString("base64");

test("the process draws with Google's image model, sends the pictures to change, and never writes over a file", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "empstack-image-test-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const asked = [];
  const google = createServer(async (req, res) => {
    let body = "";
    for await (const piece of req) body += piece;
    asked.push([req.url, req.headers["x-goog-api-key"], JSON.parse(body)]);
    if (asked.at(-1)[2].model === "gemini-paid") return res.writeHead(429).end(JSON.stringify({ error: { message: "limit: 0 requests per day on Free Tier" } }));
    res.end(JSON.stringify({ steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "text", text: "Here." }, { type: "image", mime_type: "image/jpeg", data: PICTURE }] }] }));
  });
  await new Promise((resolve) => google.listen(0, "127.0.0.1", resolve));
  t.after(() => google.close());
  const draw = (request) =>
    new Promise((resolve) => {
      const env = { ...process.env, GEMINI_API_KEY: "k", GOOGLE_GEMINI_BASE_URL: `http://127.0.0.1:${google.address().port}` };
      const child = spawn(process.execPath, [fileURLToPath(new URL("../../../plugin/hooks/image.mjs", import.meta.url))], { env, stdio: ["pipe", "pipe", "inherit"] });
      let out = "";
      child.stdout.on("data", (piece) => (out += piece)).on("end", () => resolve(JSON.parse(out)));
      child.stdin.end(JSON.stringify({ company: "gemini", model: "gemini-draws", prompt: "A cat", images: [], folder, file: join(folder, "art", "cat.png"), ...request }));
    });
  const old = join(folder, "old.png");
  writeFileSync(old, "old");
  assert.deepEqual(await draw({ images: [old] }), { file: join(folder, "art", "cat.jpg") }, "the ending is that of the type that came");
  assert.equal(readFileSync(join(folder, "art", "cat.jpg"), "utf8"), "a picture");
  assert.deepEqual(asked[0], ["/v1beta/interactions", "k", { model: "gemini-draws", store: false, input: [{ type: "user_input", content: [{ type: "text", text: "A cat" }, { type: "image", mime_type: "image/png", data: Buffer.from("old").toString("base64") }] }] }]);
  assert.deepEqual(await draw({}), { file: join(folder, "art", "cat-2.jpg") });
  assert.match((await draw({ model: "gemini-paid" })).reason, /limit: 0/);
});

// As codex-cli 0.179.0 does, a thread with isolated tools has no image tool.
const codex = (events, calls = []) => (heard) => ({
  initialize: async () => undefined,
  call: async (method, params) => {
    if (method === "config/read") return { config: { mcp_servers: { files: { command: "files" }, "my.site": { url: "https://site" } } } };
    calls.push([method, params]);
    if (method === "turn/start") for (const [name, value] of events) if (!(calls[0][1].isolatedDynamicTools && value.item?.type === "imageGeneration")) heard({ method: name, params: value });
    return { thread: { id: "t" } };
  },
  kill: () => calls.push(["kill"]),
});
const done = ["turn/completed", { turn: { status: "completed" } }];
const item = (value) => ["item/completed", { item: value }];

test("Codex's picture is taken from its answer or the file it saved, and its process ends", async () => {
  const calls = [];
  const request = { prompt: "A cat", images: ["/old.png"], cwd: "/empty", read: async (path) => `file ${path}` };
  assert.deepEqual(await byCodex(codex([item({ type: "imageGeneration", failure: null, result: PICTURE }), done], calls), request), { mime: "image/png", data: PICTURE });
  assert.deepEqual(calls[1][1].input.slice(1), [{ type: "localImage", path: "/old.png" }]);
  assert.deepEqual(calls[0][1].config, { mcp_servers: { files: { enabled: false }, "my.site": { enabled: false } } }, "the person's own MCP servers stay out of the drawing");
  assert.deepEqual([calls[0][1].sandbox, calls[0][1].cwd, calls.at(-1)], ["read-only", "/empty", ["kill"]]);
  assert.equal((await byCodex(codex([item({ type: "imageGeneration", failure: null, savedPath: "/s.png" }), done]), request)).data, "file /s.png");
  await assert.rejects(byCodex(codex([item({ type: "agentMessage", text: "No image tool here." }), done]), request), /No image tool here/);
  await assert.rejects(byCodex(codex([item({ type: "imageGeneration", failure: { type: "usageLimitExceeded" } }), done]), request), /limit for pictures/);
});

test("a picture that takes longer than its limit is given up, and says so", async (t) => {
  const google = createServer(() => undefined);
  await new Promise((resolve) => google.listen(0, "127.0.0.1", resolve));
  t.after(() => (google.closeAllConnections(), google.close()));
  const env = { ...process.env, GEMINI_API_KEY: "k", GOOGLE_GEMINI_BASE_URL: `http://127.0.0.1:${google.address().port}` };
  const child = spawn(process.execPath, [fileURLToPath(new URL("../../../plugin/hooks/image.mjs", import.meta.url))], { env, stdio: ["pipe", "pipe", "inherit"] });
  t.after(() => child.kill());
  child.stdin.end(JSON.stringify({ company: "gemini", model: "gemini-draws", prompt: "A cat", images: [], folder: tmpdir(), file: join(tmpdir(), "never.png"), limitMs: 600 }));
  const out = await Promise.race([new Promise((resolve) => child.stdout.once("data", (piece) => resolve(String(piece)))), new Promise((resolve) => setTimeout(resolve, 15_000, "still drawing"))]);
  assert.equal(out, '{"reason":"no picture came in 0.01 minutes"}');
});

test("whatever stopped a picture, the answer says what to do next, and gives the prompt for the web unless the prompt or a file was the trouble", () => {
  const nextOf = (reason, company = "gemini") => blocked([{ company, id: "m", reason }], "A cat");
  const cases = [
    ["Rate limit exceeded for model m (limit: 0 requests per day on Free Tier).", /billing/, true],
    ["Rate limit exceeded for model m (limit: 100 requests per day). Please retry in 59s", /wait/i, true],
    ["API key not valid.", /Connect/, true],
    ["The prompt was blocked by safety filters", /reword/i, false],
    ["ENOENT: no such file or directory, open '/old.png'", /path/, false],
    ["connect ETIMEDOUT 1.2.3.4:443", /try again/i, true],
  ];
  for (const [reason, next, isPasted] of cases) {
    const told = nextOf(reason);
    assert.match(told, next, reason);
    assert.ok(told.includes(reason), "the reason itself stays");
    assert.equal(told.includes("A cat"), isPasted, reason);
  }
  assert.match(nextOf("Codex drew no picture: no such tool", "gpt"), /plan/);
  assert.match(nextOf("the ChatGPT plan's limit for pictures is used up", "gpt"), /wait/i);
  const both = blocked([{ company: "gpt", id: "gpt", reason: "Codex is not signed in" }, { company: "gemini", id: "m", reason: "limit: 0" }], "A cat");
  assert.ok(/Connect[^]*billing/.test(both) && both.split("A cat").length === 2, "one way on for each, the prompt once");
});

test("a file name without a picture's ending gets one", () => {
  assert.deepEqual([named("/a/cat", "image/png"), named("/a/v1.2", "image/webp"), named("/a/cat.JPG", "image/jpeg")], ["/a/cat.png", "/a/v1.2.webp", "/a/cat.JPG"]);
});
