// The files a shell command removes or moves away, read without running it: by their own name, a folder above them or a pattern.
import { commandsIn } from "./model-calls.mjs";
import { folded } from "./paths.mjs";
import { programOf, spread, withoutRedirections } from "./shell-commands.mjs";
import { spelledOut } from "./skill-runs.mjs";
import { matchesGlob } from "./te/py.mjs";
import { list } from "./te/shell-edits.mjs";

const REMOVERS = list("rm unlink shred truncate trash del erase rd rmdir ri remove-item");
const MOVERS = list("mv move mi move-item ren rni rename-item");
const NAMED = /\b(?:rm|unlink|shred|truncate|trash|del|erase|rd|rmdir|ri|remove-item|mv|move|mi|move-item|ren|rni|rename-item)\b|\s-delete\b/i;
const CHANGES_FOLDER = /^(?:cd|pushd|sl|chdir|(?:set|push)-location)$/;
const DESTINATION = /^(?:-t|--target-directory|-dest\w*|-newname)$/i;
// find's tests that leave every file in, or are read here. Behind any other, what it finds is not known.
const FIND_PLAIN = /^-(?:type|maxdepth|mindepth|i?name|depth|print0?|delete|exec|execdir)$/;

// Whether a pattern stands for a path or a folder above it, both as parts. `*` passes hidden names by, except in find, whose own `**` is any number of parts.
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
  return (starts.length ? starts : ["."]).flatMap((start) => paths.map((path) => ({ word: start + path, isFound: true, isFile: valueOf(/^-type$/) === "f" })));
}

// Which of `files` the command takes away. `whole` gives a path in full, from a folder.
export function takenAway(command, isPowerShell, { files, whole, cwd }) {
  if (!NAMED.test(command)) return [];
  const parts = files.map((file) => folded(whole(file)).split("/"));
  const taken = new Set();
  let from = cwd;
  const outer = [];
  // What the command before named, which a pipe or `{}` hands on.
  let before = [];
  for (const words of commandsIn(spelledOut(command), isPowerShell, { hasSubshells: true })) {
    if (words[0] === "(") outer.push(from);
    if (words[0] === ")" && outer.length) from = outer.pop();
    const argv = withoutRedirections(words);
    if (!argv.length || /^[()]$/.test(argv[0])) continue;
    const program = programOf(argv[0]);
    const args = isPowerShell ? argv.slice(1).flatMap((arg) => arg.split(",")) : argv.slice(1);
    let plain = args.filter((arg, i) => arg && !arg.startsWith("-") && !DESTINATION.test(args[i - 1] ?? ""));
    // cmd's `/s`, which is a folder where nothing else is named, and to rm and mv always.
    const unswitched = plain.filter((arg) => !/^\/[a-z]$/i.test(arg));
    if (unswitched.length && !/^(?:rm|mv)$/.test(program)) plain = unswitched;
    if (CHANGES_FOLDER.test(program)) {
      from = whole(plain[0] ?? "~", from);
      continue;
    }
    const isMove = MOVERS.has(program);
    const isFind = program === "find" && !(isPowerShell && args.some((arg) => /^\//.test(arg)));
    const found = isFind ? foundBy(args) : [];
    let targets = isFind && args.includes("-delete") ? found : [];
    if (isMove || REMOVERS.has(program)) {
      const named = isMove && plain.length > 1 && !args.some((arg) => DESTINATION.test(arg)) ? plain.slice(0, -1) : plain;
      // PowerShell's own way to take only some files of a folder.
      const only = args.find((_, i) => /^-(?:include|filter)$/i.test(args[i - 1] ?? ""));
      const isHanded = !named.length || named.every((word) => word === "{}");
      targets = isHanded ? before : named.filter((word) => word !== only).map((word) => ({ word, only }));
    }
    for (const { word, only, isFound = false, isFile = false } of targets)
      for (const one of spread(word)) {
        const path = folded(whole(one, from));
        if (path.includes("$")) continue;
        for (const [i, file] of parts.entries()) if (covers(path.split("/"), file, { isFound, isFile }) && !(only && !matchesGlob(file.at(-1), only.toLowerCase()))) taken.add(files[i]);
      }
    before = isFind ? found : plain.flatMap((word) => [{ word }, { word: `${word}/*` }]);
  }
  return [...taken];
}
