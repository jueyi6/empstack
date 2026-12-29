// loopguard/shell_edits.py: the files a shell command writes, which no edit tool reports.
import {
  HEREDOC_START, HERE_STRING, NET_WRITE, NODE, NODE_WRITE_LIT, NODE_WRITE_VAR, PATCH_FILE, PYTHON, PY_OPEN_LIT, PY_OPEN_VAR, PY_WRITE_PATH_LIT, PY_WRITE_PATH_VAR,
  SCRATCH, SOURCE_FILE, SPACE, WORD,
} from "./patterns.mjs";
import { baseName, shellTokens, strip } from "./py.mjs";

const OPERATORS = new Set(["&&", "||", ";", ";;", "|", "|&", "&", "\n", "(", ")"]);
const WRITES = new Set([">", ">>", ">|", "&>", "&>>"]);
const OTHER_REDIRECTS = new Set(["<", "<<", "<<<", "<&", ">&", "<>"]);
const isDigits = (text) => /^\p{Nd}+$/u.test(text);
const notScratch = (path) => Boolean(path) && !["/dev/", "/proc/", "/tmp/"].some((dir) => path.startsWith(dir)) && !SCRATCH().test(path);
const unquote = (t) => (t.length >= 2 && t[0] === t.at(-1) && (t[0] === "'" || t[0] === '"') ? t.slice(1, -1) : t);

// The command's shell text without its heredoc bodies, and the bodies.
export function splitHeredocs(command) {
  const shell = [];
  const bodies = [...command.matchAll(HERE_STRING())].map((m) => m[2] ?? "");
  let tag;
  let body = [];
  for (const line of command.replace(HERE_STRING(), "''").split("\n")) {
    if (tag === undefined) {
      shell.push(line);
      tag = HEREDOC_START().exec(line)?.[2];
    } else if (strip(line) === tag) {
      bodies.push(body.join("\n"));
      tag = undefined;
      body = [];
    } else body.push(line);
  }
  if (tag !== undefined) bodies.push(body.join("\n"));
  return [shell.join("\n"), bodies];
}

// The tokenizer gives neighbouring operators, as the `)` and the line end after `$c.Replace('a', 'b')`, as one word.
const EACH_OPERATOR = /&&|\|\||;;|\|&|&>>|&>|>>|>\||<<<|<<|<&|>&|<>|[\s\S]/g;
const tokensOf = (text) => {
  try {
    return shellTokens(text).flatMap((token) => (/^[();<>|&\n]{2,}$/.test(token) ? token.match(EACH_OPERATOR) : [token]));
  } catch {
    return undefined;
  }
};

// Simple commands as word lists, and the files their redirects write. A line that does not parse does not hide the others.
function commands(shell) {
  const whole = tokensOf(shell);
  const streams = whole ? [whole] : shell.split("\n").flatMap((line) => [tokensOf(line)].filter(Boolean).map((tokens) => [...tokens, "\n"]));
  const simple = [];
  const writes = [];
  for (const tokens of streams) {
    let current = [];
    const end = () => {
      if (current.length) simple.push(current);
      current = [];
    };
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (OPERATORS.has(t)) end();
      else if (WRITES.has(t) || OTHER_REDIRECTS.has(t)) {
        if (current.length && isDigits(current.at(-1))) current.pop();
        if (WRITES.has(t) && i + 1 < tokens.length && !OPERATORS.has(tokens[i + 1])) writes.push(unquote(tokens[i + 1]));
        i++;
      } else current.push(unquote(t));
    }
    end();
  }
  return [simple, writes];
}

// The files `sed -i` or `perl -pi` edits; `scriptAt` says whether an option carries the script or the next word does.
function inPlaceFiles([, ...args], isInPlace, scriptAt) {
  if (!args.some(isInPlace)) return [];
  const files = [];
  let hasScript = false;
  let skip = false;
  for (const t of args) {
    if (skip) {
      skip = false;
      hasScript = true;
    } else if (!t || t.startsWith("-")) {
      const where = t && scriptAt(t);
      if (where === "next") skip = true;
      else if (where === "inline") hasScript = true;
    } else if (!hasScript) hasScript = true;
    else files.push(t);
  }
  return files;
}

function scriptInCluster(t, scriptLetters, stopLetters) {
  if (t.startsWith("--") || t.length < 2) return;
  for (let k = 1; k < t.length; k++) {
    if (stopLetters.includes(t[k])) return;
    if (scriptLetters.includes(t[k])) return k + 1 < t.length ? "inline" : "next";
  }
}

function sedScript(t) {
  if (t === "--expression" || t === "--file") return "next";
  if (t.startsWith("--expression=") || t.startsWith("--file=")) return "inline";
  return scriptInCluster(t, "ef", "i");
}

const PERL_VALUE_LETTERS = "IMmxdDCF";
const perlScript = (t) => scriptInCluster(t, "eE", `i${PERL_VALUE_LETTERS}`);
function perlInPlace(t) {
  if (!t.startsWith("-") || t.startsWith("--")) return false;
  const at = [...t.slice(1)].find((c) => `ieE${PERL_VALUE_LETTERS}`.includes(c));
  return at === "i";
}
export const SED_IN_PLACE = /^(?:-[a-zA-Z]*i|--in-place)/;
// macOS has GNU sed as `gsed`.
export const SEDS = new Set(["sed", "gsed"]);

const opensToWrite = (mode) => /[wax+]/.test(mode);
// The paths an inline Python script writes, "(script)" for one it only names through a variable this cannot resolve.
function pythonWrites(text) {
  const out = [...text.matchAll(PY_OPEN_LIT())].filter((m) => opensToWrite(m[4])).map((m) => m[2]);
  const variables = [...text.matchAll(PY_OPEN_VAR())].filter((m) => opensToWrite(m[3])).map((m) => m[1]);
  out.push(...[...text.matchAll(PY_WRITE_PATH_LIT())].map((m) => m[2]));
  variables.push(...[...text.matchAll(PY_WRITE_PATH_VAR())].map((m) => m[1]));
  return [...out, ...named(variables, text)];
}

const nodeWrites = (text) => [...[...text.matchAll(NODE_WRITE_LIT())].map((m) => m[2]), ...named([...text.matchAll(NODE_WRITE_VAR())].map((m) => m[1]), text)];

function named(variables, text) {
  const out = [];
  for (const name of new Set(variables)) {
    const start = `(?<![${WORD}])`;
    const assigned = new RegExp(`${start}${name}[${SPACE}]*=[${SPACE}]*(?:(?:pathlib\\.)?Path\\([${SPACE}]*)?(['"])([^'"\\n]+)\\1`, "gu");
    const loop = new RegExp(`${start}(?:for[${SPACE}]+${name}[${SPACE}]+in|${name}[${SPACE}]+of)[${SPACE}]+[\\[(]([^\\])]*)[\\])]`, "u").exec(text);
    const paths = [...text.matchAll(assigned)].map((m) => m[2]);
    if (loop) paths.push(...[...loop[1].matchAll(/['"]([^'"\n]+)['"]/g)].map((m) => m[1]));
    out.push(...(paths.length ? paths : ["(script)"]));
  }
  return out;
}

const PS_WRITERS = new Set(["set-content", "add-content", "out-file"]);
const PS_PATHS = new Set(["-path", "-literalpath", "-filepath"]);
const PS_SWITCHES = new Set(["-nonewline", "-force", "-append", "-noclobber", "-passthru", "-asbytestream"]);
function cmdletPath([program, ...words]) {
  if (!PS_WRITERS.has(program.toLowerCase())) return;
  let path;
  for (let i = 0; i < words.length; i++) {
    const word = words[i].toLowerCase();
    if (PS_PATHS.has(word)) return words[i + 1];
    if (word.startsWith("-")) i += PS_SWITCHES.has(word) ? 0 : 1;
    else path ??= words[i];
  }
  return path;
}

// The source files PowerShell writes. A path in a variable counts where the command sets it.
function powershellWrites(simple, shell) {
  const found = [...[...shell.matchAll(NET_WRITE())].map((m) => m[2] ?? m[3]), ...simple.map(cmdletPath)].filter(Boolean);
  const valueOf = (path) => (/^\$[A-Za-z_][A-Za-z0-9_]*$/.test(path) ? new RegExp(`\\${path}[${SPACE}]*=[${SPACE}]*(['"])([^'"\\n]+)\\1`, "iu").exec(shell)?.[2] : path);
  return found.map(valueOf).filter((path) => path && SOURCE_FILE().test(path));
}

// Whether `find -exec` or `xargs` runs an in-place `sed` or `perl`.
function runsOnFoundFiles(tokens) {
  const at = tokens.findIndex((t) => SEDS.has(programOf(t)) || programOf(t) === "perl");
  return at >= 0 && tokens.slice(at + 1).some(programOf(tokens[at]) === "perl" ? perlInPlace : (t) => SED_IN_PLACE.test(t));
}

const GIT_VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--attr-source"]);
const programOf = (word) => word.slice(word.lastIndexOf("/") + 1);
function gitArgs(tokens) {
  if (programOf(tokens[0]) !== "git") return [];
  let i = 1;
  while (tokens[i]?.startsWith("-")) i += GIT_VALUE_OPTIONS.has(tokens[i]) ? 2 : 1;
  return tokens.slice(i);
}

// The paths `git checkout <path>` or `git restore <path>` puts back. Without a `--` it can be a branch, which no turn has edited.
function restored(tokens) {
  const args = gitArgs(tokens);
  if (!["checkout", "restore"].includes(args[0])) return [];
  const rest = args.slice(args.includes("--") ? args.indexOf("--") + 1 : 1);
  return rest.filter((t) => !t.startsWith("-"));
}

export const list = (text) => new Set(text.split(" "));
// The commands that run another one, and which of their own options take the next word as a value.
export const WRAPPERS = new Map([
  ["sudo", list("-u -g -p -C -D -R -r -t -T -U --user --group --prompt --close-from --chdir --chroot --role --type --command-timeout --other-user")],
  ["env", list("-u -C -S --unset --chdir --split-string")],
  ["timeout", list("-s -k --signal --kill-after")],
  ["nice", list("-n --adjustment")],
  ["time", list("-f -o --format --output")],
  ["command", new Set()],
  ["nohup", new Set()],
]);

function pastWrapper(tokens) {
  const takesValue = WRAPPERS.get(tokens[0]);
  let i = 1;
  while (tokens[i]?.startsWith("-")) {
    const t = tokens[i++];
    if (t === "--") break;
    if (t.startsWith("--")) {
      if (takesValue.has(t)) i++;
      continue;
    }
    const at = [...t.slice(1)].findIndex((letter) => takesValue.has(`-${letter}`));
    if (at >= 0 && at === t.length - 2) i++;
  }
  return tokens.slice(tokens[0] === "timeout" ? i + 1 : i);
}

const ASSIGNMENT = new RegExp(`^[${WORD}]+=`, "u");
function bare(tokens) {
  while (tokens.length) {
    if (WRAPPERS.has(tokens[0])) tokens = pastWrapper(tokens);
    else if (tokens[0] === "rtk" && tokens.length > 1) tokens = tokens.slice(tokens[1] === "proxy" && tokens.length > 2 ? 2 : 1);
    else if (ASSIGNMENT.test(tokens[0])) tokens = tokens.slice(1);
    else break;
  }
  return tokens;
}
const bareCommands = (simple) => simple.map(bare).filter((tokens) => tokens.length);
const unique = (names) => [...new Set(names.filter(Boolean))];

// The files a command puts back, which count as edits only when the turn edited them.
export function shellRevertTargets(command) {
  const [simple] = commands(splitHeredocs(command)[0]);
  return unique(bareCommands(simple).flatMap(restored).filter(notScratch).map(baseName));
}

// Whether a command puts back every file of a folder: `git checkout .`, `git restore src/` or `git reset --hard`.
export function restoresFolder(command) {
  const [simple] = commands(splitHeredocs(command)[0]);
  const resetsAll = ([name, ...args]) => name === "reset" && args.includes("--hard");
  return bareCommands(simple).some((tokens) => resetsAll(gitArgs(tokens)) || restored(tokens).some((path) => path === "." || path.endsWith("/")));
}

export function shellEditTargets(command) {
  const [shell, bodies] = splitHeredocs(command);
  const [simple, writes] = commands(shell);
  const found = writes.filter((path) => SOURCE_FILE().test(path));
  for (const tokens of bareCommands(simple)) {
    const program = programOf(tokens[0]);
    if (SEDS.has(program)) found.push(...inPlaceFiles(tokens, (t) => SED_IN_PLACE.test(t), sedScript));
    else if (program === "perl") found.push(...inPlaceFiles(tokens, perlInPlace, perlScript));
    else if (program === "tee") found.push(...tokens.slice(1).filter((t) => !t.startsWith("-") && SOURCE_FILE().test(t)));
    else if (program === "apply_patch") {
      const files = [...[...bodies, tokens.slice(1).join(" ")].join("\n").matchAll(PATCH_FILE())].map((m) => m[1]);
      found.push(...(files.length ? files : ["(patch)"]));
    } else if (program === "patch" || gitArgs(tokens)[0] === "apply") found.push("(patch)");
    else if (program === "find" || program === "xargs") found.push(...(runsOnFoundFiles(tokens) ? ["(script)"] : []));
    else found.push(...restored(tokens));
  }
  if (PYTHON().test(shell)) found.push(...pythonWrites([shell, ...bodies].join("\n")));
  if (NODE().test(shell)) found.push(...nodeWrites([shell, ...bodies].join("\n")));
  found.push(...powershellWrites(bareCommands(simple), shell));
  return unique(found.filter((p) => p.startsWith("(") || notScratch(p)).map((p) => (p.startsWith("(") ? p : baseName(p))));
}
