// The files a shell command removes or moves away, read without running it: by their own name, a folder above them or a pattern.
import { commandsIn } from "./model-calls.mjs";
import { folded } from "./paths.mjs";
import { isPiped, programOf, spread, withoutRedirections } from "./shell-commands.mjs";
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
const EACH = /^(?:foreach-object|foreach|%)$/;
// What a command is handed in place of a name: xargs' and find's `{}`, and PowerShell's `$_`.
const HANDED = /^(?:\{\}|\$(?:_|PSItem)(?:\.(?:FullName|PSPath|Name))?)$/i;
const DESTINATION = /^(?:-t|--target-directory|-dest\w*|-newname)$/i;
// find's tests that leave every file in, or are read here. Behind any other, what it finds is not known.
const FIND_PLAIN = /^-(?:type|maxdepth|mindepth|i?name|depth|print0?|delete|exec|execdir)$/;

// Whether a pattern stands for a path or a folder above it, both as parts. `*` passes hidden names by, except in PowerShell and in find, whose own `**` is any number of parts.
function covers(pattern, path, how) {
  if (!pattern.length) return !how.isFile || !path.length;
  if (pattern[0] === "**" && how.isFound) return covers(pattern.slice(1), path, how) || (path.length > 0 && covers(pattern, path.slice(1), how));
  const [name] = path;
  return name !== undefined && (how.isFound || pattern[0].startsWith(".") || !name.startsWith(".")) && matchesGlob(name, pattern[0]) && covers(pattern.slice(1), path.slice(1), how);
}

function foundBy(args) {
  const at = args.findIndex((arg) => arg.startsWith("-"));
  const [starts, tests] = [args.slice(0, at >>> 0), at < 0 ? [] : args.slice(at)];
  const valueOf = (option) => tests.find((_, i) => option.test(tests[i - 1] ?? ""));
  const run = tests.findIndex((test) => /^-exec/.test(test));
  if (tests.slice(0, run >>> 0).some((test) => /^-|^[!(]$/.test(test) && !FIND_PLAIN.test(test)) || valueOf(/^-type$/)?.match(/^[^fd]/)) return [];
  const depth = Number(valueOf(/^-maxdepth$/) ?? NaN);
  const name = valueOf(/^-i?name$/);
  const levels = Number.isInteger(depth) && depth < 20 ? Array.from({ length: depth + 1 }, (_, i) => "/*".repeat(i)) : ["/**"];
  const paths = levels.map((level) => (name === undefined ? level : level === "/**" ? `/**/${name}` : level.replace(/\*$/, () => name)));
  // The folder it starts from is found too, by its own name.
  const isNamed = (start) => name === undefined || matchesGlob(start.split("/").findLast(Boolean) ?? "", name);
  // -delete takes no folder that still holds something.
  const isFile = valueOf(/^-type$/) === "f" || tests.includes("-delete");
  return (starts.length ? starts : ["."]).flatMap((start) => paths.filter((path) => path || isNamed(start)).map((path) => ({ word: start + path, isFound: true, isFile })));
}

// What Get-ChildItem hands on: `argv` is `Get-ChildItem <folders> <filter>` in any order of its options.
function listedBy(argv) {
  const [plain, names] = [[], []];
  let isDeep = false;
  for (let i = 1; i < argv.length; i++) {
    if (/^-(?:filter|include)$/i.test(argv[i])) names.push(...(argv[++i] ?? "").split(","));
    else if (/^-(?:exclude|depth|erroraction|ea|attributes)$/i.test(argv[i])) i++;
    else if (/^-(?:r|s$)/i.test(argv[i])) isDeep = true;
    else if (!argv[i].startsWith("-")) plain.push(argv[i]);
  }
  const [folders = ".", filter] = plain;
  if (filter) names.push(filter);
  return folders.split(",").flatMap((folder) => {
    if (!names.length) return [folder, `${folder}/${isDeep ? "**" : "*"}`];
    return names.filter(Boolean).map((name) => `${folder.replace(/\/\*?$/, "")}/${isDeep ? "**/" : ""}${name}`);
  }).map((word) => ({ word, isFound: true }));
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
  for (const words of commandsIn(spelledOut(command), isPowerShell, { hasSubshells: true })) {
    if (words[0] === "(") outer.push(from);
    if (words[0] === ")" && outer.length) from = outer.pop();
    const argv = withoutRedirections(words);
    if (!argv.length || /^[()]$/.test(argv[0])) continue;
    if (argv[0] === "for" && argv[2] === "in" && /^\w+$/.test(argv[1])) {
      loops.set(argv[1], argv.slice(3, 103));
      continue;
    }
    const program = programOf(argv[0]);
    if (EACH.test(program) && isPiped(words)) continue;
    const args = argv.slice(1).flatMap((arg) => (isPowerShell ? arg.split(",") : loops.size ? filled(arg) : [arg]));
    let plain = args.filter((arg, i) => arg && !arg.startsWith("-") && !DESTINATION.test(args[i - 1] ?? ""));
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
      // PowerShell's own way to take only some files of a folder.
      const only = args.find((_, i) => /^-(?:include|filter)$/i.test(args[i - 1] ?? ""));
      const isHanded = named.length ? named.every((word) => HANDED.test(word)) : isPiped(words);
      const isFile = !isMove && program !== "trash" && !args.some((arg) => TAKES_FOLDERS[isPowerShell ? "PowerShell" : "sh"].test(arg) || CMD_SWITCH.test(arg));
      targets = (isHanded ? before : named.filter((word) => word !== only).map((word) => ({ word, only }))).map((one) => ({ ...one, isFile: isFile || one.isFile }));
    }
    for (const { word, only, isFound = false, isFile = false } of targets)
      for (const one of spread(word)) {
        const path = folded(whole(one, from));
        if (path.includes("$")) continue;
        for (const [i, file] of parts.entries()) if (covers(path.split("/"), file, { isFound: isFound || isPowerShell, isFile }) && !(only && !matchesGlob(file.at(-1), only.toLowerCase()))) taken.add(files[i]);
      }
    if (!isTaker && !(PASSES.test(program) && isPiped(words))) before = printed(isFind || program !== "find" ? program : "", argv, plain, isPowerShell);
  }
  return [...taken];
}
