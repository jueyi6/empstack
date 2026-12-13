// The PostToolUse and PostToolUseFailure checks. `input` is what their command hooks read on stdin.
import { agentKey, callSignature, failKey, sha1 } from "./identity.mjs";
import { HEAD, MINIMUM, REPLY_LETTERS, share } from "./language.mjs";
import { readLanguage } from "./language-names.mjs";
import { compactedDoc, okDoc } from "./layout.mjs";
import { agentFile, json, linesAbove, opensTurn, readLines, textOf } from "./lines.mjs";
import { inside, parent } from "./paths.mjs";
import { restore, SEEN_MS, selected } from "./pretool.mjs";
import { addedText, hasComment, isAgentProse, isThrowaway } from "./prose.mjs";
import { merge, runChecks } from "./result.mjs";
import { recordEdit } from "./same-file.mjs";
import { NO_RUN, callMessage, isPlanTool, isReadOnly, nextRun } from "./serial-reads.mjs";
import { claim, facts, hasFacts, readDoc, saveDoc, saveFact } from "./session.mjs";
import { readSwitches } from "./switchboard.mjs";

const isFailure = (input) => input.hook_event_name === "PostToolUseFailure";
// When the agent's context was last compacted.
const compactedAt = async (input, io) => (await readDoc(input, io, compactedDoc(agentKey(input))))?.at ?? 0;

// A success counts up `n` in the `ok` doc, and a failure notes the `n` it saw, so which failures a success lifted never rests on the clock. Parallel calls' hooks save the doc at once, each the same count; any winner is right.
async function repeat(input, io) {
  const ok = async () => (await readDoc(input, io, okDoc(agentKey(input))))?.n ?? 0;
  if (isFailure(input)) {
    if (!input.is_interrupt) await saveFact(input, io, "fail", await failKey(input), input.tool_use_id, { at: Date.now(), ok: await ok() });
    return;
  }
  if (await hasFacts(input, io, "fail")) await saveDoc(input, io, okDoc(agentKey(input)), { at: Date.now(), n: (await ok()) + 1 });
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
  for (const line of linesAbove(await readLines(transcript, io), input.tool_use_id)) {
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
  const earlier = new Set((await facts(input, io, "read", key)).map((f) => f.id));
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
  const lang = await readLanguage(io);
  if (!lang) return;
  const saved = await readDoc(input, io, "language-notes");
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
  if (!english || !(await claim(input, io, "language-note", english.id))) return;
  return {
    context: `${HEAD} Your last notes to the user were ${Math.floor(english.ratio * 100)}% ${lang.name}. Write the rest of this turn in ${lang.name}, short notes between tool calls included. Do not repeat or apologize for what you already wrote. Keep code, commands, identifiers, paths, URLs and quoted text as they are.`,
  };
}

const PROSE_TOOLS = new Set(["Edit", "Write", "MultiEdit"]);

// Once per context and compaction: the claim key holds the context's last compaction time.
async function prose(input, io) {
  if (!PROSE_TOOLS.has(input.tool_name)) return;
  const path = input.tool_input?.file_path;
  if (isThrowaway(path)) return;
  const text = addedText(input.tool_name, input.tool_input);
  if (!/\S/.test(text) || !(isAgentProse(path) || hasComment(text, path))) return;
  if ((await readSwitches(io)).proseCheck === "off") return;
  if (!(await claim(input, io, "prose-note", `${agentKey(input)}-${await compactedAt(input, io)}`))) return;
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

const keep = (map, key, value) => {
  map.delete(key);
  if (map.size >= RUNS_KEPT) map.delete(map.keys().next().value);
  map.set(key, value);
};

async function serialReads(input, io) {
  if (isPlanTool(input.tool_name)) return;
  const key = `${input.transcript_path}\0${agentKey(input)}`;
  if (!isReadOnly(input.tool_name, input.tool_input)) return keep(runs, key, NO_RUN);
  const transcript = input.agent_id ? agentFile(input.transcript_path, input.agent_id) : input.transcript_path;
  const message = callMessage((await io.tail(transcript, RUN_TAIL_BYTES)) ?? "", input.tool_use_id);
  if (!message) return;
  const previous = runs.get(key) ?? NO_RUN;
  // A subagent's prompt_id follows the lead's prompts, which never reach its context.
  const next = nextRun(previous, message, input.agent_id ? undefined : input.prompt_id);
  if (next === previous) return;
  keep(runs, key, next);
  if (next.run !== 3) return;
  if ((await readSwitches(io)).serialReads === "off") return;
  if (!(await claim(input, io, "serial-reads-note", `${agentKey(input)}-${await compactedAt(input, io)}`))) return;
  const size = message.tokens ? ` (now ~${Math.round(message.tokens / 1000)}k tokens)` : "";
  return {
    context: `[empstack] Your last 3 messages each made only read-only calls, one at a time. Each message re-reads your whole context${size}. Send the reads you can already name together in one message; chain only when the next read needs this result.`,
  };
}

// Read output per request, kept in memory like `runs`. Past BULK characters the lead hears once per context that its reads stay until compaction.
// 100k: 3.4% of requests with reads in 603 local transcripts. An image or PDF read counts nothing: its base64 is no measure of its tokens.
const BULK = 100_000;
const bulk = new Map();

async function bulkReads(input, io) {
  if (input.agent_id || !isReadOnly(input.tool_name, input.tool_input)) return;
  if (input.tool_name === "Read" && input.tool_response?.type !== "text") return;
  const key = `${input.transcript_path}\0${input.prompt_id}`;
  const before = bulk.get(key) ?? 0;
  const total = before + JSON.stringify(input.tool_response ?? "").length;
  keep(bulk, key, total);
  if (before >= BULK || total < BULK) return;
  const switches = await readSwitches(io);
  if (switches.bulkReads === "off" || switches.mode === "solo") return;
  if (!(await claim(input, io, "bulk-reads-note", `${agentKey(input)}-${await compactedAt(input, io)}`))) return;
  return {
    context: `[empstack] Reads in this request have returned ~${Math.round(total / 1000)}k characters, which stay in context until compaction. Hand the reads still ahead to an Explore or general-purpose agent that returns only its answer.`,
  };
}

const sameFile = async (input) => recordEdit(input);

const CHECKS = {
  PostToolUse: { repeat, throwaway, toolSearch, reread, language, prose, serialReads, bulkReads, sameFile },
  PostToolUseFailure: { repeat, language, serialReads },
};

export const postToolUse = async (input, io) => merge(await runChecks(CHECKS[input.hook_event_name] ?? {}, input.hook_event_name, input, io));
