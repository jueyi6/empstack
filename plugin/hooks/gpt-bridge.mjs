// A process of its own, started by guests.ts: serves Claude's Messages API on 127.0.0.1 for GPT models, from `codex app-server`, which holds the
// person's ChatGPT sign-in. Argument: the Codex program. The first output line is JSON, { port, token, model, models } or { reason }, `model` being the account's
// default and `models` the ones Codex offers, that one first. Later lines: { limits } whenever Codex tells how much of the person's plan is used, and { lost } (guest-server.mjs).
// Ends with its input.
import { execFile } from "node:child_process";

import { appServer } from "./lib/app-server.mjs";
import { gptBridge } from "./lib/gpt-bridge.mjs";
import { reasonOf } from "./lib/guest-messages.mjs";
import { inTime, newId, say, serve } from "./lib/guest-server.mjs";
import { guestOf } from "./lib/switchboard.mjs";

// Codex cuts a tool's output at some 50 KB and compacts a thread by itself near the model's window; Claude Code does both its own way.
const SETTINGS = ["tool_output_token_limit=1000000", "model_context_window=1000000000", "model_auto_compact_token_limit=900000000"];

const [program] = process.argv.slice(2);
let bridge;
const codex = appServer(program, SETTINGS.flatMap((setting) => ["-c", setting]), {
  heard(message) {
    const { primary, secondary } = (message.method === "account/rateLimits/updated" && message.params.rateLimits) || {};
    if (primary) say({ limits: [primary, secondary].filter(Boolean) });
    bridge?.heard(message);
  },
  gone(reason) {
    bridge?.stopped(reason);
    // guests.ts starts a new bridge at the next request; the open ones get their refusal first.
    setTimeout(leave, 1000);
  },
});

const leave = () => {
  codex.kill();
  process.exit();
};
process.stdin.resume().on("end", leave).on("error", leave);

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

async function start() {
  await codex.initialize();
  const { account, requiresOpenaiAuth: needsLogin } = await codex.call("account/read", {});
  if (!account && needsLogin) throw Object.assign(new Error("Codex is not signed in"), { isSignIn: true });
  const { data } = await codex.call("model/list", { includeHidden: true });
  // A request finds its way here by the model's name.
  const models = data.filter(({ model }) => guestOf(model) === "gpt");
  if (!models.length) throw new Error("this ChatGPT account has no GPT model");
  bridge = gptBridge({ rpc: codex, models, newId });
  const [sizes] = await Promise.all([windows, bridge.ready()]);
  // OpenAI's free plan has no pictures in Codex.
  const { imageGeneration } = await codex.call("modelProvider/capabilities/read", {}).catch(() => ({}));
  const images = imageGeneration && account?.planType !== "free" ? [{ id: "gpt", name: "GPT" }] : [];
  return { images, models, first: models.find((model) => model.isDefault) ?? models[0], sizes };
}

try {
  const { images, models, first, sizes } = await inTime(start(), "Codex");
  const told = ({ model, displayName: name }) => ({ id: model, name, ...(sizes.has(model) && { window: sizes.get(model) }) });
  say({ ...(await serve(bridge.ask)), model: told(first), models: [first, ...models.filter((model) => model !== first && !model.hidden)].map(told), images });
} catch (error) {
  say({ reason: reasonOf(error.message), ...(error.isSignIn && { isSignIn: true }) }, leave);
}
