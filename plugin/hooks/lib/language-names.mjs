// Chinese comes before Japanese, so Han alone reads as Chinese and text with kana as Japanese.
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

// language.json, which /empstack:language writes.
export const settingsText = (language) => `${JSON.stringify({ language: language.name })}
`;
export function languageOf(text) {
  try {
    return findLanguage(JSON.parse(text).language ?? "");
  } catch {
    return undefined;
  }
}
export const readLanguage = async (io) => languageOf(await io.read(await io.languageFile()));
