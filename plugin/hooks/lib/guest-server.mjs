// The HTTP side of a guest model's bridge: Claude's Messages API on 127.0.0.1, behind a token only guests.ts is told.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

import { Refusal, collector, unavailable } from "./guest-answer.mjs";
import { reasonOf } from "./guest-messages.mjs";

// Claude Code gives up on a stream that stays silent.
const PING_MS = 15_000;
// A refusal can only be an HTTP status while nothing is sent, and a model may think this long before its first word.
const HEADERS_MS = 20_000;
// How long Claude Code's retry of a request that was refused later than that is waited for.
const LATE_MS = 60_000;
// A 529 it sends again at once, whatever `x-should-retry` says (0.4 s later on 2.1.358). A person who tries again is slower.
const AGAIN_MS = 5_000;

// A bridge starts in a second or a few; a network that swallows its first request would leave every request of the session waiting.
const START_MS = 45_000;
export function inTime(work, whose, ms = START_MS) {
  let timer;
  const end = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`${whose} did not answer in ${ms / 1000} s`)), ms)));
  return Promise.race([work, end]).finally(() => clearTimeout(timer));
}

export const say = (line, done) => process.stdout.write(`${JSON.stringify(line)}\n`, done);
export const newId = () => `msg_guest_${randomBytes(12).toString("hex")}`;

async function bodyOf(request) {
  const pieces = [];
  for await (const piece of request) pieces.push(piece);
  return JSON.parse(Buffer.concat(pieces).toString("utf8"));
}

const errorOf = ({ type, message, details }) => ({ type: "error", error: { type, message, ...(details && { details }) } });

// `x-empstack-reason` has Claude answer instead (guest-turns.mjs), which cannot read a body that streams.
function refuse(response, error) {
  const refusal = error instanceof Refusal ? error : unavailable(reasonOf(error.message));
  if (response.headersSent) return response.end(`event: error\ndata: ${JSON.stringify(errorOf(refusal))}\n\n`);
  response.writeHead(refusal.status, { "content-type": "application/json", "x-should-retry": "false", ...(refusal.isFinal && { "x-empstack-reason": encodeURIComponent(refusal.message) }) });
  response.end(JSON.stringify(errorOf(refusal)));
}

// `ask(body, emit, signal)` answers one request. Gives where it listens. Says { lost: reason } when the company stops taking the person's sign-in or key,
// and { lost: null } once it answers again.
export function serve(answer, { headersMs = HEADERS_MS } = {}) {
  let isLost = false;
  const tell = (reason) => {
    if (isLost === (reason !== null)) return;
    isLost = reason !== null;
    say({ lost: reason });
  };
  const ask = async (...request) => {
    try {
      await answer(...request);
      // A try of the model (guest-answer.mjs) asks the company nothing.
      if (request[0].max_tokens !== 1) tell(null);
    } catch (error) {
      if (error.isSignIn) tell(error.message);
      throw error;
    }
  };
  const token = randomBytes(24).toString("hex");

  async function stream(response, body, signal) {
    const open = () => {
      if (!response.headersSent) response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    };
    const emit = (type, data) => {
      open();
      response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    };
    const timers = [setTimeout(open, headersMs), setInterval(() => response.headersSent && emit("ping", {}), PING_MS)];
    try {
      await ask(body, emit, signal);
      response.end();
    } finally {
      timers.forEach(clearInterval);
    }
  }

  // Claude Code sends a request that failed after its headers again, up to ten times, and never learns that Claude should take over. The first time
  // it comes back it is refused with the status and reason that could not be sent before. An error marked `isPassing` gets one more try first.
  // One refused by its status comes back once, and is refused the same way.
  const late = new Map();
  const sameAs = ({ model, thread, messages }, { headers }) => JSON.stringify([headers["x-empstack-agent"], model, thread, messages]);

  const server = createServer(async (request, response) => {
    if (request.headers["x-empstack-token"] !== token) return response.writeHead(403).end();
    const hungUp = new AbortController();
    response.on("close", () => response.writableFinished || hungUp.abort());
    let body;
    let before;
    try {
      body = await bodyOf(request);
      before = late.get(sameAs(body, request));
      late.delete(sameAs(body, request));
      if (before && !before.isFree) throw before.error;
      if (body.stream) return await stream(response, body, hungUp.signal);
      const whole = collector();
      await ask(body, whole.emit, hungUp.signal);
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(whole.message()));
    } catch (error) {
      const isLate = response.headersSent;
      if ((isLate || (error.isFinal && !before?.isLast)) && !hungUp.signal.aborted) {
        const key = sameAs(body, request);
        const failure = { error, isLast: !isLate, isFree: isLate && error.isPassing === true && !before };
        late.set(key, failure);
        // It holds the whole conversation.
        setTimeout(() => late.get(key) === failure && late.delete(key), isLate ? LATE_MS : AGAIN_MS).unref();
      }
      refuse(response, error);
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ port: server.address().port, token, close: () => (server.close(), server.closeAllConnections()) })));
}
