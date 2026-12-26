// The files a shell command removes or moves away, read without running it: by their own name, a folder above them or a pattern.
import { commandsIn } from "./model-calls.mjs";
import { folded } from "./paths.mjs";
import { commandsOf, isPiped, programOf, spread, withoutRedirections, WRAPPERS } from "./shell-commands.mjs";
import { spelledOut } from "./skill-runs.mjs";
import { matchesGlob } from "./te/py.mjs";
import { list } from "./te/shell-edits.mjs";

const REMOVERS = list("rm unlink shred truncate trash del erase rd rmdir ri remove-item");
const MOVERS = list("mv move mi move-item ren rni rename-item");
const NAMED = /\b(?:rm|unlink|shred|truncate|trash|del|erase|rd|rmdir|ri|remove-item|mv|move|mi|move-item|ren|rni|rename-item)\b|\s-delete\b/i;
// Of the removers `trash` alone takes a folder without being told to. PowerShell asks first, and in a session that cannot ask it stops.
const TAKES_FOLDERS = { sh: /^-(?:[a-z]*r|-r)/i, PowerShell: /^-r/i };
const CMD_SWITCH = /^\/{1,2}[a-z]$/i;
const CHANGES_FOLDER = /^(?:cd|pushd|popd|sl|chdir|(?:set|push|pop)-location)$/;
const LISTERS = /^(?:get-childitem|gci|dir|ls)$/;
const NAMERS = /^(?:echo|printf|write-output|get-item|gi|resolve-path)$/;
// These hand on what they are given. Which files any other filter lets through is not known.
const PASSES = /^(?:sort|sort-object|tee|tee-object|uniq|cat)$/;
// Asked about a loop's file, they pick which ones the loop takes. That the file is there picks none out.
const ASKS = /^(?:\[\[?|test|case|grep)$/;
const EACH = /^(?:foreach-object|foreach|%)$/;
// What a command is handed in place of a name: xargs' and find's `{}`, and PowerShell's `$_`.
const HANDED = /^(?:\{\}|\$(?:_|PSItem)(?:\.(?:FullName|PSPath|Name))?)$/i;
const DESTINATION = /^(?:-t|--target-directory|-dest\w*|-newname)$/i;
// find's tests that leave every file in, or are read here. Behind any other, what it finds is not known.
const FIND_PLAIN = /^-(?:type|maxdepth|mindepth|i?name|depth|print0?|delete|exec|execdir)$/;

// Whether a pattern stands for a path or a folder above it, both as parts, and what it stands for has a name that the options let through. `*`
// passes hidden names by, except in PowerShell and in find, whose own `**` is any number of parts.
function covers(pattern, path, how, name = "") {
  if (!pattern.length) return (path.length ? !how.isFile : !how.isFolder) && (!how.only?.length || fits(name, how.only)) && !fits(name, how.except ?? []);
  if (pattern[0] === "**" && how.isFound) return covers(pattern.slice(1), path, how, name) || (path.length > 0 && covers(pattern, path.slice(1), how, path[0]));
  const [next] = path;
  return next !== undefined && (how.isFound || pattern[0].startsWith(".") || !next.startsWith(".")) && matchesGlob(next, pattern[0]) && covers(pattern.slice(1), path.slice(1), how, next);
}
const fits = (name, patterns) => patterns.some((pattern) => matchesGlob(name, pattern.toLowerCase()));

function foundBy(args) {
  const at = args.findIndex((arg) => arg.startsWith("-"));
  const [starts, tests] = [args.slice(0, at >>> 0), at < 0 ? [] : args.slice(at)];
  const valueOf = (option) => tests.find((_, i) => option.test(tests[i - 1] ?? ""));
  const run = tests.findIndex((test) => /^-exec/.test(test));
  if (tests.slice(0, run >>> 0).some((test) => /^-|^[!(]$/.test(test) && !FIND_PLAIN.test(test)) || valueOf(/^-type$/)?.match(/^[^fd]/)) return [];
  const depth = Number(valueOf(/^-maxdepth$/) ?? NaN);
  const least = Number(valueOf(/^-mindepth$/) ?? 0);
  const levels = Number.isInteger(depth) && depth < 20 ? Array.from({ length: depth + 1 }, (_, i) => "/*".repeat(i)).slice(least) : [`${"/*".repeat(least < 20 ? least : 0)}/**`];
  const only = [valueOf(/^-i?name$/) ?? []].flat();
  // -delete takes no folder that still holds something.
  const isFile = valueOf(/^-type$/) === "f" || tests.includes("-delete");
  const isFolder = valueOf(/^-type$/) === "d";
  return (starts.length ? starts : ["."]).flatMap((start) => levels.map((level) => ({ word: start + level, only, isFound: true, isFile, isFolder })));
}

// PowerShell's words that are no option and no option's value, and its options that say which files go by their names.
function chosenBy(argv) {
  const found = { plain: [], only: [], except: [], isDeep: argv.some((word) => /^-(?:r|s$|depth)/i.test(word)) };
  let into = found.plain;
  for (const word of argv.slice(1)) {
    if (!word.startsWith("-")) into.push(word);
    into = !word.startsWith("-") ? found.plain : /^-(?:fi$|filt|i$|in$|inc)/i.test(word) ? found.only : /^-ex/i.test(word) ? found.except : /^-(?:dest|newname|depth|ea$|erroraction|attributes)/i.test(word) ? [] : found.plain;
  }
  const split = (words) => words.flatMap((word) => word.split(",")).filter(Boolean);
  return { ...found, only: split(found.only), except: split(found.except) };
}

// What Get-ChildItem hands on: a file it is given, and what lies in a folder.
function listedBy(argv) {
  const { plain: [folders = ".", filter = []], only, except, isDeep } = chosenBy(argv);
  const has = (option) => argv.some((word) => option.test(word));
  const how = { only: only.concat(filter), except, isFound: true, isFile: has(/^-file$/i), isFolder: has(/^-(?:directory|ad)$/i) };
  return folders.split(",").flatMap((folder) => [{ ...how, word: folder, isFile: true }, { ...how, word: `${folder}/*${isDeep ? "/**" : ""}` }]);
}

// What a command prints that names files: find, ls, Get-ChildItem, and echo with its words.
function printed(program, argv, plain, isPowerShell) {
  if (program === "find") return foundBy(argv.slice(1));
  if (NAMERS.test(program)) return plain.map((word) => ({ word }));
  if (!LISTERS.test(program)) return [];
  if (isPowerShell) return listedBy(argv);
  // Of a folder, ls prints bare names, which stand for something only in that folder itself.
  const has = (letter) => argv.some((arg) => new RegExp(`^-\\w*${letter}`).test(arg));
  return plain.length ? plain.map((word) => ({ word, isFile: !has("d") })) : [{ word: "*", isFound: has("[aA]") }];
}

// The commands of a text, each with whether WSL runs it, where `~` and `/` are folders of its own. A project's folder and `/mnt/c` are the same there.
function* commandsAround(text, isPowerShell) {
  const wrappers = new Map([...WRAPPERS].filter(([word]) => word !== "wsl"));
  for (const words of commandsIn(text, isPowerShell, { hasSubshells: true, wrappers })) {
    if (programOf(words[0]) !== "wsl") yield { words };
    else for (const inner of commandsOf(words, [], { hasSubshells: true })) yield { words: inner, isInWsl: true };
  }
}
const IN_WSL = /^(?:~|\/(?!mnt\/))/;

// Which of `files` the command takes away. `whole` gives a path in full, from a folder.
export function takenAway(command, isPowerShell, { files, whole, cwd }) {
  if (!NAMED.test(command)) return [];
  const parts = files.map((file) => folded(whole(file)).split("/"));
  const taken = new Set();
  let from = cwd;
  const outer = [];
  let last = cwd;
  const pushed = [];
  // What the command before printed, which a pipe or `{}` hands on.
  let before = [];
  // The words that a loop's variable stands for.
  const loops = new Map();
  const filled = (word) => [...loops].reduce((all, [name, items]) => all.flatMap((one) => (new RegExp(`\\$(?:${name}\\b|\\{${name}\\})`).test(one) ? items.map((item) => one.replace(new RegExp(`\\$(?:${name}\\b|\\{${name}\\})`, "g"), () => item)) : [one])), [word]).slice(0, 100);
  for (const { words, isInWsl } of commandsAround(spelledOut(command), isPowerShell)) {
    if (words[0] === "(") outer.push(from);
    if (words[0] === ")" && outer.length) from = outer.pop();
    const argv = withoutRedirections(words);
    if (!argv.length || /^[()]$/.test(argv[0])) continue;
    if (argv[0] === "for" && argv[2] === "in" && /^\w+$/.test(argv[1])) {
      loops.set(argv[1], argv.slice(3, 103));
      continue;
    }
    const program = programOf(argv[0]);
    // An empty word is what a substitution prints, as in `[ "$(basename "$f")" = a.log ]`.
    if (ASKS.test(program) && !/^-[defr]$/.test(argv[1])) for (const name of loops.keys()) if (argv.some((word) => !word || new RegExp(`\\$\\{?${name}\\b`).test(word))) loops.delete(name);
    if (EACH.test(program) && isPiped(words)) continue;
    const args = argv.slice(1).flatMap((arg) => (isPowerShell ? arg.split(",") : loops.size ? filled(arg) : [arg]));
    const { only = [], except = [], isDeep = false, ...chosen } = isPowerShell ? chosenBy(argv) : {};
    let plain = chosen.plain?.flatMap((arg) => arg.split(",")).filter(Boolean) ?? args.filter((arg, i) => arg && !arg.startsWith("-") && !DESTINATION.test(args[i - 1] ?? ""));
    // cmd's `/s`, which is a folder where nothing else is named, and to rm and mv always.
    const unswitched = plain.filter((arg) => !CMD_SWITCH.test(arg));
    if (unswitched.length && !/^(?:rm|mv)$/.test(program)) plain = unswitched;
    if (CHANGES_FOLDER.test(program)) {
      const to = program.startsWith("pop") ? (pushed.length ? pushed.pop() : from) : args[0] === "-" ? last : whole(plain[0] ?? "~", from);
      if (program.startsWith("push")) pushed.push(from);
      [last, from] = [from, to];
      continue;
    }
    const isMove = MOVERS.has(program);
    const isFind = program === "find" && !(isPowerShell && args.some((arg) => /^\//.test(arg)));
    let targets = isFind && args.includes("-delete") ? foundBy(args) : [];
    const isTaker = isMove || REMOVERS.has(program);
    if (isTaker && !(isPowerShell && args.some((arg) => /^-(?:whatif|wi)$/i.test(arg)))) {
      const named = isMove && plain.length > 1 && !args.some((arg) => DESTINATION.test(arg)) ? plain.slice(0, -1) : plain;
      const isHanded = named.length ? named.every((word) => HANDED.test(word)) : isPiped(words);
      const isFile = !isMove && program !== "trash" && !args.some((arg) => TAKES_FOLDERS[isPowerShell ? "PowerShell" : "sh"].test(arg) || CMD_SWITCH.test(arg));
      targets = (isHanded ? before : named.map((word) => ({ word: only.length && isDeep ? `${word}/**` : word, only, except, isFound: isPowerShell }))).map((one) => ({ ...one, isFile: isFile || one.isFile, isFolder: one.isFolder || (!isPowerShell && /^(?:rd|rmdir)$/.test(program)) }));
    }
    for (const { word, ...how } of targets)
      for (const one of spread(word)) {
        const path = folded(whole(one, from));
        if (path.includes("$") || (isInWsl && IN_WSL.test(one))) continue;
        for (const [i, file] of parts.entries()) if (covers(path.split("/"), file, how)) taken.add(files[i]);
      }
    if (!isTaker && !(PASSES.test(program) && isPiped(words))) before = printed(isFind || program !== "find" ? program : "", argv, plain, isPowerShell);
  }
  return [...taken];
}
