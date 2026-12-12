// The TokenEconomizer settings empstack writes into its global config.
import { json } from "../lines.mjs";
import { under } from "../paths.mjs";

// A pruned tool that is gone from the list cannot be called at all, so every tool the
// model sees without ToolSearch, plus the ones empstack's workflow depends on, is never pruned.
const PROTECT = [
  "Agent", "AskUserQuestion", "Bash", "Edit", "Glob", "Grep", "Read", "Skill", "ToolSearch", "Write",
  "SendUserFile", "SendMessage", "TaskStop", "TodoWrite", "TaskCreate", "TaskUpdate", "mcp__ccd_turn__*",
];

const unset = (config, key, old) => config[key] === undefined && config[old] === undefined;

// Each step runs once per machine, in order, and never changes a setting the person already has.
const DEFAULTS = [
  (config) => {
    const have = Array.isArray(config.toolprune_protect) ? config.toolprune_protect : [];
    return { ...config, toolprune_protect: [...have, ...PROTECT.filter((t) => !have.includes(t))] };
  },
  (config) => ({ ...config, ...(unset(config, "microskills", "inject") && { microskills: "envfacts" }) }),
];

export async function writeDefaults(home, io) {
  const marker = under(await io.stateRoot(), "te-defaults.json");
  const done = json(await io.read(marker))?.version ?? 0;
  if (done >= DEFAULTS.length) return;
  const file = under(home, "config.json");
  const text = await io.read(file);
  const before = text === undefined && !(await io.exists(file)) ? {} : json(text);
  // A config that does not parse is the person's to fix. It stays, and the defaults wait for the next session start.
  if (before === undefined) return;
  const after = DEFAULTS.slice(done).reduce((config, step) => step(config), before);
  const write = (path, value) => io.replace(path, `${JSON.stringify(value, null, 2)}\n`);
  if (JSON.stringify(after) !== JSON.stringify(before)) await write(file, after);
  await write(marker, { version: DEFAULTS.length });
}
