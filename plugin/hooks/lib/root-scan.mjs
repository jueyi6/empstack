// A Bash call that walks a whole filesystem root never finishes on Windows:
// Git Bash's `/` holds /proc/registry, and a stopped call leaves find.exe running,
// opening registry handles until the kernel pool fills RAM.

// `/`, `/proc`, `/proc/registry…`, `/mnt`, a drive root (`/c`, `/mnt/c`, `C:`, `C:/`, `C:\`) and `//`.
const ROOT = /^(\/+|\/proc(\/.*)?|\/mnt\/?|(\/mnt)?\/[A-Za-z]\/?|[A-Za-z]:[\\/]?)$/;

// The commands that walk a tree: whether the flags make it recurse, and which arguments are paths.
const RECURSIVE_FLAG = /^-(-recursive|-dereference-recursive|[A-Za-z]*[rR][A-Za-z]*)$/;
const always = () => true;
const positional = (args) => args.filter((a) => !a.startsWith("-"));
// find's paths come after its -H, -L, -P, -D <debug> and -O<level> options and before its expression.
const findPaths = (args) => {
  let i = 0;
  while (/^-([HLP]|O\d*|D)$/.test(args[i] ?? "")) i += args[i] === "-D" ? 2 : 1;
  const rest = args.slice(i);
  const expression = rest.findIndex((a) => /^[-(!]/.test(a));
  return expression < 0 ? rest : rest.slice(0, expression);
};
// The first positional is the pattern, unless -e or -f gave it, or rg --files takes none.
const afterPattern = (args) =>
  args.some((a) => /^-[A-Za-z]*[ef]$|^--(regexp|file|files)\b/.test(a)) ? positional(args) : positional(args).slice(1);
const grepRecurses = (flags) => flags.some((f) => RECURSIVE_FLAG.test(f));
const WALKERS = {
  find: { recurses: always, paths: findPaths },
  du: { recurses: always, paths: positional },
  tree: { recurses: always, paths: positional },
  ls: { recurses: (flags) => flags.some((f) => /^-[A-Za-z]*R[A-Za-z]*$/.test(f) || f === "--recursive"), paths: positional },
  fd: { recurses: always, paths: afterPattern },
  rg: { recurses: always, paths: afterPattern },
  grep: { recurses: grepRecurses, paths: afterPattern },
  egrep: { recurses: grepRecurses, paths: afterPattern },
};

// Shell words, quotes removed. An operator (`;`, `&&`, `||`, `|`, `&`, newline, a parenthesis, a backtick, `$(`)
// is its own word, so a command substitution, even inside double quotes, and a subshell each start a command.
function words(command) {
  const out = [];
  // The quotes and substitutions open at this point, innermost last.
  const open = [];
  let word;
  const add = (text) => (word = (word ?? "") + text);
  const end = () => {
    if (word !== undefined) out.push(word);
    word = undefined;
  };
  const op = (c) => {
    end();
    out.push({ op: c });
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    const inner = open.at(-1);
    const isSubstitution = c === "$" && command[i + 1] === "(";
    if (inner === "'") {
      if (c === "'") open.pop();
      else add(c);
    } else if (inner === '"' && c === '"') open.pop();
    else if (inner === '"' && c === "\\" && i + 1 < command.length) add(command[++i]);
    else if (inner === '"' && !isSubstitution && c !== "`") add(c);
    else if (c === "'" || c === '"') {
      open.push(c);
      add("");
    } else if (c === "\\" && i + 1 < command.length && command[i + 1] !== "\n") add(command[++i]);
    else if (isSubstitution || c === "(") {
      if (isSubstitution) i++;
      open.push("(");
      op("(");
    } else if (c === ")") {
      if (inner === "(") open.pop();
      op(c);
    } else if (c === "`") {
      if (inner === "`") open.pop();
      else open.push("`");
      op(c);
    } else if (/\s/.test(c) && c !== "\n") end();
    else if (c === "\n" || c === ";" || c === "|" || c === "&") op(c);
    else add(c);
  }
  end();
  return out;
}

function* simpleCommands(command) {
  let current = [];
  for (const w of words(command)) {
    if (typeof w === "string") current.push(w);
    else if (current.length) {
      yield current;
      current = [];
    }
  }
  if (current.length) yield current;
}

const name = (word) => word.replace(/^.*[\\/]/, "").replace(/\.exe$/i, "").toLowerCase();
// Words before the command that runs: wrappers and the shell keywords a command can follow.
const WRAPPERS = new Set(["sudo", "command", "exec", "nice", "time", "xargs", "timeout", "env", "nohup", "if", "then", "elif", "else", "do", "while", "until", "!", "{"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash"]);

// The first root path a walking command was given, if any.
export function rootScan(command) {
  if (typeof command !== "string") return;
  for (let argv of simpleCommands(command)) {
    while (argv.length && (WRAPPERS.has(name(argv[0])) || /^\w+=/.test(argv[0]) || /^-|^\d+[smhd]?$/.test(argv[0]))) argv = argv.slice(1);
    const script = SHELLS.has(name(argv[0] ?? "")) ? argv.indexOf("-c") : -1;
    const inScript = script > 0 ? rootScan(argv[script + 1]) : undefined;
    if (inScript !== undefined) return inScript;
    const walker = argv.length ? WALKERS[name(argv[0])] : undefined;
    if (!walker) continue;
    const args = argv.slice(1);
    if (!walker.recurses(args.filter((a) => a.startsWith("-")))) continue;
    const root = walker.paths(args).find((a) => ROOT.test(a));
    if (root !== undefined) return root;
  }
}

export const rootScanDenial = (root) =>
  `[empstack root-scan guard] This command walks the whole filesystem root (\`${root}\`), so it was not run. In Git Bash on Windows \`/\` includes /proc/registry: the walk never ends, and a stopped call leaves the process running and leaking registry handles until RAM fills. Search the folder you mean (a project, \`~/.claude\`, \`C:/Program Files/<app>\`), or use Glob or Grep with a path.`;
