import { LANGUAGES, findLanguage, settingsText } from "./language-names.mjs";

export { LANGUAGES, findLanguage, settingsText };

export const HEAD = "[empstack language]";
export const REPLY_LETTERS = 30;
export const MINIMUM = 0.25;

// A prompt that asks for a translation or names a Latin-script language, whose letters all count against the reply. Per script, the words for "English" and "translate".
const ELSEWHERE = /\b(?:English|French|German|Spanish|Portuguese|Italian|Vietnamese|Indonesian|translat\w*)\b|영어|영문|번역|프랑스어|불어|독일어|스페인어|포르투갈어|이탈리아어|베트남어|인도네시아어|英語|英语|英文|英訳|翻訳|翻译|翻譯|английск|англійськ|енглеск|перев[её]д|перевести|переклад|превод|αγγλικ|μετάφρασ|μεταφρασ|إنجليزي|ترجم|انگلیسی|انگریزی|אנגלית|תרגם|תרגום|อังกฤษ|แปล|अंग्रे|इंग्रजी|अनुवाद/i;
export const asksOtherLanguage = (text) => ELSEWHERE.test(text);

const letters = (script) => new RegExp(`(?=\\p{L})${script}`, "gu");

// Script -> letters. Latin-script languages are left out: their letters cannot be told from English.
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

export const label = (language) => `${language.name} (${language.names[0]})`;

const NOT_PROSE = [
  /<!--[\s\S]*?(-->|$)/g,
  /(```|~~~)[\s\S]*?(\1|$)/g,
  /`[^`\n]*`/g,
  // Quoted text is kept as it is, as the rewrite note says.
  /^[ \t]*>.*$/gm,
  /"[^"\n]*"|“[^”\n]*”/g,
  /\b(?:https?|ftp|file):\/\/\S+|\bwww\.\S+/g,
  /\b[A-Za-z]:[\\/][^\s)\]>"'`]*/g,
  // The lookbehind starts a match only where a run of name characters starts:
  // trying every offset of a long run with no slash took seconds.
  /(?<![A-Za-z0-9_.~-])(?:~|\.{1,2})?[\\/]?(?:[A-Za-z0-9_.~-]+[\\/])+[A-Za-z0-9_.~-]*/g,
];

const prose = (text) => NOT_PROSE.reduce((t, re) => t.replace(re, " "), String(text ?? ""));

const count = (text, re) => text.match(re)?.length ?? 0;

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
