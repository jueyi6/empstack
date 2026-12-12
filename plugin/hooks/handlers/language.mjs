import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openStore } from "../lib/store.mjs";
import { opensTurn } from "../lib/lines.mjs";
import { readJsonl } from "../lib/node-io.mjs";
import { HEAD, LANGUAGES, MINIMUM, REPLY_LETTERS, detect, share } from "../lib/language.mjs";
import { languageFile } from "../lib/language-file.mjs";

const SKILL = fileURLToPath(new URL("../../skills/language/SKILL.md", import.meta.url));
const PROMPT_LETTERS = 10;
const PROMPT_SHARE = 0.5;

const relevant = (raw) => raw.includes('"type":"text"') || (raw.includes('"type":"user"') && !raw.includes('"tool_result"'));

function replies(transcriptPath) {
  const out = [""];
  for (const line of readJsonl(transcriptPath, { match: relevant })) {
    if (opensTurn(line)) out.push("");
    else if (line?.type === "assistant" && Array.isArray(line.message?.content))
      for (const b of line.message.content) if (b?.type === "text" && typeof b.text === "string") out[out.length - 1] += `${b.text}\n`;
  }
  return out;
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
