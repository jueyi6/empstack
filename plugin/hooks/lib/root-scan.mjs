// A Bash call that walks a whole filesystem root never finishes on Windows:
// Git Bash's `/` holds /proc/registry, and a stopped call leaves find.exe running,
// opening registry handles until the kernel pool fills RAM.

// `/`, `/proc`, `/proc/registry…`, `/mnt`, a drive root (`/c`, `/mnt/c`, `C:`, `C:/`, `C:\`) and `//`.
const ROOT = /^(\/+|\/proc(\/.*)?|\/mnt\/?|(\/mnt)?\/[A-Za-z]\/?|[A-Za-z]:[\\/]?)$/;

// The commands that walk a tree: whether the flags make it recurse, and which arguments are paths.
const RECURSIVE_FLAG = /^-(-recursive|-dereference-recursive|[A-Za-z]*[rR][A-Za-z]*)$/;
const always = () => true;
const positional = (args) => args.filter((a) => !a.startsWith("-"));
// find's paths come before its expression.
const findPaths = (args) => {
  const expression = args.findIndex((a) => /^[-(!]/.test(a));
  return expression < 0 ? args : args.slice(0, expression);
};
// The first positional is the pattern, unless -e or -f gave it.
const afterPattern = (args) => (args.some((a) => /^-[A-Za-z]*[ef]$|^--(regexp|file)\b/.test(a)) ? positional(args) : positional(args).slice(1));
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

// Shell words, quotes removed; an operator (`;`, `&&`, `||`, `|`, `&`, newline) is its own word.
function words(command) {
  const out = [];
  let word, quote;
  const end = () => {
    if (word !== undefined) out.push(word);
    word = undefined;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = undefined;
      else if (c === "\\" && quote === '"' && i + 1 < command.length) word += command[++i];
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      word ??= "";
    } else if (c === "\\" && i + 1 < command.length && command[i + 1] !== "\n") {
      word = (word ?? "") + command[++i];
    } else if (/\s/.test(c) && c !== "\n") end();
    else if (c === "\n" || c === ";" || c === "|" || c === "&") {
      end();
      out.push({ op: c });
    } else word = (word ?? "") + c;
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
const WRAPPERS = new Set(["sudo", "command", "exec", "nice", "time", "xargs", "timeout"]);

// The first root path a walking command was given, if any.
export function rootScan(command) {
  if (typeof command !== "string") return;
  for (let argv of simpleCommands(command)) {
    while (argv.length && (WRAPPERS.has(name(argv[0])) || /^\w+=/.test(argv[0]) || /^-|^\d+[smhd]?$/.test(argv[0]))) argv = argv.slice(1);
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
