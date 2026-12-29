// Where a request for a guest model (another company's) goes, and who answers a step when it cannot: a Claude model, in the same step, opening with the reason.
import { MARK, countOf, withoutGuestThinking } from "./guest-messages.mjs";
import { guestOf } from "./switchboard.mjs";

// Answers when no Claude model is known for the conversation.
const STAND_IN = "sonnet";
export const MAIN = "main";

// Parsing a whole conversation takes time, and most requests are Claude's and hold nothing of a guest's. Inside a string the quotes are escaped.
const MAY_CONCERN = new RegExp(`"model":"(?:gpt|gemini|gemma)|"signature":"${MARK}`, "i");

const isAnthropic = (url) => /^https:\/\/(?:[\w-]+\.)*anthropic\.com[:/]/.test(url);

const messageOf = (error) => (error instanceof Error ? error.message : String(error));

// Claude Code asks how many tokens a tool, a memory file or the conversation is, for /context and the sidebar's parts.
export const isCount = (url, init) => init?.method === "POST" && typeof init.body === "string" && /\/v1\/messages\/count_tokens(?:[?#]|$)/.test(url);

export function guestTurns() {
  // The Claude model each conversation falls back on, by agent id: the one its call named, or the one the main conversation last ran on.
  const claudeOf = new Map();
  // The conversations where Claude took over: for which turn, and the note its next words open with.
  const fell = new Map();
  // Why a guest model's request was refused in each conversation's present step, which a step that ended with nothing reads.
  const refusals = new Map();

  function refused(id, reason) {
    refusals.set(id, reason);
    const error = { type: "error", error: { type: "overloaded_error", message: reason } };
    return { value: { status: 529, ok: false, headers: { "content-type": "application/json", "x-should-retry": "false" }, text: JSON.stringify(error) } };
  }

  async function* byClaude(e, next, id) {
    const taken = fell.get(id);
    const stream = next({ ...e, model: claudeOf.get(id) ?? STAND_IN });
    let said = "";
    for (;;) {
      const piece = await stream.next();
      if (piece.done) return said ? { ...piece.value, answer: said + piece.value.answer } : piece.value;
      if (piece.value.kind === "text" && taken.note) {
        said = taken.note;
        taken.note = "";
        yield { ...piece.value, text: said + piece.value.text };
      } else yield piece.value;
    }
  }

  return {
    fallsBackOn(agentId, model) {
      if (model !== undefined && !guestOf(model)) claudeOf.set(agentId, model);
    },

    // An engine request: one for a guest model goes to its company's bridge, or is answered here when it only counts tokens; any other on to `toClaude`. `named` gives the model the person chose for a company's name alone. Claude Code's sign-in stays with requests to Anthropic.
    // A gateway the person set (ANTHROPIC_BASE_URL) may serve such names itself, so there a company that is not connected here gets nothing.
    async route(e, { bridge, next, toClaude, named = () => undefined, isConnected = async () => true }) {
      const text = e.init.body;
      if (!MAY_CONCERN.test(text)) return toClaude(e);
      const body = JSON.parse(text);
      const company = guestOf(body.model);
      if (!company || !(isAnthropic(e.url) || (await isConnected(company, body.model.toLowerCase())))) {
        const cleaned = withoutGuestThinking(body);
        return toClaude(cleaned ? { ...e, init: { ...e.init, body: JSON.stringify(cleaned) } } : e);
      }
      if (isCount(e.url, e.init)) return { value: { status: 200, ok: true, headers: { "content-type": "application/json" }, text: JSON.stringify({ input_tokens: countOf(body) }) } };
      const id = e.init.headers["x-claude-code-agent-id"] ?? MAIN;
      const found = await bridge(company, { model: body.model.toLowerCase(), id });
      if (found.reason !== undefined) return refused(id, found.reason);
      const headers = { "content-type": "application/json", "x-empstack-token": found.token, "x-empstack-agent": id };
      const asked = body.model.toLowerCase();
      const model = (asked === company && named(company)) || asked;
      const init = { ...e.init, headers, compress: undefined, ...((model !== body.model || found.adds) && { body: JSON.stringify({ ...body, model, ...found.adds }) }) };
      let got;
      try {
        got = await next({ ...e, url: `http://127.0.0.1:${found.port}/v1/messages`, init });
      } catch (error) {
        return refused(id, messageOf(error));
      }
      const reason = got.value?.headers["x-empstack-reason"];
      if (reason) refusals.set(id, decodeURIComponent(reason));
      return got;
    },

    async *step(e, next, { canFall, onFall, onMain = () => undefined }) {
      const id = e.agentId ?? MAIN;
      if (id === MAIN) await onMain(e.model);
      if (!guestOf(e.model)) {
        if (id === MAIN) claudeOf.set(MAIN, e.model);
        return yield* next(e);
      }
      if (!canFall) return yield* next(e);
      if (fell.get(id)?.turnId === e.turnId) return yield* byClaude(e, next, id);
      refusals.delete(id);
      const stream = next(e);
      // The engine's own pieces around the words: a failed request's are its error, which must not show once Claude answers.
      const held = [];
      for (;;) {
        const piece = await stream.next();
        if (piece.done) {
          const hasFailed = piece.value.stopReason === null && refusals.has(id) && !next.signal.aborted;
          if (hasFailed) break;
          yield* held;
          return piece.value;
        }
        if (piece.value.kind === "engine") held.push(piece.value);
        else {
          yield* held.splice(0);
          yield piece.value;
        }
      }
      const reason = refusals.get(id).replace(/\.$/, "");
      fell.set(id, { turnId: e.turnId, note: `[empstack] ${e.model} could not answer: ${reason}. Claude (${claudeOf.get(id) ?? STAND_IN}) answers instead.\n\n` });
      onFall(reason);
      return yield* byClaude(e, next, id);
    },
  };
}
