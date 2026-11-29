import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openStore } from "../lib/store.mjs";
import { isPrompt, readJsonl } from "../lib/transcript.mjs";
import { LANGUAGES, detect, languageFile, readSettings, share } from "../lib/language.mjs";

const SKILL = fileURLToPath(new URL("../../skills/language/SKILL.md", import.meta.url));
const HEAD = "[empstack language]";
const REPLY_LETTERS = 30;
const PROMPT_LETTERS = 10;
const PROMPT_SHARE = 0.5;
// A reply with less than this share of the language's letters is English.
const MINIMUM = 0.25;

const relevant = (raw) => raw.includes('"type":"text"') || (raw.includes('"type":"user"') && !raw.includes('"tool_result"'));

// The assistant's text after each typed prompt, oldest first. The last entry is
// the reply in progress.
function replies(transcriptPath) {
  const out = [""];
  for (const line of readJsonl(transcriptPath, { match: relevant })) {
    if (isPrompt(line)) out.push("");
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
