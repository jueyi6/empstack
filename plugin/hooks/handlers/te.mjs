import { existsSync } from "node:fs";
import { join } from "node:path";
import { teHome } from "../lib/home.mjs";
import { readJson, stateRoot, writeJson } from "../lib/store.mjs";

// A pruned tool that is gone from the list cannot be called at all, so every tool the
// model sees without ToolSearch, plus the ones empstack's workflow depends on, is never pruned.
const PROTECT = [
  "Agent", "AskUserQuestion", "Bash", "Edit", "Glob", "Grep", "Read", "Skill", "ToolSearch", "Write",
  "SendUserFile", "SendMessage", "TaskStop", "TodoWrite", "TaskCreate", "TaskUpdate", "mcp__ccd_turn__*",
];

const unset = (config, key, old) => config[key] === undefined && (old === undefined || config[old] === undefined);

// Each step runs once per machine, in order, and never changes a setting the person already has.
// history_import is on in TokenEconomizer's own defaults: te-hook runs beside this hook and can read the config first.
const DEFAULTS = [
  (config) => {
    const have = Array.isArray(config.toolprune_protect) ? config.toolprune_protect : [];
    return { ...config, toolprune_protect: [...have, ...PROTECT.filter((t) => !have.includes(t))] };
  },
  (config) => ({ ...config, ...(unset(config, "microskills", "inject") && { microskills: "envfacts" }) }),
];

export function SessionStart() {
  const marker = join(stateRoot(), "te-defaults.json");
  const done = readJson(marker)?.version ?? 0;
  if (done >= DEFAULTS.length) return;
  const file = join(teHome(), "config.json");
  const before = existsSync(file) ? readJson(file) : {};
  // A config that does not parse is the person's to fix. It stays, and the
  // defaults wait for the next session start.
  if (before === undefined) return;
  const after = DEFAULTS.slice(done).reduce((config, step) => step(config), before);
  if (JSON.stringify(after) !== JSON.stringify(before)) writeJson(file, after, 2);
  writeJson(marker, { version: DEFAULTS.length }, 2);
}
