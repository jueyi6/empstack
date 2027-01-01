import { windowOf } from "./compaction.mjs";
import { mcpIdleName, parseKeep, parseMcpIdle } from "./mcp-idle.mjs";
import { SESSIONS } from "./skill-listing.mjs";
import { switchLine, switchName } from "./switch-line.mjs";

export const MODELS = ["haiku", "sonnet", "opus", "fable"];
// The companies whose models run as guests (hooks/guests.ts).
export const COMPANIES = ["gpt", "gemini"];
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

export { MODEL_IDS } from "./model-key.mjs";

const AUTOCOMPACT_LINE = /^(haiku|sonnet|opus|fable) autocompact$/;
const LEGACY_AUTOCOMPACT_LINE = /^(haiku|sonnet|opus|fable) window$/;
// What a company's name alone stands for.
const GUEST_MODEL_LINE = /^(gpt|gemini) model$/;
// Who draws a picture for the image tool: one of Google's image models by name, gpt for the one in Codex, or none.
const IMAGE_LINE = "image model";
export const isImageModel = (value) => ["auto", "off", "gpt"].includes(value) || (value !== "gemini" && guestOf(value) === "gemini");
// Where an agent type's subagents auto-compact (`worker autocompact`): a spawn runs on a copy registered at that size (hooks/spawn.ts).
// A guest model's size reads the same way, since only its company says which names are models (lib/hub.mjs).
const AGENT_AUTOCOMPACT_LINE = /^(\S+) autocompact$/;
const DROPPED_LINE = /^(haiku|sonnet|opus|fable) subagent autocompact$/;
// Switches that are gone: a leftover line is ignored.
const DROPPED_NAMES = new Set(["workflow", "auto prune", "adaptive prune", "bulk reads"]);

// empstack's own subagent type; spawned as `empstack:worker`.
export const WORKER = "worker";

const RENAMED = {
  pane: "sidebar",
  approval: "subagent approval",
  "side fixes": "autonomous scope",
  "poteto-agent autocompact": `${WORKER} autocompact`,
  "skill fold": "skill pruning",
  "skill fold sessions": "skill pruning sessions",
};

export function currentName(name) {
  if (Object.hasOwn(RENAMED, name)) return RENAMED[name];
  const [, model] = LEGACY_AUTOCOMPACT_LINE.exec(name) ?? [];
  return model && `${model} autocompact`;
}

// An autocompact value: 100k or more, or auto (the sidebar also says default). Anything else reads as no line.
export function autocompactValue(raw) {
  const v = raw.trim().toLowerCase();
  if (v === "auto" || v === "default") return "auto";
  const w = windowOf(v);
  return typeof w === "number" ? w : undefined;
}

const SETTINGS = {
  mode: { key: "mode", fallback: "balanced", options: ["solo", "focused", "balanced", "swarm"] },
  "subagent approval": { key: "approval", fallback: "off", options: ["on", "off"] },
  "nested subagents": { key: "nestedSubagents", fallback: "autopilot", options: ["on", "autopilot", "off"] },
  "nested sessions start sessions": { key: "nestedSessionStarts", fallback: "forbid", options: ["allow", "forbid"] },
  "sessions start on any turn": { key: "sessionStartsAnyTurn", fallback: "off", options: ["on", "off"] },
  "autonomous scope": { key: "autonomousScope", fallback: "goal", options: ["goal", "nearby"], legacy: { __proto__: null, all: "nearby" } },
  sidebar: { key: "sidebar", fallback: "start", options: ["start", "off"], legacy: { __proto__: null, on: "start", empstack: "start" } },
  "sidebar language": { key: "sidebarLanguage", fallback: "auto", options: ["auto", "english", "korean"] },
  "adaptive autocompact": { key: "adaptiveAutocompact", fallback: "on", options: ["on", "off"] },
  "adaptive idle compaction": { key: "adaptiveIdle", fallback: "off", options: ["on", "off"] },
  "prose check": { key: "proseCheck", fallback: "on", options: ["on", "off"] },
  "serial reads": { key: "serialReads", fallback: "on", options: ["on", "off"] },
  "file collisions": { key: "fileCollisions", fallback: "on", options: ["on", "off"] },
  "bug review": { key: "bugReview", fallback: "on", options: ["on", "off"] },
  "skill pruning": { key: "skillPruning", fallback: "on", options: ["on", "off"] },
  "skill security check": { key: "skillCheck", fallback: "on", options: ["on", "off"] },
  "secret masking": { key: "secretMasking", fallback: "on", options: ["on", "off"] },
  "tool output fold": { key: "toolOutputFold", fallback: "on", options: ["on", "off"] },
  "claude fallback": { key: "claudeFallback", fallback: "on", options: ["on", "off"] },
  "system prompt overlay": { key: "promptOverlay", fallback: "on", options: ["on", "off"] },
  memory: { key: "memory", fallback: "off", options: ["on", "off"] },
  "cli update": { key: "cliUpdate", fallback: "on", options: ["on", "off"] },
};

// `memory check: 7 days`, the time between two checks of the memory, or off, which is 0 here.
// Of 10 facts of one repository whose end could be dated, 9 were stale within 7 days (median 5).
export const CHECK_DAYS = 7;
export function checkDays(raw) {
  const value = raw.trim().toLowerCase();
  const days = value === "off" ? 0 : Number(/^(\d{1,3})(?:\s*d(?:ays?)?)?$/.exec(value)?.[1] ?? NaN);
  return days >= 1 || value === "off" ? days : undefined;
}
export const checkDaysName = (days) => (days === 0 ? "off" : days === 1 ? "1 day" : `${days} days`);

// `skill security check: on opus medium`: on or off, then who reads a skill and how hard. Each part may be left out.
export const SKILL_CHECK = "skill security check";
export const READER_EFFORTS = ["low", "medium", "high"];
export const READERS = ["opus", "sonnet", "haiku", "fable"];
function parseReader(raw) {
  const [model = "opus", effort = "medium", ...rest] = raw.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return !rest.length && READERS.includes(model) && READER_EFFORTS.includes(effort) ? { model, effort } : undefined;
}
function parseSkillCheck(raw) {
  const [, skillCheck, reader] = /^(?:(on|off)(?:\s+|$))?(.*)$/.exec(raw.trim().toLowerCase());
  const read = parseReader(reader);
  return read && { skillCheck: skillCheck ?? "on", skillCheckModel: read.model, skillCheckEffort: read.effort };
}

// The switches that hold something else than one of a few words. `read` gives what a line sets, undefined for one that does not read, and `fallback`
// what holds then or with no line. `write` words it for the file, where the sidebar takes a typed value.
const VALUES = {
  [SKILL_CHECK]: { fallback: parseSkillCheck(""), read: parseSkillCheck },
  "skill pruning sessions": {
    fallback: { skillPruningSessions: SESSIONS },
    read(raw) {
      const count = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : 0;
      return count >= 1 && count <= 200 ? { skillPruningSessions: count } : undefined;
    },
    write: ({ skillPruningSessions }) => String(skillPruningSessions),
  },
  "memory check": {
    fallback: { memoryCheckDays: CHECK_DAYS },
    read(raw) {
      const memoryCheckDays = checkDays(raw);
      return memoryCheckDays === undefined ? undefined : { memoryCheckDays };
    },
    write: ({ memoryCheckDays }) => checkDaysName(memoryCheckDays),
  },
  // No line, or a value that is neither a time nor off, leaves the desktop app alone.
  "mcp idle": {
    fallback: { mcpIdle: undefined },
    read(raw) {
      const setting = parseMcpIdle(raw);
      return setting ? { mcpIdle: mcpIdleName(setting) } : undefined;
    },
  },
  "mcp idle keep": { fallback: { mcpIdleKeep: [] }, read: (raw) => ({ mcpIdleKeep: parseKeep(raw) }) },
  [IMAGE_LINE]: {
    fallback: { imageModel: undefined },
    read(raw) {
      const value = raw.trim().toLowerCase();
      return isImageModel(value) ? { imageModel: value === "auto" ? undefined : value } : undefined;
    },
  },
};

// A value typed for a switch that `VALUES` words, as its line holds it; undefined for one that does not read.
export function lineValue(name, typed) {
  const { read, write } = VALUES[name];
  const value = read(typed);
  return value && write(value);
}

export const SETTING_OPTIONS = Object.fromEntries(Object.values(SETTINGS).map((s) => [s.key, s.options]));

// A comment starts with `#` at line start or ` #`.
export const settingLines = (text) =>
  text
    .split(/\r?\n/)
    .map((l) => l.replace(/(^|\s)#.*$/, "").trim())
    .filter((l) => l.includes(":"));

const AUTO = Object.freeze({ model: "auto" });

// A seat is { model, effort?, autocompact? }: model is "auto", "inherit", one the Agent tool accepts or a guest model (hooks/guests.ts); effort only with a named model.
// A switch holds one seat or a list for a panel. isSeat tells an invalid seat (a size under 100k included), which reads as auto.
export const isSeat = (raw) => parseSeat(raw) !== AUTO || /^auto$/i.test(raw.trim());

// A guest model is another company's. The company's name alone is its default model. Google serves Gemma beside Gemini. /model gives the name as it was typed.
const GUEST = /^(?:(gpt|gemini)(?:-[a-z0-9][a-z0-9.-]*)?|gemma-[a-z0-9][a-z0-9.-]*)$/i;
export const guestOf = (model) => {
  const match = typeof model === "string" && GUEST.exec(model);
  return match ? (match[1]?.toLowerCase() ?? "gemini") : undefined;
};

const BUG_REVIEWER = "bug reviewer";

function parseSeat(raw) {
  const tokens = raw.trim().toLowerCase().split(/\s+/);
  const last = windowOf(tokens.at(-1) ?? "");
  const autocompact = typeof last === "number" ? last : undefined;
  if (autocompact !== undefined) tokens.pop();
  const [model, effort, ...rest] = tokens;
  const isNamed = MODELS.includes(model) || guestOf(model) !== undefined;
  if (rest.length || !(isNamed || model === "auto" || model === "inherit") || (effort !== undefined && !(isNamed && EFFORTS.includes(effort)))) return AUTO;
  return { model, ...(effort && { effort }), ...(autocompact && { autocompact }) };
}

export function parseSwitches(text) {
  const out = Object.fromEntries(Object.values(SETTINGS).map((s) => [s.key, s.fallback]));
  for (const { fallback } of Object.values(VALUES)) Object.assign(out, fallback);
  const models = new Map();
  const autocompact = {};
  const agentAutocompact = new Map();
  const guestModel = {};
  const unreadable = new Map();
  const lines = settingLines(text).map((line) => {
    const at = line.indexOf(":");
    const name = switchName(line.slice(0, at));
    return { name: currentName(name) ?? name, isLegacy: currentName(name) !== undefined, raw: line.slice(at + 1) };
  });
  for (const { name, raw } of [...lines.filter((l) => l.isLegacy), ...lines.filter((l) => !l.isLegacy)]) {
    const setting = Object.hasOwn(SETTINGS, name) ? SETTINGS[name] : undefined;
    const [, model] = AUTOCOMPACT_LINE.exec(name) ?? [];
    const [, agent] = model ? [] : (AGENT_AUTOCOMPACT_LINE.exec(name) ?? []);
    unreadable.delete(name);
    if (Object.hasOwn(VALUES, name)) {
      const read = VALUES[name].read(raw);
      Object.assign(out, read ?? VALUES[name].fallback);
      if (!read) unreadable.set(name, raw.trim());
    } else if (setting) {
      const written = raw.trim().toLowerCase();
      const value = setting.legacy?.[written] ?? written;
      out[setting.key] = setting.options.includes(value) ? value : setting.fallback;
      if (!setting.options.includes(value)) unreadable.set(name, raw.trim());
    } else if (model) {
      const value = autocompactValue(raw);
      if (value === undefined) {
        delete autocompact[model];
        unreadable.set(name, raw.trim());
      } else autocompact[model] = value;
    } else if (GUEST_MODEL_LINE.test(name)) {
      const [company] = name.split(" ");
      const value = raw.trim().toLowerCase();
      const isOwn = guestOf(value) === company && value !== company;
      if (isOwn) guestModel[company] = value;
      else delete guestModel[company];
      if (!isOwn && value !== "auto") unreadable.set(name, raw.trim());
    } else if (agent) {
      const value = autocompactValue(raw);
      if (typeof value === "number") agentAutocompact.set(agent, value);
      else agentAutocompact.delete(agent);
      if (value === undefined) unreadable.set(name, raw.trim());
    } else if (DROPPED_LINE.test(name) || DROPPED_NAMES.has(name)) {
    } else {
      const seats = raw.split(",");
      models.set(name, seats.length > 1 ? seats.map(parseSeat) : parseSeat(raw));
      if (!seats.every(isSeat)) unreadable.set(name, raw.trim());
    }
  }
  return { ...out, models, autocompact, agentAutocompact, guestModel, unreadable };
}

export const readSwitches = async (io) => parseSwitches((await io.read(await io.switchesFile())) ?? "");

export const SETTING_NAMES = Object.keys(SETTINGS);
export const currentValue = (name, value) => (Object.hasOwn(SETTINGS, name) ? SETTINGS[name].legacy?.[value.trim().toLowerCase()] : undefined);
export const isAutocompactLine = (name) => AUTOCOMPACT_LINE.test(currentName(name) ?? name);
export const isValueLine = (name) => Object.hasOwn(VALUES, name) || GUEST_MODEL_LINE.test(name);
// `adaptive autocompact` is a setting, not an agent type's size.
export const isAgentAutocompactLine = (name) => !isAutocompactLine(name) && !Object.hasOwn(SETTINGS, name) && AGENT_AUTOCOMPACT_LINE.test(name);
// An agent type a `<type> autocompact` line can name: one word, no colon or markup, not a model name.
export const isAgentTypeName = (type) =>
  !type.includes(":") && switchName(type) === type.toLowerCase() && isAgentAutocompactLine(`${switchName(type)} autocompact`);

// Where a subagent of `type` auto-compacts: for worker the size its seat names first, then its type's line.
export const agentSize = (board, type, prompt) =>
  (type === WORKER ? valueFor(board.models, prompt).autocompact : undefined) ?? board.agentAutocompact.get(type.toLowerCase());

export const sizeName = (tokens) =>
  tokens % 1_000_000 === 0 ? `${tokens / 1_000_000}M` : tokens % 1_000 === 0 ? `${tokens / 1_000}k` : String(tokens);

export function valueFor(models, prompt) {
  const name = switchLine(prompt);
  // A board written before `bug reviewer` pinned that work as `verifier`.
  return lookup(models, name) ?? (name === BUG_REVIEWER ? lookup(models, "verifier") : undefined) ?? lookup(models, "default") ?? AUTO;
}

// The switch for `claude` commands in the shell. They are no subagents, so a pinned `default` leaves them alone.
export const CLAUDE_CALLS = "claude -p";
export const claudeCallValue = (models) => lookup(models, CLAUDE_CALLS) ?? AUTO;

function lookup(models, name) {
  if (!name) return undefined;
  if (models.has(name)) return seatOf(models.get(name));
  const seat = /^(.*\S)\s+(\d+)$/.exec(name);
  if (seat && models.has(seat[1])) return seatOf(models.get(seat[1]), Number(seat[2]));
}

function seatOf(value, seat) {
  if (!Array.isArray(value)) return value;
  return (seat && value[seat - 1]) || AUTO;
}
