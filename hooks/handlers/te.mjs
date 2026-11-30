import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readJson, stateRoot } from "../lib/store.mjs";

const TE = fileURLToPath(new URL("../../te/scripts/te", import.meta.url));

// A pruned tool that is called directly fires no hook, so every tool the model
// sees without ToolSearch, plus the ones empstack's workflow depends on, is never pruned.
const PROTECT = [
  "Agent", "AskUserQuestion", "Bash", "Edit", "Glob", "Grep", "Read", "Skill", "ToolSearch", "Write",
  "SendUserFile", "SendMessage", "TaskStop", "TodoWrite", "TaskCreate", "TaskUpdate", "mcp__ccd_turn__*",
];

const teHome = () => process.env.TOKENECONOMIZER_HOME || join(homedir(), ".tokeneconomizer");

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
  renameSync(tmp, file);
}

const unset = (config, key, old) => config[key] === undefined && (old === undefined || config[old] === undefined);

// empstack's defaults for TokenEconomizer's global config. Each step runs once
// per machine, in order, and never changes a setting the person already has.
const DEFAULTS = [
  (config) => {
    const have = Array.isArray(config.toolprune_protect) ? config.toolprune_protect : [];
    return { ...config, toolprune_protect: [...have, ...PROTECT.filter((t) => !have.includes(t))] };
  },
  (config) => ({
    ...config,
    // Facts from failures that repeat across sessions, with no model calls.
    ...(unset(config, "microskills", "inject") && { microskills: "envfacts" }),
    // A repository's earlier Claude Code sessions are read once, with no model calls.
    ...(unset(config, "history_import") && { history_import: "on" }),
  }),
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
  if (JSON.stringify(after) !== JSON.stringify(before)) writeJson(file, after);
  writeJson(marker, { version: DEFAULTS.length });
}

// The deny list TokenEconomizer writes, in the nearest .claude/settings.local.json.
function prunedTools(cwd) {
  for (let dir = cwd; dir; ) {
    const deny = readJson(join(dir, ".claude", "settings.local.json"))?.permissions?.deny;
    if (Array.isArray(deny)) return { root: dir, deny: deny.filter((d) => typeof d === "string") };
    if (existsSync(join(dir, ".git"))) return;
    const up = dirname(dir);
    dir = up === dir ? undefined : up;
  }
}

function asked(query, tool) {
  const q = String(query ?? "").trim();
  if (q.startsWith("select:")) return q.slice(7).split(",").some((n) => n.trim() === tool);
  const words = q.toLowerCase().replace(/\+/g, " ").split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => tool.toLowerCase().includes(w));
}

export function PostToolUse(input) {
  if (input.tool_name !== "ToolSearch" || !input.cwd) return;
  const pruned = prunedTools(input.cwd);
  if (!pruned?.deny.length) return;
  const found = new Set(input.tool_response?.matches ?? []);
  const wanted = pruned.deny.filter((t) => !found.has(t) && asked(input.tool_input?.query, t));
  if (!wanted.length) return;
  spawnSync("sh", [TE, "--cwd", pruned.root, "toolprune", "restore", ...wanted], { timeout: 4000, stdio: "ignore" });
  const still = new Set(prunedTools(input.cwd)?.deny ?? []);
  const restored = wanted.filter((t) => !still.has(t));
  if (!restored.length) return;
  return {
    context: `[empstack] Tool pruning had left ${restored.join(", ")} out of this repository's sessions. It is restored now: run ToolSearch again to load it.`,
  };
}
