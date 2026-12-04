import { readFileSync } from "node:fs";
import { join } from "node:path";
import { claudeDir } from "./home.mjs";
import { findLanguage } from "./language-names.mjs";

// Outside ~/.claude/rules so no session loads it.
export const languageFile = (env = process.env) =>
  env.EMPSTACK_LANGUAGE_FILE || join(claudeDir(env), "empstack", "language.json");

export function readSettings(env = process.env) {
  try {
    return findLanguage(JSON.parse(readFileSync(languageFile(env), "utf8")).language ?? "");
  } catch {
    return undefined;
  }
}
