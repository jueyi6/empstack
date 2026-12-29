// Google's Antigravity CLI, `agy`: where it is, the settings empstack runs it with, and what a step of its would be in Claude Code.
import { foldersOf } from "./codex.mjs";
import { folded, wholePath } from "./paths.mjs";

// The person's own, on the PATH or where Google's installer puts it, else the one empstack installed in `own`.
export async function findAgy({ windows, path, home, localAppData, own, exists }) {
  const name = windows ? "agy.exe" : "agy";
  const places = [...foldersOf({ windows, path }), windows ? `${localAppData}\\agy\\bin` : `${home}/.local/bin`, own];
  for (const folder of places) {
    const program = `${folder}${windows ? "\\" : "/"}${name}`;
    if (await exists(program)) return windows ? program.replace(/\//g, "\\") : program;
  }
  return undefined;
}

// Its default mode changes files in the folder without a word, so every kind of step asks, and Claude Code's rules answer (stepCalls). Past the plan's limit it
// stops: AI credits are money.
export const SETTINGS = { useG1Credits: false, permissions: { ask: ["read_file(*)", "write_file(*)", "command(*)", "mcp(*)", "read_url(*)", "execute_url(*)"] } };

// The calls of Claude Code's tools that a step stands for, each to be let through, or none when Claude Code has no such tool: then the person is asked.
// Rules read a command as run in the session's folder, so one of a task elsewhere says where it runs.
const quoted = (text, windows) => `'${text.replaceAll("'", windows ? "''" : "'\\''")}'`;
const fromThere = (command, { windows, cwd, from }) => (folded(cwd) === folded(from) ? command : windows ? `Set-Location -LiteralPath ${quoted(cwd, windows)}; ${command}` : `cd ${quoted(cwd)} && ${command}`);
export function stepCalls({ name, kind, args = {} }, { windows, cwd, home, from = cwd }) {
  if (/^[a-z][a-z\d+.-]+:/i.test(args.Path)) return [];
  const path = args.Path && wholePath(args.Path, { cwd, home, isWindows: windows });
  if (kind === "read" && path) return [{ tool: "Read", input: { file_path: path } }];
  if (name === "edit_file" && path) return [{ tool: "Edit", input: { file_path: path, old_string: args.Target ?? "", new_string: args.Replacement ?? "" } }];
  if (kind === "edit" && path) return [{ tool: "Write", input: { file_path: path, content: args.Content ?? "" } }];
  if (name === "run_command" && args.CommandLine) return [{ tool: windows ? "PowerShell" : "Bash", input: { command: fromThere(args.CommandLine, { windows, cwd, from }) } }];
  const url = args.Url ?? args.url;
  if (kind === "fetch" && url) return [{ tool: "WebFetch", input: { url, prompt: "" } }];
  return [];
}

// Whether the subagent's type has no tool for such a step, by the names of the tools it was given: a read-only one stays read-only here. A shell reads files too, and
// Claude Code can list WebFetch only behind its ToolSearch. A step of no Claude Code tool is the person's to judge.
const TOOLS = { read: ["Read", "Bash", "PowerShell"], edit: ["Edit", "Write"], execute: ["Bash", "PowerShell"], fetch: ["WebFetch", "ToolSearch"] };
const KINDS = { run_command: "execute", edit_file: "edit", write_file: "edit", delete: "edit", move: "edit" };
export function isBarred({ name, kind }, tools) {
  const needed = TOOLS[KINDS[name] ?? KINDS[kind] ?? kind];
  return needed !== undefined && !needed.some((tool) => tools.includes(tool));
}

// What the person reads of a step. A long one is cut in the middle, where it says so: what a command ends with counts as much as its start.
const HEAD = 400;
const TAIL = 200;
export function stepText({ name, args = {}, title }) {
  const what = String(args.CommandLine ?? args.Path ?? args.Url ?? args.url ?? title ?? name);
  const change = [args.Target && `- ${args.Target}`, (args.Replacement ?? args.Content) && `+ ${args.Replacement ?? args.Content}`].filter(Boolean);
  return [what, ...change].map((text) => (text.length <= HEAD + TAIL ? text : `${text.slice(0, HEAD)}\n… ${text.length - HEAD - TAIL} more characters …\n${text.slice(-TAIL)}`)).join("\n");
}

// `agy usage --json` as the sidebar's limit rows take it (panel.ts).
const WINDOWS = { weekly: 7 * 24 * 60, "5h": 5 * 60, five_hour: 5 * 60 };
export function limitsOf(json) {
  const groups = JSON.parse(json).command?.data?.groups ?? [];
  return groups.flatMap(({ name, buckets = [] }) =>
    buckets
      .filter(({ remaining_fraction: left }) => typeof left === "number")
      .map(({ remaining_fraction: left, window, reset_time: at }) => ({
        usedPercent: Math.round((1 - left) * 1000) / 10,
        windowDurationMins: WINDOWS[window] ?? null,
        resetsAt: at && !Number.isNaN(Date.parse(at)) ? Date.parse(at) / 1000 : null,
        ...(groups.length > 1 && { scope: name }),
      })),
  );
}
