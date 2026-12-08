// `io` is pretool.mjs's, plus:
//   write(path, text)               writes the whole file, its folders made as needed
//   claim(path)                     true for the first caller with this path only
//   readFrom(path, from, maxBytes)  transcript.mjs's readFrom; undefined when it cannot be read
//   languageFile()                  the language check's setting
//   te.home()                       TokenEconomizer's state folder; undefined while it is off
//   te.run(input)                   its PostToolUse hook's stdout for `input`; rejects when it cannot run
// `input` is what a PostToolUse or PostToolUseFailure command hook reads on stdin.
import { agentKey, callSignature, failKey, sha1 } from "./identity.mjs";
import { HEAD, MINIMUM, REPLY_LETTERS, share } from "./language.mjs";
import { languageOf } from "./language-names.mjs";
import { compactedDoc, docName, factParts, okDoc, segment, sessionParts } from "./layout.mjs";
import { agentFile, linesAbove, opensTurn, parseJsonl, TAIL_BYTES, textOf } from "./lines.mjs";
import { facts, inside, json, parent, restore, SEEN_MS, selected } from "./pretool.mjs";
import { addedText, hasComment, isAgentProse } from "./prose.mjs";
import { merge } from "./result.mjs";
import { recordEdit } from "./same-file.mjs";
import { NO_RUN, callMessage, isPlanTool, isReadOnly, nextRun } from "./serial-reads.mjs";
import { parseSwitches } from "./switchboard.mjs";

const sessionDir = async (input, io) => [await io.stateRoot(), ...sessionParts(input.session_id)].join("/");
const isFailure = (input) => input.hook_event_name === "PostToolUseFailure";
const saveDoc = async (input, io, name, value) => io.write(`${await sessionDir(input, io)}/${docName(name)}`, JSON.stringify(value));
const saveFact = async (input, io, kind, key, id, value) =>
  io.write([await sessionDir(input, io), ...factParts(kind, key), docName(id)].join("/"), JSON.stringify(value));

// Parallel calls' hooks save the `ok` doc at once, each the current time; any winner is right.
async function repeat(input, io) {
  if (isFailure(input)) {
    if (!input.is_interrupt) await saveFact(input, io, "fail", await failKey(input), input.tool_use_id, { at: Date.now() });
    return;
  }
  if (await io.exists([await sessionDir(input, io), ...factParts("fail")].join("/"))) await saveDoc(input, io, okDoc(agentKey(input)), { at: Date.now() });
}

// .empstack/ gets a .gitignore of "*" from cwd up to the checkout root; outside a checkout, nothing.
async function throwaway({ cwd }, io) {
  if (typeof cwd !== "string" || !cwd) return;
  const dirs = [cwd];
  while (!(await io.exists(inside(dirs.at(-1), ".git")))) {
    const up = parent(dirs.at(-1));
    if (up === dirs.at(-1)) return;
    dirs.push(up);
  }
  for (const dir of dirs) {
    const folder = inside(dir, ".empstack");
    if ((await io.exists(folder)) && !(await io.exists(`${folder}/.gitignore`))) await io.write(`${folder}/.gitignore`, "*\n");
  }
}

function asked(query, tool) {
  const names = selected(query);
  if (names.length) return names.includes(tool);
  const words = String(query ?? "").trim().toLowerCase().replace(/\+/g, " ").split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => tool.toLowerCase().includes(w));
}

// A select by name was lifted at PreToolUse; this catches a miss by words.
async function toolSearch(input, io) {
  if (input.tool_name !== "ToolSearch" || !input.cwd) return;
  const found = new Set(input.tool_response?.matches ?? []);
  const restored = await restore(input.cwd, (t) => !found.has(t) && asked(input.tool_input?.query, t), io);
  if (!restored.length) return;
  await io.wait(SEEN_MS);
  return {
    context: `[empstack] Tool pruning had left ${restored.join(", ")} out of this repository's sessions. It is back in your tool list now: ToolSearch \`select:${restored.join(",")}\` loads it.`,
  };
}

// Below this the note saves too little to send the model back to an earlier result.
const MIN_CHARS = 2000;

export const NOTE =
  "[empstack] This Read returned the same text as your earlier Read of this file with the same offset and limit, so it was not sent again. Use that earlier result. If it is no longer in your context, Read with a different offset or limit.";

// Read stops at its default line limit, or a size cap, without a mark in the text.
function complete(limit, { startLine, numLines, totalLines }) {
  const end = limit ? Math.min(startLine + limit - 1, totalLines) : totalLines;
  return startLine + numLines - 1 >= end;
}

async function stillInContext(input, earlier, chars, io) {
  const transcript = input.agent_id ? agentFile(input.transcript_path, input.agent_id) : input.transcript_path;
  for (const line of linesAbove(parseJsonl((await io.tail(transcript, TAIL_BYTES)) ?? ""), input.tool_use_id)) {
    if (line.type !== "user" || !Array.isArray(line.message?.content)) continue;
    const result = line.message.content.find((b) => b?.type === "tool_result" && earlier.has(b.tool_use_id));
    if (result) return textOf(result.content).length >= chars;
  }
  return false;
}

// Each full Read is its own fact, so parallel Reads write no shared file.
async function reread(input, io) {
  const file = input.tool_response?.file;
  if (input.tool_name !== "Read" || input.tool_response?.type !== "text" || typeof file?.content !== "string") return;
  if (file.content.length < MIN_CHARS) return;
  const key = await sha1(`${agentKey(input)}\0${await callSignature(input.tool_name, input.tool_input, input.cwd)}\0${file.content}`);
  const earlier = new Set((await facts(io, [await sessionDir(input, io), ...factParts("read", key)].join("/"))).map((f) => f.id));
  if (earlier.size && (await stillInContext(input, earlier, file.content.length, io)))
    return { toolOutput: { ...input.tool_response, file: { ...file, content: NOTE, numLines: 1 } } };
  if (complete(Number(input.tool_input?.limit), file)) await saveFact(input, io, "read", key, input.tool_use_id, { id: input.tool_use_id });
}

// A short note that names a few tools in Latin letters can fall under 25%.
const NOTE_MINIMUM = 0.1;
const NOTE_BYTES = 1024 * 1024;

const noteLine = (raw) =>
  raw.includes('"type":"text"') || raw.includes('"type":"tool_use"') || (raw.includes('"type":"user"') && !raw.includes('"tool_result"'));

const fresh = () => ({ own: 0, letters: 0, armed: true });

// Notes between tool calls show as written, so an English one cannot be rewritten; each call judges only notes since the last verdict.
async function language(input, io) {
  if (input.agent_id) return;
  const lang = languageOf(await io.read(await io.languageFile()));
  if (!lang) return;
  const session = await sessionDir(input, io);
  const saved = json(await io.read(`${session}/${docName("language-notes")}`));
  const same = saved?.transcript === input.transcript_path;
  const read = await io.readFrom(input.transcript_path, same ? saved.offset : 0, NOTE_BYTES);
  if (!read || (same && read.end === saved.offset)) return;
  const state = same ? { own: saved.own, letters: saved.letters, armed: saved.armed } : fresh();
  let english;
  for (const raw of read.lines) {
    if (!noteLine(raw)) continue;
    const line = json(raw);
    if (line === undefined) continue;
    if (opensTurn(line)) {
      Object.assign(state, fresh());
      english = undefined;
    } else if (line.type === "assistant" && Array.isArray(line.message?.content)) {
      for (const b of line.message.content) {
        if (b?.type === "text" && typeof b.text === "string") {
          const s = share(b.text, lang);
          state.own += s.own;
          state.letters += s.letters;
        } else if (b?.type === "tool_use" && state.letters >= REPLY_LETTERS) {
          const ratio = state.own / state.letters;
          state.own = state.letters = 0;
          if (ratio < NOTE_MINIMUM && state.armed) {
            state.armed = false;
            english = { ratio, id: b.id ?? `${read.end}` };
          } else if (ratio >= MINIMUM) state.armed = true;
        }
      }
    }
  }
  await saveDoc(input, io, "language-notes", { transcript: input.transcript_path, offset: read.end, ...state });
  if (!english || !(await io.claim(`${session}/claims/${segment("language-note")}/${segment(english.id)}`))) return;
  return {
    context: `${HEAD} Your last notes to the user were ${Math.floor(english.ratio * 100)}% ${lang.name}. Write the rest of this turn in ${lang.name}, short notes between tool calls included. Do not repeat or apologize for what you already wrote. Keep code, commands, identifiers, paths, URLs and quoted text as they are.`,
  };
}

// TokenEconomizer answers other than `{}` only on a hot turn (hookqueue.py `mark`); calls on other turns go to the session queue, which the next hook applies in order.

const RESPONSE_KEYS = ["stdout", "stderr", "output", "aggregated_output", "formatted_output", "content", "result", "error", "message", "text_result_for_llm"];
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const texts = (list) => list.filter(isObject).map((x) => String(x.text ?? "")).join("\n");

function responseText(input) {
  if (input.tool_response == null && input.tool_result == null && input.error != null)
    return typeof input.error === "string" ? input.error : JSON.stringify(input.error);
  const resp = input.tool_response;
  if (resp == null) return "";
  if (typeof resp === "string") return resp;
  if (Array.isArray(resp)) return resp.map((x) => (isObject(x) ? String(x.text ?? "") : String(x))).join("\n");
  if (!isObject(resp)) return String(resp);
  if ("structuredPatch" in resp) return "";
  return RESPONSE_KEYS.flatMap((k) => (typeof resp[k] === "string" && resp[k] ? [resp[k]] : Array.isArray(resp[k]) ? [texts(resp[k])] : [])).join("\n");
}

// loopguard/state.py's ERR_RE, matching at least what it matches: JavaScript
// has no (?-i:...), so its case-sensitive part is a pattern of its own.
const ERR =
  /(Traceback \(most recent call last\)|\b\w*Error\b|\bFAILED\b|\bassert\b|Exception|errors during collection|^# fail [1-9]|^not ok \p{Nd}|\b[1-9]\p{Nd}* (?:failing|failures?)\b|Failures: [1-9])/imu;
const GO_FAIL = /^(?:--- FAIL: |FAIL\t|FAIL$)/mu;
const CONTENT_TOOLS = new Set(["read", "view", "grep", "glob"]);

export function mayBeError(input) {
  if (!isFailure(input) && input.error == null && CONTENT_TOOLS.has(String(input.tool_name ?? "").toLowerCase())) return false;
  const text = responseText(input);
  return ERR.test(text) || GO_FAIL.test(text);
}

// Queue file names sort by time as hookqueue.py `enqueue` names them: nanoseconds, this module's tag, a count.
const TAG = String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
let sequence = 0;
const queueName = () => `${`${Date.now()}000000`.padStart(20, "0")}-${TAG}-${String(sequence++ % 1e6).padStart(6, "0")}.json`;
// hookqueue.py `_safe`.
const safe = (text) => String(text || "unknown").replace(/[^A-Za-z0-9._-]/gu, "_").slice(0, 200) || "unknown";
const isAbsolute = (path) => /^([A-Za-z]:)?[\\/]/.test(path);

function answer(stdout) {
  const out = json(String(stdout ?? "").trim().split("\n").at(-1) ?? "");
  if (!isObject(out)) return;
  const context = out.hookSpecificOutput?.additionalContext;
  return { ...(typeof context === "string" && context && { context }), ...(typeof out.systemMessage === "string" && out.systemMessage && { notice: out.systemMessage }) };
}

// Queued calls wait here and reach the queue as one file (hookqueue.py `_events`), as on Windows the first read of each
// file waits on the virus scanner. A module reload, a crash or a failed write loses those waiting, up to a batch.
const BATCH = 64;
const waiting = new Map();
let flushed = Promise.resolve();

// Writes every waiting call to its queue; the promise covers earlier flushes too, so a hook that awaits it finds every file.
export function flushQueue(io) {
  const writes = [...waiting].map(([queue, calls]) => io.write(`${queue}/${queueName()}`, JSON.stringify(calls)).catch((error) => io.report("PostToolUse te queue", error)));
  waiting.clear();
  flushed = Promise.all([flushed, ...writes]).then(() => {});
  return flushed;
}

async function enqueue(queue, input, io) {
  const calls = waiting.get(queue) ?? [];
  calls.push({ at: Date.now() / 1000, payload: input });
  waiting.set(queue, calls);
  if (calls.length >= BATCH) await flushQueue(io);
}

async function tokenEconomizer(input, io) {
  if (input.agent_id) return;
  const home = await io.te.home();
  if (home === undefined) return;
  const sid = safe(input.session_id);
  const base = isAbsolute(home) ? `${home}/locks/claude/${sid}` : undefined;
  // TokenEconomizer's Python records each session at its first hook (repos.py `pin`). A session it never
  // recorded has no hook that would apply the queue, as with no Python 3.10+, so its calls are left out.
  if (base && !(await io.exists(`${home}/sessions/claude/${sid}.json`))) return;
  if (base && !mayBeError(input) && !(await io.exists(`${base}.hot`))) return enqueue(`${base}.queue`, input, io);
  try {
    await flushQueue(io);
    return answer(await io.te.run(input));
  } catch (error) {
    // A hook that cannot run leaves the call to the queue, which the next hook command applies.
    io.report("PostToolUse te", error);
    if (base) await enqueue(`${base}.queue`, input, io);
  }
}

// The `sh` for TokenEconomizer's scripts. $.process.run uses no shell and Claude Code's PATH, which on Windows has no sh:
// use CLAUDE_CODE_GIT_BASH_PATH, else the sh.exe of the Git whose git.exe a PATH folder holds. Undefined when none.
export async function findShell({ windows, gitBash, path, exists }) {
  if (!windows) return "sh";
  if (gitBash && (await exists(gitBash))) return gitBash;
  for (const entry of String(path ?? "").split(";")) {
    const parts = entry.trim().replace(/^"|"$/g, "").split(/[\\/]+/).filter(Boolean);
    if (!parts.length || !(await exists([...parts, "git.exe"].join("\\")))) continue;
    const up = parts.at(-1).toLowerCase() === "bin" && parts.at(-2)?.toLowerCase() === "mingw64" ? 2 : 1;
    const root = parts.slice(0, -up);
    for (const sh of [[...root, "bin", "sh.exe"], [...root, "usr", "bin", "sh.exe"]].map((p) => p.join("\\"))) if (await exists(sh)) return sh;
  }
}

const PROSE_TOOLS = new Set(["Edit", "Write", "MultiEdit"]);

// Once per context and compaction: the claim key holds the context's last compaction time.
async function prose(input, io) {
  if (!PROSE_TOOLS.has(input.tool_name)) return;
  const path = input.tool_input?.file_path;
  const text = addedText(input.tool_name, input.tool_input);
  if (!/\S/.test(text) || !(isAgentProse(path) || hasComment(text, path))) return;
  if (parseSwitches((await io.read(await io.switchesFile())) ?? "").proseCheck === "off") return;
  const session = await sessionDir(input, io);
  const key = agentKey(input);
  const at = json(await io.read(`${session}/${docName(compactedDoc(key))}`))?.at ?? 0;
  if (!(await io.claim(`${session}/claims/${segment("prose-note")}/${segment(`${key}-${at}`)}`))) return;
  return {
    context: `[empstack] You just wrote comments or agent-facing prose. Cut each sentence that restates the code. A rule a check can enforce becomes that check: see it fail on a real violation, then cut the sentence. Keep only judgment. More: "Prose agents read" in ${io.pluginRoot}/skills/technical-writing/SKILL.md.`,
  };
}

// Read-only runs by transcript and agent, kept in memory: the hooks module stays loaded for the session. A non-read-only call
// resets with no file touched; a read-only one reads the transcript's tail to tell a new message from a parallel sibling.
const runs = new Map();
const RUNS_KEPT = 256;
// Covers the call's line and its siblings' results for 98.7% of read-only calls in 771 local transcripts.
const RUN_TAIL_BYTES = 64 * 1024;

const setRun = (key, run) => {
  runs.delete(key);
  if (runs.size >= RUNS_KEPT) runs.delete(runs.keys().next().value);
  runs.set(key, run);
};

async function serialReads(input, io) {
  if (isPlanTool(input.tool_name)) return;
  const key = `${input.transcript_path}\0${agentKey(input)}`;
  if (!isReadOnly(input.tool_name, input.tool_input)) return setRun(key, NO_RUN);
  const transcript = input.agent_id ? agentFile(input.transcript_path, input.agent_id) : input.transcript_path;
  const message = callMessage((await io.tail(transcript, RUN_TAIL_BYTES)) ?? "", input.tool_use_id);
  if (!message) return;
  const previous = runs.get(key) ?? NO_RUN;
  // A subagent's prompt_id follows the lead's prompts, which never reach its context.
  const next = nextRun(previous, message, input.agent_id ? undefined : input.prompt_id);
  if (next === previous) return;
  setRun(key, next);
  if (next.run !== 3) return;
  if (parseSwitches((await io.read(await io.switchesFile())) ?? "").serialReads === "off") return;
  const session = await sessionDir(input, io);
  const at = json(await io.read(`${session}/${docName(compactedDoc(agentKey(input)))}`))?.at ?? 0;
  if (!(await io.claim(`${session}/claims/${segment("serial-reads-note")}/${segment(`${agentKey(input)}-${at}`)}`))) return;
  const size = message.tokens ? ` (now ~${Math.round(message.tokens / 1000)}k tokens)` : "";
  return {
    context: `[empstack] Your last 3 messages each made only read-only calls, one at a time. Each message re-reads your whole context${size}. Send the reads you can already name together in one message; chain only when the next read needs this result.`,
  };
}

const sameFile = async (input) => recordEdit(input);

const CHECKS = {
  PostToolUse: { repeat, throwaway, toolSearch, reread, language, prose, serialReads, sameFile, tokenEconomizer },
  PostToolUseFailure: { repeat, language, serialReads, tokenEconomizer },
};

export async function postToolUse(input, io) {
  const results = await Promise.all(
    Object.entries(CHECKS[input.hook_event_name] ?? {}).map(([name, check]) =>
      check(input, io).catch((error) => {
        io.report(`${input.hook_event_name} ${name}`, error);
      }),
    ),
  );
  return merge(results);
}
