import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const letters = (script) => new RegExp(`(?=\\p{L})${script}`, "gu");

// Script -> its letters. Latin-script languages are left out on purpose: their
// letters cannot be told from English.
const SCRIPTS = {
  Hangul: letters("\\p{sc=Hangul}"),
  Han: letters("\\p{sc=Han}"),
  "Kana and Han": letters("[\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Han}]"),
  Cyrillic: letters("\\p{sc=Cyrillic}"),
  Greek: letters("\\p{sc=Greek}"),
  Arabic: letters("\\p{sc=Arabic}"),
  Hebrew: letters("\\p{sc=Hebrew}"),
  Thai: letters("\\p{sc=Thai}"),
  Devanagari: letters("\\p{sc=Devanagari}"),
};
const LATIN = letters("\\p{sc=Latin}");

// The only list of supported languages. `names` are the native and other names
// that select one, besides its English name. Chinese comes before Japanese, so
// text in Han alone reads as Chinese and text with kana as Japanese.
export const LANGUAGES = [
  { name: "Korean", script: "Hangul", names: ["한국어", "한국말"] },
  { name: "Chinese", script: "Han", names: ["中文", "汉语", "漢語", "简体中文", "繁體中文", "普通话", "Mandarin"] },
  { name: "Japanese", script: "Kana and Han", names: ["日本語", "にほんご"] },
  { name: "Russian", script: "Cyrillic", names: ["русский"] },
  { name: "Ukrainian", script: "Cyrillic", names: ["українська"] },
  { name: "Bulgarian", script: "Cyrillic", names: ["български"] },
  { name: "Serbian", script: "Cyrillic", names: ["српски"] },
  { name: "Greek", script: "Greek", names: ["ελληνικά"] },
  { name: "Arabic", script: "Arabic", names: ["العربية", "عربي"] },
  { name: "Persian", script: "Arabic", names: ["فارسی", "Farsi"] },
  { name: "Urdu", script: "Arabic", names: ["اردو"] },
  { name: "Hebrew", script: "Hebrew", names: ["עברית"] },
  { name: "Thai", script: "Thai", names: ["ไทย", "ภาษาไทย"] },
  { name: "Hindi", script: "Devanagari", names: ["हिन्दी", "हिंदी"] },
  { name: "Marathi", script: "Devanagari", names: ["मराठी"] },
  { name: "Nepali", script: "Devanagari", names: ["नेपाली"] },
];

const key = (s) => String(s).normalize("NFC").trim().toLowerCase();

export const findLanguage = (name) => LANGUAGES.find((l) => [l.name, ...l.names].some((n) => key(n) === key(name)));

export const label = (language) => `${language.name} (${language.names[0]})`;

// Code, URLs and paths are not prose.
const NOT_PROSE = [
  /(```|~~~)[\s\S]*?(\1|$)/g,
  /`[^`\n]*`/g,
  /\b(?:https?|ftp|file):\/\/\S+|\bwww\.\S+/g,
  /\b[A-Za-z]:[\\/][^\s)\]>"'`]*/g,
  /(?:~|\.{1,2})?\/?(?:[A-Za-z0-9_.~-]+\/)+[A-Za-z0-9_.~-]*/g,
];

const prose = (text) => NOT_PROSE.reduce((t, re) => t.replace(re, " "), String(text ?? ""));

const count = (text, re) => text.match(re)?.length ?? 0;

// The language's letters over its letters plus Latin letters, in the prose only.
export function share(text, language) {
  const p = prose(text);
  const own = count(p, SCRIPTS[language.script]);
  const total = own + count(p, LATIN);
  return { own, letters: total, ratio: total ? own / total : 0 };
}

// The language with the most letters in the text. Ties go to the earlier row.
export function detect(text) {
  let best;
  for (const language of LANGUAGES) {
    const s = share(text, language);
    if (!best || s.own > best.own) best = { language, ...s };
  }
  return best;
}

export const languageFile = (env = process.env) =>
  env.EMPSTACK_LANGUAGE_FILE || join(homedir(), ".claude", "rules", "empstack-language.md");

// Every session loads the file, so it holds only the instruction. Its first
// words name the language for the hook too.
const OPENING = /^Reply to the user in ([^\s,.]+)/;

export const parseSettings = (text) => findLanguage(OPENING.exec(text)?.[1] ?? "");

export function readSettings(env = process.env) {
  try {
    return parseSettings(readFileSync(languageFile(env), "utf8"));
  } catch {
    return undefined;
  }
}

export const settingsText = (language, style) =>
  `Reply to the user in ${language.name}${style ? `, in this style: ${style}` : ""}. ` +
  "Keep code, paths, error messages and quoted English as they are. Write prompts and messages to other agents in English.\n";
