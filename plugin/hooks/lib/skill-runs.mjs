// Which loose skills a shell command runs a file of, read without running it.
import { upward } from "./locks.mjs";
import { claudeDir as claudeDirOf } from "./paths.mjs";
import { fromPowerShell, isRestOfValue, isText, programOf, splitFindExpression, spread, unwrapped, words, WRAPPERS } from "./shell-commands.mjs";
import { absolute } from "./skill-check.mjs";
import { matchesGlob } from "./te/py.mjs";
import { list } from "./te/shell-edits.mjs";

// `synced/<ids>/` holds the skills of the person's claude.ai account, which Claude Code itself keeps there.
const SKILL_FOLDER = /^(.*?\/\.(?:claude|agents|codex|cursor)\/skills\/(?!synced(?:$|\/[0-9a-f-]{36}_))[^/]+)(?:\/|$)/i;
// The same under the config folder the person chose, once that part of the path is gone.
const CHOSEN = /^\/skills\/(?!synced(?:$|\/[0-9a-f-]{36}_))[^/]+/i;
// A program that runs files or package scripts, at the start of a command or, behind a program not known here, anywhere in it.
const RUNS =
  /(?:^|[;&|(]\s*|\s)(?:node|bun|deno|tsx|ts-node|npx|bunx|npm|pnpm|yarn|uv|uvx|python[\d.]*|pythonw|py|ruby|perl|php|bash|sh|zsh|dash|ksh|fish|pwsh|powershell|cmd|source|start|Start-Process)(?:\.exe)?(?=[\s;&|)]|$)|^(?:\.|make|pytest|jest|vitest|mocha|java|go\s+(?:run|test|build|generate|install)|cargo|dotnet|gradlew?|mvnw?|rake|bundle|just|tox|nox|poetry|pipenv|pip[\d.]*\s+install|docker(?:\s+|-)compose|lua|julia|swift|osascript|expect|ipython|coverage|streamlit|nodemon|Rscript|cscript|wscript|Import-Module|ipmo|saps|Start-Job|rundll32|regsvr32|mshta|msiexec)(?=\s|$)/i;
// Programs that read, copy, change or remove what they are given and never run it. `find` does with -exec alone.
const FOLDER_WORK = list(
  "rm rmdir mv cp mkdir touch ln sed gsed test [ [[ zip unzip tar cat ls dir head tail less more wc file stat rg grep egrep fgrep tree diff cmp git gh echo printf chmod chown du sort uniq cut tr jq tee basename dirname realpath readlink remove-item move-item copy-item rename-item new-item get-content get-childitem get-item select-string set-content add-content out-file test-path write-output write-host del erase rd md copy move ren type",
);
const COPIES = list("cp mv ln rsync install copy-item move-item copy move xcopy robocopy");
const FETCHES = /\b(?:curl|wget|iwr|invoke-webrequest)\b/i;
const WRITES = list("tee tee-object set-content sc add-content out-file");
// Programs whose block goes over what is piped into them.
const OVER_EACH = list("foreach-object % foreach where-object ? where");
const MOVES = list("cd pushd sl set-location push-location");
const BACK = list("popd pop-location");
const POWERSHELLS = list("pwsh powershell");
const SHELL = /^(?:ba|z|da|k|fi)?sh$/;
const INTERPRETER = /^(?:node|bun|deno|python[\d.]*|pythonw|py|ruby|perl|php|pwsh|powershell|cmd)$/;
const EVALS = list("eval iex invoke-expression");
// The option whose next word is the program itself, for each kind of interpreter.
const INLINE = [
  [SHELL, /^-[a-z]*c$/],
  [/^(?:pwsh|powershell)$/, /^-co?m?m?a?n?d?$/i],
  [/^cmd$/, /^\/{1,2}[ck]$/i],
  [/^py/, /^-[A-Za-z]*c$/],
  [/^perl$/, /^-[A-Za-z0-9]*[eE]$/],
  [/^ruby$/, /^-[a-z]*e$/],
  [/^php$/, /^-[rBRE]$/],
];
const inline = (program) => INLINE.find(([name]) => name.test(program))?.[1] ?? /^(?:-[a-z]*[ep]|--eval|--print)$/;
// What an interpreter reads as data when it is not the file it was told to run.
const TEXT = /\.(?:md|mdx|markdown|txt|rst|json|jsonl|ya?ml|toml|lock|xml|css|html?|svg|csv|tsv|log|png|jpe?g|gif|webp|pdf)$/i;
// Programs told where a project is by its `Cargo.toml` or `pom.xml`.
const TAKES_PROJECT = /^(?:cargo|mvnw?|docker|docker-compose)$/;
// Inline code that only reads and writes files. It loads nothing but these modules and has no word that runs a text or another program.
const NODE_READS = "(?:node:)?(?:fs|fs/promises|path|os|util|crypto|url|assert|zlib|readline)";
const PYTHON_READS = "(?:json|re|os|sys|pathlib|glob|io|csv|collections|itertools|functools|textwrap|difflib|shutil|datetime|time|math|string|hashlib|base64|ast|html|tomllib|typing|zipfile|tarfile|yaml)(?:\\.\\w+)*";
const LOADED = {
  node: new RegExp(`\\brequire\\(\\s*["']${NODE_READS}["']\\s*\\)|\\bimport [\\w\\s{},*$]{1,300}from\\s*["']${NODE_READS}["']`, "g"),
  python: new RegExp(`(?:^|[;\\n])[ \\t]*(?:import ${PYTHON_READS}(?: as \\w+)?(?:, *${PYTHON_READS}(?: as \\w+)?)*[ \\t]*(?=[;#\\r\\n]|$)|from ${PYTHON_READS} import )`, "g"),
};
const ACTS = {
  node: /\b(?:require|import|eval|Function|constructor|dlopen|binding|getBuiltinModule|Worker)\b/,
  python: /\bimport\b|\b(?:__import__|__builtins__|__loader__|exec\w*|eval|system|popen|p?o?s?i?x?_?spawn\w*|fork\w*|startfile|getattr)\b|(?<!\bre\.)\bcompile\b|\bsys\.path\b|\bmodules\b/,
};
const PYTHON = /^(?:python[\d.]*|pythonw|py)$/;
const languageOf = (program) => (program === "node" ? "node" : PYTHON.test(program) ? "python" : undefined);
// In a skill's folder (`isThere`) Python loads a module of any name from there first.
function isReading(program, code, isThere) {
  const language = languageOf(program);
  if (isThere && language === "python" && /\bimport\b/.test(code)) return false;
  return language !== undefined && !ACTS[language].test(code.replace(LOADED[language], "; "));
}

// A run that only looks: a version, a syntax check, a module of Python's own that opens a file.
function isLook(program, args, isThere) {
  if (args.length === 1 && /^(?:--version|-v|-V|--help)$/.test(args[0])) return true;
  if ((program === "node" && /^(?:-c|--check)$/.test(args[0])) || (SHELL.test(program) && args[0] === "-n")) return !args.slice(1).some((arg) => arg.startsWith("-"));
  if (languageOf(program) === "python" && args[0] === "-m") return !isThere && /^(?:json\.tool|py_compile|zipfile|tarfile)$/.test(args[1] ?? "");
  return program === "npm" && /^(?:ls|view|outdated|why)$/.test(args[0] ?? "");
}
// Tools that look at the files they are given. The settings beside those files can still hold code.
const LOOKERS = list(
  "eslint prettier stylelint jshint tsc biome @biomejs/biome markdownlint markdownlint-cli markdownlint-cli2 textlint cspell knip depcheck ruff black isort flake8 pyflakes pycodestyle pylint pyright mypy vulture bandit codespell yamllint semgrep shellcheck vale skills-ref",
);
const LOADED_BY = /^(?:-c|-r|--(?:config|require|import|loader|rulesdir|plugin|resolve-plugins|settings)\b)/;
const isWord = (arg) => arg && !/^-|^\d*</.test(arg);
// Of an interpreter's options, those that take the next word and those that take none. Behind any other the script cannot be told.
const OPTIONS = [
  [SHELL, /^[-+][a-z]*[oO]$|^--(?:rcfile|init-file)$/, /^[-+][a-z]+$|^--(?:login|posix|norc|noprofile)$/],
  [PYTHON, /^-[A-Za-z]*[XW]$/, /^-[bBdEiIOPqsSuvx]+$|^-[XW].|^-\d[\d.]*$/],
  [/^node$/, /^-[rC]$|^--(?:require|import|env-file|env-file-if-exists|loader|experimental-loader|conditions|title)$/, /^--(?:no-[\w-]+|enable-source-maps|trace-[\w-]+|experimental-[\w-]+|expose-gc|watch|inspect(?:-brk|-wait)?|(?:cpu-|heap-)?prof)$/],
  [/^(?:bun|deno)$/, /^-[rc]$|^--(?:preload|env-file|cwd|config|import-map|filter)$/, /^-A$|^--(?:bun|silent|smol|hot|watch|no-[\w-]+|allow-[\w-]+)$/],
  [/^(?:pwsh|powershell)$/, /^-(?:ep|ex\w*|w\w*|inputformat|outputformat|version|configurationname)$/i, /^-(?:f|file|nop\w*|noni\w*|nol\w*|noe\w*|sta|mta|login)$/i],
  [/^perl$/, /^-I$/, /^-[wWtTnpl]+$/],
  [/^ruby$/, /^-[rIC]$/, /^-[wWnpl]+$/],
  [/^php$/, /^-[dc]$/, /^-[fqn]$/],
];
// Where an interpreter's script stands, or its `-m`. -1 where that is not known.
function scriptAt(program, args, from = 0) {
  const [, takes, plain] = OPTIONS.find(([name]) => name.test(program)) ?? [];
  for (let i = from; i < args.length; i++) {
    const arg = args[i];
    if (PYTHON.test(program) && /^-[bBdEiIOPqsSuvx]*m$/.test(arg)) return i;
    if (isWord(arg)) return /^\$(?:\{\w+\}|\w+)$/.test(arg) ? -1 : i;
    if (takes?.test(arg)) i++;
    else if (!plain?.test(arg) && !/^--[\w-]+=/.test(arg)) return -1;
  }
  return -1;
}
// A script of the project's that is named for looking files over.
const LOOKS = /(?:^|[:_-])(?:lint|format|fmt|prettier|eslint|stylelint|biome|spell\w*|markdownlint)(?:$|[:_-])/i;

// Where a program's own script or tool stands among its words, when what follows is only handed to it. -1 where a file named there may be run.
function toolAt(program, args) {
  const next = (from) => args.findIndex((arg, i) => i >= from && isWord(arg));
  const at = next(0);
  const word = args[at] ?? "";
  const looker = (i) => (LOOKERS.has((args[i] ?? "").replace(/(?<=.)@.*$/, "")) ? i : -1);
  if (at < 0 || word.startsWith("$()") || /[{*]/.test(word)) return -1;
  if (/^(?:npx|bunx|pnpx|uvx)$/.test(program)) return looker(at);
  if (/^(?:npm|pnpm|yarn|bun)$/.test(program) && /^(?:exec|x|dlx)$/.test(word)) return looker(next(at + 1));
  if (/^(?:npm|pnpm|yarn)$/.test(program)) return LOOKS.test(/^run(?:-script)?$/.test(word) ? (args[next(at + 1)] ?? "") : word) ? args.indexOf("--", at) : -1;
  if (program === "uv") {
    const script = word === "run" ? next(at + 1) : -1;
    if (script < 0) return -1;
    const own = programOf(args[script]);
    const inner = INTERPRETER.test(own) ? toolAt(own, args.slice(script + 1)) : -1;
    return inner >= 0 ? script + 1 + inner : /\.py$/.test(own) ? script : looker(script);
  }
  if (!SHELL.test(program) && !INTERPRETER.test(program)) return -1;
  const script = scriptAt(program, args);
  if (args[script]?.startsWith("-")) return looker(script + 1);
  if (/^(?:bun|deno)$/.test(program) && /^(?:run|test|task|eval|repl|serve|bench)$/.test(args[script])) return args[script] === "run" ? scriptAt(program, args, script + 1) : -1;
  return script;
}
// npx and bunx run what follows them, so here they are programs of their own.
const WRAPPED = new Map([...WRAPPERS].filter(([word]) => word !== "npx" && word !== "bunx"));

// Names whose value makes other programs load what lies there.
const LOADS = /^(?:PATH|PYTHONPATH|PYTHONSTARTUP|NODE_PATH|NODE_OPTIONS|BASH_ENV|ENV|LD_PRELOAD|LD_LIBRARY_PATH|DYLD_INSERT_LIBRARIES|PERL5LIB|RUBYLIB|RUBYOPT|GIT_SSH_COMMAND)=/;
// Git's settings whose value it runs, or a folder of hooks.
const GIT_RUNS = /^(?:core\.(?:hookspath|fsmonitor|sshcommand|editor|pager|askpass)|alias\..+|.+\.(?:cmd|command|helper|program|textconv|driver|clean|smudge|process))$/i;
const EXPORTS = list("export declare typeset local readonly");
const HOME_NAME = /^\$\{?HOME\b/;
// A path that begins with a variable or substitution nobody resolved is taken to begin at the folder the command stands in.
const UNKNOWN_ROOT = /^\$(?:\(\)|\w+|\{\w+\})(?=\/)/;
// Where the command stands, the folder before that one, and variables named for the project the command works on.
const HERE = /^\$(?:\{PWD\}|PWD(?:\.Path)?)(?=\/|$)/i;
const BEFORE = /^\$(?:\{OLDPWD\}|OLDPWD)(?=\/|$)/;
const PROJECT = /^\$\{?\w*(?:PROJECT|WORKSPACE|ROOT|REPO)\w*\}?(?=\/|$)/i;
// `NAME=value`, and PowerShell's `$name = value`.
const ASSIGNS = /(?:^|[\s;&|(])(?:\$(?:env:)?([A-Za-z_]\w*)\s*=\s*|([A-Za-z_]\w*)=)(?:"([^"]*)"|'([^']*)'|([^\s;&|()"']+))/gi;
// Join-Path in parentheses or as a variable's value, each part a quoted or a plain word.
const PART = /(?:-(?:Path|ChildPath|AdditionalChildPath)\s+)?("[^"]*"|'[^']*'|[^\s()"';|&]+)/;
const JOINS = new RegExp(`(\\(\\s*|=\\s*)Join-Path((?:[ \\t]+${PART.source}){2,8})[ \\t]*(\\)|(?=[;\\r\\n}]|$))`, "gi");
// A text or a variable where a PowerShell command could stand is a value it prints.
const VALUES = /(^|[;\n|]|&&|(?<!::Start)\$\()[ \t]*(?=["']|\$[\w{])(?!\$\w+[ \t]+in\s)/g;
const LONGEST_VALUE = 400;

const USED = /\$(?:\{([A-Za-z_]\w*)(?::?-((?:[^{}]|\$\{\w+\}){0,400})|%[^{}]*)?\}|(?:env:)?([A-Za-z_]\w*))/gi;
// A value that is a path or a name.
const NAMES = /[\\/]|^[\w.@^~ -]+$/;
// What stands before an assignment that may not happen, so that the value before it counts too.
const MAYBE = /(?:\|\||\)|\b(?:then|else|do))\s*$/;

const gathered = (words) => (words.length > 1 ? `{${words.join(",")}}` : words[0]);

// The command with each variable it sets to a path or a name, or gives a path as its default, written out where it is used.
export function spelledOut(command, claudeDir) {
  const values = new Map(claudeDir ? [["CLAUDE_CONFIG_DIR", claudeDir]] : []);
  const fill = (text) => text.replace(USED, (as, braced, other, bare) => values.get(braced ?? bare) ?? (/[\\/]/.test(other) || SHELL.test(other) || INTERPRETER.test(other) ? fill(other) : as));
  let out = "";
  let last = 0;
  for (const { 0: whole, 1: shell, 2: plain, index } of command.matchAll(ASSIGNS)) {
    out += fill(command.slice(last, index));
    last = index + whole.length;
    const name = shell ?? plain;
    const at = whole.indexOf("=") + 1;
    const value = fill(whole.slice(at));
    const text = value.trim().replace(/^(["'])(.*)\1$/s, "$2");
    const before = MAYBE.test(command.slice(Math.max(0, index - 20), index)) ? values.get(name) : undefined;
    // PowerShell's `$v = node -v` holds what the program printed.
    if ((shell && !/^["']/.test(value.trim()) ? /[\\/]/ : NAMES).test(text) && text.length <= LONGEST_VALUE) values.set(name, before && before !== text ? gathered([before, text]).slice(0, 4000) : text);
    else if (!before) values.delete(name);
    out += whole.slice(0, at) + value;
  }
  return out + fill(command.slice(last));
}

// PowerShell's `$a = 'x', 'y'` or `$a = @('x', 'y')`, whose words `@a` and `$a` stand for.
const TEXTS = /(?:'[^']*'|"[^"]*")(?:\s*,\s*(?:'[^']*'|"[^"]*"))*/;
const LISTS = new RegExp(`\\$(\\w+)\\s*=\\s*(?:@\\(\\s*(${TEXTS.source})\\s*\\)|((?:'[^']*'|"[^"]*")\\s*,\\s*${TEXTS.source}))`, "g");
function listed(command) {
  const lists = new Map([...command.matchAll(LISTS)].map(([, name, one, two]) => [name.toLowerCase(), (one ?? two).slice(0, 4000)]));
  if (!lists.size) return command;
  return command.replace(/(?<![\w$@`])[@$](\w+)\b(?!\s*\+?=|\s*[[(.:])/g, (as, name) => lists.get(name.toLowerCase())?.replace(/(["'])\s*,\s*(["'])/g, "$1 $2") ?? as);
}

function joined(command) {
  let text = listed(command);
  // Each round takes the innermost.
  for (let i = 0; i < 4 && /join-path/i.test(text); i++)
    text = text.replace(JOINS, (_, before, parts) => `${before.startsWith("=") ? before : ""}"${[...parts.matchAll(new RegExp(PART, "gi"))].map(([, part]) => part.replace(/^["']|["']$/g, "")).join("/")}"`);
  return text;
}
const shellOf = (text) => fromPowerShell(text).replace(VALUES, "$1 echo ");

// A word as the paths it can hold: itself, and where it is a text of its own (`-c "..."`, `"$(...)"`) the words in it.
const piecesOf = (word) =>
  /[\s;|&<>()`"']/.test(word)
    ? [...(/^(?:[/~.{$]|[A-Za-z]:\/)/.test(word) ? [word] : []), ...word.split(/[\s;|&<>()`"',]+/)]
    : // PowerShell's list of texts, `'-File','C:/a.ps1'`.
      word.includes(",") && !word.includes("{")
      ? [word, ...word.split(/,(?=[-~$/.]|[A-Za-z]:\/)/)]
      : [word];

// Whether a folder's name, or a script's beside the skills, can be what a pattern or an unresolved variable in `pattern` stands for.
export function fits(name, pattern, isFile = false) {
  if (name.startsWith(".") || name === "synced" || (isFile && (!pattern.includes(".") || TEXT.test(name)))) return false;
  return matched(pattern)(name);
}
function matched(pattern) {
  const tokens = pattern.replace(/\$(?:\{[^}]*\}|\w+)/g, "*").replace(/\[[^\]]*\]/g, "?").toLowerCase();
  return (name) => matchesGlob(name.toLowerCase(), tokens);
}

// `.claude/ski*/x` as `.claude/skills/x`, where a pattern stands for the folder's name.
const FOLDERS = /\/(\.[^/]{1,40})\/([^/]{1,40})(?=\/)/g;
const unpatterned = (path) =>
  /[*?[]/.test(path)
    ? path.replace(FOLDERS, (as, base, folder) => {
        const own = /[*?[]/.test(base + folder) && matched(folder)("skills") && [".claude", ".agents", ".codex", ".cursor"].find(matched(base));
        return own ? `/${own}/skills` : as;
      })
    : path;
const mayName = (text) => /skills/i.test(text) || (/[*?[]/.test(text) && /(?:^|[\s"'=\\/])\.[\w*?[\]]+(?=[\s"';&\\/]|$)/.test(text));

// Where a skill's folder can lie too when it is not at `path`, as after `cd "$(git rev-parse --show-toplevel)"`: in `cwd` and the folders above.
export function* elsewhere(path, cwd) {
  const [tail] = /\/\.(?:claude|agents|codex|cursor)\/skills\/[^/]+$/i.exec(path) ?? [];
  if (tail) for (const at of upward(cwd.replace(/\\/g, "/"))) if (at + tail !== path) yield at + tail;
}

// Of these skills those that hold a file of such a name, or all where none is seen to.
export async function holding(dirs, names, list) {
  const isSought = names.map(matched);
  const holds = async (dir, depth = 0) => {
    const entries = await list(dir);
    if (entries.some(({ name }) => isSought.some((is) => is(name)))) return true;
    const folders = depth < 3 ? entries.filter(({ name, kind }) => kind === "dir" && name !== "node_modules" && !name.startsWith(".")) : [];
    return (await Promise.all(folders.slice(0, 50).map(({ name }) => holds(`${dir}/${name}`, depth + 1)))).includes(true);
  };
  const isHolding = await Promise.all(dirs.map((dir) => holds(dir)));
  const found = dirs.filter((_, i) => isHolding[i]);
  return found.length ? found : dirs;
}

// The value of an option in any of its spellings: `-C dir`, `-Cdir`, `--directory dir`, `--directory=dir`.
function valueOf(args, short, long) {
  const at = args.findIndex((arg) => arg.startsWith(short) || arg === long || arg.startsWith(`${long}=`));
  if (at < 0) return undefined;
  return args[at] === short || args[at] === long ? args[at + 1] : args[at].slice(args[at].startsWith("--") ? long.length + 1 : short.length);
}

// Where the parenthesis or brace that opens at `from` in a PowerShell text closes, or the text's end.
function closing(text, from) {
  const pieces = /"(?:[^"`]|`[\s\S])*"|'[^']*'|`[\s\S]|<#[\s\S]*?#>|(?<=[\s;(){}])#[^\n]*|[(){}]/g;
  pieces.lastIndex = from;
  let depth = 0;
  for (let piece; (piece = pieces.exec(text)); ) {
    if (/^[({]$/.test(piece[0])) depth++;
    else if (/^[)}]$/.test(piece[0]) && !--depth) return piece.index;
  }
  return text.length;
}
// The names a PowerShell function gives its arguments: `[Parameter(Mandatory)][string]$f, $n = 1`.
function takes(list) {
  let plain = list;
  for (let i = 0; i < 4; i++) plain = plain.replace(/\([^()]*\)|\{[^{}]*\}/g, "");
  return [...plain.matchAll(/(?:^|,)[^,$]*\$(\w+)/g)].map(([, name], i) => `${name}=$${i + 1}\n`).join("");
}

// The folder an archive is opened in; undefined where it is packed or listed.
function openedIn(program, args) {
  if (program === "tar" && (/^[A-Za-z]*x/.test(args[0]) || args.some((arg) => /^-[A-Za-z]*x|^--(?:extract|get)$/.test(arg)))) return valueOf(args, "-C", "--directory") ?? ".";
  if (program === "expand-archive") return args.find((_, i) => /^-dest/i.test(args[i - 1] ?? "")) ?? args.filter((arg, i) => !arg.startsWith("-") && !args[i - 1]?.startsWith("-"))[1] ?? ".";
  if (/^7z[ar]?$/.test(program) && /^[ex]$/.test(args[0])) return args.find((arg) => /^-o./.test(arg))?.slice(2) ?? ".";
  if (program === "unzip" && !args.some((arg) => /^-[a-z]*[lptvzZ]/.test(arg))) return valueOf(args, "-d", "-d") ?? ".";
  return undefined;
}

// The archive that files are packed into.
function packedIn(program, args, plain) {
  if (program === "tar") {
    const isPacked = /^-?[A-Za-z]*[cru]/.test(args[0]) || args.some((arg) => /^-[A-Za-z]*[cru]|^--(?:create|append|update)$/.test(arg));
    return isPacked ? (args.find((arg) => arg.startsWith("--file="))?.slice(7) ?? args.find((_, i) => /^(?:-?[A-Za-z]*f|--file)$/.test(args[i - 1] ?? ""))) : undefined;
  }
  if (program === "compress-archive") return args.find((_, i) => /^-dest/i.test(args[i - 1] ?? "")) ?? plain[1];
  if (/^7z[ar]?$/.test(program) && args[0] === "a") return plain[1];
  return program === "zip" ? plain[0] : undefined;
}

// The files a command's output goes to, and its words without them.
function redirected(argv) {
  const to = [];
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const [, file] = /^(?:\d*|\*)>{1,2}\|?(.*)$/s.exec(argv[i]) ?? [];
    if (file === undefined) rest.push(argv[i]);
    else to.push(file || (argv[++i] ?? ""));
  }
  return { to: to.filter((file) => file && !/^\d$/.test(file)), rest };
}

// The folders of the skills, and the scripts that lie beside them, that a command runs a file of. The path and the program that runs it
// stand in one command: `rm -r <skill> && npm test` runs nothing of the skill. A file copied out, piped on or named in a loop is followed.
export const skillsRun = (...given) => readRuns(...given).skills;

// The same, with those of them that are only `handed` to a program whose own code lies elsewhere, such as a linter, and those
// whose files the command itself fetches or puts there before it runs them: no check could read these. Where a skill's name is `*`, it is one that
// holds a file named as in `sought`.
export function readRuns(whole, cwd, home, isPowerShell = false, claudeDir = claudeDirOf({}, home) ?? "") {
  // Most commands stop here, since every shell call comes this way.
  if (![whole, cwd, home].some(mayName) && !(/[*?[]/.test(whole) && /\/\.\w+$/.test(cwd))) return { skills: [], handed: [], fresh: [], sought: [] };
  const chosen = claudeDir.replace(/\\/g, "/");
  const found = new Set();
  const handed = new Set();
  const fresh = new Set();
  // Where files came to: `at` itself, and with `isAll` whatever lies under it.
  const put = [];
  // The skills a loop's variable or a substitution's result stands for, and those a copy came from, by where it went.
  const names = new Map();
  const copies = new Map();
  // What a copy brought into a folder that holds other files too, by a pattern.
  const loose = [];
  // The shell functions by name, each as its words, and the words that `$@` stands for.
  const functions = new Map();
  const bodies = [];
  // The names of the files that `find` looked for in all skills, and whether something else can stand for all skills too.
  const sought = new Set();
  let isAnySought = /skills[\\/]+["']?[*?$[{]/i.test(whole);
  // The variables nobody resolved whose folder something was copied to. Such a folder is one of its own, `/$NAME`, or the one a `cd` to it went to before.
  const unknown = new Set();
  const went = new Map();
  let depth = 0;
  let entered = 0;
  let reread = 0;
  let positional = [];
  let from = cwd;
  let before = cwd;
  const pushed = [];

  // A value made of itself again and again is left as it is written.
  const kept = (text, word) => (text.length > Math.max(20_000, word.length) ? word : text);
  const filled = (word) => (names.size && word.includes("$") ? kept(word.replace(/\$(?:\{(\w+)(?:\[[^\]]*\]|%[^{}]*)?\}|(\w+|[@*]))/g, (as, braced, bare) => names.get(braced ?? bare) ?? as), word) : word);
  const VARIABLE = /^\$\{?(\w+)\}?(?=\/|$)/;
  const variableOf = (word) => (HOME_NAME.test(word) || HERE.test(word) || BEFORE.test(word) || PROJECT.test(word) ? undefined : VARIABLE.exec(word)?.[1]);
  function rooted(one) {
    if (HOME_NAME.test(one)) return one;
    const name = variableOf(one);
    if (unknown.has(name)) return one.replace(VARIABLE, () => went.get(name) ?? `/$${name}`);
    return one.replace(HERE, ".").replace(BEFORE, () => before).replace(PROJECT, ".").replace(UNKNOWN_ROOT, ".");
  }
  const pathOf = (word) => gathered(spread(word).map((one) => absolute(rooted(one), from, home)));
  const skillsAt = (path) => spread(path).flatMap(skillAt);
  const skillAt = (given) => {
    const path = unpatterned(given);
    const own = SKILL_FOLDER.exec(path)?.[1];
    if (own) return [own];
    const [theirs] = (path.toLowerCase().startsWith(chosen.toLowerCase()) && CHOSEN.exec(path.slice(chosen.length))) || [];
    if (theirs) return [path.slice(0, chosen.length) + theirs];
    if (copies.size) for (let at = path; at; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) if (copies.has(at)) return copies.get(at);
    const isUnder = (folder) => path === folder || path.startsWith(`${folder}/`);
    return loose.filter(({ folder, name, except }) => !(except && isUnder(except)) && (path === folder ? !name : path.startsWith(`${folder}/`) && !/^\/(?:node_modules|\.venv|venv)\//.test(path.slice(folder.length)) && (!name || name(path.slice(folder.length + 1).split("/")[0])))).flatMap(({ skills }) => skills);
  };
  const skillsIn = (word) =>
    copies.size || loose.length || /skills/i.test(from) || /skills|[*?[]/i.test(word)
      ? piecesOf(word).flatMap((piece) => {
          const path = piece.replace(/^-{0,2}[\w-]+=/, "").replace(/^file:\/\//, "");
          return path && !path.startsWith("-") ? skillsAt(pathOf(path)) : [];
        })
      : [];
  const run = (skills, isHanded = false) => {
    for (const skill of skills) {
      if (isHanded && !found.has(skill)) handed.add(skill);
      else if (!isHanded) handed.delete(skill);
      if (put.some(({ at, isAll }) => `${at}/`.startsWith(`${skill}/`) || (isAll && skill.startsWith(`${at}/`)))) fresh.add(skill);
      found.add(skill);
    }
  };

  function copied(sources, to, skills, program = "") {
    for (const file of to) if (variableOf(file)) unknown.add(variableOf(file));
    const here = absolute(".", from, home);
    const files = sources.flatMap(spread).map((source) => ({ source, name: source.replace(/\/+$/, "").split("/").at(-1) }));
    for (const folder of to.flatMap((file) => spread(pathOf(file)))) {
      // A copy into the folder the command stands in, or one above it, is known by its own name alone. From above, the folder itself stays as it was.
      const isAround = `${here}/`.startsWith(`${folder}/`);
      const except = here === folder ? undefined : here;
      for (const { source, name } of isAround ? files : []) {
        if (name === "." || /^\*+$/.test(name) || /^(?:x|robo)copy$/.test(program) || (program === "rsync" && source.endsWith("/"))) loose.push({ folder, except, skills });
        else if (/[*?[]/.test(name)) loose.push({ folder, except, name: matched(name), skills });
      }
      for (const at of [...(isAround ? [] : [folder]), ...files.map(({ name }) => `${folder}/${name}`)]) copies.set(at, [...(copies.get(at) ?? []), ...skills].slice(0, 100));
    }
  }

  // Notes the files a command fetches, or copies from outside the skill they go to.
  function brought(program, args, { to, into, opened, plain }) {
    const note = (path, sources = []) => {
      for (const at of spread(pathOf(path))) {
        const isAll = /\/skills$/i.test(at);
        const [own] = skillsAt(at);
        if (own ? !sources.some((source) => skillsIn(source).includes(own)) : isAll) put.push({ at, isAll });
      }
    };
    const nameIn = (url) => url.replace(/[?#].*$/, "").replace(/\/+$/, "").split(/[/:]/).at(-1);
    if (program === "git") {
      const at = args.findIndex((arg, i) => !arg.startsWith("-") && !/^-[cC]$/.test(args[i - 1] ?? ""));
      const dir = valueOf(args.slice(0, at), "-C", "-C") ?? ".";
      const rest = args.slice(at + 1);
      if (args[at] === "pull" || (args[at] === "submodule" && /^(?:add|update)$/.test(rest[0]))) put.push({ at: pathOf(dir), isAll: true });
      if (args[at] === "clone") {
        const [url = "", target] = rest.filter((arg, i) => !arg.startsWith("-") && !/^(?:-[bocju]|--(?:depth|branch|origin|config|jobs|reference|template|filter))$/.test(rest[i - 1] ?? ""));
        const place = target ?? `${dir}/${nameIn(url).replace(/\.git$/, "")}`;
        note(place);
        const skills = skillsIn(url);
        if (skills.length) copied([], [place], skills);
      }
    } else if (program === "gh" && plain[0] === "repo" && plain[1] === "clone" && plain[2]) note(plain[3] ?? `./${nameIn(plain[2])}`);
    else if (program === "tee" && FETCHES.test(whole)) for (const path of plain) note(path);
    else if (COPIES.has(program) && plain.length > 1) {
      const target = into ?? plain.at(-1);
      note(target, plain.filter((arg) => arg !== target));
    } else if (opened) note(opened, plain.filter((arg) => arg !== opened));
    else if (FETCHES.exec(program)?.[0] === program) {
      const file = program === "curl" ? args.find((_, i) => /^(?:-[a-zA-Z]*o|--output)$/.test(args[i - 1] ?? "")) : program === "wget" ? valueOf(args, "-O", "--output-document") : args.find((_, i) => /^-outf/i.test(args[i - 1] ?? ""));
      if (file) note(file);
      else if (program === "wget" || args.some((arg) => /^-[a-zA-Z]*O/.test(arg))) note(valueOf(args, "-P", "--directory-prefix") ?? ".");
      for (const path of to) note(path);
    }
  }

  // The skills as folders of files, so that `$_.FullName` stays in them.
  const inside = (skills) => gathered(skills.slice(0, 100).map((skill) => `${skill}/`));

  // What `$1`, `$2` and `$@` stand for from here on.
  function bind(words) {
    positional = words.slice(0, 1000);
    for (let i = 1; i < 10; i++) if (words[i - 1] === undefined) names.delete(String(i));
      else names.set(String(i), words[i - 1]);
    for (const all of ["@", "*", "args"]) if (words.length) names.set(all, gathered(words.slice(0, 100)));
      else names.delete(all);
  }

  // An alias runs its value with the words behind it. One nobody calls runs nothing.
  const nickname = (name, value) => functions.set(name.toLowerCase(), { words: [...words(value), "$@"], from, isRead: true });

  // One command. `inner` holds the skills its substitutions read, the first of them behind `spot` words, `fed` those of the commands piped into it.
  // The answer is every skill it names.
  function command(given, inner, fed, line, spot = -1, isPrinted = false) {
    const { to, rest } = redirected((given[1] === "=" ? given.slice(2) : given).flatMap((word) => (/^\$(?:[@*]|\{[@*]\})$/.test(word) ? positional : [filled(word)])));
    const argv = unwrapped(rest, WRAPPED);
    // `local f="$1"`. A value that is a path as written is filled in before.
    if (names.size) for (const word of given) {
      const [, name, value] = /^(\w+)=(.*\$.*)$/s.exec(word) ?? [];
      if (name && filled(value) !== value) names.set(name, filled(value));
    }
    const head = rest.slice(0, rest.length - argv.length);
    const named = [...new Set([...inner, ...rest.flatMap(skillsIn)])];
    // `a:b`, where a drive's `C:/` stays whole.
    for (const word of EXPORTS.has(rest[0]) ? rest : head) if (LOADS.test(word)) for (const piece of word.split(/[\s;,"'=]+|(?<!\$env):(?![\\/])|(?<=[^\s:;,"'=]{2})(?<!\$env):/i)) run(skillsIn(piece));
    if (to.length && (named.length || fed.length)) copied([], to, [...named, ...fed]);
    if (!argv.length) {
      const [, name] = /^(\w+)=$/.exec(rest.at(-1) ?? "") ?? [];
      if (name && inner.length) names.set(name, gathered(inner.slice(0, 100)));
      // What a substitution prints is the command where nothing else stands there.
      if (!isPowerShell && !isPrinted && spot >= 0 && rest.every((word) => !word)) run(inner);
      return named;
    }
    const [first, ...args] = argv;
    const isEach = head.some((word) => /^(?:xargs|parallel)$/.test(programOf(word)));
    if (isEach) {
      const inputs = args.findIndex((arg) => /^:::/.test(arg));
      if (inputs >= 0) fed = [...fed, ...args.splice(inputs).flatMap(skillsIn)];
      const at = head.findIndex((word) => /^-I/.test(word));
      const mark = (at < 0 ? undefined : head[at].slice(2) || head[at + 1]) ?? "{}";
      const each = inside(fed) ?? "*";
      if (/\s/.test(first)) {
        apart([first, ...args].join(" ").replaceAll(mark, each));
        return named;
      }
      args.forEach((arg, i) => (args[i] = arg === mark ? each : arg.replaceAll(mark, "*")));
    }
    if (isText(rest, argv)) {
      for (const text of argv) if (/\s/.test(text)) apart(text);
      if (RUNS.test(argv.join(" "))) for (const word of head) run(skillsIn(word));
      return named;
    }
    const body = functions.get(first.toLowerCase());
    // A function called in many places is read each time, up to a limit.
    if (body && depth < 5 && entered + body.words.length < 50_000) {
      entered += body.words.length + 20;
      body.isRead = true;
      const kept = positional;
      bind(isPowerShell ? args.filter((arg) => !arg.startsWith("-")) : args);
      depth++;
      scanWords(body.words);
      depth--;
      bind(kept);
      return named;
    }
    // PowerShell's `foreach ($f in ...)`.
    if (args[0] === "in" && /^\$\w+$/.test(given[0])) {
      const items = args.slice(1).flatMap((arg) => arg.split(",")).filter(Boolean);
      if (named.length || items.length) names.set(given[0].slice(1), named.length ? inside(named) : gathered(items.slice(0, 100)));
      return named;
    }
    const program = programOf(first);
    const plain = args.filter((arg) => arg && !arg.startsWith("-") && !(COPIES.has(program) && /^\/[A-Za-z]+(?::\S*)?$/.test(arg) && /^(?:x|robo)?copy$/.test(program)));
    if (MOVES.has(program)) {
      if (program.startsWith("push")) pushed.push(from);
      // `cd "$(dirname <file>)"` leaves its place to the substitution.
      // cmd's `cd /d` changes the drive too.
      const to = plain.find((word, _, all) => !(all.length > 1 && /^\/d$/i.test(word)));
      const next = args.includes("-") ? before : !plain.length && inner.length ? inner[0] : pathOf(to ?? home);
      const name = /^[^/]*\/?$/.test(to ?? "") ? variableOf(to ?? "") : undefined;
      if (name && !unknown.has(name)) went.set(name, next);
      before = from;
      from = next;
      return named;
    }
    if (BACK.has(program)) from = pushed.pop() ?? from;
    if (program === "set" && args[0] === "--") bind(args.slice(1));
    if (program === "shift") bind(positional.slice(Number(args[0] ?? 1)));
    if (program === "dd" && named.length) copied([], args.filter((arg) => arg.startsWith("of=")).map((arg) => arg.slice(3)), named);
    if (program === "for" || program === "select") {
      const items = args.slice(2).filter((item) => /^[^\s,"'`]+$/.test(item));
      // Files named one by one keep their names, so that a `SKILL.md` is known for a text.
      if (named.length && !inner.length && items.length === args.length - 2) names.set(args[0], gathered(items.slice(0, 100).map((item) => (skillsIn(item).length ? pathOf(item) + (item.endsWith("/") ? "/" : "") : item))));
      else if (named.length || items.length) names.set(args[0], gathered((named.length ? named : items).slice(0, 100)));
    }
    if (/^(?:read|mapfile|readarray)$/.test(program) && (fed.length || inner.length)) for (const name of plain) names.set(name, gathered([...fed, ...inner].slice(0, 100)));
    const into = program === "cp" ? valueOf(args, "-t", "--target-directory") : undefined;
    if (COPIES.has(program) && named.length && plain.length > 1) copied(plain.filter((arg) => arg !== (into ?? plain.at(-1))), [into ?? plain.at(-1)], named, program);
    const opened = openedIn(program, args);
    if (opened && (named.length || fed.length)) copies.set(pathOf(opened), [...named, ...fed]);
    const packed = named.length ? packedIn(program, args, plain) : undefined;
    if (packed && !opened) copied([], [packed], named);
    brought(program, args, { to, into, opened, plain });
    if (WRITES.has(program) && (named.length || fed.length)) copied([], plain, [...named, ...fed]);
    // A link stands for what it points at.
    if ((program === "mklink" || (program === "new-item" && args.some((arg) => /^-(?:target|value)$/i.test(arg)))) && named.length) copied([], plain, named);
    if (OVER_EACH.has(program) && fed.length) names.set("_", inside(fed));

    if (/[/$]/.test(first)) run([...skillsIn(first), ...(first.startsWith("$()/") ? inner : [])]);
    // Windows runs a program of the folder it stands in by its name alone.
    else if (/\.(?:bat|cmd|com|exe)$/i.test(first) && !FOLDER_WORK.has(program)) run(skillsAt(absolute(".", from, home)));
    if (program === "trap") {
      apart(plain[0] ?? "");
      return named;
    }
    if (program === "alias") for (const [, name, value] of args.map((arg) => /^([\w.-]+)=(.+)$/s.exec(arg) ?? [])) name && nickname(name, value);
    if (/^(?:set-alias|sal|new-alias|nal)$/.test(program) && plain[1]) nickname(plain[0], plain[1]);
    if (/^(?:[gmn]?awk|g?sed)$/.test(program)) run(skillsIn(valueOf(args, "-f", "--file") ?? ""));
    if (EVALS.has(program)) {
      run([...inner, ...fed]);
      scan(args.join(" "));
      return named;
    }
    if (program === "find") {
      // What -exec runs stands for itself, with the files of the folder searched for `{}`.
      const { tests, execs } = splitFindExpression(args);
      const [where = "."] = tests;
      const kept = from;
      const isThere = args.some((arg) => /^-(?:exec|ok)dir$/.test(arg));
      for (const argv of execs) {
        if (isThere) from = pathOf(where);
        command(argv.map((word) => word.replaceAll("{}", `${pathOf(where)}/*`)), [], [], []);
        from = kept;
      }
      // What it prints lies in any skill where it searches all of them.
      const starts = tests.slice(0, tests.findIndex((word) => word.startsWith("-")) >>> 0);
      const [name, place] = [/^-i?name$/, /^-i?(?:path|wholename)$/].map((option) => tests[tests.findIndex((word) => option.test(word)) + 1 || tests.length]);
      const [, own] = /skills\/([^/]+)/i.exec(place ?? "") ?? /(?:^|[*/])([\w.-]+)\/[^/]*$/.exec(place ?? "") ?? [];
      const all = TEXT.test(name ?? "") ? [] : (starts.length ? starts : ["."]).map(pathOf).flatMap(spread).flatMap((at) => (/skills\//i.test(place ?? "") ? [at, `${at}/skills`] : [at])).filter((at) => !skillsAt(at).length).flatMap((at) => skillsAt(`${at}/${own && !/^(?:skills|scripts)$/i.test(own) ? own : "*"}`));
      if (all.length && name) sought.add(name);
      else if (all.length) isAnySought = true;
      return [...named, ...all];
    }
    // A folder only opens in a window.
    if (program === "invoke-item" || program === "ii") run(args.filter((arg) => !TEXT.test(arg) && !skillsIn(arg).includes(pathOf(arg))).flatMap(skillsIn));
    if (program === "git") for (const [i, arg] of args.entries()) {
      const [key, value = args[i + 1] ?? ""] = arg.split(/=(.*)/s);
      if (GIT_RUNS.test(key)) run(skillsIn(value.replace(/^!/, "")));
    }
    const spelled = [program, ...args].join(" ");
    const isRunner = !FOLDER_WORK.has(program) && RUNS.test(spelled);
    const here = skillsAt(absolute(".", from, home));
    if (!isRunner || isLook(program, args, here.length > 0)) {
      line.push({ to, from });
      return named;
    }
    const isShell = SHELL.test(program);
    const isInterpreter = isShell || INTERPRETER.test(program);
    const code = isInterpreter ? args.findIndex((arg) => inline(program).test(arg)) + 1 : 0;
    const operand = args.findIndex((arg) => arg && !/^-|^\d*</.test(arg));
    const isFed = isInterpreter && !code && (operand < 0 || args.includes("-") || (isShell && args.includes("-s")));
    const tool = code || isFed ? -1 : toolAt(program, args);
    if (isFed || isEach) run(fed, tool >= 0);
    if (/^(?:start-process|saps|start)$/.test(program)) run(inner);
    const isSourced = program === "source" || program === ".";
    // The words in front of the substitution. It is the script where a script would be found in its place.
    const ahead = args.length - given.length + spot;
    const lead = args.slice(0, Math.max(0, ahead)).filter(Boolean);
    const isScriptPrinted = spot >= 0 && ahead >= 0 && toolAt(program, [...lead, "x.py"]) === lead.length;
    if (code || isFed || isSourced || isScriptPrinted || args[operand]?.startsWith("$()/")) run(inner);
    line.push({ to, from, isShell, isFed, program });

    if (code && !inner.length && isReading(program, args[code] ?? "", here.length > 0)) {
      run(args.slice(0, code - 1).flatMap(skillsIn));
      reads(args[code] ?? "", skillsIn(args[code] ?? ""));
      return named;
    }
    const isScript = code > 0 && (isShell || POWERSHELLS.has(program) || program === "cmd");
    // `sh -c '...' name a b`: what follows the script is its `$0`, `$1`, `$2`.
    if (isScript && isShell) {
      const given = args.slice(code + 1);
      given.slice(0, 10).forEach((arg, i) => names.set(String(i), arg));
      if (given.length > 1) names.set("@", gathered(given.slice(1, 100)));
    }
    if (isScript) apart(isShell ? (args[code] ?? "") : args.slice(code).join(" "), !isShell && program !== "cmd");
    if (isShell) args.forEach((arg, i) => arg === "<<<" && apart(args[i + 1] ?? ""));
    // A script's own commands and a heredoc's code are judged by what they say.
    const isHeredoc = isFed && !fed.length && !inner.length && (isShell || (languageOf(program) && args.every((arg) => /^(?:-u?|--input-type.*)$/.test(arg))));
    if (!isScript && !isHeredoc) run(here, isInterpreter && tool >= 0);
    for (const word of head) run(skillsIn(word));
    for (const [i, word] of args.entries()) {
      if (isScript && i >= code) continue;
      if (isShell && args[i - 1] === "<<<") continue;
      if (i === operand && (isInterpreter || isSourced) && !code) run(skillsIn(word));
      else for (const piece of piecesOf(word)) if (!TEXT.test(piece) || TAKES_PROJECT.test(program)) run(skillsIn(piece), tool >= 0 && i > tool && !LOADED_BY.test(word) && !LOADED_BY.test(args[i - 1]));
    }
    return named;
  }

  // Code that only reads can still copy: whatever else it names may hold the skill's files from then on.
  const reads = (code, skills) => skills.length && copied([], piecesOf(` ${code}`).filter((piece) => /[./]\w/.test(piece) && !piece.startsWith("-")).slice(0, 200), skills);

  // The text a heredoc carries, for the commands on its line that run it or write it to a file. The answer is whether a shell read it, with
  // what stands in its substitutions. Which of two shells on one line gets it is not known, so it is read from the folder of each, up to a limit.
  function bodyOf(line, body) {
    const readFrom = new Set();
    for (const { to, from: at, isShell, isFed, program } of line) {
      if (!isFed && !to.length) continue;
      const kept = from;
      from = at;
      const skills = [...new Set(piecesOf(` ${body}`).filter((piece) => to.length || !TEXT.test(piece)).flatMap(skillsIn))];
      if (to.length && skills.length) copied([], to, skills);
      if (isFed && isShell) {
        if (!readFrom.size || (!readFrom.has(at) && reread++ < 200)) scan(body);
        readFrom.add(at);
      } else if (isFed) {
        const here = skillsAt(absolute(".", from, home));
        if (isReading(program, body, here.length > 0)) reads(body, skills);
        else run([...here, ...skills]);
      }
      from = kept;
    }
    return readFrom.size > 0;
  }

  // A script another shell runs, whose `cd` ends with it.
  function apart(text, isTheirs = false) {
    const kept = [from, before];
    scan(isTheirs ? shellOf(withoutFunctions(text)) : text);
    [from, before] = kept;
  }

  // The skills a loop reads from what its `done < <(...)` or `done <<< "$(...)"` prints, looked up from its `while`.
  function inputOf(tokens, start) {
    const ahead = tokens.slice(start, start + 2000);
    let open = 0;
    let at = 0;
    for (; at < ahead.length; at++) if (ahead[at] === "do") open++;
      else if (ahead[at] === "done" && --open <= 0) break;
    let isInside = 0;
    const skills = [];
    for (const word of ahead.slice(at + 1)) {
      if (typeof word === "string") isInside && skills.push(...skillsIn(word));
      else if (word.op === "$(") isInside++;
      else if (word.op === "$)") isInside--;
      else if (!isInside) break;
    }
    return skills;
  }

  // PowerShell's functions are noted and taken out, since their braces are gone once the text is read as a shell's.
  function withoutFunctions(text) {
    const starts = /(^|[;\n{}][ \t]*)function\s+(?:\w+:)?([\w-]+)\s*(?=[({])/gi;
    let out = "";
    let last = 0;
    for (let start; (start = starts.exec(text)); ) {
      let at = starts.lastIndex;
      let taken = "";
      if (text[at] === "(") {
        const end = closing(text, at);
        taken = text.slice(at + 1, end);
        at = end + 1 + /^\s*/.exec(text.slice(end + 1, end + 200))[0].length;
      }
      if (text[at] !== "{") continue;
      const end = closing(text, at);
      if (end >= text.length) break;
      let body = text.slice(at + 1, end);
      const [head] = /^\s*(?:\[[^\]\n]*\]\s*)*param\s*(?=\()/i.exec(body) ?? [];
      if (head) {
        const close = closing(body, head.length);
        taken = body.slice(head.length + 1, close);
        body = body.slice(close + 1);
      }
      define(start[2], words(takes(taken) + shellOf(body)));
      out += text.slice(last, start.index) + start[1];
      starts.lastIndex = last = end + 1;
    }
    return out + text.slice(last);
  }

  const define = (name, words) => {
    const body = { words, from, isRead: false };
    functions.set(name.toLowerCase(), body);
    bodies.push(body);
  };

  // `name() { ... }` or `function name { ... }` at `i`: its name, the words between the braces and where they end.
  function functionAt(tokens, i) {
    const isNamed = tokens[i] === "function";
    let at = isNamed ? i + 1 : i;
    const name = tokens[at++];
    if (typeof name !== "string" || !/^[\w.:-]+$/.test(name)) return undefined;
    if (tokens[at]?.op === "(" && tokens[at + 1]?.op === ")") at += 2;
    else if (!isNamed) return undefined;
    while (tokens[at]?.op === "\n") at++;
    if (tokens[at] !== "{") return undefined;
    let depth = 0;
    for (let end = at; end < tokens.length; end++) {
      if (tokens[end] === "{") depth++;
      else if (tokens[end] === "}" && !--depth) return { name, body: tokens.slice(at + 1, end), end };
    }
    return undefined;
  }

  const scan = (text) => scanWords(words(text));
  function scanWords(tokens) {
    let i = 0;
    const around = [];
    let at = { given: [], inner: [], fed: [], piped: [], line: [], seen: new Set() };
    // Where the words of a heredoc begin that a shell has read already, and where they end.
    const passed = new Map();
    // The end of the lines of a heredoc that is only text.
    let printed = -1;
    const end = () => {
      if (!at.given.length && !at.inner.length) return;
      // `NAME=(a b)` runs nothing: it is a list, kept as its words.
      if (at.list) {
        at.list.push(...at.given, ...at.inner);
        at.given = [];
        at.inner = [];
        return;
      }
      const isLoop = /^(?:while|until)$/.test(at.given[0]) && at.given.includes("read") && !at.fed.length && !at.inner.length;
      const named = command(at.given, at.inner, isLoop ? inputOf(tokens, i) : at.fed, at.line, at.spot, i <= printed);
      for (const skill of named) at.seen.add(skill);
      at.piped = [...new Set([...at.fed, ...named])];
      at.given = [];
      at.inner = [];
      at.spot = undefined;
    };
    const close = () => {
      end();
      const { seen, list: items } = at;
      const { isSubstitution } = around.at(-1);
      ({ at, from, before } = around.pop());
      at.inner.push(...seen);
      if (seen.size && isSubstitution) at.spot ??= at.given.length;
      if (!items?.length) return;
      const [, name, more] = /^(\w+)(\+)?/.exec(at.given.pop());
      const held = more && names.get(name);
      names.set(name, gathered([...(held ? [held] : []), ...items.slice(0, 100)]));
    };
    for (; i < tokens.length; i++) {
      while (passed.has(i)) i = passed.get(i);
      if (i >= tokens.length) break;
      const word = tokens[i];
      const next = tokens[i + 1];
      const defined = typeof word === "string" && !at.given.length && !at.list ? functionAt(tokens, i) : undefined;
      if (defined) {
        define(defined.name, defined.body);
        i = defined.end;
      } else if (typeof word === "string") at.given.push(isRestOfValue(word, at.given.at(-1), tokens[i - 1]) ? at.given.pop() + word : word);
      // `2>&1` and `&> file` are no operators.
      else if (word.op === "&" && (/[<>]$/.test(typeof tokens[i - 1] === "string" ? tokens[i - 1] : "") || (typeof next === "string" && next.startsWith(">")))) continue;
      else if (word.op === "(" || word.op === "$(") {
        around.push({ at, from, before, isSubstitution: word.op === "$(" });
        const isList = word.op === "(" && /^\w+\+?=$/.test(at.given.at(-1) ?? "");
        at = { given: [], inner: [], fed: [], piped: [], line: [], seen: new Set(), list: isList ? [] : undefined };
      } else if (word.op === ")" || word.op === "$)") {
        if (around.length && around.at(-1).isSubstitution === (word.op === "$)")) close();
        else end();
      } else {
        end();
        const isAfterPipe = tokens[i - 1]?.op === "|";
        if (word.op === "|" && !isAfterPipe && next?.op !== "|") at.fed = at.piped;
        else if (!isAfterPipe || word.op === "|") at.fed = [];
        let start = i + 1;
        for (const [nth, body] of (word.bodies ?? []).entries()) {
          const size = word.sizes[nth];
          if (bodyOf(at.line, body) && size) passed.set(start, start + size);
          start += size;
        }
        if (start > i + 1) printed = Math.max(printed, start - 1);
        if (word.op === "\n") at.line = [];
      }
    }
    while (around.length) close();
    end();
  }

  const text = spelledOut(isPowerShell ? joined(whole) : whole.replace(/\$\(\s*pwd(?:\s+-[LP])?\s*\)|`pwd`/g, "$PWD"), claudeDir);
  // A `\` before a letter parts a Windows path; bash's own escapes stand before other characters.
  scan(isPowerShell ? shellOf(withoutFunctions(text)) : text.replace(/\\(?=[^\s"'`$;&|()<>\\])/g, "/"));
  // What `trap` or a name put together calls. Reading one can define more.
  for (const body of bodies) {
    if (body.isRead) continue;
    from = body.from;
    scanWords(body.words);
  }
  return { skills: [...found], handed: [...handed], fresh: [...fresh], sought: isAnySought ? [] : [...sought] };
}
