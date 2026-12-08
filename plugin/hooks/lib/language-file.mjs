import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import * as paths from "./paths.mjs";
import { languageOf } from "./language-names.mjs";

// Outside ~/.claude/rules so no session loads it.
export const languageFile = (env = process.env) => paths.languageFile(env, homedir());

export function readSettings(env = process.env) {
  try {
    return languageOf(readFileSync(languageFile(env), "utf8"));
  } catch {
    return undefined;
  }
}
