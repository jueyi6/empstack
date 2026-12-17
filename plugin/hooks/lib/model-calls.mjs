import { commandsOf, fromPowerShell, programOf, shellCommands, splitFindExpression } from "./shell-commands.mjs";

const CLAUDE = /^(claude(-code(@.+)?)?(\.cmd|\.ps1)?|\$\{?(env:)?claude_code_execpath\}?)$/;
const STARTS = /^(-[a-z]*p[a-z]*|--print|--bg|--background)$/;
// A first word that is a prompt and no subcommand: a sentence, a variable or a substitution, but not a wrapper's `"$@"`. With no terminal it runs as `-p`.
const PROMPT = /^$|\s|^\$(?![@*])/;

// Options that take the next word, so the word after one is not the prompt.
const TAKES_VALUE = new Set(
  "--model --effort --fallback-model --permission-mode --add-dir --allowedTools --allowed-tools --disallowedTools --disallowed-tools --tools --mcp-config --settings --system-prompt --append-system-prompt --max-turns --max-budget-usd --output-format --input-format --session-id --agent --agents --plugin-dir --name -n".split(" "),
);
const promptAfterFlags = (args) => {
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith("-")) return args[i];
    if (TAKES_VALUE.has(args[i])) i++;
  }
};
const POWERSHELL = /^(powershell|pwsh)$/;
const FLAG_COMMAND = /^-(c|com(m(a(nd?)?)?)?)$/i;

// Every command of a text, also those another command runs: find -exec, and the script given to powershell or pwsh -Command.
export function* commandsIn(text, powershell) {
  for (const argv of shellCommands(powershell ? fromPowerShell(text) : text)) {
    yield argv;
    if (programOf(argv[0]) === "find") for (const exec of splitFindExpression(argv.slice(1)).execs) yield* commandsOf(exec);
    const at = POWERSHELL.test(programOf(argv[0])) ? argv.findIndex((a) => FLAG_COMMAND.test(a)) : -1;
    if (at > 0) yield* commandsIn(argv.slice(at + 1).join(" "), true);
  }
}

const valueOf = (args, flag) => {
  const at = args.findLastIndex((a) => a === flag || a.startsWith(`${flag}=`));
  if (at >= 0) return args[at] === flag ? args[at + 1] : args[at].slice(flag.length + 1);
};

// Also in skills/empstack/references/subagents.md, word for word.
export const PICK_MODEL =
  "Start `claude -p` at `--model haiku --effort low`. Go up only when the answer takes judgment, such as code review, design or writing. A call that tests a certain model names that model.";

// True for a model named outright that is not a Haiku. In place of a variable or substitution the parser gives `$name`, nothing or the next flag.
export const isAboveHaiku = (model) => !/^$|^-|\$|haiku/i.test(model);

// The words after `claude` of each model call a Bash or PowerShell call starts, up to a `--`.
function claudeCalls(tool, command) {
  if ((tool !== "Bash" && tool !== "PowerShell") || typeof command !== "string" || !/claude/i.test(command)) return [];
  const calls = [];
  for (const [program, ...words] of commandsIn(command, tool === "PowerShell")) {
    if (!CLAUDE.test(programOf(program)) || !words.length) continue;
    const end = words.indexOf("--");
    const args = end < 0 ? words : words.slice(0, end);
    const flagged = words[0].startsWith("-");
    if (PROMPT.test(words[0]) || (flagged && (args.some((a) => STARTS.test(a)) || PROMPT.test(promptAfterFlags(args) ?? "x"))))
      calls.push({ args, words });
  }
  return calls;
}

// The model calls a Bash or PowerShell call starts with the `claude` CLI, each with the model and effort it names.
export const modelCalls = (tool, command) =>
  claudeCalls(tool, command).map(({ args }) => ({ model: valueOf(args, "--model"), effort: valueOf(args, "--effort") }));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The session the one model call of a command writes: its `--session-id`, or the one `--resume` goes on with unless `--fork-session` starts another.
export function runSession(tool, command) {
  const calls = claudeCalls(tool, command);
  if (calls.length !== 1) return;
  const [{ args }] = calls;
  const id = valueOf(args, "--session-id") ?? (args.includes("--fork-session") ? undefined : (valueOf(args, "--resume") ?? valueOf(args, "-r")));
  return id !== undefined && UUID.test(id) ? id.toLowerCase() : undefined;
}

// Flags that pick or drop the session, and short flag groups that may hold `-c` or `-r`.
const PICKS_SESSION = /^(--session-id|--resume|--continue|--fork-session|--no-session-persistence)(=|$)|^-[a-z]*[cr][a-z]*$/;
const LOOP = /\b(for|foreach|while|until|xargs|parallel|watch)\b|ForEach-Object|%\s*\{|\.\.\s*[\d$(]|-exec/i;
const unquoted = (text) => text.replace(/'[^']*'|"(?:\\.|`.|[^"\\`])*"/g, "''");
// A loop would start the call more than once, and a second start of one session id fails. A script another command runs, such as `bash -c '...'`, is looked into too.
const repeats = (tool, command) =>
  LOOP.test(unquoted(command)) ||
  [...commandsIn(command, tool === "PowerShell")].some(
    ([program, ...words]) => !CLAUDE.test(programOf(program)) && words.some((word) => word !== command && /claude/i.test(word) && repeats("Bash", word)),
  );
const MAX_TRIES = 400;

// A word the parser leaves of a redirection: `>`, `2>`, `>out`, `2>/dev/null`, `<`, `*>`. Quotes are gone, so a prompt like `">x"` counts too.
const REDIRECT = /^(\d+|\*)?(>|<)/;

// The command with `--session-id <id>` after the last word of its one model call before any redirection, which keeps a `claude -p` permission rule matching, or undefined where
// the call names its session, may run more than once, or takes no word after its options. Each place is tried and kept only if the parse confirms it.
export function withSessionId(tool, command, id) {
  const calls = claudeCalls(tool, command);
  if (calls.length !== 1 || !UUID.test(id)) return;
  const [{ args, words }] = calls;
  if (args.length !== words.length || args.some((a) => PICKS_SESSION.test(a)) || repeats(tool, command)) return;
  const redirect = words.findIndex((w) => REDIRECT.test(w));
  const end = redirect < 0 ? words.length : redirect;
  const want = [...words.slice(0, end), "--session-id", id, ...words.slice(end)].join("\0");
  const count = [...commandsIn(command, tool === "PowerShell")].length;
  let tries = 0;
  for (let at = command.search(/claude/i) + 1; at <= command.length && tries < MAX_TRIES; at++) {
    if (/\s/.test(command[at - 1]) || (at < command.length && !/[\s;|&)}"'`]/.test(command[at]))) continue;
    tries++;
    const next = `${command.slice(0, at)} --session-id ${id}${command.slice(at)}`;
    try {
      const after = claudeCalls(tool, next);
      if (after.length === 1 && after[0].words.join("\0") === want && [...commandsIn(next, tool === "PowerShell")].length === count) return next;
    } catch {}
  }
}
