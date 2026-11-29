import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// The values the Agent tool accepts.
const MODELS = new Set(["sonnet", "opus", "haiku", "fable"]);
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);

const SETTINGS = {
  mode: { key: "mode", fallback: "balanced", parse: oneOf("solo", "focused", "balanced", "swarm") },
  approval: { key: "approval", fallback: "off", parse: oneOf("on", "off") },
  "nested subagents": { key: "nestedSubagents", fallback: "autopilot", parse: oneOf("off", "autopilot", "on") },
  "side fixes": { key: "sideFixes", fallback: "goal", parse: oneOf("goal", "all") },
};

const SWITCH_LINE = /^[ \t]*Switch:[ \t]*(.+)$/m;

function oneOf(...allowed) {
  return (v) => (allowed.includes(v) ? v : undefined);
}

export const switchesFile = (env = process.env) =>
  env.EMPSTACK_SWITCHES_FILE || join(homedir(), ".claude", "empstack", "switches.md");

export function readSwitchesText(env = process.env) {
  try {
    return readFileSync(switchesFile(env), "utf8");
  } catch {
    return "";
  }
}

export const readSwitches = (env = process.env) => parseSwitches(readSwitchesText(env));

// Each `name: value` line with its comment removed. A comment is a line that
// starts with `#`, or ` #` and what follows it.
export const settingLines = (text) =>
  text
    .split(/\r?\n/)
    .map((l) => l.replace(/(^|\s)#.*$/, "").trim())
    .filter((l) => l.includes(":"));

const switchName = (s) =>
  s
    .replace(/[`*]/g, "")
    .replace(/\.$/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

// A value is "auto", "inherit", { model, effort? }, or a list of those for a
// panel. Anything the Agent tool would reject reads as "auto".
function parseValue(raw) {
  const v = raw.trim().toLowerCase();
  if (v === "inherit") return "inherit";
  const [model, effort, ...rest] = v.split(/\s+/);
  if (rest.length || !MODELS.has(model) || (effort !== undefined && !EFFORTS.has(effort))) return "auto";
  return effort ? { model, effort } : { model };
}

export function parseSwitches(text) {
  const out = Object.fromEntries(Object.values(SETTINGS).map((s) => [s.key, s.fallback]));
  const models = new Map();
  for (const line of settingLines(text)) {
    const at = line.indexOf(":");
    const name = switchName(line.slice(0, at));
    const raw = line.slice(at + 1);
    const setting = SETTINGS[name];
    if (setting) out[setting.key] = setting.parse(raw.trim().toLowerCase()) ?? setting.fallback;
    else models.set(name, raw.includes(",") ? raw.split(",").map(parseValue) : parseValue(raw));
  }
  return { ...out, models };
}

// The name on a brief's `Switch:` line, lowercased with backticks, asterisks and
// a closing period dropped. A panel seat stays on the end: "arena runners 2".
export function switchLine(prompt) {
  const line = SWITCH_LINE.exec(String(prompt ?? ""))?.[1];
  return line && switchName(line);
}

// The value for the switch a brief names. No line or an unknown name reads the
// `default` switch.
export function valueFor(models, prompt) {
  return lookup(models, switchLine(prompt)) ?? lookup(models, "default") ?? "auto";
}

function lookup(models, name) {
  if (!name) return undefined;
  if (models.has(name)) return seatOf(models.get(name));
  const seat = /^(.*\S)\s+(\d+)$/.exec(name);
  if (seat && models.has(seat[1])) return seatOf(models.get(seat[1]), Number(seat[2]));
}

// A panel list needs a seat. No seat, or a seat past the list's end, is "auto".
function seatOf(value, seat) {
  if (!Array.isArray(value)) return value;
  return (seat && value[seat - 1]) || "auto";
}
