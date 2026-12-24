// Answers Claude Code's requests for a Gemini model from Google's Interactions API. Claude Code sends only what is new of a conversation it has
// going, and Google is sent all of it, so the conversations are held here. One that is not is refused as a lost thread: Claude Code then sends
// all of it again.
import { isKeyRefused } from "./google.mjs";
import { answerIn, answerTry, isObject, lost, noModel, tooLong, unavailable } from "./guest-answer.mjs";
import { listOf, promptTexts, reasonOf, shortName } from "./guest-messages.mjs";
import { requestOf, signatureOf, usageOf } from "./gemini-messages.mjs";

// Conversations held for the next request; the oldest goes first.
const KEPT = 64;
// Limits a minute long are waited out. A free key allows few requests a minute, and an agent makes many.
const LIMIT_MS = 75_000;
const LIMIT_WAITS_MS = [5_000, 10_000, 20_000, 30_000];
const FAILURE_WAITS_MS = [1_000, 4_000, 10_000];
// How long a refusal over a limit stands without asking again.
const STANDS_MS = 20_000;

const PASSING = new Set(["api_error", "service_unavailable", "deadline_exceeded", "gateway_timeout", "malformed_function_call", "malformed_tool_call", "unexpected_tool_call", "broke_off"]);
const LASTING = /per ?day|limit: 0\b/i;
const TOO_LONG = /token count.*exceed|exceed.*(?:context window|number of tokens)|context (?:window|length).*exceed/i;

const isLimit = ({ status, code }) => status === 429 || code === "rate_limit_exceeded" || code === "too_many_requests" || code === "quota_exceeded";
// Node's codes for a connection that failed are in capitals, Google's are not.
const isPassing = ({ status, code }) => PASSING.has(code) || status >= 500 || (status === undefined && !/[a-z]/.test(code ?? ""));

// How long to wait before the same request goes out again, or undefined when that would not help.
function waitFor(error, { failures, waited }) {
  if (isLimit(error)) {
    if (error.code === "quota_exceeded" || LASTING.test(`${error.message} ${error.quota ?? ""}`)) return undefined;
    // Google can name a wait of 0 s and refuse again, so each wait is at least twice the last.
    const ms = error.retryAfter === undefined ? LIMIT_WAITS_MS[failures] : Math.max(Math.ceil(error.retryAfter * 1000), 1000 * 2 ** failures);
    return waited + ms <= LIMIT_MS ? ms : undefined;
  }
  return isPassing(error) ? FAILURE_WAITS_MS[failures] : undefined;
}

// `send(request, signal)` gives Google's events, or throws an error with `status`, `code`, `retryAfter` (seconds) and `quota` as far as Google told them.
export function geminiBridge({ send, models, first, newId, wait }) {
  const held = new Map();
  // Each model has limits of its own.
  const limits = new Map();

  const modelOf = (name) => (name === "gemini" ? first : models.find(({ id }) => id === name));

  // An answer cut off after its first words has had no second try here, so guest-server.mjs may give it one.
  function refusalOf(error, model, hasBegun) {
    if (TOO_LONG.test(error.message)) return tooLong();
    // Node says only "aborted".
    const reason = error.code === "ECONNRESET" ? "the connection to Google dropped" : reasonOf(error.message, "Google");
    const refusal = Object.assign(unavailable(reason), { isPassing: hasBegun && !isLimit(error) && isPassing(error) }, isKeyRefused(error) && { isSignIn: true });
    if (isLimit(error)) limits.set(model, { refusal, until: Date.now() + STANDS_MS });
    return refusal;
  }

  function wholeOf(body) {
    if (body.thread?.type !== "continue") return body;
    const before = held.get(body.thread.previous_message_id);
    if (!before) throw lost();
    return { ...body, system: promptTexts(body.system).length ? body.system : before.system, tools: body.tools ?? before.tools, messages: [...before.messages, ...body.messages] };
  }

  function hold(body, whole, { id, content }) {
    if (!body.thread) return;
    held.delete(body.thread.previous_message_id);
    held.set(id, { ...whole, messages: [...whole.messages, { role: "assistant", content }] });
    if (held.size > KEPT) held.delete(held.keys().next().value);
  }

  // Emits one answer as the events of Claude's stream, and gives it whole.
  async function answer(events, emit, model, full) {
    let signatures = {};
    const takeSignature = () => {
      const signature = signatureOf(signatures);
      signatures = {};
      return signature;
    };
    const answering = answerIn(emit, { id: newId(), model: model.id, signature: takeSignature });
    const steps = new Map();
    const calls = [];
    for await (const { event_type: type, index, step, delta, interaction, error } of events) {
      if (type === "error") throw Object.assign(new Error(error.message), { code: error.code ?? "api_error" });
      if (type === "step.start") {
        steps.set(index, { ...step, json: "" });
        if (step.type === "thought") answering.close();
      } else if (type === "step.delta") {
        const at = steps.get(index);
        if (delta.signature) at.signature = delta.signature;
        if (delta.type === "text") answering.write(delta.text);
        else if (delta.type === "thought_summary" && delta.content?.text) answering.think(delta.content.text);
        else if (delta.type === "arguments_delta") at.json += delta.arguments;
      } else if (type === "step.stop") {
        const { type: kind, signature, id, name, arguments: whole, json } = steps.get(index);
        if (kind === "thought" && signature) {
          // The block stays open, since a call right after it puts its own signature there too.
          answering.think("");
          signatures.thought = signature;
        } else if (kind === "function_call") {
          const isUsable = /^[\w-]+$/.test(id ?? "") && !calls.some((call) => call.id === id);
          // Broken arguments go on as none: the tool then tells the model what is missing.
          calls.push({ id: isUsable ? id : newId(), name: full.get(name) ?? name, json: json ? (isObject(json) ? json : "{}") : JSON.stringify(whole ?? {}), signature });
        }
      } else if (type === "interaction.completed") {
        if (!["completed", "requires_action", "incomplete"].includes(interaction.status)) throw Object.assign(new Error(`the interaction ended as ${interaction.status}`), { code: interaction.status });
        const signed = calls.filter(({ signature }) => signature);
        if (signed.length) {
          answering.think("");
          signatures.calls = Object.fromEntries(signed.map(({ id, signature }) => [id, signature]));
        }
        return answering.end(calls.length ? "tool_use" : interaction.status === "incomplete" ? "max_tokens" : "end_turn", usageOf(interaction.usage), calls);
      }
    }
    throw Object.assign(new Error("the answer broke off"), { code: "broke_off" });
  }

  return {
    // `emit` gets the events of the answer; a refusal is thrown. `signal` aborts when Claude Code hangs up.
    async ask(body, emit, signal) {
      const model = modelOf(body.model);
      if (!model) throw noModel(body.model, `this key has ${models.map(({ id }) => id).join(", ")}`);
      if (body.max_tokens === 1) return answerTry(emit, { id: newId(), model: model.id });
      const whole = wholeOf(body);
      const limit = limits.get(model);
      if (limit && Date.now() < limit.until) throw limit.refusal;
      const request = requestOf(whole, model);
      const full = new Map(listOf(whole.tools).map(({ name }) => [shortName(name), name]));
      let hasBegun = false;
      const told = (type, data) => {
        hasBegun = true;
        emit(type, data);
      };
      for (let failures = 0, waited = 0; ; failures++) {
        try {
          hold(body, whole, await answer(send(request, signal), told, model, full));
          return;
        } catch (error) {
          const ms = hasBegun || signal?.aborted ? undefined : waitFor(error, { failures, waited });
          if (ms === undefined) throw refusalOf(error, model, hasBegun);
          waited += ms;
          await wait(ms);
          if (signal?.aborted) throw refusalOf(error, model, hasBegun);
        }
      }
    },
  };
}
