import { readFileSync } from "node:fs";
import { join } from "node:path";
import { claudeDir } from "./home.mjs";
import { parseSwitches } from "./switchboard.mjs";

export { parseSwitches, settingLines, valueFor } from "./switchboard.mjs";
export { switchLine } from "./switch-line.mjs";

export const switchesFile = (env = process.env) =>
  env.EMPSTACK_SWITCHES_FILE || join(claudeDir(env), "empstack", "switches.md");

export function readSwitchesText(env = process.env) {
  try {
    return readFileSync(switchesFile(env), "utf8");
  } catch {
    return "";
  }
}

export const readSwitches = (env = process.env) => parseSwitches(readSwitchesText(env));
