// A process of its own, started by guests.ts: serves Claude's Messages API on 127.0.0.1 for GPT models, from `codex app-server`, which holds the
// person's ChatGPT sign-in. Argument: the Codex program. The first output line is JSON, { port, token, model, models } or { reason }, `model` being the account's
// default and `models` the ones Codex offers, that one first. A later line, { limits }, comes whenever Codex tells how much of the person's plan is used. Ends with its input.
import { execFile, spawn } from "node:child_process";
import { gptBridge } from "./lib/gpt-bridge.mjs";
import { reasonOf } from "./lib/guest-messages.mjs";
import { newId, say, serve } from "./lib/guest-server.mjs";

// Codex cuts a tool's output at some 50 KB and compacts a thread by itself near the model's window; Claude Code does both its own way.
const SETTINGS = ["tool_output_token_limit=1000000", "model_context_window=1000000000", "model_auto_compact_token_limit=900000000"];

const [program] = process.argv.slice(2);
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
  // guests.ts starts a new bridge at the next request; the open ones get their refusal first.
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

try {
  await rpc.call("initialize", { clientInfo: { name: "empstack", title: "empstack", version: "1" }, capabilities: { experimentalApi: true } });
  send({ method: "initialized" });
  const { account, requiresOpenaiAuth: needsLogin } = await rpc.call("account/read", {});
  if (!account && needsLogin) throw new Error("the Codex CLI is not signed in");
  const { data: models } = await rpc.call("model/list", { includeHidden: true });
  bridge = gptBridge({ rpc, models, newId });
  const first = models.find((model) => model.isDefault) ?? models[0];
  const sizes = await windows;
  const told = ({ model, displayName: name }) => ({ id: model, name, ...(sizes.has(model) && { window: sizes.get(model) }) });
  say({ ...(await serve(bridge.ask)), model: told(first), models: [first, ...models.filter((model) => model !== first && !model.hidden)].map(told) });
} catch (error) {
  say({ reason: reasonOf(error.message) }, leave);
}
