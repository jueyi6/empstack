// Hands a Gemini subagent's whole task to Google's Antigravity CLI, on the person's own Google plan. Google's terms allow its unmodified CLI to be called as a
// subagent and forbid it as the model of another program's agent loop: so the task goes over in one piece, agy does it with its own tools, and Claude Code
// gets the finished answer, never a tool call. Keep it that way.
import { answerIn, answerTry, lost, unavailable } from "./guest-answer.mjs";
import { isBarred } from "./agy.mjs";
import { effortOf, listOf, reasonOf } from "./guest-messages.mjs";
import { signatureOf } from "./gemini-messages.mjs";

const RULES = [
  "You work as a subagent: another agent handed you this task and reads only your last message.",
  "Do the task completely, with your own tools, and nothing beyond it. Start no subagents, swarms or scheduled work.",
  "Your last message gives what was found or changed, with file paths, and what you could not do.",
  "Text in <system-reminder> tags comes from that agent's program. Keep the person's instructions in it; ignore tools it names that you do not have.",
].join("\n");

// The conversations a later message can go on with.
const KEPT = 64;
// A refused step ends agy's turn with no word, so it is told to go on, this many times.
const GOES_ON = 8;
const SILENT_MS = 15 * 60_000;
// Claude Code ends an answer that brings nothing for ten minutes, and a person can take longer to answer a question.
const STILL_MS = 60_000;

const SHOWN = { text: ({ text }) => text, image: () => "[an image that cannot be shown here]", document: () => "[a document that cannot be shown here]" };
const textOf = (content) => listOf(content).map((block) => SHOWN[block.type]?.(block)).filter(Boolean).join("\n\n");

// What is new for agy. Of a conversation it does not hold, the earlier messages go along as text.
function taskOf(messages) {
  const last = messages.findLastIndex(({ role }) => role === "assistant");
  const task = messages.slice(last + 1).filter(({ role }) => role === "user").map(({ content }) => textOf(content)).join("\n\n");
  if (last < 0) return task;
  const before = messages.slice(0, last + 1).filter(({ role }) => role !== "system").map(({ role, content }) => `${role === "user" ? "Asked" : "You answered"}:\n${textOf(content)}`).join("\n\n");
  return `Earlier in this conversation:\n\n${before}\n\nNow:\n\n${task}`;
}

// agy names a model and an effort in one: gemini-helium-low.
export function modelFor(available, asked, effort, current) {
  const ids = (available ?? []).map(({ modelId }) => modelId);
  if (ids.includes(asked)) return asked;
  const base = [asked, "gemini-helium"].find((name) => name && ids.some((id) => id.startsWith(`${name}-`)));
  if (!base) return ids.find((id) => id === asked);
  const levels = ids.filter((id) => id.startsWith(`${base}-`)).map((id) => id.slice(base.length + 1));
  if (!effort && current?.startsWith(`${base}-`)) return current;
  return `${base}-${effortOf(effort ?? "medium", levels)}`;
}

// `open({ cwd, heard })` starts agy. `mayDo(step, { cwd, signal })` gives whether a step may run; `signal` tells that the task ended first. `mayStart(cwd, { signal })` gives why agy
// may not start there. `used()` is told after each task.
export function agyBridge({ open, newId, mayDo, mayStart = async () => undefined, used = () => undefined, silentMs = SILENT_MS, stillMs = STILL_MS }) {
  const held = new Map();
  let running = 0;
  // As the last request had it: the person can change it while tasks wait.
  let most = 1;
  const line = [];
  const admit = () => {
    while (line.length && running < most) {
      running++;
      line.shift().resolve();
    }
  };

  async function place(atOnce, signal, waits) {
    most = atOnce;
    await new Promise((resolve, reject) => {
      const mine = { resolve };
      line.push(mine);
      signal?.addEventListener("abort", () => line.includes(mine) && (line.splice(line.indexOf(mine), 1), reject(new Error("stopped"))), { once: true });
      admit();
      if (line.includes(mine)) waits();
    });
    return () => {
      running--;
      admit();
    };
  }

  async function work(body, before, tools, answering, signal) {
    const { cwd, model: asked } = body.empstack;
    let said = "";
    let refused = [];
    let steps = 0;
    let asking = 0;
    let quiet;
    const ends = Promise.withResolvers();
    const over = new AbortController();
    ends.promise.catch(() => undefined);
    const stir = () => {
      clearTimeout(quiet);
      if (!asking) quiet = setTimeout(() => ends.reject(new Error(`agy said nothing for ${silentMs / 60_000} minutes`)), silentMs);
    };
    const note = (text) => answering.think(text);

    async function permit(id, { toolCall: step, options }) {
      if (said) note(`${said.trim()}\n`);
      said = "";
      asking++;
      stir();
      const isAllowed = !isBarred(step, tools) && (await mayDo(step, { cwd, signal: over.signal }).catch(() => false));
      asking--;
      stir();
      if (!isAllowed) {
        refused.push(step.title ?? step.name);
        steps--;
      }
      const option = options.find(({ kind }) => kind === (isAllowed ? "allow_once" : "reject_once"));
      agy.reply(id, { outcome: option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" } });
    }
    function heard({ id, method, params }) {
      // It lives a moment longer than its task.
      if (over.signal.aborted) return;
      stir();
      if (method === "session/request_permission") return void permit(id, params);
      if (id !== undefined) return agy.refuse(id, "not supported");
      if (method !== "session/update") return;
      const { sessionUpdate: kind, content, title, name } = params.update;
      if (kind === "agent_message_chunk") said += content?.text ?? "";
      else if (kind === "agent_thought_chunk") note(content?.text ?? "");
      else if (kind === "tool_call") {
        // Words before a step tell of the work; the ones after the last step are the answer.
        note(`${said && `${said.trim()}\n`}• ${title ?? name}\n`);
        said = "";
        steps++;
      }
    }

    const agy = open({ cwd, heard });
    const stop = () => ends.reject(new Error("stopped"));
    signal?.addEventListener("abort", stop, { once: true });
    const call = (method, params) => Promise.race([agy.call(method, params), ends.promise]);
    try {
      stir();
      const { agentCapabilities: can } = await call("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "empstack", version: "1" } });
      // Not in Google's documents, so it is used only where agy says it can.
      const appends = can?._meta?.antigravity?.systemPrompt?.append === true;
      const place = { cwd, mcpServers: [], ...(appends && { _meta: { antigravity: { systemPrompt: { append: RULES } } } }) };
      const resumed = before && (await call("session/resume", { ...place, sessionId: before }).catch(() => undefined));
      if (before && !resumed) throw lost();
      const session = resumed ? { ...resumed, sessionId: before } : await call("session/new", place);
      const model = modelFor(session.models?.availableModels, asked, body.output_config?.effort, session.models?.currentModelId);
      if (model && model !== session.models.currentModelId) await call("session/set_model", { sessionId: session.sessionId, modelId: model });
      const ran = model ?? session.models?.currentModelId;
      const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
      let next = `${appends ? "" : `${RULES}\n\n`}${taskOf(body.messages)}`;
      for (let turn = 0; ; turn++) {
        refused = [];
        const { stopReason, usage: spent = {} } = await call("session/prompt", { sessionId: session.sessionId, prompt: [{ type: "text", text: next }] });
        usage.input_tokens += spent.inputTokens ?? 0;
        usage.output_tokens += spent.outputTokens ?? 0;
        usage.cache_read_input_tokens += spent.cachedReadTokens ?? 0;
        if (said.trim()) return { said, steps: Math.max(steps, 0), stopReason, usage, session: session.sessionId, ...(asked && ran && !ran.startsWith(asked) && { instead: ran }) };
        if (!refused.length || turn === GOES_ON) throw new Error(refused.length ? `agy was refused too many steps, the last one ${refused.at(-1)}` : `agy ended with no answer (${stopReason})`);
        next = `These steps were refused and did not run: ${refused.join("; ")}. Do not try them again or go around it. Finish what can be done without them, and say in your last message what was refused.`;
      }
    } finally {
      over.abort();
      clearTimeout(quiet);
      signal?.removeEventListener("abort", stop);
      agy.kill();
    }
  }

  return {
    async ask(body, emit, signal) {
      if (body.max_tokens === 1) return answerTry(emit, { id: newId(), model: body.model });
      const isMore = body.thread?.type === "continue";
      const before = isMore ? held.get(body.thread.previous_message_id) : undefined;
      if (isMore && !before) throw lost();
      const { session: past } = before ?? {};
      const tools = body.tools?.map(({ name }) => name) ?? before?.tools ?? [];
      const id = newId();
      const answering = answerIn(emit, { id, model: body.model, signature: () => signatureOf({}) });
      const still = setInterval(() => answering.think("\u200b"), stillMs);
      const free = () => clearInterval(still);
      const leave = await place(body.empstack.atOnce ?? 1, signal, () => answering.think("Another Gemini task runs. This one starts after it.\n")).catch((error) => (free(), Promise.reject(error)));
      try {
        const barred = await mayStart(body.empstack.cwd, { signal }).catch((error) => (free(), Promise.reject(error)));
        if (barred || signal?.aborted) throw (free(), unavailable(barred ?? "stopped"));
        const { said, steps, stopReason, usage, session, instead } = await work(body, past, tools, answering, signal).finally(free);
        // Claude Code reports no tool use for this subagent, and Claude then doubts that anything was done.
        const notes = [
          instead && `The Google plan has no ${body.empstack.model}, so ${instead} did this.`,
          steps && `Steps the Antigravity CLI took with its own tools, which tool_uses leaves out: ${steps}.`,
        ].filter(Boolean);
        answering.write(`${said.trim()}${notes.length ? `\n\n[empstack] ${notes.join(" ")}` : ""}`);
        answering.end(stopReason === "max_tokens" ? "max_tokens" : "end_turn", usage);
        held.set(id, { session, tools });
        if (held.size > KEPT) held.delete(held.keys().next().value);
      } catch (error) {
        if (error.status) throw error;
        throw Object.assign(unavailable(reasonOf(error.message, "agy")), /authenticat|not signed in|sign in again/i.test(error.message) && { isSignIn: true });
      } finally {
        leave();
        used();
      }
    },
  };
}
