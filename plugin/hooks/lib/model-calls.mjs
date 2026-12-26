import { commandsOf, fromPowerShell, programOf, shellCommands, splitFindExpression, withoutRedirections } from "./shell-commands.mjs";

const CLAUDE = /^(claude(-code(@.+)?)?(\.cmd|\.ps1)?|\$\{?(env:)?claude_code_execpath\}?)$/;
const STARTS = /^(-[a-z]*p[a-z]*|--print|--bg|--background)$/;
const PRINTS_ONLY = /^(-h|--help|-v|--version)$/;
// A first word that is a prompt and no subcommand: a sentence, a variable or a substitution, but not a wrapper's `"$@"`. With no terminal it runs as `-p`.
const PROMPT = /^$|\s|^\$(?![@*])/;

// Options that take the next word, so the word after one is not the prompt.
const TAKES_VALUE = new Set(
  "--model --effort --fallback-model --permission-mode --add-dir --allowedTools --allowed-tools --disallowedTools --disallowed-tools --tools --mcp-config --settings --system-prompt --append-system-prompt --max-turns --max-budget-usd --output-format --input-format --session-id --agent --agents --plugin-dir --name -n --resume -r --json-schema --setting-sources --system-prompt-file --append-system-prompt-file --autocompact --betas --debug-file --file --from-pr --permission-prompts --plugin-url --worktree -w".split(" "),
);
// Those of them that take every word up to the next option.
const TAKES_VALUES = new Set("--add-dir --allowedTools --allowed-tools --betas --disallowedTools --disallowed-tools --file --mcp-config --tools".split(" "));
// The options of a call without their values, and its free words, of which the first is the prompt.
function split(args) {
  const options = [];
  const free = [];
  for (let i = 0; i < args.length; i++) {
    const isOption = args[i].startsWith("-");
    (isOption ? options : free).push(args[i]);
    if (!isOption || !TAKES_VALUE.has(args[i])) continue;
    const isMany = TAKES_VALUES.has(args[i++]);
    while (isMany && i + 1 < args.length && !args[i + 1].startsWith("-")) i++;
  }
  return { options, free };
}
const POWERSHELL = /^(powershell|pwsh)$/;
const FLAG_COMMAND = /^-(c|com(m(a(nd?)?)?)?)$/i;
// Git Bash turns `/c` into a path, so it is written `//c` there.
const CMD_COMMAND = /^\/{1,2}[ck]$/i;

const START_PROCESS = /^(start-process|saps|start)$/;
const START_SWITCH = /^-(wait|nonewwindow|passthru|usenewenvironment|loaduserprofile|arg(s|umentlist))$/i;
const START_VALUE = /^-(workingdirectory|windowstyle|verb|credential|environment|redirectstandard\w+)$/i;
// The command Start-Process starts. It joins its argument list with spaces, so the program splits it anew, at quotes the list itself holds.
function started(words) {
  const rest = [];
  let program;
  for (let i = 0; i < words.length; i++) {
    if (/^-filepath$/i.test(words[i])) program = words[++i];
    else if (START_VALUE.test(words[i])) i++;
    else if (words[i] && !START_SWITCH.test(words[i])) rest.push(words[i]);
  }
  program ??= rest.shift();
  const args = (rest.join(" ").match(/(?:"[^"]*"|[^\s,"])+/g) ?? []).map((arg) => arg.replaceAll('"', ""));
  // A list in a variable is not known here.
  return program ? [program, ...(args[0]?.startsWith("$") ? [] : args)] : undefined;
}
const plainLists = (text) => text.replace(/(-arg\w*\s+)@\(([^()]*)\)/gi, (_, option, items) => option + items.replace(/\s+/g, " "));

// Every command of a text, also those another command runs: find -exec, cmd /c, Start-Process, and the script given to powershell or pwsh -Command.
function* commandsIn(text, powershell) {
  for (const argv of shellCommands(powershell ? fromPowerShell(plainLists(text)) : text)) yield* opened(argv);
}

function* opened(argv) {
  yield argv;
  const program = programOf(argv[0]);
  const after = (flag) => argv.slice(argv.findIndex((a) => flag.test(a)) + 1 || argv.length);
  if (program === "find") for (const exec of splitFindExpression(argv.slice(1)).execs) yield* openedAll(commandsOf(exec));
  if (POWERSHELL.test(program)) yield* commandsIn(after(FLAG_COMMAND).join(" "), true);
  if (program === "cmd") {
    const words = after(CMD_COMMAND);
    if (words.length === 1) yield* commandsIn(words[0].replace(/\\/g, "/"), false);
    else yield* openedAll(commandsOf(words));
  }
  const inner = START_PROCESS.test(program) && started(argv.slice(1));
  if (inner) yield* opened(inner);
}

function* openedAll(commands) {
  for (const argv of commands) yield* opened(argv);
}

const valueOf = (args, flag) => {
  const at = args.findLastIndex((a) => a === flag || a.startsWith(`${flag}=`));
  if (at >= 0) return args[at] === flag ? args[at + 1] : args[at].slice(flag.length + 1);
};

// Also in skills/empstack/references/subagents.md, word for word.
export const PICK_MODEL =
  "Start `claude -p` at `--model haiku --effort low`. Go up only when the answer takes judgment, such as code review, design or writing. A call that tests a certain model names that model.";

// Whether options of a call stand in a variable, whose text only the shell knows: an array, a variable set to a text that starts
// as an option does, or one that is not alone and so not the prompt.
function hidesOptions(args, command, powershell) {
  const { free } = split(withoutRedirections(args));
  return free.some((word) => {
    if (/^\$\{?(\w+\[)?[@*]/.test(word) || (powershell && /^@\w+$/.test(word))) return true;
    const [, plain, braced] = /^\$(?:(\w+)|\{(\w+)[^}]*\})$/.exec(word) ?? [];
    const name = plain ?? braced;
    return name !== undefined && (free.length > 1 || new RegExp(`(?<!\\w)${name}(\\s*\\+?=|\\s+in\\s)[@(\\s]*["']?--?[a-z]`, "i").test(command));
  });
}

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
    const { options, free } = split(args);
    if (options.some((option) => PRINTS_ONLY.test(option))) continue;
    if (PROMPT.test(words[0]) || (flagged && (args.some((a) => STARTS.test(a)) || PROMPT.test(free[0] ?? "x"))))
      calls.push({ args, words });
  }
  return calls;
}

// The model calls a Bash or PowerShell call starts with the `claude` CLI, each with the model and effort it names, and `hidesOptions` where a variable may name them.
export const modelCalls = (tool, command) =>
  claudeCalls(tool, command).map(({ args }) => ({
    model: valueOf(args, "--model"),
    effort: valueOf(args, "--effort"),
    ...(hidesOptions(args, command, tool === "PowerShell") && { hidesOptions: true }),
  }));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The session the one model call of a command writes: its `--session-id`, or the one `--resume` goes on with unless `--fork-session` starts another.
export function runSession(tool, command) {
  const calls = claudeCalls(tool, command);
  if (calls.length !== 1) return;
  const [{ args }] = calls;
  const id = valueOf(args, "--session-id") ?? (args.includes("--fork-session") ? undefined : (valueOf(args, "--resume") ?? valueOf(args, "-r")));
  return id !== undefined && UUID.test(id) ? id.toLowerCase() : undefined;
}

// The prompt the one model call of a command is given as an argument, or undefined where it comes from stdin or only the shell knows it whole:
// a variable in it, or a substitution, which the parser leaves out.
export function runPrompt(tool, command) {
  const calls = claudeCalls(tool, command);
  if (calls.length !== 1) return;
  const [{ args, words }] = calls;
  const prompt = words[0].startsWith("-") ? split(withoutRedirections(args)).free[0] : words[0];
  if (!prompt?.trim()) return;
  const isWhole = !/[$`]/.test(command.replace(/\\[$`]/g, "")) || command.includes(`'${prompt}'`) || (!/[$`]/.test(prompt) && (command.includes(`"${prompt}"`) || command.split(/\s+/).includes(prompt)));
  return isWhole ? prompt.trim() : undefined;
}
