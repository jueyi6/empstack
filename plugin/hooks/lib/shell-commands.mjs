// The commands a shell text runs, read without running it.
import { WRAPPERS as TAKE_VALUES, list } from "./te/shell-edits.mjs";

const ORDINARY = /[^\s'"$`#\\()<>;|&]*/y;
const PLAIN = /[^$`\\]*/y;
const IN_SINGLE = /[^']*/y;
const IN_DOUBLE = /[^"$`\\]*/y;
// Heredocs inside the substitutions of heredocs, read this deep.
const MAX_LEVELS = 20;

// Shell words, quotes removed. An operator (`;`, `&&`, `||`, `|`, `&`, newline, a parenthesis) is its own word.
// A substitution, even inside double quotes, opens as `$(` and closes as `$)`, whichever way it is written.
// A heredoc's body is no command: the newline that ends its line carries it as `bodies`, and what the shell runs inside
// it, as in `$(npm test)`, follows as a line of its own, unless its tag is quoted. `scripts` holds the bodies without those: a shell that
// reads one gets only what they print. `sizes` says how many words each body's own line takes. A here-string's `<<<` is its own word. Text glued behind a substitution goes on a word that starts with `$()`: `"$(pwd)/.."` ends in `$()/..`.
// `level` counts the heredocs around a body, 0 for a command.
export function words(command, level = 0) {
  const out = [];
  // A body without its substitutions, whose first one still open begins at `cut`.
  let [plain, last, cut] = ["", 0, 0];
  // The quotes, substitutions and `$((` open at this point, innermost last, below them `<<` in a heredoc's body.
  const open = level ? ["<<"] : [];
  // For each open `$((` or `((`, the parentheses open inside it.
  const arithmetic = [];
  // Heredocs opened on this line, each body read after its newline.
  const heredocs = [];
  let word;
  let isGlued = false;
  const add = (text) => (word = (word ?? (isGlued ? "$()" : "")) + text);
  const end = () => {
    if (word !== undefined) out.push(word);
    word = undefined;
    isGlued = false;
  };
  // For each open substitution, whether it stands in a word that began before it.
  const inWord = [];
  const op = (c) => {
    if (c === "$(") inWord.push(word !== undefined || isGlued);
    end();
    out.push(c === "$)" && inWord.pop() ? { op: c, isInWord: true } : { op: c });
    isGlued = c === "$)";
  };
  // Text after `i` that is taken as one piece, which keeps a long command cheap.
  const piece = (kind, i) => {
    kind.lastIndex = i + 1;
    return kind.exec(command)[0];
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    const inner = open.at(-1);
    const isSubstitution = c === "$" && command[i + 1] === "(";
    if (inner === "'" || inner === "$'") {
      if (c === "'") open.pop();
      else if (inner === "$'") add(c === "\\" ? (command[++i] ?? "") : c);
      else {
        const more = piece(IN_SINGLE, i);
        add(c + more);
        i += more.length;
      }
    } else if (inner === "<<" && !isSubstitution && c !== "`") {
      if (c === "\\") i++;
      else i += piece(PLAIN, i).length;
    } else if (inner === '"' && c === '"') open.pop();
    else if (inner === '"' && c === "\\" && /[$`"\\\n]/.test(command[i + 1] ?? "")) add(command[++i]);
    else if (inner === '"' && !isSubstitution && c !== "`") {
      const more = piece(IN_DOUBLE, i);
      add(c + more);
      i += more.length;
    } else if (c === "$" && command[i + 1] === "'") {
      open.push("$'");
      add("");
      i++;
    } else if (c === "'" || c === '"') {
      open.push(c);
      add("");
    } else if (c === "#" && word === undefined && inner !== "((") {
      const next = command.indexOf("\n", i);
      i = (next < 0 ? command.length : next) - 1;
    } else if (c === "\\" && /^\r?\n/.test(command.slice(i + 1, i + 3))) i += command[i + 1] === "\r" ? 2 : 1;
    else if (c === "\\" && i + 1 < command.length) add(command[++i]);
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
      const opener = isSubstitution || command[i - 1] === "<" || command[i - 1] === ">" ? "$(" : "(";
      if (inner === "<<") cut = i;
      if (isSubstitution) i++;
      open.push(opener);
      op(opener);
    } else if (c === ")") {
      if (inner === "(" || inner === "$(") open.pop();
      op(inner === "$(" ? "$)" : c);
      if (inner === "$(" && open.at(-1) === "<<") [plain, last] = [plain + command.slice(last, cut), i + 1];
    } else if (c === "`") {
      if (inner === "<<") cut = i;
      if (inner === "`") open.pop();
      else open.push("`");
      op(inner === "`" ? "$)" : "$(");
      if (inner === "`" && open.at(-1) === "<<") [plain, last] = [plain + command.slice(last, cut), i + 1];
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
      const from = j;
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
      heredocs.push({ tag, dash, isRead: !/['"\\]/.test(command.slice(from, j)) });
      i = j - 1;
    } else if (c === "\n" && heredocs.length) {
      const bodies = [];
      const scripts = [];
      const sizes = [];
      const run = [];
      for (const { tag, dash, isRead } of heredocs.splice(0)) {
        const lines = [];
        while (i < command.length) {
          const next = command.indexOf("\n", i + 1);
          const line = command.slice(i + 1, next < 0 ? command.length : next);
          i = next < 0 ? command.length : next;
          // A CRLF script ends its lines with \r, which the closing tag does not have.
          if ((dash ? line.replace(/^\t+/, "") : line).replace(/\r$/, "") === tag) break;
          lines.push(line);
        }
        const body = lines.join("\n");
        bodies.push(body);
        const inside = isRead && level < MAX_LEVELS && /\$\(|`/.test(body) ? words(body, level + 1) : undefined;
        scripts.push(inside?.plain ?? body);
        // One left open would take in the lines below the heredoc.
        const isWhole = inside?.plain !== undefined;
        sizes.push(isWhole ? inside.length + 1 : 0);
        if (!isWhole) continue;
        for (const word of inside) run.push(word);
        run.push({ op: "\n" });
      }
      end();
      out.push({ op: "\n", bodies, scripts, sizes });
      for (const word of run) out.push(word);
    } else if (/\s/.test(c) && c !== "\n") end();
    else if (c === "\n" || c === ";" || c === "|" || c === "&") op(c);
    else {
      // `word>file` is two words; `2>file`, `*>file` and `>>` are one.
      if ((c === ">" || c === "<") && inner !== "((" && !/^(?:\d+|\*|.*[<>])$/s.test(word ?? "")) end();
      const more = piece(ORDINARY, i);
      add(c + more);
      i += more.length;
    }
  }
  end();
  if (level && open.length === 1) out.plain = plain + command.slice(last);
  return out;
}

// Words with braces as the words they stand for: `{a,b}/c` is `a/c` and `b/c`.
const BRACES = /\{([^{}\n"']*,[^{}\n"']*)\}/;
export function spread(word) {
  const all = [word];
  for (let i = 0; i < all.length && word.length <= 4000; ) {
    const braces = all.length < 100 && BRACES.exec(all[i]);
    if (!braces) i++;
    else all.splice(i, 1, ...braces[1].split(",").map((one) => all[i].slice(0, braces.index) + one + all[i].slice(braces.index + braces[0].length)));
  }
  return all;
}

// Whether `word` goes on with the value of the assignment before it: `X="$(pwd)/bin"` leaves `X=`, the substitution and `$()/bin`.
export const isRestOfValue = (word, last, op) => op?.isInWord === true && word.startsWith("$()") && /^\w+=/.test(last ?? "");

// The commands that read what the one before them prints.
const PIPED = new WeakSet();
export const isPiped = (argv) => PIPED.has(argv);
// The commands a substitution stands in, whose words do not show it.
const SUBSTITUTED = new WeakSet();
export const hasSubstitution = (argv) => SUBSTITUTED.has(argv);

// Each simple command's words, and the heredoc bodies of its line: `bash <<EOF; echo` and `cat <<EOF | bash`
// both run the body. The words after a substitution go on with the command it stands in.
// With `hasSubshells`, `(` and `)` come as commands of their own around what a subshell or a substitution runs.
// With `skipsPatterns`, the patterns of a `case` are left out: each is one word before a `|` or `)`, anything else is a command.
// With `namesPrinted`, a command whose name a substitution prints comes with `$()` as its name.
function* simpleCommands(command, { hasSubshells = false, skipsPatterns = false, namesPrinted = false } = {}) {
  const interrupted = [];
  let line = [];
  let argv = [];
  // How many `case` are open, and the alternatives read so far where a pattern is due.
  let cases = 0;
  let pattern;
  const endCommand = (op) => {
    // A newline, a parenthesis and the `&` of `|&` behind a pipe leave it open, a second `|` makes it an `||`.
    const isOpen = argv.length ? op === "|" : op === "|" ? !PIPED.has(argv) : /[\n(&]/.test(op) && PIPED.has(argv);
    if (argv.length) line.push(argv);
    argv = [];
    if (isOpen) PIPED.add(argv);
  };
  const endLine = (bodies = []) => line.splice(0).map((words) => ({ argv: words, bodies }));
  let last;
  for (const w of words(command)) {
    const before = last;
    last = w;
    if (typeof w === "string") {
      if (w === "esac" && cases && !argv.length && !pattern?.length) {
        cases--;
        pattern = undefined;
      }
      argv.push(isRestOfValue(w, argv.at(-1), before) ? argv.pop() + w : w);
      if (skipsPatterns && w === "in" && !pattern && unwrapped(argv)[0] === "case") {
        endCommand(";");
        cases++;
        pattern = [];
      }
    } else if (w.op === "$(") {
      const isInArray = before?.op === "(" && line.at(-1)?.at(-1).endsWith("=");
      if (namesPrinted && !argv.length && !isInArray) argv.push("$()");
      interrupted.push({ line, argv, cases, pattern });
      line = hasSubshells ? [["("]] : [];
      argv = [];
      cases = 0;
      pattern = undefined;
    } else {
      if (pattern) {
        const isEmpty = !argv.length && !pattern.length;
        if (argv.length < 2 && (w.op === "|" || w.op === ")")) {
          pattern = w.op === "|" ? [...pattern, argv] : undefined;
          argv = [];
          continue;
        }
        if (!isEmpty || !/[\n(&]/.test(w.op)) {
          line.push(...pattern.filter((words) => words.length));
          pattern = undefined;
          cases = 0;
        }
      } else if (cases && before?.op === ";" && /[;&]/.test(w.op)) pattern = [];
      endCommand(w.op);
      if (hasSubshells && /[()]/.test(w.op)) line.push([w.op.at(-1)]);
      if (w.op === "$)") {
        yield* endLine();
        ({ line, argv, cases, pattern } = interrupted.pop());
        SUBSTITUTED.add(argv);
      } else if (w.op === "\n") yield* endLine(w.scripts);
    }
  }
  for (;;) {
    if (pattern) line.push(...pattern.filter((words) => words.length));
    endCommand();
    yield* endLine();
    if (!interrupted.length) return;
    ({ line, argv, cases, pattern } = interrupted.pop());
  }
}

export const programOf = (word) => word.replace(/^.*[\\/]/, "").replace(/\.exe$/i, "").toLowerCase();
// Words before the command that runs, each with its options that take the next word: wrappers and the shell keywords a command can follow.
export const WRAPPERS = new Map([
  ...TAKE_VALUES,
  ["exec", list("-a")],
  ["winpty", new Set()],
  ["setsid", new Set()],
  ["coproc", new Set()],
  ["stdbuf", list("-i -o -e")],
  ["unbuffer", new Set()],
  ["caffeinate", list("-t -w")],
  ["ionice", list("-c -n")],
  ["doas", list("-u -C")],
  ["gtimeout", list("-s -k")],
  ["call", new Set()],
  ["xargs", list("-I -n -P -L -s -E -d -a")],
  ["parallel", list("-j --jobs -a --arg-file -S --joblog --results --delay --timeout --retries --halt -I")],
  ["env", list("-u -C --unset --chdir")],
  ["watch", list("-n --interval")],
  ["flock", list("-w --wait --timeout -E --conflict-exit-code")],
  ["xvfb-run", list("-e --error-file -f --auth-file -n --server-num -p --xauth-protocol -s --server-args -w --wait")],
  ["tmux", list("-S -L -f -c -e -F -n -s -t -x -y -l")],
  ["screen", list("-S -dmS -c -t -T -p -h")],
  ["wsl", list("-d --distribution -u --user --cd")],
  ["npx", list("-p --package")],
  ["bunx", list("-p --package")],
  ...["if", "then", "elif", "else", "do", "while", "until", "!", "{"].map((word) => [word, new Set()]),
]);
// Wrappers with a word of their own before the command, a lock's file or tmux's verb.
const HAS_OPERAND = new Set(["flock", "tmux"]);
// Wrappers that take the command as one text too.
const TAKES_TEXT = new Set(["env", "watch", "flock", "tmux", "screen"]);
export const isText = (words, argv) => /\s/.test(argv[0] ?? "") && words.slice(0, words.length - argv.length).some((word) => TAKES_TEXT.has(programOf(word)));
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);

export function unwrapped(argv, wrappers = WRAPPERS) {
  let takeValues;
  let isOperandDue = false;
  let i = 0;
  for (; i < argv.length; i++) {
    const wrapper = isOperandDue ? undefined : wrappers.get(programOf(argv[i]));
    if (wrapper) [takeValues, isOperandDue] = [wrapper, HAS_OPERAND.has(programOf(argv[i]))];
    else if (takeValues?.has(argv[i])) i++;
    // The one text of `env -S 'A=1 npm test'`, which starts as an assignment does.
    else if (/^(?:-\w*S|--split-string)$/.test(argv[i - 1] ?? "") && takeValues === wrappers.get("env") && /\s/.test(argv[i])) break;
    else if (/^$|^-|^\w+=|^\d+[smhd]?$/.test(argv[i])) continue;
    else if (isOperandDue) isOperandDue = false;
    else break;
  }
  return argv.slice(i);
}

const STDIN = /^(-|\/dev\/(stdin|fd\/0)|\/proc\/self\/fd\/0)$/;
// The script file a shell's argv names. -s reads stdin whatever follows.
function fileOf(argv) {
  const words = withoutRedirections(argv);
  for (let i = 1; i < words.length; i++) {
    if (/^(--rcfile|--init-file|[-+]\w*[oO])$/.test(words[i])) i++;
    else if (/^-\w*s/.test(words[i]) || STDIN.test(words[i])) return undefined;
    else if (!/^[-+]/.test(words[i])) return words[i];
  }
  return undefined;
}

// What one simple command runs: the commands of the script a shell is given, and the command itself without its wrappers.
export function* commandsOf(words, bodies = [], options = {}) {
  const argv = unwrapped(words, options.wrappers ?? WRAPPERS);
  if (!argv.length) return;
  if (isText(words, argv)) {
    for (const text of argv) if (/\s/.test(text)) yield* shellCommands(text, options);
    return;
  }
  if (SHELLS.has(programOf(argv[0]))) {
    // A shell runs the script after -c, or else its here-strings and the heredocs it reads, unless a file is its script: then they are that script's input.
    const script = argv.findIndex((a) => /^-[a-z]*c$/.test(a));
    const scripts = script > 0 ? argv.slice(script + 1, script + 2) : fileOf(argv) !== undefined ? [] : [...argv.filter((_, i) => argv[i - 1] === "<<<"), ...bodies];
    for (const text of scripts) yield* shellCommands(text, options);
  }
  if (isPiped(words)) PIPED.add(argv);
  if (hasSubstitution(words)) SUBSTITUTED.add(argv);
  yield argv;
}

// `2>&1` leaves its `2>` behind, and a `>` or `<<<` that stands alone takes the next word.
export const withoutRedirections = (argv) => argv.filter((word, i) => !/^(\d*|\*)(>>?|<)/.test(word) && !/^(\d*|\*)(>>?|<|<<<)$/.test(argv[i - 1] ?? ""));

// A shell's -c script, if argv is a shell given one.
export function scriptOf(argv) {
  if (!SHELLS.has(programOf(argv[0]))) return;
  const at = argv.findIndex((a) => /^-[a-z]*c$/.test(a));
  return at > 0 ? argv[at + 1] : undefined;
}

// A find expression as its own tests and the commands its -exec, -execdir, -ok and -okdir run, which end at `;` or `{} +`.
const EXEC = new Set(["-exec", "-execdir", "-ok", "-okdir"]);
export function splitFindExpression(expression) {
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
  return { tests, execs };
}

const plainPath = (path) => path.replace(/^(?:\.\/)+/, "");
// The file a heredoc's text goes to.
function writtenTo(argv) {
  const program = programOf(argv[0]);
  if (program === "tee") return withoutRedirections(argv).slice(1).find((word) => !word.startsWith("-"));
  const at = program === "cat" ? argv.findIndex((word) => /^1?>>?/.test(word)) : -1;
  return at < 0 ? undefined : argv[at].replace(/^1?>>?/, "") || argv[at + 1];
}
// The script file a command runs.
function scriptRun(argv) {
  const program = programOf(argv[0]);
  return SHELLS.has(program) ? fileOf(argv) : program === "source" || program === "." ? argv[1] : /[\\/]/.test(argv[0]) ? argv[0] : undefined;
}

export function* shellCommands(text, options = {}) {
  // A script that a heredoc of the same text writes and a later command runs.
  const files = new Map();
  for (const { argv, bodies } of simpleCommands(text, options)) {
    yield* commandsOf(argv, bodies, options);
    const plain = unwrapped(argv, options.wrappers ?? WRAPPERS);
    if (!plain.length) continue;
    const to = bodies.length ? writtenTo(plain) : undefined;
    if (to !== undefined) files.set(plainPath(to), bodies.join("\n"));
    const body = files.size && files.get(plainPath(scriptRun(plain) ?? ""));
    if (body) yield* shellCommands(body, options);
  }
}

// PowerShell text as a shell text with the same commands: no here-strings, backtick escapes, `\` escapes or `$name =`, `$env:NAME = "text"` as `NAME=text`,
// and outside quotes a parenthesis is a substitution and a script block's braces end a command.
export const fromPowerShell = (text) =>
  text
    .replace(/@(['"])[ \t]*\r?\n[\s\S]*?\r?\n\1@/g, "''")
    .replace(/`(\r\n|[\s\S])/g, " ")
    .replace(/'[^']*'|"[^"]*"|<#[\s\S]*?#>/g, (m) => (m.startsWith("<#") ? " " : m))
    .replace(/\\/g, "/")
    .replace(/\$env:(\w+)\s*\+?=\s*(?=["'])/gi, (_, name) => `${name.toUpperCase()}=`)
    .replace(/\$[\w:]+\s*=(?!=)/g, "")
    .replace(/'[^']*'|"[^"]*"|\$\{[^}]*\}|\$?\(|[{}]/g, (m) => (m.endsWith("(") ? "$(" : m === "{" || m === "}" ? ";" : m));

export const START_PROCESS = /^(start-process|saps|start)$/;
const START_SWITCH = /^-(wait|nonewwindow|passthru|usenewenvironment|loaduserprofile|arg(s|umentlist))$/i;
const START_VALUE = /^-(workingdirectory|windowstyle|verb|credential|environment|redirectstandard\w+)$/i;
// The command Start-Process starts. It joins its argument list with spaces, so the program splits it anew, at quotes the list itself holds.
export function started(words) {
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
// Its list written as `@(...)`, without the parentheses.
export const plainLists = (text) => text.replace(/(-arg\w*\s+)@\(([^()]*)\)/gi, (_, option, items) => option + items.replace(/\s+/g, " "));
