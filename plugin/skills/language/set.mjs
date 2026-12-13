#!/usr/bin/env node
// node set.mjs             show the setting and the supported languages
// node set.mjs <language>  turn the reply check on for it
// node set.mjs off         turn it off
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { LANGUAGES, findLanguage, label, settingsText } from "../../hooks/lib/language.mjs";
import { languageFile, readSettings } from "../../hooks/lib/language-file.mjs";

const file = languageFile();
const name = process.argv.slice(2).join(" ").trim();
const exists = existsSync(file);
const current = readSettings();
const supported = `Supported: ${LANGUAGES.map(label).join(", ")}.`;
const latin = "Languages written in Latin letters (Spanish, French, Vietnamese, ...) are not supported: their letters cannot be told from English.";

// "Simplified Chinese": a name made of words, one of which names a language.
function oneOf(found) {
  return new Set(found).size === 1 ? found[0] : undefined;
}

console.log(
  current ? `The reply check is on: ${current.name} (${file}).` : exists ? `The reply check is off: ${file} names no supported language.` : "The reply check is off.",
);

if (!name) {
  console.log(`${supported}\n${latin}`);
} else if (name.toLowerCase() === "off") {
  if (exists) rmSync(file);
  console.log(exists ? "Turned off." : "Nothing to turn off.");
} else {
  const language = findLanguage(name) ?? oneOf(name.split(/\s+/).map(findLanguage).filter(Boolean));
  if (!language) {
    console.log(`Not supported: ${name}.\n${supported}\n${latin}`);
    process.exit(2);
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, settingsText(language));
  console.log(`Turned on for ${language.name}.`);
}
