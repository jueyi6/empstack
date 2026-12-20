// Google's Gemini API with the person's own key.
import http from "node:http";
import https from "node:https";

// The name Google's own libraries read.
const BASE = process.env.GOOGLE_GEMINI_BASE_URL || "https://generativelanguage.googleapis.com";
const way = BASE.startsWith("http:") ? http : https;
// Through HTTPS_PROXY or HTTP_PROXY, where the person set one; a Node before 22.21 or 24.5 passes over `proxyEnv`. The rest is Node's own default.
const agent = new way.Agent({ keepAlive: true, timeout: 5000, proxyEnv: process.env });

export async function textOf(response) {
  const pieces = [];
  for await (const piece of response) pieces.push(piece);
  return Buffer.concat(pieces).toString("utf8");
}

// Google's error as { status, code, message, retryAfter, quota }, `quota` naming the limits that are used up. The body is the error, or a list that holds it.
function errorOf(response, text) {
  let error = {};
  try {
    const body = JSON.parse(text);
    error = (Array.isArray(body) ? body[0] : body).error ?? {};
  } catch {}
  const message = error.message || `Google answered with status ${response.statusCode}`;
  const told = response.headers["retry-after"] ?? error.details?.find?.(({ retryDelay }) => retryDelay)?.retryDelay ?? /retry in ([\d.]+)\s*s/i.exec(message)?.[1];
  const retryAfter = Number.parseFloat(told);
  const quota = [error.details ?? []].flat().flatMap(({ violations }) => violations ?? []).map(({ quotaId }) => quotaId).join(" ");
  return Object.assign(new Error(message), { ...(quota && { quota }), status: response.statusCode, ...(typeof error.code === "string" && { code: error.code }), ...(retryAfter >= 0 && { retryAfter }) });
}

// Google refuses the key itself, not the request.
export const isKeyRefused = ({ status, message }) => status === 401 || /\bAPI[ _]key\b/i.test(message);

// Gives `ask(path, { body, signal })`. fetch gives up on an answer that stays silent for five minutes; this does not.
export const google = (key) => (path, { body, signal } = {}) => {
  const url = new URL(BASE.replace(/\/+$/, "") + path);
  const headers = { "x-goog-api-key": key, ...(body && { "content-type": "application/json" }) };
  return new Promise((resolve, reject) => {
    const asking = way.request(url, { method: body ? "POST" : "GET", headers, signal, agent }, (response) => {
      if (response.statusCode === 200) resolve(response);
      else textOf(response).then((text) => reject(errorOf(response, text)), reject);
    });
    asking.on("error", reject).end(body);
  });
};
