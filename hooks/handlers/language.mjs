import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openStore } from "../lib/store.mjs";
import { opensTurn, readFrom, readJsonl } from "../lib/transcript.mjs";
import { LANGUAGES, detect, languageFile, readSettings, share } from "../lib/language.mjs";

const SKILL = fileURLToPath(new URL("../../skills/language/SKILL.md", import.meta.url));
const HEAD = "[empstack language]";
const REPLY_LETTERS = 30;
const PROMPT_LETTERS = 10;
const PROMPT_SHARE = 0.5;
// A reply with less than this share of the language's letters is English.
const MINIMUM = 0.25;
// The same for notes between tool calls. A short note in the language that
// names a few tools in Latin letters can fall under 25%.
const NOTE_MINIMUM = 0.1;
// The notes before a tool call sit at the end of the transcript.
const NOTE_BYTES = 1024 * 1024;

const relevant = (raw) => raw.includes('"type":"text"') || (raw.includes('"type":"user"') && !raw.includes('"tool_result"'));

// The assistant's text in each turn, oldest first. The last entry is the reply
// in progress.
function replies(transcriptPath) {
  const out = [""];
  for (const line of readJsonl(transcriptPath, { match: relevant })) {
    if (opensTurn(line)) out.push("");
    else if (line?.type === "assistant" && Array.isArray(line.message?.content))
      for (const b of line.message.content) if (b?.type === "text" && typeof b.text === "string") out[out.length - 1] += `${b.text}\n`;
  }
  return out;
}

// The transcript can lag behind the message that ended the turn.
function currentReply(input) {
  const text = replies(input.transcript_path).at(-1);
  const last = typeof input.last_assistant_message === "string" ? input.last_assistant_message.trim() : "";
  return last && !text.trimEnd().endsWith(last) ? `${text}\n${last}` : text;
}

export function Stop(input) {
  const language = readSettings();
  if (!language) return;
  const store = openStore(input.session_id);
  const cycle = store.doc("cycle")?.id ?? "none";
  if (store.facts("language", cycle).length) return;
  const { letters, ratio } = share(currentReply(input), language);
  if (letters < REPLY_LETTERS || ratio >= MINIMUM) return;
  store.fact("language", cycle, "rewrite", { ratio });
  return {
    context: `${HEAD} Your reply was ${Math.floor(ratio * 100)}% ${language.name}. Write the same content again in ${language.name}, with no apology or preface. Keep code, commands, identifiers, paths, URLs and quoted text as they are.`,
  };
}

const noteLine = (raw) =>
  raw.includes('"type":"text"') || raw.includes('"type":"tool_use"') || (raw.includes('"type":"user"') && !raw.includes('"tool_result"'));

const fresh = () => ({ own: 0, letters: 0, armed: true });

// Notes between tool calls show as they are written, so one in English cannot
// be rewritten. Each tool call judges the notes written since the last verdict,
// once they hold REPLY_LETTERS letters. A verdict of English gets one reminder,
// and the next reminder waits for a verdict in the language. The state keeps
// the transcript offset read up to, so a tool call reads only the lines added
// since the last one.
export function PostToolUse(input) {
  if (input.agent_id) return;
  const language = readSettings();
  if (!language) return;
  const store = openStore(input.session_id);
  const saved = store.doc("language-notes");
  const same = saved?.transcript === input.transcript_path;
  let read;
  try {
    read = readFrom(input.transcript_path, same ? saved.offset : 0, NOTE_BYTES);
  } catch {
    return;
  }
  if (same && read.end === saved.offset) return;
  const state = same ? { own: saved.own, letters: saved.letters, armed: saved.armed } : fresh();
  let english;
  for (const raw of read.lines) {
    if (!noteLine(raw)) continue;
    let line;
    try {
      line = JSON.parse(raw);
    } catch {
      continue;
    }
    if (opensTurn(line)) {
      Object.assign(state, fresh());
      english = undefined;
    } else if (line.type === "assistant" && Array.isArray(line.message?.content)) {
      for (const b of line.message.content) {
        if (b?.type === "text" && typeof b.text === "string") {
          const s = share(b.text, language);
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
  store.save("language-notes", { transcript: input.transcript_path, offset: read.end, ...state });
  // The hooks of parallel tool calls read the same note.
  if (!english || !store.claim("language-note", english.id)) return;
  return {
    context: `${HEAD} Your last notes to the user were ${Math.floor(english.ratio * 100)}% ${language.name}. Write the rest of this turn in ${language.name}, short notes between tool calls included. Do not repeat or apologize for what you already wrote. Keep code, commands, identifiers, paths, URLs and quoted text as they are.`,
  };
}

export const PostToolUseFailure = PostToolUse;

function offer(language) {
  const group = LANGUAGES.filter((l) => l.script === language.script);
  const one = group.length === 1;
  const who = one ? language.name : `a ${language.script}-script language (${group.map((l) => l.name).join(", ")})`;
  const it = one ? language.name : "their language";
  return [
    `${HEAD} The user writes in ${who}, but your last reply was in English. Answer in ${it} now.`,
    `In this reply, offer once, in ${it}, to turn on empstack's check that sends a reply written in English back to be rewritten in ${it}, in every session.`,
    `On their yes, read ${SKILL} and follow it with ${one ? language.name : "their language"}.`,
  ].join(" ");
}

export function UserPromptSubmit(input) {
  if (input.agent_id) return;
  const prompt = String(input.prompt ?? "");
  if (prompt.trimStart().startsWith("<task-notification>") || existsSync(languageFile())) return;
  const written = detect(prompt);
  if (written.letters < PROMPT_LETTERS || written.ratio < PROMPT_SHARE) return;
  const store = openStore(input.session_id);
  if (store.doc("language-offer")) return;
  const before = share(replies(input.transcript_path).findLast((t) => t.trim()) ?? "", written.language);
  if (before.letters < REPLY_LETTERS || before.ratio >= MINIMUM) return;
  store.save("language-offer", { language: written.language.name });
  return { context: offer(written.language) };
}
