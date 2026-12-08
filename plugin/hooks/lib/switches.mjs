import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import * as paths from "./paths.mjs";
import { parseSwitches } from "./switchboard.mjs";

export { parseSwitches, settingLines, valueFor } from "./switchboard.mjs";
export { switchLine } from "./switch-line.mjs";

export const switchesFile = (env = process.env) => paths.switchesFile(env, homedir());

export function readSwitchesText(env = process.env) {
  try {
    return readFileSync(switchesFile(env), "utf8");
  } catch {
    return "";
  }
}

export const readSwitches = (env = process.env) => parseSwitches(readSwitchesText(env));
