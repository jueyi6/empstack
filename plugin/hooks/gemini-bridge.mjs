// A process of its own, started by guests.ts: serves Claude's Messages API on 127.0.0.1 for Gemini models, from Google's Interactions API with the
// person's own key (GEMINI_API_KEY). The one output line is JSON, { port, token, model, models } or { reason }, `model` being the one
// `gemini` stands for and `models` the ones that can run Claude Code's tools, that one first. Ends with its input.
import { request as http } from "node:http";
import { request as https } from "node:https";
import { setTimeout as wait } from "node:timers/promises";

import { geminiBridge } from "./lib/gemini-bridge.mjs";
import { reasonOf } from "./lib/guest-messages.mjs";
import { newId, say, serve } from "./lib/guest-server.mjs";

// The name Google's own libraries read.
const BASE = process.env.GOOGLE_GEMINI_BASE_URL || "https://generativelanguage.googleapis.com";
// Google names no default. Helium is the strongest model a key without billing may use.
const FIRST = ["gemini-helium", "gemini-flash-latest"];

// A picture, speech or robot model has a smaller window or does not think.
const ROOM = 200_000;

process.stdin.resume().on("end", () => process.exit()).on("error", () => process.exit());

async function textOf(response) {
  const pieces = [];
  for await (const piece of response) pieces.push(piece);
  return Buffer.concat(pieces).toString("utf8");
}

// Google's error as { status, code, message, retryAfter }. The body is the error, or a list that holds it.
function errorOf(response, text) {
  let error = {};
  try {
    const body = JSON.parse(text);
    error = (Array.isArray(body) ? body[0] : body).error ?? {};
  } catch {}
  const message = error.message || `Google answered with status ${response.statusCode}`;
  const told = response.headers["retry-after"] ?? error.details?.find?.(({ retryDelay }) => retryDelay)?.retryDelay ?? /retry in ([\d.]+)\s*s/i.exec(message)?.[1];
  const retryAfter = Number.parseFloat(told);
  return Object.assign(new Error(message), { status: response.statusCode, ...(typeof error.code === "string" && { code: error.code }), ...(retryAfter >= 0 && { retryAfter }) });
}

// fetch gives up on an answer that stays silent for five minutes; this does not.
function ask(path, { body, signal } = {}) {
  const url = new URL(path, BASE);
  const headers = { "x-goog-api-key": process.env.GEMINI_API_KEY, ...(body && { "content-type": "application/json" }) };
  return new Promise((resolve, reject) => {
    const asking = (url.protocol === "http:" ? http : https)(url, { method: body ? "POST" : "GET", headers, signal }, (response) => {
      if (response.statusCode === 200) resolve(response);
      else textOf(response).then((text) => reject(errorOf(response, text)), reject);
    });
    asking.on("error", reject).end(body);
  });
}

async function* send(request, signal) {
  const response = await ask("/v1beta/interactions", { body: JSON.stringify(request), signal });
  let rest = "";
  for await (const piece of response.setEncoding("utf8")) {
    const lines = (rest + piece).split("\n");
    rest = lines.pop();
    for (const line of lines) if (/^data: *\{/.test(line)) yield JSON.parse(line.slice("data:".length));
  }
}

try {
  const { models: all } = JSON.parse(await textOf(await ask("/v1beta/models?pageSize=1000")));
  const models = all.filter(({ name, supportedGenerationMethods: methods }) => name.startsWith("models/gemini-") && methods?.includes("generateContent")).map(({ name, displayName, inputTokenLimit: window, thinking }) => ({ id: name.slice("models/".length), name: displayName, window, thinking }));
  const told = ({ id, name, window }) => ({ id, name, window });
  const first = FIRST.map((name) => models.find(({ id }) => id === name)).find(Boolean) ?? models[0];
  if (!first) throw new Error("this key has no Gemini model");
  const bridge = geminiBridge({ send, models, first, newId, wait });
  say({ ...(await serve(bridge.ask)), model: told(first), models: [first, ...models.filter((model) => model !== first && model.thinking && model.window >= ROOM)].map(told) });
} catch (error) {
  say({ reason: reasonOf(error.message, "Google") }, () => process.exit());
}
