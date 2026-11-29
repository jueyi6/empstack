#!/usr/bin/env node
// node set.mjs                     show the settings file and the supported languages
// node set.mjs <language> [style]  write it
// node set.mjs off                 remove it
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { LANGUAGES, findLanguage, label, languageFile, parseSettings, settingsText } from "../../hooks/lib/language.mjs";

const file = languageFile();
const [name, ...styleWords] = process.argv.slice(2);
const before = existsSync(file) ? readFileSync(file, "utf8") : undefined;
const supported = `Supported: ${LANGUAGES.map(label).join(", ")}.`;
const latin = "Languages written in Latin letters (Spanish, French, Vietnamese, ...) are not supported: their letters cannot be told from English.";

console.log(before === undefined ? `No reply language is set (${file} does not exist).` : `Current ${file}:\n${before}`);

if (!name) {
  console.log(`${supported}\n${latin}`);
} else if (name.toLowerCase() === "off") {
  if (before !== undefined) rmSync(file);
  console.log(before === undefined ? "Nothing to remove." : `Removed ${file}.`);
} else {
  const language = findLanguage(name);
  if (!language) {
    console.log(`Not supported: ${name}.\n${supported}\n${latin}`);
    process.exit(2);
  }
  const text = settingsText(language, styleWords.join(" ").trim(), parseSettings(before ?? "")?.minimum);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  console.log(`Wrote ${file}:\n${text}`);
}
