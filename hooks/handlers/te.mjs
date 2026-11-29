import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stateRoot } from "../lib/store.mjs";

const TE = fileURLToPath(new URL("../../vendor/tokeneconomizer/scripts/te", import.meta.url));

// A pruned tool that is called directly fires no hook, so every tool the model
// sees without ToolSearch, plus the ones empstack's workflow depends on, is never pruned.
const PROTECT = [
  "Agent", "AskUserQuestion", "Bash", "Edit", "Glob", "Grep", "Read", "Skill", "ToolSearch", "Write",
  "SendUserFile", "SendMessage", "TaskStop", "TodoWrite", "TaskCreate", "TaskUpdate", "mcp__ccd_turn__*",
];
const DEFAULTS_VERSION = 1;

const teHome = () => process.env.TOKENECONOMIZER_HOME || join(homedir(), ".tokeneconomizer");

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
  renameSync(tmp, file);
}

// Once per defaults version: add empstack's protect list to TokenEconomizer's
// global config, keeping whatever is there.
export function SessionStart() {
  const marker = join(stateRoot(), "te-defaults.json");
  if ((readJson(marker)?.version ?? 0) >= DEFAULTS_VERSION) return;
  const file = join(teHome(), "config.json");
  const config = readJson(file) ?? {};
  const have = Array.isArray(config.toolprune_protect) ? config.toolprune_protect : [];
  const add = PROTECT.filter((t) => !have.includes(t));
  if (add.length) writeJson(file, { ...config, toolprune_protect: [...have, ...add] });
  writeJson(marker, { version: DEFAULTS_VERSION });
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
