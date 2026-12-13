// Which subagents edited which file, in the hooks module's memory: every agent's tool calls run through the one module,
// and a resumed process has no subagent left running. A path is one checkout's file, so worktrees never meet.
import { agentKey, resolvePath } from "./identity.mjs";

export const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const KEPT = 1024;
const editors = new Map();
const warned = new Map();

function editedFile({ tool_name, tool_input, cwd }) {
  if (!EDIT_TOOLS.has(tool_name)) return;
  const path = tool_input?.file_path ?? tool_input?.notebook_path;
  if (typeof path !== "string" || !path) return;
  const full = resolvePath(cwd ?? "", path);
  // Windows paths ignore case and have other spellings: /c/x (Git Bash), /mnt/c/x (WSL), /cygdrive/c/x, and a UNC path.
  const gitBash = /^\/(?:(?:mnt|cygdrive)\/)?([A-Za-z])(?=\/|$)/.exec(full);
  if (gitBash) return `${gitBash[1]}:${full.slice(gitBash[0].length) || "/"}`.toLowerCase();
  return /^[A-Za-z]:/.test(full) || /^[\\/]{2}[^\\/]/.test(path) ? full.toLowerCase() : full;
}

const keep = (map, key, value) => {
  map.delete(key);
  if (map.size >= KEPT) map.delete(map.keys().next().value);
  map.set(key, value);
};

// PostToolUse of a subagent's edit; a failed edit changed nothing.
export function recordEdit(input) {
  const file = input.agent_id && editedFile(input);
  if (!file) return;
  keep(editors, file, (editors.get(file) ?? new Set()).add(input.agent_id));
}

// Engine statuses: a background subagent waiting on its own work is still running and is woken again;
// one that stopped and is later woken again counts again from then.
const RUNNING = new Set(["pending", "running", "waiting"]);

// The other subagents still running that edited this file, each named once per file and pair; an empty list, with no agent list read, when none edited it.
export async function collisions(input, agents) {
  const file = editedFile(input);
  const me = agentKey(input);
  const others = [...((file && editors.get(file)) ?? [])].filter((id) => id !== me);
  if (!others.length) return [];
  const pair = (a) => `${me}\0${a.id}\0${file}`;
  const found = (await agents()).filter((a) => others.includes(a?.id) && RUNNING.has(a.status) && !warned.has(pair(a)));
  for (const a of found) keep(warned, pair(a), true);
  return found;
}

const NAMED = 3;
const named = ({ type, description }) => `the ${type ? `${type} subagent` : "subagent"}${description ? ` "${String(description).slice(0, 80)}"` : ""}`;

export function collisionNote(input, others) {
  const path = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  const names = others.slice(0, NAMED).map(named).join(", ") + (others.length > NAMED ? ` and ${others.length - NAMED} more` : "");
  const head = `[empstack] ${path} was also edited by ${names}, still running. Two agents editing one file overwrite each other's changes.`;
  const it = others.length > 1 ? "them" : "it";
  return input.agent_id
    ? `${head} Leave this file from now on, and say in your report what you changed in it.`
    : `${head} Wait for ${it} to finish before you edit this file again, or tell ${it} with SendMessage that you are taking the file back.`;
}
