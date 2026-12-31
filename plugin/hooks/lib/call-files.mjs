// Which files a tool call names and which it writes, as far as its text shows.
import { commandsIn } from "./model-calls.mjs";
import { wholeOf } from "./secret-masking.mjs";
import { SHELLS, isReader } from "./serial-reads.mjs";
import { programOf, withoutRedirections } from "./shell-commands.mjs";

const named = (words) => new Set(words.split(" "));
const GOES = named("cd chdir pushd sl set-location push-location");
const TO = /^(?:\d*|\*|&)(?:>>?|<)/;

// The commands of a shell call, each with its words that are no options and the folders these may start from: where a `(cd x && …)` ends does not show here.
export function* stepsOf({ tool, command }, place, cwd) {
  if (!SHELLS.has(tool) || typeof command !== "string") return;
  let dir = cwd;
  for (const argv of commandsIn(command, tool === "PowerShell")) {
    const words = argv.slice(1).filter((word) => word && !word.startsWith("-"));
    if (GOES.has(programOf(argv[0]))) dir = words.length ? wholeOf(words[0], { ...place, root: dir }) : dir;
    else yield { argv, words, dirs: new Set([dir, cwd]) };
  }
}

// The files a call opens or changes, each with the folder it starts from. A search opens none.
export function* filesOf({ file_path, notebook_path, ...call }, place, cwd) {
  const path = file_path ?? notebook_path;
  if (typeof path === "string") yield wholeOf(path, { ...place, root: cwd });
  // `git show HEAD:src/a.ts` names a file too; one letter before the colon is a drive.
  for (const { words, dirs } of stepsOf(call, place, cwd))
    for (const word of words.map((one) => one.replace(TO, "").replace(/^[^\\/:]{2,}:(?=[^\\/])/, ""))) for (const root of dirs) yield wholeOf(word, { ...place, root });
}

// Programs that change the files they name: all of them, or the last one alone. `find` stands here for its `-delete`.
const WRITES_ALL = named("rm rmdir mv tee truncate find remove-item ri del move-item mi set-content add-content out-file new-item ni");
const WRITES_LAST = named("cp ln install sed perl copy-item cpi");
// `perl -pi -e` changes a file in place; without the `i` it prints.
const onlyPrints = (program, run) => program === "perl" && !run.some((word) => /^-[^-IMmeE]*i/.test(word));
// Where a path with a variable in it leads does not show.
const HOME = /^\$(?:HOME|\{HOME\}|env:(?:USERPROFILE|HOME))(?=[\\/]|$)/i;
const isKnown = (path) => path && !/[$`]/.test(path.replace(HOME, ""));
// The files a shell call writes, moves or removes by its own words, each as the paths it can stand for.
export function* writtenBy(call, place, cwd) {
  for (const { argv, dirs } of stepsOf(call, place, cwd)) {
    const targets = argv.flatMap((word, i) => (/^(?:\d*|\*|&)>>?(?!&)/.test(word) ? [word.replace(TO, "") || argv[i + 1]] : []));
    const run = withoutRedirections(argv);
    if (run.length && !isReader(run, call.tool === "PowerShell")) {
      const program = programOf(run[0]);
      const words = run.slice(1).filter((word) => word && !word.startsWith("-"));
      if (WRITES_ALL.has(program)) targets.push(...words);
      else if (WRITES_LAST.has(program) && !onlyPrints(program, run)) targets.push(words.at(-1));
    }
    for (const path of targets.filter(isKnown)) yield [...dirs].map((root) => wholeOf(path, { ...place, root }));
  }
}
