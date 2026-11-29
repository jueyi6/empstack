#!/usr/bin/env node
// node set.mjs             show the setting and the supported languages
// node set.mjs <language>  turn the reply check on for it
// node set.mjs off         turn it off
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { LANGUAGES, findLanguage, label, languageFile, settingsText } from "../../hooks/lib/language.mjs";

const file = languageFile();
const name = (process.argv[2] ?? "").trim();
const before = existsSync(file) ? readFileSync(file, "utf8").trim() : undefined;
const supported = `Supported: ${LANGUAGES.map(label).join(", ")}.`;
const latin = "Languages written in Latin letters (Spanish, French, Vietnamese, ...) are not supported: their letters cannot be told from English.";

console.log(before === undefined ? "The reply check is off." : `The reply check is on: ${before} (${file}).`);

if (!name) {
  console.log(`${supported}\n${latin}`);
} else if (name.toLowerCase() === "off") {
  if (before !== undefined) rmSync(file);
  console.log(before === undefined ? "Nothing to turn off." : "Turned off.");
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
