// A Bash call that walks a whole filesystem root never finishes on Windows:
// Git Bash's `/` holds /proc/registry, and a stopped call leaves find.exe running,
// opening registry handles until the kernel pool fills RAM.
// The PowerShell tool is not guarded: its `/` is the drive root, with no /proc.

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
const EXEC = new Set(["-exec", "-execdir", "-ok", "-okdir"]);
// find's paths come after its -H, -L, -P, -D <debug> and -O<level> options and before its expression.
// Its -exec commands end at `;` or `{} +`, and its own tests are the rest of the expression.
const findParts = (args) => {
  let i = 0;
  while (/^-([HLP]|O\d*|D)$/.test(args[i] ?? "")) i += args[i] === "-D" ? 2 : 1;
  const rest = args.slice(i);
  const start = rest.findIndex((a) => /^[-(!]/.test(a));
  const paths = start < 0 ? rest : rest.slice(0, start);
  const expression = start < 0 ? [] : rest.slice(start);
  const tests = [];
  const execs = [];
  for (let j = 0; j < expression.length; j++) {
    if (!EXEC.has(expression[j])) {
      tests.push(expression[j]);
      continue;
    }
    const argv = [];
    for (j++; j < expression.length && expression[j] !== ";" && !(expression[j] === "+" && argv.at(-1) === "{}"); j++) argv.push(expression[j]);
    execs.push(argv);
  }
  return { paths: paths.length ? paths : ["."], tests, execs };
};
// A leading -prune stops find at each path it was given.
const findRecurses = (args) => {
  const { tests } = findParts(args);
  return deeperThanOne("-maxdepth")(tests) && tests[0] !== "-prune";
};
// The first positional is the pattern, unless -e or -f gave it, or rg --files takes none.
const afterPattern = (args) =>
  args.some((a) => /^-[A-Za-z]*[ef]$|^--(regexp|file|files)\b/.test(a)) ? positional(args) : positional(args).slice(1);
const grepRecurses = (args) => args.some((f) => RECURSIVE_FLAG.test(f));
const WALKERS = {
  find: { recurses: findRecurses, paths: (args) => findParts(args).paths, execs: (args) => findParts(args).execs },
  // du sums everything below a path whatever depth it prints.
  du: { recurses: () => true, paths: positional },
  tree: { recurses: deeperThanOne("-L"), paths: positional },
  ls: { recurses: (args) => args.some((f) => /^-[A-Za-z]*R[A-Za-z]*$/.test(f) || f === "--recursive"), paths: positional },
  fd: { recurses: deeperThanOne("-d", "--max-depth", "--maxdepth"), paths: afterPattern },
  rg: { recurses: deeperThanOne("-d", "--max-depth", "--maxdepth"), paths: afterPattern },
  grep: { recurses: grepRecurses, paths: afterPattern },
  egrep: { recurses: grepRecurses, paths: afterPattern },
};

// Shell words, quotes removed. An operator (`;`, `&&`, `||`, `|`, `&`, newline, a parenthesis, a backtick, `$(`)
// is its own word, so a command substitution, even inside double quotes, and a subshell each start a command.
// A heredoc's body is no command: the newline that ends its line carries it as `bodies`. A here-string's
// `<<<` is its own word.
function words(command) {
  const out = [];
  // The quotes, substitutions and `$((` open at this point, innermost last.
  const open = [];
  // For each open `$((` or `((`, the parentheses open inside it.
  const arithmetic = [];
  // Heredocs opened on this line, each body read after its newline.
  const heredocs = [];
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
    else if (inner === "((" && (c === "(" || c === ")")) {
      add(c);
      if (c === "(") arithmetic[arithmetic.length - 1]++;
      else if (arithmetic.at(-1) > 0) arithmetic[arithmetic.length - 1]--;
      else {
        open.pop();
        arithmetic.pop();
        if (command[i + 1] === ")") add(command[++i]);
      }
    } else if ((c === "$" && command.startsWith("((", i + 1)) || (c === "(" && command[i + 1] === "(")) {
      // Arithmetic, where `<<` is a shift.
      const opener = c === "$" ? "$((" : "((";
      add(opener);
      i += opener.length - 1;
      open.push("((");
      arithmetic.push(0);
    } else if (c === "<" && command.startsWith("<<<", i)) {
      end();
      out.push("<<<");
      i += 2;
    } else if (isSubstitution || c === "(") {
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
    } else if (c === "<" && command[i + 1] === "<" && inner !== "((") {
      // `<<TAG`, `<<-TAG`, `<<'TAG'`. Any other `<<` opens no heredoc, so the lines after it stay scanned.
      let j = i + 2;
      const dash = command[j] === "-";
      if (dash) j++;
      while (command[j] === " " || command[j] === "\t") j++;
      if (!/[A-Za-z_'"\\]/.test(command[j] ?? "")) {
        add("<<");
        i++;
        continue;
      }
      let tag = "";
      for (; j < command.length && !/[\s;|&<>()]/.test(command[j]); j++) {
        const q = command[j];
        if (q === "'" || q === '"') {
          const close = command.indexOf(q, j + 1);
          tag += command.slice(j + 1, close < 0 ? command.length : close);
          j = close < 0 ? command.length : close;
        } else if (q === "\\") tag += command[++j] ?? "";
        else tag += q;
      }
      end();
      heredocs.push({ tag, dash });
      i = j - 1;
    } else if (c === "\n" && heredocs.length) {
      const bodies = [];
      for (const { tag, dash } of heredocs.splice(0)) {
        const lines = [];
        while (i < command.length) {
          const next = command.indexOf("\n", i + 1);
          const line = command.slice(i + 1, next < 0 ? command.length : next);
          i = next < 0 ? command.length : next;
          if ((dash ? line.replace(/^\t+/, "") : line) === tag) break;
          lines.push(line);
        }
        bodies.push(lines.join("\n"));
      }
      end();
      out.push({ op: "\n", bodies });
    } else if (/\s/.test(c) && c !== "\n") end();
    else if (c === "\n" || c === ";" || c === "|" || c === "&") op(c);
    else add(c);
  }
  end();
  return out;
}

// Each simple command's words, and the heredoc bodies of its line: `bash <<EOF; echo` and `cat <<EOF | bash`
// both run the body.
function* simpleCommands(command) {
  let line = [];
  let argv = [];
  for (const w of words(command)) {
    if (typeof w === "string") {
      argv.push(w);
      continue;
    }
    if (argv.length) line.push(argv);
    argv = [];
    if (w.op !== "\n") continue;
    for (const a of line) yield { argv: a, bodies: w.bodies ?? [] };
    line = [];
  }
  if (argv.length) line.push(argv);
  for (const a of line) yield { argv: a, bodies: [] };
}

const name = (word) => word.replace(/^.*[\\/]/, "").replace(/\.exe$/i, "").toLowerCase();
// Words before the command that runs: wrappers and the shell keywords a command can follow.
const WRAPPERS = new Set(["sudo", "command", "exec", "nice", "time", "xargs", "timeout", "env", "nohup", "if", "then", "elif", "else", "do", "while", "until", "!", "{"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash"]);

// The first root path one simple command walks, if any.
function commandRoot(argv, bodies) {
  while (argv.length && (WRAPPERS.has(name(argv[0])) || /^\w+=/.test(argv[0]) || /^-|^\d+[smhd]?$/.test(argv[0]))) argv = argv.slice(1);
  // A shell runs the script after -c, or else its here-strings and the heredocs it reads.
  if (SHELLS.has(name(argv[0] ?? ""))) {
    const script = argv.indexOf("-c");
    const scripts = script > 0 ? [argv[script + 1]] : [...argv.filter((_, i) => argv[i - 1] === "<<<"), ...bodies];
    for (const text of scripts) {
      const inScript = rootScan(text);
      if (inScript !== undefined) return inScript;
    }
  }
  const walker = argv.length ? WALKERS[name(argv[0])] : undefined;
  if (!walker) return;
  const args = argv.slice(1);
  const paths = walker.paths(args);
  const root = walker.recurses(args) ? paths.find((a) => ROOT.test(normalized(a))) : undefined;
  if (root !== undefined) return root;
  // find runs each -exec command on every entry it finds, `{}` in any word standing for the entry.
  for (const exec of walker.execs?.(args) ?? [])
    for (const path of paths) {
      const inExec = commandRoot(exec.map((w) => w.replaceAll("{}", () => path)), []);
      if (inExec !== undefined) return inExec;
    }
}

// The first root path a walking command was given, if any.
export function rootScan(command) {
  if (typeof command !== "string") return;
  for (const { argv, bodies } of simpleCommands(command)) {
    const root = commandRoot(argv, bodies);
    if (root !== undefined) return root;
  }
}

export const rootScanDenial = (root) =>
  `[empstack root-scan guard] This command walks the whole filesystem root (\`${root}\`), so it was not run. In Git Bash on Windows \`/\` includes /proc/registry: the walk never ends, and a stopped call leaves the process running and leaking registry handles until RAM fills. Search the folder you mean (a project, \`~/.claude\`, \`C:/Program Files/<app>\`), or use Glob or Grep with a path.`;
