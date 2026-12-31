// No file reads: the serial-reads check in posttool.mjs runs these on every tool call.
import { PLAN_TOOLS } from "./plan.mjs";
import { fromPowerShell, hasSubstitution, programOf, shellCommands, splitFindExpression, spread, unwrapped, withoutRedirections, WRAPPERS } from "./shell-commands.mjs";

const READ_TOOLS = new Set(["Read", "Grep", "Glob", "LS"]);
export const SHELLS = new Set(["Bash", "PowerShell"]);
export const isPlanTool = (tool) => PLAN_TOOLS.includes(tool);

const words = (list) => new Set(list.split(" "));
// The words of a loop or a case that run nothing stand among them.
const READERS = words(
  "cat head tail ls dir grep egrep fgrep rg find fd wc sed awk sort uniq cut tr jq yq diff cmp comm tree stat du df file echo printf ps tasklist sleep seq pwd cd pushd popd read which whereis type command realpath readlink dirname basename nl column tac rev fold paste od xxd hexdump strings md5sum sha1sum sha256sum base64 cygpath test [ [[ true false date uname whoami hostname for select case done fi esac }",
);
const POWERSHELL_READERS = words(
  "get-content gc get-childitem gci get-item gi get-itemproperty select-string sls test-path resolve-path split-path join-path measure-object measure select-object select where-object where sort-object format-table ft format-list fl out-string write-output write-host get-location set-location get-command gcm get-filehash group-object compare-object convertfrom-json foreach-object %",
);
// Words before the command that runs. Any other wrapper is a program like the rest, and not one that reads.
const BEFORE = new Map([...["xargs", "timeout"].map((word) => [word, WRAPPERS.get(word)]), ...["if", "then", "elif", "else", "do", "while", "until", "!", "{", "time"].map((word) => [word, new Set()])]);
// `xargs` stays on its command, which gets words that are not in the text.
const BEFORE_BUT_XARGS = new Map([...BEFORE].filter(([word]) => word !== "xargs"));
const ANY_READERS = new Set([...READERS, ...POWERSHELL_READERS]);
const GIT_READS = words(
  "status log diff show blame rev-parse ls-files ls-tree grep shortlog describe rev-list cat-file reflog show-ref merge-base name-rev for-each-ref count-objects check-ignore help version",
);
const GIT_LISTS = { stash: ["list", "show"], worktree: ["list"], remote: [undefined, "-v", "show", "get-url"], config: ["--get", "--get-all", "--get-regexp", "--list", "-l"], submodule: [undefined, "status"] };
const TAG_LISTS = /^--(?:sort|format|contains|no-contains|points-at|merged|no-merged)(?:=|$)/;
// Without one of these that make a list of it, a bare name is a new tag.
const TAG_LISTING = /^(?:-l|--(?:list|contains|no-contains|points-at|merged|no-merged)(?:=.*)?)$/;
const TAG_SHOWS = /^(?:-n\d*|-i|--ignore-case|--(?:no-)?column(?:=.*)?)$/;
const tagReads = (args) => args.every((a) => (a.startsWith("-") ? TAG_LISTS.test(a) || TAG_LISTING.test(a) || TAG_SHOWS.test(a) : args.some((one) => TAG_LISTING.test(one))));
const GH_VERBS = words("view list status diff checks");
const BRANCH_WRITES = /^-(?:[dDmMcCuf]|-(?:delete|move|copy|force|set-upstream-to|unset-upstream|edit-description))/;

function git(args) {
  let i = 0;
  while (/^(?:-C|-c)$/.test(args[i])) i += 2;
  while (args[i]?.startsWith("-")) i++;
  const [sub, next] = [args[i], args[i + 1]];
  if (args.some((a) => /^--output(?:=|$)/.test(a))) return false;
  if (GIT_READS.has(sub)) return true;
  if (sub === "branch") return args.slice(i + 1).every((a) => a.startsWith("-") && !BRANCH_WRITES.test(a));
  if (sub === "tag") return tagReads(args.slice(i + 1));
  return Object.hasOwn(GIT_LISTS, sub) && GIT_LISTS[sub].includes(next);
}

function gh([noun, verb, ...rest]) {
  if (noun === "search") return true;
  if (noun === "api") return ![verb, ...rest].some((a) => /^(?:-[XfF]|--(?:method|field|raw-field|input))/.test(a ?? "")) || /-X\s*GET|--method[= ]GET/.test([verb, ...rest].join(" "));
  return GH_VERBS.has(verb);
}

// A sed script's `s/a/b/` and `/address/`, whose text is no command.
const SED_TEXT = /(?<![\w.-])s([^\w\s])(?:\\.|(?!\1)[^\\])*\1(?:\\.|(?!\1)[^\\])*\1|\/(?:\\.|[^\\/])*\//gs;
// `w file` and `e command`, alone or as a flag of `s`.
const SED_WRITES = /s\/\/\/[\dgpiIMm]*[we]|(?:^|[\s;{}!$\d/])[wWe]\s+\S/;
// Without -e the first word that is no option is the script, and the rest are paths, which can look like one.
function sedWrites(args) {
  const scripts = args.some((a) => /^(?:-[a-zA-Z]*e|--expression)/.test(a)) ? args : args.filter((a) => !a.startsWith("-")).slice(0, 1);
  return scripts.some((script) => SED_WRITES.test(script.replace(SED_TEXT, (text) => (text[0] === "s" ? "s///" : "//"))));
}

// An awk program's strings and parentheses, where a `>` compares: outside them, behind `print`, it writes.
const AWK_STRING = /"(?:\\.|[^"\\])*"/g;
const AWK_PARENTHESES = /\((?:[^()]|\([^()]*\))*\)/g;
function awkWrites(program) {
  const code = program.replace(AWK_STRING, '""');
  return /\bsystem\s*\(|\|&?\s*getline/.test(code) || /\bprintf?\b[^;}\n]*(?:>|[^|]\|(?!\|))/.test(code.replace(AWK_PARENTHESES, "()"));
}

// Programs that write to their second path, with their options that take the next word.
const WRITES_SECOND = new Map([
  ["uniq", /^(?:-[cdDiuz]*[fsw]|--(?:skip-fields|skip-chars|check-chars))$/],
  ["xxd", /^--?(?:c|cols|g|group|groupsize|l|len|n|name|o|offset|s|seek|skip|R)$/],
]);
// Stands for any number of paths.
const PATHS = "*";
function hasSecondPath(args, takesValue) {
  const words = withoutRedirections(args).flatMap(spread);
  const paths = [];
  for (let i = 0; i < words.length; i++) {
    if (words[i] === "--") {
      paths.push(...words.slice(i + 1));
      break;
    }
    if (takesValue.test(words[i])) i++;
    else if (!/^-./.test(words[i])) paths.push(words[i]);
  }
  return paths.length > 1 || /[*?[]/.test(paths[0] ?? "");
}

function xargs(args, readers) {
  const inner = unwrapped(["xargs", ...args], BEFORE);
  const isPlaced = args.slice(0, args.length - inner.length).some((a) => a.startsWith("-I"));
  return !inner.length || readsOnly(isPlaced ? inner : [...inner, PATHS], readers);
}

function find(args, readers) {
  const { tests, execs } = splitFindExpression(args);
  if (tests.some((a) => /^-(?:delete|fprint0?|fprintf|fls)$/.test(a))) return false;
  const isMany = args.includes("+");
  return execs.every((argv) => argv.length > 0 && readsOnly(unwrapped(isMany ? argv.map((a) => (a === "{}" ? PATHS : a)) : argv, BEFORE_BUT_XARGS), readers));
}

// Options with a script in a file, which is not read here, or an output file.
const SED_FILE = /^-[nErsuzb]*f|^--fi/;
const AWK_FILE = /^-[^\WFv]*[fEildopD]|^--(?:file|exec|include|load|dump|debug|pretty|profile)/;
// `--compress-program` runs a program.
const SORT_WRITES = /^-[bcCdfghiMmnRrsuVz]*o|^--(?:o|comp)/;

function readsOnly([program, ...args], readers) {
  const name = programOf(program);
  if (name === "xargs") return xargs(args, readers);
  if (name === "git") return git(args);
  if (name === "gh") return gh(args);
  if (args.length === 1 && /^--(?:version|help)$/.test(args[0])) return true;
  if (!readers.has(name)) return false;
  if (name === "command") return !args.length || /^-[vV]/.test(args[0]) || readsOnly(args, readers);
  if (name === "find") return find(args, readers);
  if (WRITES_SECOND.has(name)) return !hasSecondPath(args, WRITES_SECOND.get(name));
  if (name === "sed") return !args.some((a) => /^-[a-zA-Z]*i|^--in-place/.test(a) || SED_FILE.test(a)) && !sedWrites(args);
  if (name === "awk") return !args.some((a) => AWK_FILE.test(a) || awkWrites(a));
  if (name === "yq") return !args.some((a) => /^-[a-zA-Z]*i|^--inplace/.test(a));
  if (name === "fd") return !args.some((a) => /^-[a-zA-Z]*[xX]|^--exec/.test(a));
  if (name === "sort") return !args.some((a) => SORT_WRITES.test(a));
  if (name === "tree") return !args.some((a) => /^-[a-zA-Z]*o|^--output/.test(a));
  return true;
}

const HARMLESS_REDIRECTS = /(?:\d*|&)>>?\s*(?:\/dev\/null|\$null|nul)(?![\w/.-])|\d*>&\d+/gi;
// A `>` that begins quoted text, which the parser would hand over as a redirection's.
const QUOTED_REDIRECT = /(?<=["'])(?=[\d<]*>)/g;
const REDIRECT = /^(?:\d*|\*|<)>/;

function isReadOnlyCommand(command, isPowerShell) {
  const text = String(command ?? "").replace(HARMLESS_REDIRECTS, " ");
  // The parser ends a substitution at the first `)`, which can be that of a pattern.
  if (/\$\((?:[^()]*[\s;])?case\s/.test(text)) return false;
  const readers = isPowerShell ? ANY_READERS : READERS;
  for (const argv of shellCommands((isPowerShell ? fromPowerShell(text) : text).replace(QUOTED_REDIRECT, " "), { wrappers: BEFORE_BUT_XARGS, skipsPatterns: !isPowerShell, namesPrinted: !isPowerShell })) {
    if (argv.some((word) => REDIRECT.test(word))) return false;
    // A substitution can be the second path.
    if (hasSubstitution(argv) && argv.some((word) => WRITES_SECOND.has(programOf(word)))) return false;
    // PowerShell: a lone `$x` prints the variable.
    if (!(isPowerShell && argv.length === 1 && /^\$[\w:]+$/.test(argv[0])) && !readsOnly(argv, readers)) return false;
  }
  return true;
}

// Whether one command of a call, without its redirections, only reads.
export const isReader = (argv, isPowerShell) => readsOnly(argv, isPowerShell ? ANY_READERS : READERS);

export function isReadOnly(tool, input) {
  if (READ_TOOLS.has(tool)) return true;
  if (!SHELLS.has(tool) || input?.run_in_background) return false;
  return isReadOnlyCommand(input?.command, tool === "PowerShell");
}

// The assistant message that holds this call, from the transcript's tail: Claude Code writes a line per content block, each with the message's id, before the calls run. Undefined when the call's line is not in the tail.
export function callMessage(tail, toolUseId) {
  const end = (at) => {
    const i = tail.indexOf("\n", at);
    return i < 0 ? tail.length : i;
  };
  const lineAt = (at) => tail.slice(tail.lastIndexOf("\n", at) + 1, end(at));
  const parse = (raw) => {
    try {
      const line = JSON.parse(raw);
      return line?.type === "assistant" && Array.isArray(line.message?.content) ? line.message : undefined;
    } catch {}
  };
  const holds = (message) => message?.content.some((b) => b?.type === "tool_use" && b.id === toolUseId);
  let own;
  for (let at = tail.lastIndexOf(`"${toolUseId}"`); at >= 0 && !own; at = at > 0 ? tail.lastIndexOf(`"${toolUseId}"`, at - 1) : -1) {
    const message = parse(lineAt(at));
    if (holds(message)) own = message;
  }
  if (typeof own?.id !== "string") return;
  const calls = [];
  for (let at = tail.indexOf(`"${own.id}"`); at >= 0; at = tail.indexOf(`"${own.id}"`, end(at))) {
    const message = parse(lineAt(at));
    if (message?.id === own.id) for (const b of message.content) if (b?.type === "tool_use") calls.push(b);
  }
  const u = own.usage ?? {};
  const tokens = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
  return { id: own.id, calls: [...new Map(calls.map((c) => [c.id, c])).values()], tokens };
}

export const NO_RUN = { message: undefined, prompt: undefined, run: 0 };

// `run` counts the agent's messages in a row that made one read-only call; a message already counted is left as it is.
// A message that sent several reads together is what the note asks for, so it starts the run over.
// A new prompt starts it over: reads on either side of it could not have been batched.
export function nextRun(previous, message, prompt) {
  const calls = message.calls.filter((c) => !isPlanTool(c.name));
  if (calls.length > 1 || !calls.every((c) => isReadOnly(c.name, c.input))) return { message: message.id, prompt, run: 0 };
  if (message.id === previous.message) return previous;
  return { message: message.id, prompt, run: prompt === previous.prompt ? previous.run + 1 : 1 };
}
