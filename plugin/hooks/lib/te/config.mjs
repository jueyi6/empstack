// plugin/config.py, for the settings the hooks read: the defaults, then the global file, the repository's file and the environment, each over the last.
import { json } from "../lines.mjs";
import { isObject, pyFloat, pyInt, strip } from "./py.mjs";

const word = (v) => strip(String(v)).toLowerCase();

// A reader gives the value a setting takes, undefined for one it refuses.
const ON = new Set(["on", "true", "yes", "1", "enable", "enabled"]);
const OFF = new Set(["off", "false", "no", "0", "disable", "disabled"]);
const flag = (v) => (typeof v === "boolean" ? v : ["1", "true", "yes", "on"].includes(word(v)));
const oneOf = (...values) => (v) => values.find((value) => value === strip(String(v)));
const mechanism = (on, ...values) => (v) => oneOf("off", ...values)(ON.has(word(v)) ? on : OFF.has(word(v)) ? "off" : v);
const name = (v) => (typeof v === "string" ? strip(v) : undefined);
const items = (v) => (Array.isArray(v) ? v : String(v).split(",")).map((item) => strip(String(item))).filter(Boolean);
// A number as config.py takes it: a number as it is, a string as float() (a threshold) or int() (a count) reads it.
const number = (v, read) => (typeof v === "number" ? v : typeof v === "string" ? read(v) : NaN);
const within = (low, high, isWhole, read = pyFloat) => (v) => {
  const n = number(v, read);
  return n >= low && n <= high && Number.isFinite(n) && (!isWhole || Number.isInteger(n)) ? n : undefined;
};
const whole = within(1, Infinity, true);
const count = within(1, Infinity, true, pyInt);
const allOf = (items, isKnown) => (items.every(isKnown) ? items : undefined);

// `tool=role`, as [lower-cased tool or glob, the built-in tool of that role].
const ROLES = { shell: "bash", edit: "edit", read: "read" };
const role = (entry) => {
  const at = entry.lastIndexOf("=");
  return [word(entry.slice(0, Math.max(at, 0))), ROLES[word(entry.slice(at + 1))]];
};

const guard = mechanism("nudge", "nudge", "stop");
const SETTINGS = {
  enabled: [true, flag],
  shadow: [false, flag],
  mode: ["auto", oneOf("auto", "interactive", "headless")],
  microskills: ["off", mechanism("envfacts+distiller", "envfacts", "envfacts+distiller", "distiller")],
  toolprune: ["auto", mechanism("auto", "propose", "auto")],
  loopguard: ["nudge", (v) => guard(word(v) === "guard" ? "stop" : v)],
  loopguard_aggr: ["default", oneOf("conservative", "default", "aggressive")],
  loopguard_nudges: [1, count],
  repomap: ["off", mechanism("on", "on", "start")],
  loopguard_single_pass: [false, flag],
  paid_model: ["", name],
  claude_paid_model: ["", name],
  claude_paid_effort: ["", oneOf("", "low", "medium", "high", "xhigh", "max")],
  local_model: ["off", oneOf("off", "fm")],
  local_roles: [["judge"], (v) => allOf(items(v), (name) => ["judge", "nudge", "proposer"].includes(name))],
  tool_roles: [[], (v) => allOf(items(v).map(role), ([tool, builtIn]) => tool && builtIn)],
};
const THRESHOLDS = {
  min_turns: whole, edit_churn: whole, distinct_edit_files: whole, error_outputs: whole, stagnation: within(0, 1), envelope_pct: within(1, 100), envelope_margin: within(0.1, Infinity),
  envelope_min_samples: whole, backstop_mult: within(0.1, Infinity), judge_confidence: within(0, 1), gate_min_turns: whole, gate_error_outputs: whole,
};

// Names from before the mechanisms were renamed. In one source the new name wins.
const OLD = { inject: "microskills", untool: "toolprune", spiral: "loopguard", spiral_aggr: "loopguard_aggr", spiral_nudges: "loopguard_nudges", spiral_thresholds: "loopguard_thresholds" };
const isOld = (key) => Object.hasOwn(OLD, key) || key.startsWith("spiral.");

const SETTING_ENV = [
  "TE_MODE", "TE_SHADOW", "TE_LOCAL_MODEL", "TE_LOCAL_ROLES", "TE_INJECT", "TE_UNTOOL", "TE_SPIRAL", "TE_SPIRAL_AGGR", "TE_SPIRAL_NUDGES", "TE_MICROSKILLS", "TE_TOOLPRUNE", "TE_TOOL_ROLES",
  "TE_LOOPGUARD", "TE_LOOPGUARD_AGGR", "TE_LOOPGUARD_NUDGES", "TE_REPOMAP", "TE_SPIRAL_THRESHOLDS", "TE_LOOPGUARD_THRESHOLDS",
  "TE_LOOPGUARD_SINGLE_PASS", "TE_PAID_MODEL", "TE_CLAUDE_PAID_MODEL", "TE_CLAUDE_PAID_EFFORT",
];
const REPO_ENV = ["TOKENECONOMIZER_REPO", "GIT_CEILING_DIRECTORIES", "HOME", "USERPROFILE"];
export const ENV = [...SETTING_ENV, ...REPO_ENV, "CLAUDE_CODE_SESSION_ATTENDED", "CLAUDE_CODE_ENTRYPOINT"];
const fromEnv = (env) =>
  Object.fromEntries(SETTING_ENV.filter((name) => env[name]).map((name) => [name.slice(3).toLowerCase(), name.endsWith("_THRESHOLDS") ? json(env[name]) : env[name]]));

export function config(globalFile, repoFile, env = {}) {
  const out = { ...Object.fromEntries(Object.entries(SETTINGS).map(([key, [fallback]]) => [key, fallback])), loopguard_thresholds: {} };
  const pin = (name, value) => {
    const read = Object.hasOwn(THRESHOLDS, name) ? THRESHOLDS[name](value) : undefined;
    if (read !== undefined) out.loopguard_thresholds[name] = read;
  };
  for (const source of [globalFile, repoFile, fromEnv(env)].filter(isObject)) {
    const entries = Object.entries(source);
    for (const [name, value] of [...entries.filter(([key]) => isOld(key)), ...entries.filter(([key]) => !isOld(key))]) {
      const threshold = /^(?:loopguard|spiral)\.(.*)$/s.exec(name);
      const key = Object.hasOwn(OLD, name) ? OLD[name] : name;
      if (threshold) pin(threshold[1], value);
      else if (key === "loopguard_thresholds") for (const entry of isObject(value) ? Object.entries(value) : []) pin(...entry);
      else if (Object.hasOwn(SETTINGS, key)) out[key] = SETTINGS[key][1](value) ?? out[key];
    }
  }
  return out;
}

// Whether nobody is at Claude Code's own UI: the `mode` setting, else what Claude Code says of the session.
export function isHeadless({ mode }, env) {
  if (mode !== "auto") return mode === "headless";
  const attended = strip(env.CLAUDE_CODE_SESSION_ATTENDED ?? "");
  return attended === "0" || (attended !== "1" && (env.CLAUDE_CODE_ENTRYPOINT ?? "").startsWith("sdk"));
}
