// A process of its own, started by gpt.ts: serves Claude's Messages API on 127.0.0.1 for GPT models, from `codex app-server`, which holds the
// person's ChatGPT sign-in. Argument: the Codex program. The first output line is JSON, { port, token, model } or { reason }, `model` being the account's default. A
// later line, { limits }, comes whenever Codex tells how much of the person's plan is used. Ends with its input.
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

import { Refusal, collector, gptBridge } from "./lib/gpt-bridge.mjs";
import { reasonOf } from "./lib/gpt-messages.mjs";

// Claude Code gives up on a stream that stays silent.
const PING_MS = 15_000;
// A refusal can only be an HTTP status while nothing is sent, and a model may think this long before its first word.
const HEADERS_MS = 20_000;

// Codex cuts a tool's output at some 50 KB and compacts a thread by itself near the model's window; Claude Code does both its own way.
const SETTINGS = ["tool_output_token_limit=1000000", "model_context_window=1000000000", "model_auto_compact_token_limit=900000000"];

const [program] = process.argv.slice(2);
const say = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
const codex = spawn(program, ["app-server", ...SETTINGS.flatMap((setting) => ["-c", setting])], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });

const leave = () => {
  codex.kill();
  process.exit();
};
process.stdin.resume().on("end", leave).on("error", leave);

let lastId = 0;
const waiting = new Map();
const send = (message) => codex.stdin.write(`${JSON.stringify(message)}\n`);
const rpc = {
  call: (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++lastId;
      waiting.set(id, { resolve, reject });
      send({ id, method, params });
    }),
  reply: (id, result) => send({ id, result }),
};

let bridge;
let isGone = false;
function gone(reason) {
  if (isGone) return;
  isGone = true;
  for (const { reject } of waiting.values()) reject(new Error(reason));
  bridge?.stopped(reason);
  // gpt.ts starts a new bridge at the next request; the open ones get their refusal first.
  setTimeout(leave, 1000);
}
codex.on("error", (error) => gone(`Codex did not start: ${error.message}`));
codex.on("exit", (code) => gone(`the Codex app-server ended (exit code ${code})`));
codex.stdin.on("error", () => undefined);

let rest = "";
codex.stdout.setEncoding("utf8").on("data", (piece) => {
  const lines = (rest + piece).split("\n");
  rest = lines.pop();
  for (const line of lines) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (message.method !== undefined) {
      const { primary, secondary } = (message.method === "account/rateLimits/updated" && message.params.rateLimits) || {};
      if (primary) say({ limits: [primary, secondary].filter(Boolean) });
      bridge?.heard(message);
      continue;
    }
    const call = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) call?.reject(new Error(message.error.message));
    else call?.resolve(message.result);
  }
});

// The context window Codex itself gives each model. The app-server does not tell it.
const windows = new Promise((resolve) => {
  execFile(program, ["debug", "models"], { maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: 20_000 }, (_, text) => {
    try {
      resolve(new Map(JSON.parse(text).models.map((model) => [model.slug, model.context_window])));
    } catch {
      resolve(new Map());
    }
  });
});

const token = randomBytes(24).toString("hex");

async function bodyOf(request) {
  const pieces = [];
  for await (const piece of request) pieces.push(piece);
  return JSON.parse(Buffer.concat(pieces).toString("utf8"));
}

const errorOf = ({ type, message, details }) => ({ type: "error", error: { type, message, ...(details && { details }) } });

// `x-empstack-reason` is for gpt.ts, which cannot read a body that streams.
function refuse(response, error) {
  const refusal = error instanceof Refusal ? error : new Refusal(529, "overloaded_error", reasonOf(error.message));
  if (response.headersSent) return response.end(`event: error\ndata: ${JSON.stringify(errorOf(refusal))}\n\n`);
  response.writeHead(refusal.status, { "content-type": "application/json", "x-should-retry": "false", "x-empstack-reason": encodeURIComponent(refusal.message) });
  response.end(JSON.stringify(errorOf(refusal)));
}

async function stream(response, body, signal) {
  const open = () => {
    if (!response.headersSent) response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  };
  const emit = (type, data) => {
    open();
    response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  };
  const timers = [setTimeout(open, HEADERS_MS), setInterval(() => response.headersSent && emit("ping", {}), PING_MS)];
  try {
    await bridge.ask(body, emit, signal);
    response.end();
  } finally {
    timers.forEach(clearInterval);
  }
}

const server = createServer(async (request, response) => {
  if (request.headers["x-empstack-token"] !== token) return response.writeHead(403).end();
  const hungUp = new AbortController();
  response.on("close", () => response.writableFinished || hungUp.abort());
  try {
    const body = await bodyOf(request);
    if (body.stream) return await stream(response, body, hungUp.signal);
    const whole = collector();
    await bridge.ask(body, whole.emit, hungUp.signal);
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(whole.message()));
  } catch (error) {
    refuse(response, error);
  }
});

try {
  await rpc.call("initialize", { clientInfo: { name: "empstack", title: "empstack", version: "1" }, capabilities: { experimentalApi: true } });
  send({ method: "initialized" });
  const { account, requiresOpenaiAuth: needsLogin } = await rpc.call("account/read", {});
  if (!account && needsLogin) throw new Error("the Codex CLI is not signed in");
  const { data: models } = await rpc.call("model/list", { includeHidden: true });
  bridge = gptBridge({ rpc, models, newId: () => `msg_gpt_${randomBytes(12).toString("hex")}` });
  const first = models.find((model) => model.isDefault) ?? models[0];
  const window = (await windows).get(first.model);
  server.listen(0, "127.0.0.1", () => say({ port: server.address().port, token, model: { id: first.model, name: first.displayName, ...(window && { window }) } }));
} catch (error) {
  say({ reason: reasonOf(error.message) });
  leave();
}
