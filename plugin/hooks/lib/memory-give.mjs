// Which facts of the memory a tool call brings with it, by the files and commands they are tied to, and how a fact is given. Code alone, no model.
import { MEMORY_TOOL, hasChanged, isOnPerson } from "./memory.mjs";
import { commandsIn } from "./model-calls.mjs";
import { isAbsolute, within } from "./paths.mjs";
import { globbed, wholeOf } from "./secret-masking.mjs";
import { SHELLS } from "./serial-reads.mjs";
import { programOf, withoutRedirections } from "./shell-commands.mjs";

// The files a call opens or changes, each with the folder it starts from. A search opens none.
function* filesOf({ tool, file_path, notebook_path, command }, place, cwd) {
  const path = file_path ?? notebook_path;
  if (typeof path === "string") yield wholeOf(path, { ...place, root: cwd });
  if (!SHELLS.has(tool) || typeof command !== "string") return;
  let dir = cwd;
  for (const argv of commandsIn(command, tool === "PowerShell")) {
    if (programOf(argv[0]) === "cd" && argv[1]) dir = wholeOf(argv[1], { ...place, root: dir });
    else for (const word of argv.slice(1)) if (word && !word.startsWith("-")) yield wholeOf(word.replace(/^(?:\d*|\*)(?:>>?|<)/, ""), { ...place, root: dir });
  }
}
// A copy of the project that Claude Code keeps for a subagent or a session.
const WORKTREE = /^\.claude\/worktrees\/[^/]+\//;
function testOf(pattern, isEverywhere, place) {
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

const bare = (word) => word.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
// Whether a command starts with these words, options and their values apart: `git -C x push` is a `git push`, `git stash push` is not.
function startsWith(argv, words) {
  if (programOf(argv[0]) !== programOf(words[0])) return false;
  let at = 1;
  for (const word of words.slice(1)) {
    while (at < argv.length && bare(argv[at]) !== word && (argv[at].startsWith("-") || argv[at - 1].startsWith("-"))) at++;
    if (at >= argv.length || bare(argv[at]) !== word) return false;
    at++;
  }
  return true;
}
export function commandFacts({ tool, command }, facts) {
  const tied = facts.filter(({ commands }) => commands.length);
  if (!tied.length || !SHELLS.has(tool) || typeof command !== "string") return [];
  const run = [...commandsIn(command, tool === "PowerShell")].map(withoutRedirections).filter((argv) => argv.length);
  return tied.filter(({ commands }) => commands.some((text) => run.some((argv) => startsWith(argv, text.split(" ").map(bare)))));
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
// Beside the result of a call that opened or changed a file.
export const touchedNote = (text, isAgent) => `[empstack] The memory holds this about what you just opened:\n${text}\n${mend(isAgent)}`;
// In place of the command, which is not run: a fact that comes after it is too late.
export const heldNote = (text, isAgent) => `[empstack] Not run yet, since the memory holds this about it:\n${text}\nIf the command is right with that in view, send it again as it is. ${mend(isAgent)}`;
