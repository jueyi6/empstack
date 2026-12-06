#!/usr/bin/env node
// node set.mjs             show the setting and the supported languages
// node set.mjs <language>  turn the reply check on for it
// node set.mjs off         turn it off
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { LANGUAGES, findLanguage, label, settingsText } from "../../hooks/lib/language.mjs";
import { languageFile, readSettings } from "../../hooks/lib/language-file.mjs";

const file = languageFile();
const name = (process.argv[2] ?? "").trim();
const exists = existsSync(file);
const current = readSettings();
const supported = `Supported: ${LANGUAGES.map(label).join(", ")}.`;
const latin = "Languages written in Latin letters (Spanish, French, Vietnamese, ...) are not supported: their letters cannot be told from English.";

console.log(
  current ? `The reply check is on: ${current.name} (${file}).` : exists ? `The reply check is off: ${file} names no supported language.` : "The reply check is off.",
);

if (!name) {
  console.log(`${supported}\n${latin}`);
} else if (name.toLowerCase() === "off") {
  if (exists) rmSync(file);
  console.log(exists ? "Turned off." : "Nothing to turn off.");
} else {
  const language = findLanguage(name);
  if (!language) {
    console.log(`Not supported: ${name}.\n${supported}\n${latin}`);
    process.exit(2);
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, settingsText(language));
  console.log(`Turned on for ${language.name}.`);
}
