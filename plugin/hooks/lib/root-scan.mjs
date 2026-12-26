// A Bash call that walks a whole filesystem root never finishes on Windows:
// Git Bash's `/` holds /proc/registry, and a stopped call leaves find.exe running,
// opening registry handles until the kernel pool fills RAM.
// The PowerShell tool is guarded for the shells it starts, not for its own commands: its `/` is the drive root, with no /proc.
import { commandsOf, fromPowerShell, programOf, scriptOf, shellCommands, splitFindExpression, WRAPPERS } from "./shell-commands.mjs";

// What WSL starts walks Linux's own root, which has no registry.
const READING = { wrappers: new Map([...WRAPPERS].filter(([word]) => word !== "wsl")) };

// `/`, `/proc`, `/proc/registry…`, `/mnt`, `/cygdrive` and a drive root (`/c`, `/mnt/c`, `/cygdrive/c`, `C:`, `C:/`), as `normalized` writes them.
const ROOT = /^(\/|\/proc|\/proc\/registry(32|64)?(\/.*)?|\/(mnt|cygdrive)|(\/(mnt|cygdrive))?\/[A-Za-z]|[A-Za-z]:\/?)$/;

// The home folder sits two folders below a root: /c/Users/<name> in Git Bash, /home/<name>, /Users/<name>.
const HOME = /^(~|\$\{?(HOME|USERPROFILE)\}?)(?=\/|$)/;

// An absolute path with `\` as `/`, repeated slashes, `.` and `..` resolved, and a last `*`, which names every
// entry of the folder above, taken off: `//c`, `/.`, `C:\`, `/*` and `~/../..` are the roots they walk.
function normalized(path) {
  const [, drive = "", rest] = /^([A-Za-z]:)?(.*)$/s.exec(path.replace(/\\/g, "/").replace(HOME, "/~/~"));
  if (!drive && !rest.startsWith("/")) return path;
  const parts = [];
  for (const part of rest.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  if (parts.at(-1) === "*") parts.pop();
  return drive && !rest ? drive : `${drive}/${parts.join("/")}`;
}

// The commands that walk a tree: whether their arguments make it recurse, and which arguments are paths.
const RECURSIVE_FLAG = /^-(-recursive|-dereference-recursive|[A-Za-z]*[rR][A-Za-z]*)$/;
const positional = (args) => args.filter((a) => !a.startsWith("-"));
// A walk held to depth 0 or 1 lists the root's own entries and never enters /proc/registry.
// The depth is the next word, after `=`, or glued to a short flag (`-d1`); the last one given counts.
const deeperThanOne = (...names) => (args) => {
  let depth = NaN;
  for (const [i, a] of args.entries())
    for (const flag of names) {
      const glued = a.startsWith(`${flag}=`) || (flag.length === 2 && a.startsWith(flag) && a !== flag);
      if (a === flag || glued) depth = Number(glued ? a.slice(flag.length).replace(/^=/, "") : args[i + 1]);
    }
  return !(depth <= 1);
};
// find's paths come after its -H, -L, -P, -D <debug> and -O<level> options and before its expression.
// Its -exec commands end at `;` or `{} +`, and its own tests are the rest of the expression.
const findParts = (args) => {
  let i = 0;
  while (/^-([HLP]|O\d*|D)$/.test(args[i] ?? "")) i += args[i] === "-D" ? 2 : 1;
  const rest = args.slice(i);
  const start = rest.findIndex((a) => /^[-(!]/.test(a));
  const paths = start < 0 ? rest : rest.slice(0, start);
  const expression = start < 0 ? [] : rest.slice(start);
  return { paths: paths.length ? paths : ["."], ...splitFindExpression(expression) };
};
// A leading -prune stops find at each path it was given.
const findRecurses = (args) => {
  const { tests } = findParts(args);
  return deeperThanOne("-maxdepth")(tests) && tests[0] !== "-prune";
};
// grep and rg: the paths are the words that are no option, no option's value and, unless -e or -f (or rg --files) gave it, no pattern.
// A short option takes the rest of its word or the next word as its value; `-e` and `-f` give the pattern.
const SHORT_VALUE = { grep: /[efmABCdD]/, rg: /[efgmABCdjMrtTE]/ };
const LONG_VALUE = {
  grep: /^(regexp|file|max-count|after-context|before-context|context|include|exclude|exclude-from|exclude-dir|directories|devices|label|binary-files)$/,
  rg: /^(regexp|file|glob|iglob|max-count|after-context|before-context|context|max-depth|maxdepth|max-filesize|type|type-not|type-add|type-clear|replace|threads|encoding|pre|pre-glob|sort|sortr|colors|ignore-file|path-separator|context-separator|field-context-separator|field-match-separator|engine|dfa-size-limit|regex-size-limit|max-columns|hostname-bin|hyperlink-format)$/,
};
const grepPaths = (tool) => (args) => {
  const words = [];
  let patterned = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      words.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const name = a.slice(2).split("=")[0];
      if (name === "files" || name === "regexp" || name === "file") patterned = true;
      if (!a.includes("=") && LONG_VALUE[tool].test(name)) i++;
    } else if (a.length > 1 && a.startsWith("-")) {
      for (let j = 1; j < a.length; j++)
        if (SHORT_VALUE[tool].test(a[j])) {
          if (/[ef]/.test(a[j])) patterned = true;
          if (j === a.length - 1) i++;
          break;
        }
    } else words.push(a);
  }
  return patterned ? words : words.slice(1);
};
const afterFdPattern = (args) =>
  args.some((a) => /^-[A-Za-z]*[ef]$|^--(regexp|file|files)\b/.test(a)) ? positional(args) : positional(args).slice(1);
const grepRecurses = (args) => args.some((f) => RECURSIVE_FLAG.test(f));
const WALKERS = {
  find: { recurses: findRecurses, paths: (args) => findParts(args).paths, execs: (args) => findParts(args).execs },
  // du sums everything below a path whatever depth it prints.
  du: { recurses: () => true, paths: positional },
  tree: { recurses: deeperThanOne("-L"), paths: positional },
  ls: { recurses: (args) => args.some((f) => /^-[A-Za-z]*R[A-Za-z]*$/.test(f) || f === "--recursive"), paths: positional },
  fd: { recurses: deeperThanOne("-d", "--max-depth", "--maxdepth"), paths: afterFdPattern },
  rg: { recurses: deeperThanOne("-d", "--max-depth", "--maxdepth"), paths: grepPaths("rg") },
  grep: { recurses: grepRecurses, paths: grepPaths("grep") },
  egrep: { recurses: grepRecurses, paths: grepPaths("grep") },
};

// The first root path one command walks, if any.
function walkedRoot(argv) {
  const walker = WALKERS[programOf(argv[0])];
  if (!walker) return;
  const args = argv.slice(1);
  const paths = walker.paths(args);
  const root = walker.recurses(args) ? paths.find((a) => ROOT.test(normalized(a))) : undefined;
  if (root !== undefined) return root;
  // find runs each -exec command on every entry it finds, `{}` in any word standing for the entry.
  for (const exec of walker.execs?.(args) ?? [])
    for (const path of paths) {
      const inExec = firstRoot(commandsOf(exec.map((w) => w.replaceAll("{}", () => path)), [], READING));
      if (inExec !== undefined) return inExec;
    }
}

function firstRoot(commands) {
  for (const argv of commands) {
    const root = walkedRoot(argv);
    if (root !== undefined) return root;
  }
}

// The first root path a walking command was given, if any. PowerShell's own commands are not walkers of Git Bash's `/`;
// only the scripts it hands to a Git Bash shell are.
export function rootScan(command, { powershell = false } = {}) {
  if (typeof command !== "string") return;
  if (!powershell) return firstRoot(shellCommands(command, READING));
  for (const argv of shellCommands(fromPowerShell(command), READING)) {
    const script = scriptOf(argv);
    const root = script === undefined ? undefined : firstRoot(shellCommands(script, READING));
    if (root !== undefined) return root;
  }
}

export const rootScanDenial = (root) =>
  `[empstack root-scan guard] This command walks the whole filesystem root (\`${root}\`), so it was not run. In Git Bash on Windows \`/\` includes /proc/registry: the walk never ends, and a stopped call leaves the process running and leaking registry handles until RAM fills. Search only the folder you mean (a project, \`~/.claude\`, \`C:/Program Files/<app>\`).`;
