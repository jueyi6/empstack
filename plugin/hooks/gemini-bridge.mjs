// A process of its own, started by guests.ts: serves Claude's Messages API on 127.0.0.1 for Gemini models, from Google's Interactions API with the
// person's own key: the one empstack keeps (lib/kept-key.mjs), else GEMINI_API_KEY. Argument: empstack's data folder. The first output line is JSON,
// { port, token, model, models, images } or { reason }, `model` being the one `gemini` stands for and `models` the ones that can run Claude Code's tools, that one
// first, and `images` the ones that draw, the best first. A later line is { lost } (guest-server.mjs). Ends with its input.
import { setTimeout as wait } from "node:timers/promises";

import { geminiBridge } from "./lib/gemini-bridge.mjs";
import { google, isKeyRefused, textOf } from "./lib/google.mjs";
import { reasonOf } from "./lib/guest-messages.mjs";
import { inTime, newId, say, serve } from "./lib/guest-server.mjs";
import { keptKey } from "./lib/kept-key.mjs";

// Google names no default. Helium is the strongest model a key without billing may use.
const FIRST = ["gemini-helium", "gemini-flash-latest"];

// Claude Code's prompt and tools need room. A speech model has less or does not think.
const ROOM = 128_000;
// These draw, film or click: Google gives them no tools of ours.
const DRAWS = /image|nano-banana/;
const FIRST_TO_DRAW = "gemini-nano-banana-3";
const TOOLLESS = /image|nano-banana|omni|computer-use/;

process.stdin.resume().on("end", () => process.exit()).on("error", () => process.exit());

try {
  const key = (await keptKey(process.argv[2])) ?? process.env.GEMINI_API_KEY;
  if (!key) throw new Error("the kept Gemini API key cannot be opened");
  const ask = google(key);
  const { models: all } = JSON.parse(await inTime(ask("/v1beta/models?pageSize=1000").then(textOf), "Google"));
  const models = all.filter(({ name, supportedGenerationMethods: methods }) => /^models\/gem(?:ini|ma)-/.test(name) && methods?.includes("generateContent")).map(({ name, displayName, inputTokenLimit: window, thinking }) => ({ id: name.slice("models/".length), name: displayName, window, thinking }));
  const told = ({ id, name, window }) => ({ id, name, window });
  const first = FIRST.map((name) => models.find(({ id }) => id === name)).find(Boolean) ?? models[0];
  if (!first) throw new Error("this key has no Gemini model");
  async function* send(request, signal) {
    const response = await ask("/v1beta/interactions", { body: JSON.stringify(request), signal });
    let rest = "";
    for await (const piece of response.setEncoding("utf8")) {
      const lines = (rest + piece).split("\n");
      rest = lines.pop();
      for (const line of lines) if (/^data: *\{/.test(line)) yield JSON.parse(line.slice("data:".length));
    }
  }
  const bridge = geminiBridge({ send, models, first, newId, wait });
  say({ ...(await serve(bridge.ask)), model: told(first), models: [first, ...models.filter((model) => model !== first && model.thinking && model.window >= ROOM && !TOOLLESS.test(model.id)).sort((a, b) => a.id.startsWith("gemma-") - b.id.startsWith("gemma-"))].map(told), images: models.filter(({ id }) => DRAWS.test(id)).sort((a, b) => (b.id === FIRST_TO_DRAW) - (a.id === FIRST_TO_DRAW)).map(told) });
} catch (error) {
  say({ reason: reasonOf(error.message, "Google"), ...(isKeyRefused(error) && { isSignIn: true }) }, () => process.exit());
}
