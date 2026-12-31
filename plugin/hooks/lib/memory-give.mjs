// Which facts of the memory a tool call brings with it, by the files and commands they are tied to, and how a fact is given. Code alone, no model.
import { MEMORY_TOOL, hasChanged, isOnPerson } from "./memory.mjs";
import { commandsIn } from "./model-calls.mjs";
import { folded, isAbsolute, within } from "./paths.mjs";
import { globbed, wholeOf } from "./secret-masking.mjs";
import { EDIT_TOOLS } from "./same-file.mjs";
import { SHELLS, isReadOnly } from "./serial-reads.mjs";
import { programOf, withoutRedirections } from "./shell-commands.mjs";

// The files a call opens or changes, each with the folder it starts from. A search opens none.
function* filesOf({ tool, file_path, notebook_path, command }, place, cwd) {
  const path = file_path ?? notebook_path;
  if (typeof path === "string") yield wholeOf(path, { ...place, root: cwd });
  if (!SHELLS.has(tool) || typeof command !== "string") return;
  let dir = cwd;
  for (const argv of commandsIn(command, tool === "PowerShell")) {
    const words = argv.slice(1).filter((word) => word && !word.startsWith("-"));
    if (GOES.has(programOf(argv[0]))) dir = words.length ? wholeOf(words[0], { ...place, root: dir }) : dir;
    // Where a `(cd x && …)` ends does not show here, so a name is looked for from both folders.
    // `git show HEAD:src/a.ts` names a file too; one letter before the colon is a drive.
    else for (const word of words.map((one) => one.replace(/^(?:\d*|\*)(?:>>?|<)/, "").replace(/^[^\\/:]{2,}:(?=[^\\/])/, ""))) for (const root of new Set([dir, cwd])) yield wholeOf(word, { ...place, root });
  }
}
const GOES = new Set(["cd", "chdir", "pushd", "sl", "set-location", "push-location"]);
// A copy of the project that Claude Code keeps for a subagent or a session.
const WORKTREE = /^\.claude\/worktrees\/[^/]+\//;
function testOf(pattern, isEverywhere, place) {
  if (/^\.?\/*$/.test(pattern)) return (_, inProject) => inProject !== undefined;
  const isWhole = isAbsolute(pattern) || pattern.startsWith("~");
  const glob = globbed((isWhole ? wholeOf(pattern, { ...place, root: "/" }) : pattern).replace(/\/+$/, ""));
  // As in .gitignore, but one name alone means the project's own file of that name.
  const isDeep = !pattern.replace(/\/+$/, "").includes("/") && (isEverywhere || /[*?]/.test(pattern));
  const test = new RegExp(`${isDeep ? "(?:^|/)" : "^"}${glob}(?:/|$)`, place.isWindows ? "i" : "");
  return (whole, inProject) => (isWhole ? test.test(whole) : inProject !== undefined && test.test(inProject));
}
export function fileFacts(call, facts, place, cwd) {
  const tied = facts.filter(({ files }) => files.length);
  if (!tied.length) return [];
  const opened = [...filesOf(call, place, cwd)].map((whole) => {
    const root = place.roots.find((one) => within(one, whole));
    return [whole, root && whole.slice(wholeOf(root, { ...place, root }).length + 1).replace(WORKTREE, "")];
  });
  const isOpened = (fact) =>
    fact.files.some((pattern) => {
      const isIn = testOf(pattern, isOnPerson(fact, place), place);
      return opened.some(([whole, inProject]) => isIn(whole, inProject));
    });
  // The fewer files a fact is tied to, the more it is about this one.
  return opened.length ? tied.filter(isOpened).sort((a, b) => a.files.length - b.files.length) : [];
}

// The facts whose own files a call reads. Every call asks, so one that cannot name the folder is not parsed.
export function readFacts(call, facts, place, cwd) {
  if (!/memory/i.test(String(call.file_path ?? call.command ?? ""))) return [];
  const opened = new Set([...filesOf(call, place, cwd)].map(folded));
  return facts.filter(({ path }) => opened.has(folded(path)));
}

const bare = (word) => word.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
// The words of a command a fact is tied to, read as a command that is run is: of `npx playwright test` both leave the `npx` away.
const read = new Map();
const wordsOf = (text) => read.get(text) ?? read.set(text, ([...commandsIn(text)].map(withoutRedirections).find((argv) => argv.length) ?? text.split(" ")).map(bare)).get(text);
// Whether a command starts with these words, options and their values apart: `git -C x push` is a `git push`, `git stash push` is not.
function startsWith(argv, words) {
  if (programOf(argv[0]) !== programOf(words[0])) return false;
  let at = 1;
  for (const word of words.slice(1)) {
    while (at < argv.length && bare(argv[at]) !== word && (argv[at].startsWith("-") || /^-(?!-no-)/.test(argv[at - 1]))) at++;
    if (at >= argv.length || bare(argv[at]) !== word) return false;
    at++;
  }
  return true;
}
export function commandFacts({ tool, command }, facts) {
  const tied = facts.filter(({ commands }) => commands.length);
  if (!tied.length || !SHELLS.has(tool) || typeof command !== "string") return [];
  const run = [...commandsIn(command, tool === "PowerShell")].map(withoutRedirections).filter((argv) => argv.length);
  return tied.filter(({ commands }) => commands.some((text) => run.some((argv) => startsWith(argv, wordsOf(text)))));
}

// Whole, ten facts of the usual length (968 characters on average over 174). What Claude Code's own recall adds for one message can be twice as long.
const GIVEN = 10_000;
const indented = (text) => text.split(/\r?\n/).map((line) => line && `  ${line}`).join("\n");
export async function giveNote(facts, place, io, most = GIVEN) {
  let left = most;
  const shown = await Promise.all(
    facts.map(async (one) => {
      const { name, fact, detail, basis, confirmed } = one;
      const changed = (await hasChanged(one, place, io)).map((path) => `\`${path}\``);
      const since = [confirmed && `confirmed ${confirmed}`, changed.length && `and ${changed.join(", ")} ${changed.length > 1 ? "have" : "has"} changed since`].filter(Boolean).join(", ");
      const rests = [basis, since].filter(Boolean).join("; ");
      return { line: `- ${name}: ${fact || "(no fact line)"}`, rest: [detail && indented(detail), rests && `  (${rests})`].filter(Boolean).join("\n"), path: one.path };
    }),
  );
  return shown
    .map(({ line, rest, path }) => {
      left -= line.length + rest.length;
      return left >= 0 || !rest ? `${line}${rest && `\n${rest}`}` : `${line} [more in \`${path}\`]`;
    })
    .join("\n");
}

export const mend = (isAgent) =>
  isAgent
    ? "Where your task goes against one of these, or one no longer holds, say so in your report."
    : `Where one of these was a decision against what is asked now, tell the person so, with its reason, and let them decide before you do it. One that only sets the request right goes into the work. If one no longer holds, or your work ends that, save what holds now with \`${MEMORY_TOOL}\`.`;
// For one that started before this was there.
export const addedNote = (text) => `[empstack] This is new in the memory and holds from now on:\n${text}`;
// Beside the result of a call that opened or changed a file.
export const touchedNote = (text, isAgent) => `[empstack] The memory holds this about what you just opened:\n${text}\n${mend(isAgent)}`;
// In place of the command, which is not run: a fact that comes after it is too late.
export const heldNote = (text, isAgent) => `[empstack] Not run yet, since the memory holds this about it:\n${text}\nIf the command is right with that in view, send it again as it is. ${mend(isAgent)}`;
// The same for what was picked for the request, before the first call that changes something.
export const heldPick = (note) => `${note}\nThe call was not run yet, so that you see this first. If it is right with that in view, send it again as it is.`;
export const heldBeside = (names) => `[empstack] Not run yet: the memory gave you ${names.join(", ")} beside this call. If it is right with that in view, send it again as it is.`;
const STARTS_WORK = new Set(["Agent", "Workflow"]);
export const changes = ({ tool, tool_use_id: _, ...input }) => EDIT_TOOLS.has(tool) || STARTS_WORK.has(tool) || (SHELLS.has(tool) && !isReadOnly(tool, input));
