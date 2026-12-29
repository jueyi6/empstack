// The finish checks: what a turn or a subagent's run may not end without.
import { asksCompaction } from "./compaction.mjs";
import { agentKey, resolvePath } from "./identity.mjs";
import { HEAD as LANGUAGE_HEAD, MINIMUM, REPLY_LETTERS, asksOtherLanguage, share } from "./language.mjs";
import { readLanguage } from "./language-names.mjs";
import { agentFile, isNotification, isPrompt, opensTurn, parseJsonl, readLines, startedBySession, textOf, toolUses } from "./lines.mjs";
import { repoRoot, scan, unvisitedUses } from "./reach.mjs";
import { folded, inside, parent, within } from "./paths.mjs";
import { PLAN_TOOLS } from "./plan.mjs";
import { addedText, isThrowaway } from "./prose.mjs";
import { facts, readDoc, saveFact } from "./session.mjs";
import { readSwitches } from "./switchboard.mjs";
import { isHeadless } from "./te/config.mjs";
import { boundaryIndexes, planState, replies, skillsUsed } from "./transcript.mjs";

const MAIN_PLAN_CAP = 3;
const REACH_FILES = 8;
const CYCLE_CAP = 8;
const HEAD = "[empstack finish check]";
// Measured 2026-12-13 on 2,319 local Opus and Fable requests: 6.4% added 100 or more lines of code inside the project, and 3 of those 149 ran simplify.
const SIMPLIFY_LINES = 100;
const CODE = /\.(m?jsx?|cjs|tsx?|mts|cts|py|go|rs|java|kt|rb|php|cs|c|cc|cpp|h|hpp|swift|sh|ps1|lua|gd|glsl|vue|svelte|scala|dart)$/i;
const THROWAWAY = /(^|[\\/])\.empstack[\\/]/;
const STATUS_LINE = /^\s*[*`]*Status:[*`]*\s*`?(done|partial|blocked)\b/i;
// The first line, or the second under a one-line greeting such as comment-sicko's.
export const hasStatus = (text) => text.split("\n").filter((l) => l.trim()).slice(0, 2).some((l) => STATUS_LINE.test(l));

const EMPTY = "Your final message is empty. Write your report now as your final message.";
const NO_STATUS = "Your report does not start with a `Status: done|partial|blocked` line. Send the whole report again with that line first.";
const TO_STARTER = "Only your last message reaches the session that started you. End with your whole report in it again; an earlier message it points to never arrives.";
const PRINTED = "Only your last message is printed. End with your whole answer in it again, in the form that was asked for.";
const openItems = (items) =>
  ["Your plan still has open items:", ...items.map((t) => `- ${t.content} (${t.status})`), "Continue them, close each one with its status, or, if you were asked to stop here, say so in one line and leave them open."].join("\n");
const DONE = " If the work is done, only update the plan and do not write your answer again.";

const capped = (rows) => [...rows.slice(0, REACH_FILES), ...(rows.length > REACH_FILES ? [`...and ${rows.length - REACH_FILES} more files.`] : [])];

async function reach(lines, io) {
  const found = await unvisitedUses(lines, io);
  if (!found || (!found.files.length && !found.wide.length)) return undefined;
  const { files, wide } = found;
  return [
    "Your edits changed these names, and this turn never opened these files that use them:",
    ...capped(files.map((f) => `- ${f.file}: ${f.names.join(", ")}`)),
    ...wide.map((w) => `\`${w.name}\` is used in ${w.count} files.`),
    "Check each one, or say in your reply why it is unaffected.",
  ].join("\n");
}

const linesOf = (text) => (text ? text.replace(/\n$/, "").split("\n").map((l) => l.trim()) : []);

// The lines an edit took out.
function removedText(name, input, original) {
  const edits = name === "Write" ? [{ old_string: original, new_string: input?.content }] : name === "MultiEdit" && Array.isArray(input?.edits) ? input.edits : [input];
  return edits.map((e) => addedText("Edit", { old_string: e?.new_string, new_string: e?.old_string })).join("\n");
}

const HEREDOC = /(?<!<)<<-?[ \t]*(?:(['"])([\w.-]+)\1|\\?([\w.-]+))/g;
// The heredocs of a command: what stands before and after the opener on its line, the text, and where the whole of it starts and ends.
// The end words are looked up, as C++ in a heredoc holds a `<<` on every line.
function* heredocs(command) {
  if (!command.includes("<<")) return;
  const lines = [];
  const ends = new Map();
  let index = 0;
  for (const line of command.split("\n")) {
    const word = line.trim();
    if (/^[\w.-]+$/.test(word)) {
      if (!ends.has(word)) ends.set(word, []);
      ends.get(word).push(lines.length);
    }
    lines.push({ line, index });
    index += line.length + 1;
  }
  for (let i = 0; i < lines.length; i++) {
    const { line, index } = lines[i];
    for (const m of line.includes("<<") ? [...line.matchAll(HEREDOC)].reverse() : []) {
      const end = ends.get(m[2] ?? m[3])?.find((n) => n > i);
      if (end === undefined) continue;
      const text = lines.slice(i + 1, end).map((l) => l.line).join("\n");
      yield { index, before: line.slice(0, m.index), after: line.slice(m.index + m[0].length), text, end: lines[end].index + lines[end].line.length };
      i = end;
      break;
    }
  }
}
const WORD = String.raw`((?:"[^"\n]*"|'[^'\n]*'|[^\s;|&<>()"'])+)`;
const CAT = /(?:^|[\s;&|(])(?:\\|\/[\w./-]*\/)?cat(?=\s)/;
const REDIRECT = new RegExp(String.raw`(?<![\d&>])(>>|>\|?)\s*${WORD}`);
const TEE_TO = new RegExp(String.raw`(?:^|[\s;&|(])tee\s+(-a\s+)?${WORD}`);
const CD = new RegExp(String.raw`(?:^|[;&|({\n]|\b(?:then|do|else)\b)[ \t]*(?:cd|pushd|Set-Location)[ \t]+(?:--[ \t]+)?${WORD}`, "gi");
const MOVE = new RegExp(String.raw`(?:^|[;&|({\n]|\b(?:then|do|else)\b)[ \t]*(?:(?:sudo|command)[ \t]+)?(?:git[ \t]+(?:-C[ \t]+${WORD}[ \t]+)?mv|mv|move|Move-Item)(?=[ \t])`, "gi");
// What follows a command's name: a comment, a redirect, or a word.
const ARGUMENT = new RegExp(String.raw`[ \t]+(?:#.*|(?:\d*|&)>>?(?:&\d|[ \t]*${WORD})|${WORD})`, "gy");
// Move-Item's parameters that take a value which is no path.
const VALUED = /^-(?:ErrorAction|EA|WarningAction|WA|Filter|Include|Exclude|Credential)$/i;

// A command with its heredocs' text blanked out, as a `cd` in there moves no shell. Every other place stays where it was.
function commandAlone(command, docs) {
  let text = "";
  for (const { index, before, after, end } of docs) text += command.slice(text.length, index) + (before + after).padEnd(end - index);
  return text + command.slice(text.length);
}

const SET = new RegExp(String.raw`(?<![^\s;&|({])([A-Za-z_]\w*)=(${WORD}?)`, "g");
// Every `cd` and `NAME=value` of a command, kept for the next path of the same one.
let parsed = { text: "", cds: [], sets: [] };
const partsOf = (text) => (parsed = parsed.text === text ? parsed : { text, cds: [...text.matchAll(CD)], sets: [...text.matchAll(SET)] });

const NESTED = 3;
// The folder of the last `cd` before `at`.
function folderAt(text, at, cwd, depth) {
  const cd = partsOf(text).cds.findLast((m) => m.index < at);
  if (!cd) return cwd;
  const to = wordAt(text, cd.index, cd[1], cwd, depth);
  return to === undefined ? undefined : fromFolder(cwd, to);
}

// What a word stands for at that place, with `$PWD` and the variables that the command itself set before. Undefined where the shell fills part of it in from elsewhere.
function wordAt(text, at, word, cwd, depth = 0) {
  if (depth > NESTED || word.startsWith("~")) return undefined;
  let value = "";
  for (const [part, literal, inDoubles] of word.matchAll(/'([^']*)'|"([^"]*)"|[^"']+/g)) {
    if (literal !== undefined) {
      value += literal;
      continue;
    }
    const plain = inDoubles ?? part;
    if (/`|\$(?!\{\w+\}|[A-Za-z_])/.test(plain)) return undefined;
    let isKnown = true;
    value += plain.replace(/\$(?:\{(\w+)\}|(\w+))/g, (_, braced, name = braced) => {
      const set = partsOf(text).sets.findLast((m) => m.index < at && m[1] === name);
      const found = set ? wordAt(text, set.index, set[2], cwd, depth + 1) : name === "PWD" ? folderAt(text, at, cwd, depth + 1) : undefined;
      isKnown &&= found !== undefined;
      return found;
    });
    if (!isKnown) return undefined;
  }
  return value;
}

function fromFolder(cwd, path) {
  const drive = (p) => (/^[A-Za-z]:/.test(cwd) ? p.replace(/^\/([A-Za-z])(?=\/)/, "$1:") : p);
  return drive(resolvePath(cwd, drive(path)));
}

// A path as a shell command spells it, seen from the folder it stands in there.
function shellPath(text, at, path, cwd) {
  const folder = folderAt(text, at, cwd);
  const word = folder && wordAt(text, at, path, cwd);
  return word ? fromFolder(folder, word) : undefined;
}

// The files a shell command wrote with `cat` or `tee` from a heredoc, the one shell write whose text the command holds.
function* heredocWrites(docs, alone, cwd) {
  for (const { index, before, after, text } of docs) {
    const line = before + after;
    const cat = CAT.exec(line);
    const [, how, path] = TEE_TO.exec(line) ?? (cat && REDIRECT.exec(line.slice(cat.index + cat[0].length))) ?? [];
    const file = path && shellPath(alone, index + before.length, path, cwd);
    const isWhole = !how?.startsWith(">>") && !how?.startsWith("-a");
    if (file) yield { index, file, added: text, isWhole, isBlind: isWhole };
  }
}

// The paths that `{a,b}` stands for.
const unbraced = (word) => {
  const [all, before, inner, after] = /^([^"']*?)\{([^{}]*,[^{}]*)\}(.*)$/.exec(word) ?? [];
  return all === undefined ? [word] : inner.split(",").flatMap((part) => unbraced(before + part + after));
};

// What a move's words say: the paths it takes, and where to.
function moveArguments(text, at) {
  const paths = [];
  let to;
  let flag = "";
  ARGUMENT.lastIndex = at;
  for (let m = ARGUMENT.exec(text); m; m = ARGUMENT.exec(text)) {
    const word = m[2];
    if (!word) continue;
    if (/^-(?:t|-target-directory|Destination)$/i.test(flag)) to = { path: word, isFolder: !/^-D/i.test(flag) };
    else if (word.startsWith("--target-directory=")) to = { path: word.slice(19), isFolder: true };
    else if (!word.startsWith("-") && !VALUED.test(flag)) paths.push(...unbraced(word));
    flag = word;
  }
  return { paths, to: to ?? { path: paths.pop(), isFolder: false } };
}

// The files and folders a shell command moved, each with where to. `isInto`: `to` is the folder that takes it.
function* moves(alone, cwd) {
  const text = alone.replace(/[\\`]\r?\n/g, (all) => " ".repeat(all.length));
  for (const m of text.matchAll(MOVE)) {
    const { paths, to } = moveArguments(text, m.index + m[0].length);
    const from = m[1] ? shellPath(text, m.index, m[1], cwd) : cwd;
    for (const path of to.path && from ? paths : []) {
      const [source, target] = [path, to.path].map((p) => (m[1] ? shellPath("", 0, p, from) : shellPath(text, m.index, p, cwd)));
      const isInto = to.isFolder || paths.length > 1 || path.includes("*") || /[\\/]["']?$/.test(to.path) || (CODE.test(source) && !CODE.test(target) && !/\.\w+$/.test(target));
      if (source && target) yield { index: m.index, move: source, to: target, isInto };
    }
  }
}

// What each call wrote or moved, in order: the lines it added and took out, or with `isWhole` the file's whole text. `isBlind`: over what, if anything, is not known.
// A shell command that failed may have written and moved before that, so what is there in the end tells.
function* changes(lines, cwd) {
  const { results } = scan(lines);
  const cwds = new Map();
  const times = new Map();
  let at = 0;
  for (const line of lines) {
    at = Date.parse(line?.timestamp) || at;
    if (line?.type === "assistant" && line.cwd) for (const u of toolUses([line])) cwds.set(u.id, line.cwd);
    if (line?.type === "user" && Array.isArray(line.message?.content)) for (const b of line.message.content) if (b?.type === "tool_result") times.set(b.tool_use_id, at);
  }
  for (const { id, name, input } of toolUses(lines)) {
    const result = results.get(id);
    if (!result) continue;
    const { failed, ran, original } = result;
    if (name === "Bash" || name === "PowerShell") {
      const command = String(input?.command ?? "");
      const from = cwds.get(id) ?? cwd;
      const docs = [...heredocs(command)];
      const alone = commandAlone(command, docs);
      const found = [...((failed && !ran) || name !== "Bash" ? [] : heredocWrites(docs, alone, from)), ...moves(alone, from)];
      for (const change of found.sort((a, b) => a.index - b.index)) yield { ...change, at: times.get(id), failed };
    } else if (!failed) yield { at: times.get(id), file: String(input?.file_path ?? ""), added: addedText(name, input, original), removed: removedText(name, input, original), isWhole: name === "Write" && typeof original !== "string" };
  }
}

const escaped = (text) => text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

// Counts a moved file, or each file of a moved folder, under its new path.
async function applyMove(byFile, { move: from, to, isInto, failed }, io) {
  const under = new RegExp(`^${escaped(folded(from)).replaceAll("*", "[^/]*")}(?=/|$)`);
  for (const [key, entry] of [...byFile]) {
    const taken = under.exec(key)?.[0];
    if (taken === undefined) continue;
    const path = entry.file.replace(/\\/g, "/");
    const rest = path.slice(taken.length);
    const inFolder = `${to}/${path.slice(taken.lastIndexOf("/") + 1)}`;
    // The folder a move names takes what is moved when it is there already, else it is the new name.
    const [first, second] = isInto || !rest ? [inFolder, isInto && !rest ? inFolder : to + rest] : [to + rest, inFolder];
    const file = (await io.exists(first)) || !(await io.exists(second)) ? (isInto || (await io.exists(first)) ? first : to + rest) : second;
    const [stayed, arrived] = [await io.exists(entry.file), await io.exists(file)];
    if (failed ? stayed || !arrived : stayed && !arrived) continue;
    byFile.delete(key);
    byFile.set(folded(file), { ...entry, file });
  }
}

// Lines of code that calls added and no later one took out, by file as first spelled. The transcripts' calls count in the order they ran:
// a file that a subagent created and the lead added to was not made anew by the subagent.
async function countCode(transcripts, cwd, io) {
  const byFile = new Map();
  const all = transcripts.flatMap((lines) => [...changes(lines, cwd)]).sort((a, b) => a.at - b.at);
  for (const change of all) {
    if (change.move) {
      await applyMove(byFile, change, io);
      continue;
    }
    const { file, added, removed, isWhole, isBlind } = change;
    if (!CODE.test(file) || THROWAWAY.test(file)) continue;
    const seen = byFile.get(folded(file));
    const at = seen && !isWhole ? seen : { file: seen?.file ?? file, n: 0, added: new Map(), isBlind };
    for (const line of linesOf(removed)) {
      const n = at.added.get(line);
      if (!n) continue;
      at.added.set(line, n - 1);
      at.n--;
    }
    for (const line of linesOf(added)) {
      at.added.set(line, (at.added.get(line) ?? 0) + 1);
      at.n++;
    }
    byFile.set(folded(file), at);
  }
  for (const [key, { file }] of byFile) if (!CODE.test(file) || THROWAWAY.test(file)) byFile.delete(key);
  return byFile;
}

const total = (byFile) => [...byFile.values()].reduce((sum, f) => sum + f.n, 0);
const IN_WORKTREE = /[\\/]\.claude[\\/]worktrees[\\/][^\\/]+(?=[\\/])/;

const wordsOf = (text) => text.replace(/[^\p{L}\p{N}_]+/gu, "");

const LONG_FILE = 1_000_000;
// How many of the lines a request added to a file are in `text`, what the file holds now, and were not in `before`. Without `text`, or in one too long to search, they are all taken to be there. Compared by their words
// alone, wherever a formatter broke the lines; those without any, such as `}`, count in proportion,
// and so do those past the first thousand or so, each of which may take a search through the whole file.
function linesLeft(added, text, before = []) {
  const old = Map.groupBy(before, (line) => line);
  const now = text === undefined || text.length > LONG_FILE ? undefined : wordsOf(text);
  const step = Math.ceil(added.size / 1000);
  let [all, worded, kept] = [0, 0, 0];
  let i = 0;
  for (const [line, times] of added) {
    const n = Math.max(0, times - (old.get(line)?.length ?? 0));
    all += n;
    const words = i++ % step ? "" : wordsOf(line);
    if (!words) continue;
    worded += n;
    if (now === undefined || now.includes(words)) kept += n;
  }
  return worded ? Math.round((all * kept) / worded) : all;
}

const GIT = String.raw`\bgit(?:[ \t]+(?:-[Cc][ \t]+${WORD}|(?!-[Cc]\s)-[^\s;|&]+))*[ \t]+`;
const COMMIT = new RegExp(String.raw`${GIT}commit\b`);
const CHECKOUT = new RegExp(String.raw`${GIT}(?:switch|checkout)\b([^\n;&|]*)`, "g");
// `git checkout a.ts`, `git checkout .` and `git checkout main -- src` take files back and stay on the branch.
const namesFile = (words) => words.split(/[\s"']+/).some((word) => word === "--" || word.startsWith(".") || CODE.test(word));
// Whether a commit was made and another branch checked out after it, which takes the lines out of the files but not out of the work.
function wentToBranch(transcripts) {
  const commands = transcripts.flatMap((lines) => [...toolUses(lines)].filter((u) => u.name === "Bash" || u.name === "PowerShell").map((u) => String(u.input?.command ?? ""))).join("\n");
  const commit = COMMIT.exec(commands);
  return Boolean(commit) && [...commands.slice(commit.index).matchAll(CHECKOUT)].some((m) => !namesFile(m.at(-1)));
}

// For all the calls of one count together. A file git gives no answer about in time counts as new.
const GIT_MS = 5000;
// A command line holds that many paths on Windows too.
const GREP_FILES = 100;
// The lines each file had in the last commit from before the request, by folded path. `git grep` for an empty text prints all of them in one call; a call for
// each file took seconds. The reflog would not do for the commit: asked for a time before its first entry, it gives that entry, which may be the request's own first commit.
async function linesBefore(files, since, rootOf, io) {
  const before = new Map();
  const end = Date.now() + GIT_MS;
  const git = async (root, ...args) => {
    const left = end - Date.now();
    const done = left > 0 ? await io.git(["--literal-pathspecs", "-C", root, ...args], left) : undefined;
    return done?.status === 0 ? done.stdout : "";
  };
  const roots = Map.groupBy(await Promise.all(files.map(async (file) => ({ file, root: await rootOf(file) }))), ({ root }) => root);
  for (const [root, own] of roots) {
    if (!root) continue;
    const commit = (await git(root, "rev-list", "-1", ...(Date.parse(since) ? [`--before=${since}`] : []), "HEAD")).trim();
    const paths = own.map(({ file }) => file.slice(root.length).replace(/\\/g, "/").replace(/^\//, ""));
    for (let i = 0; commit && i < paths.length; i += GREP_FILES) {
      const rows = await git(root, "grep", "--no-line-number", "--no-column", "--no-color", "-I", "-z", "-e", "", commit, "--", ...paths.slice(i, i + GREP_FILES));
      for (const row of rows.split("\n").slice(0, -1)) {
        const cut = row.indexOf("\0");
        const key = folded(inside(root, row.slice(commit.length + 1, cut)));
        if (!before.has(key)) before.set(key, []);
        before.get(key).push(row.slice(cut + 1).trim());
      }
    }
  }
  return before;
}

// The repository a checkout belongs to: its own `.git`, or for a worktree, whose `.git` is a file, the one it was made from.
async function repositoryOf(root, io) {
  const own = inside(root, ".git");
  const linked = /^gitdir:\s*(.+?)[\\/]worktrees[\\/][^\\/\n]+\s*$/.exec((await io.read(own)) ?? "")?.[1];
  const at = linked ? resolvePath(root, linked) : own;
  // git writes the real path, where the session may stand in a link or in Windows' short names.
  return folded((await io.realPath(at)) ?? at);
}

// What this request works on: the checkouts that its shell stands in now, maybe in a subfolder, and that the session began in, with their other
// worktrees. `root`: the folder its files are named from. `rootOf`: a file's own checkout.
async function projectOf(input, began, io) {
  const roots = new Map();
  const [here, first] = [await repoRoot(input.cwd, roots, io), began ? await repoRoot(began, roots, io) : null];
  const isMovedAway = began && !here && !within(began, input.cwd);
  const folders = [...new Set([here, first, isMovedAway ? began : undefined].filter(Boolean))];
  const repositories = new Set(await Promise.all([here, first].filter(Boolean).map((root) => repositoryOf(root, io))));
  const rootOf = (file) => repoRoot(parent(file), roots, io);
  const holds = async (file) => {
    if (within(input.cwd, file) || folders.some((dir) => within(dir, file) && (isThrowaway(dir) || !isThrowaway(file)))) return true;
    const root = repositories.size ? await rootOf(file) : null;
    return Boolean(root) && !folders.includes(root) && repositories.has(await repositoryOf(root, io));
  };
  return { root: folders[0] ?? input.cwd, holds, rootOf };
}

// The code this request leaves behind in the project, by file.
// A file that is gone does not count; one from a worktree merged and removed counts as the project's.
async function codeLeft(transcripts, input, began, io) {
  const byFile = await countCode(transcripts, input.cwd, io);
  const left = new Map();
  if (total(byFile) < BUG_REVIEW_LINES) return { root: input.cwd, byFile: left };
  const { root, holds, rootOf } = await projectOf(input, began, io);
  const isOnBranch = wentToBranch(transcripts);
  const found = await Promise.all(
    [...byFile.values()].map(async ({ file, n, added, isBlind }) => {
      if (!n || !(await holds(file))) return undefined;
      const at = (await io.exists(file)) ? file : file.replace(IN_WORKTREE, "");
      if (!(await io.exists(at))) return undefined;
      const text = at === file && !isOnBranch ? await io.read(file) : undefined;
      return { at, added, text, isBlind };
    }),
  );
  const there = found.filter(Boolean);
  const before = await linesBefore(there.filter((f) => f.isBlind).map((f) => f.at), transcripts[0][0]?.timestamp, rootOf, io);
  for (const { at, added, text, isBlind } of there) {
    const n = linesLeft(added, text, isBlind ? before.get(folded(at)) : undefined);
    if (!n) continue;
    const seen = left.get(folded(at));
    left.set(folded(at), { file: seen?.file ?? at, n: (seen?.n ?? 0) + n });
  }
  return { root, byFile: left };
}

// The subagents that worked for this request, those it launched and those whose report came in, each with its lines. Of one from an earlier request, only those since it was last heard of there. `launched`: when it was first named, no later than its first call.
async function readAgents(input, lines, start, io) {
  const before = new Map();
  const named = new Map();
  const ids = new Set();
  for (const [i, l] of lines.entries()) {
    const id = l?.type === "user" ? (l.toolUseResult?.agentId ?? (l.origin?.kind === "peer" ? l.origin.senderTaskId : undefined)) : undefined;
    if (typeof id !== "string") continue;
    if (!named.has(id)) named.set(id, l.timestamp);
    if (i < start) before.set(id, l.timestamp);
    else ids.add(id);
  }
  const read = async (id) => {
    const all = await readLines(agentFile(input.transcript_path, id), io, (raw) => raw.includes('"tool_use'));
    return { launched: Math.min(...[named.get(id), all[0]?.timestamp].map((time) => Date.parse(time) || Infinity)), lines: since(all, before.get(id)) };
  };
  return Promise.all([...ids].map(read));
}

const since = (lines, time) => (time ? lines.filter((l) => !(Date.parse(l?.timestamp) < Date.parse(time))) : lines);

const ranSimplify = (lines) =>
  skillsUsed(lines).some((s) => /\bsimplify\b/.test(s)) ||
  lines.some((l) => l?.type === "user" && textOf(l.message?.content).includes("<command-name>/simplify</command-name>"));

function simplify(input, transcripts, n) {
  const said = [...replies(transcripts[0]).slice(0, -1), String(input.last_assistant_message ?? "")];
  if (n < SIMPLIFY_LINES || said.some((text) => /\bsimplify\b/i.test(text)) || transcripts.some(ranSimplify)) return undefined;
  return `This request added ${n} lines of code and never ran the \`simplify\` skill. Run it on the diff now with one subagent that covers all its angles, in place of one per angle, its brief carrying \`Switch: verifier\`; or say in one line why it is not needed.`;
}

// Measured 2026-12-13 on 15 commits that brought in 20 bugs found later: a fresh reviewer with this brief found 13.5, one asked only for bugs found 9.
// The smallest of those commits added 26 lines of code.
const BUG_REVIEW_LINES = 20;
const BUG_BRIEF = `The tests in a change usually cover the inputs its author thought of. Look for the ones they did not:
- other forms of the same input: path spellings (Windows, Git Bash /c/, WSL, UNC, case), quotes and spaces, non-ASCII, CRLF, a BOM, empty or huge values, other shapes of the same syntax;
- repetition and concurrency: two calls or requests in a row, state carried between them, two processes at once;
- every failure of each read, write, spawn or external call: missing, refused, unreadable, partial, timeout, no answer, an answer of an unexpected type;
- other code, processes or files that read or write the same data or must follow the same rule;
- configuration: values from other sources that take precedence, or no configuration at all (a fresh install);
- state: fresh vs resumed or old, first run vs later run.
Check also that each behaviour the change promises has a test that would fail without it.
Report each bug on one line: file:line, the input or condition that triggers it, and what goes wrong. Report only bugs you believe are real; no style notes. Do not edit any file.`;

// `claude -p` prints only the last message, so what a check has Claude say after its answer would take the answer's place.
const isPrinted = async (io) => isHeadless({ mode: "auto" }, await io.te.env());

const reviewsBugs = async (io) => {
  const { bugReview, mode } = await readSwitches(io);
  return bugReview === "on" && mode !== "solo";
};
const BRIEF_START = BUG_BRIEF.slice(0, BUG_BRIEF.indexOf("\n"));
const startedReview = (lines) => [...toolUses(lines)].some((u) => u.name === "Agent" && String(u.input?.prompt ?? "").includes(BRIEF_START));

function bugReview(root, byFile, n) {
  const from = String(root).replace(/[\\/]+$/, "").length + 1;
  return [
    `This request added ${n} lines of code to:`,
    ...capped([...byFile.values()].map(({ file }) => `- ${within(root, file) ? file.slice(from) : file}`)),
    "Before you finish, have a subagent that did not write them hunt for bugs in this request's change to these files. Its brief carries `Switch: bug reviewer`, names the diff (uncommitted changes and this request's commits) and what the change must do, and gives it this text; if you may start no subagents, hunt with it yourself:",
    "",
    BUG_BRIEF,
    "",
    "Fix each bug it reports that holds up, minor ones included, each with a test you see fail first. Leave one unfixed only when fixing it costs more than the bug, and say why in your reply.",
  ].join("\n");
}

function cycleStart(lines, cycle) {
  const at = lines.findIndex((l) => l?.type === "user" && l.promptId === cycle);
  return at >= 0 ? at : Math.max(0, lines.findLastIndex(isPrompt));
}

async function readCycle(input, io) {
  const { id: cycle = "none", request = cycle } = (await readDoc(input, io, "cycle")) ?? {};
  return { cycle, request };
}

// The checks that already sent this prompt's work back, undefined once it was sent back often enough.
async function budget(input, io) {
  const { cycle, request } = await readCycle(input, io);
  const done = await facts(input, io, "continue", cycle);
  return done.length < CYCLE_CAP ? { cycle, request, done } : undefined;
}

const runningTasks = (input) => (Array.isArray(input.background_tasks) ? input.background_tasks : []).filter((t) => t?.status === "running");
const running = (input) => runningTasks(input).map((t) => String(t.id));

// Those of `ids` that a tool result in these lines names. Claude Code words a start in many ways (asked for, moved by the time limit, Ctrl+B, a workflow), each with the id.
function named(lines, ids) {
  const patterns = [...ids].map((id) => [id, new RegExp(`(?<![\\w-])${id.replace(/[^\w-]/g, "\\$&")}(?![\\w-])`)]);
  const found = new Set();
  for (const line of patterns.length ? lines : []) {
    const content = line?.type === "user" ? line.message?.content : undefined;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block?.type !== "tool_result") continue;
      const text = textOf(block.content);
      for (const [id, pattern] of patterns) if (text.includes(id) && pattern.test(text)) found.add(id);
    }
  }
  return found;
}

// Where the request began in which the steps still open were planned: a word typed meanwhile, such as "go on", does not start new work.
function planStart(lines, start, open) {
  const isCarried = (at) => {
    const before = new Set(planState(lines.slice(0, at)).map((t) => t.content));
    return open.length > 0 && open.every((t) => before.has(t.content));
  };
  for (let tries = 0; tries < 50 && start > 0 && isCarried(start); tries++) start = Math.max(0, lines.slice(0, start).findLastIndex(isPrompt));
  return start;
}

// The lead is woken when a running subagent, or work it launched since `start`, ends, so its turn is not over.
// A dev server or Monitor from before that may run all session and holds nothing.
function leadWaits(input, lines, start) {
  const tasks = runningTasks(input);
  if (tasks.some((t) => t.type === "subagent")) return true;
  const earlier = named(lines.slice(0, start), running(input));
  return named(lines.slice(start), running(input).filter((id) => !earlier.has(id))).size > 0;
}

const LINKED = new Set(["mcp__ccd_session__start_session", "mcp__ccd_session__hand_off_to_session", "mcp__ccd_session_mgmt__send_message"]);
const SESSION_ENDED = /^<side-sessions-event[\s>]/m;
const WAKES = new Set(["CronCreate", "ScheduleWakeup"]);
// A question, with at most one sentence after it: "Go on? With no answer I take A."
const QUESTION = /(?:[?؟][)\]*_"'”’!~…]*(?:<\/\w+>)*(?=\s|$|\p{Extended_Pictographic})|？)(?:(?![.!?]\s|。[\s\S])[\s\S])*$/u;
// "Why did it fail? The path was wrong." asks nobody. A question about the person, or about what to do, does.
const RHETORICAL = /(?:^|[.!?？\n])(?![^.!?？\n]*(?:\b(?:you|your|should|shall|can i|may i)\b|(?:볼|할|드릴|갈|고칠|찾을)까|셨|시나|시는|세요))[^.!?？\n]*(?:\bwhy\b|\bwhat(?:'?s next| was| caused| went| remains)\b|왜|원인|남은)[^.!?？\n]*[?？]\s+(?![^?？]*(?:\bi need\b|알아야|필요))[^?？\s][^?？]*$/i;
// "Does the cache evict? Let me check that next." asks nobody either. Only a look taken right away counts, at a question about no choice, leave or person:
// a question taken for answered sends Claude on without the answer.
const SELF_ANSWERED = new RegExp(
  String.raw`(?:^|[.!?？\n])(?![^.!?？\n]*(?:\b(?:you|your|we|should|shall|want|may|can i|ok|okay|fine|ready|prefer\w*|objections?)\b|[볼할릴갈칠을될]까|셨|시겠|세요|[도면]\s?[되될괜좋]|괜찮|좋[은을]|원하|いい|良い|よい|よろし|どちら|どれ|どの|しますか|めますか))[^.!?？\n]*[?？]["')*_]*\s*` +
    String.raw`(?:(?:(?:so|now|then|next),? )?(?:let me|let's|(?:now|next),? i(?:'ll| will|'m going to| am going to)) (?:\w+ ){0,2}?(?:check|look|see|find|test|try|verify|measure|read|dig|investigate|trace)\b(?![^?？]*\b(?:you|your|while|meanwhile|meantime|until|before|after|once|if)\b)` +
    String.raw`|(?:이제|지금|바로|직접|한번)?\s?(?:[^\s.?？]+[을를]\s)?(?:확인|살펴|찾아|알아|조사|측정)[^.?？\n]{0,3}(?:볼게|보겠)|(?:이제|지금)\s[^.?？\n]{0,30}(?:확인|조사|측정)(?:할게|하겠|합니다)` +
    String.raw`|(?:では|今から|次に)?、?(?:[^\s。?？]{1,20}を)?(?:確認|調べ|見て|測)[^。?？\n]{0,3}(?:みます|します|ます))[^?？]*$`,
  "i",
);
// Words that ask for an answer. A bare "…해 주세요" asks for one only where the reply ends on it, or where what comes next waits
// for it: "Restart the app. I go on with step 3" waits for nothing.
const DO = String.raw`(?<!(?:기다려|참고해?|양해해?|이해해?|유의해?|주의해?)\s?)(?:주세요|주십시오|주시기 바랍니다|부탁(?:드려요|드립니다|해요))`;
const GO_ON = String.raw`[^.\n]{0,80}(?:이어|진행|계속|단계|넘어|배포)`;
const REQUEST = new RegExp(
  [
    String.raw`(?:알려|골라|정해|말해|말씀해|선택해|결정해|확인해|답해|답변해|승인해|허락해)\s?(?:주[세시셔십면]|(?:줘|달라)(?![가-힣]))`,
    String.raw`[할갈볼쓸을]지\s?(?:알려|골라|정해|말해)\s?줘요`,
    String.raw`(?:붙여|보내|보여|적어|공유해)\s?주[세시십]`,
    String.raw`(?:답|답변|회신|선택|결정|확인|승인|말씀|의견)[을만]?\s?(?:좀\s?)?(?:주[세시십면]|부탁|바람|바랍니다)`,
    String.raw`(?:답|답변|회신)[을만]?\s?기다|(?:할|볼|갈|드릴)까요?[\s.!~)*_]*(?:[:：][ \t]*(?:\n|$)|$)|请(?:告诉|选择|确认|回复)`,
    String.raw`(?:^|[。！？!?\n])(?![^。！？!?\n]*(?:なぜ|どうして|原因|何が))[^。！？!?\n]*(?:ます|ました|です|でしょう|ましょう|ません)か(?:。[^。]*)?。?[\s*_)]*$`,
    String.raw`(?:教えて|選んで|決めて|答えて|知らせて|選択して|指定して|返信して|回答して|お知らせ|お選び)(?:ください|下さい|いただけ)`,
    String.raw`(?:て|で|[おご][^\s。]{1,6})(?<!待って|にして|注意して|お待ち|ご了承|ご注意)(?:ください|下さい)[。！!\s*_)]*$`,
    String.raw`${DO}[\s.!~…)*_]{0,40}$`,
    String.raw`${DO}[.!)*_\s]{1,40}[^.\n]{0,80}(?:(?:면|야|[^이\s]\s?[후뒤]에?)\s${GO_ON}|면\s?(?:됩니다|돼요|된다|됨))`,
    String.raw`주(?:시면|셔야)\s${GO_ON}`,
    String.raw`\b(?:let me know|please (?:choose|pick|confirm|decide|tell|reply|send|provide|approve|allow|grant)|waiting (?:for|on) you(?:r answer| to)?|it'?s up to you|please [^.\n]{0,200}\bthen i(?:'ll)?)\b`,
    String.raw`(?:^|[.!?:;,\n*_(—–-]\s*|\b(?:please|and|just|then|or|so|you|you to)\s+)tell me (?:which|whether|what|where|when|if|how)\b`,
    String.raw`(?:^|[.!?\n*_]\s*)(?:(?:reply|answer|respond) with|(?:pick|choose) (?:one|either|between))`,
    String.raw`(?:^|[.!?\n*_]\s*)(?:(?:which|what|where|when|how)\b[^.:\n]{0,60}? )?(?:should|shall|do|would) (?:i|we|you)\b[^.\n]*:[ \t*_]*(?:\n|$)`,
    String.raw`\bplease (?!note)[^.\n]{0,200}[.:]\s{1,40}(?=[^.\n]{0,80}\bi(?:'ll| will| can)? (?:go on|continue|carry on|start|finish|proceed|resume)\b)[^.\n]{0,80}\b(?:once|when|after|as soon as)\b`,
    String.raw`\bi (?:still )?need your (?:approval|answer|decision|choice|confirmation|permission|go-ahead|input)\b`,
    String.raw`\byour (?:call|choice|decision)(?=\s*(?:[.,:;!–—-]|$)|\s+(?:whether|which|to make)\b)`,
  ].join("|"),
  "i",
);
// Text a reply quotes, such as a label it changed.
const QUOTED = /"[^"\n]*"|“[^”\n]*”|「[^」\n]*」|『[^』\n]*』|(?<![\p{L}\p{N}])['‘][^'’\n]*['’]/gu;
const BLOCK = /```[\s\S]*?(?:```|$)/g;
const INLINE = /`[^`\n]*`/g;
// "Should I use `foo?`": the mark in the code ends the question.
const ASKS_IN_CODE = /((?:^|[.!?\n][ \t]*)[*_]*(?:should|shall|can i|may i|do you|would you|want|which|what about|how about)\b[^.!?\n`]{0,200}(?:`[^`\n]*`[^.!?\n`]{0,200}){0,5}?)`[^`\n]*[?？]`(?=[\s*_)]*(?:\n|$))/gi;
// The sources a reply ends on: their line or heading, and the list or links under it.
const SOURCES = /(?:^|\n)[ \t#>*_-]*(?:sources|출처)[*_]*(?:[ \t]*[:：].*|[ \t]*)(?:\n[ \t]*(?:(?:[-*•]|\d+[.)])[ \t].*|(?:\[|<?https?:).*)?)*$/i;
const OPTION = /^\s*(?:\||(?:[-*•]|\d+[.)]|[A-Za-z][.)])\s|[*_]*(?:(?:option|옵션)\s*[A-Z\d]|[A-Z\d]안)[*_]*\s*[:：(—–-])/i;

// A question only the person can answer.
const TO_PERSON = /(?:\b(?:you|your|should|shall|can i|may i|which (?:one|way|option))\b|[볼할릴갈쓸]까|시겠|세요|실래|어느|どちら|どれ|ますか|でしょうか|哪|吗)/i;
// The question or the line with a colon that a paragraph ends on, "" where it ends on something else.
function lastAsked(paragraph) {
  let end = paragraph.length;
  while (")]*_ ".includes(paragraph[end - 1] ?? "x")) end--;
  if (!"?？:：。".includes(paragraph[end - 1] ?? "x")) return "";
  let start = end - 1;
  while (start > 0 && !".!?？。\n".includes(paragraph[start - 1])) start--;
  return paragraph.slice(start, end);
}
const LABEL = /^(?:#{1,6}\s|\*\*[^*\n]+\*\*|__[^_\n]+__)/;
const isTitle = (p) => /^#{1,6}\s.*$/.test(p);

// Leaves out the options that follow a question as headings or as paragraphs with a bold name, each with its text.
function withoutOptions(paragraphs) {
  const at = paragraphs.findLastIndex((p) => TO_PERSON.test(lastAsked(p)) && !RHETORICAL.test(`${p} x`));
  if (at < 0) return paragraphs;
  let end = at;
  let count = 0;
  for (let i = at + 1; i < paragraphs.length && i <= end + 2; i++) {
    if (!LABEL.test(paragraphs[i])) continue;
    count++;
    end = isTitle(paragraphs[i]) ? i + 1 : i;
  }
  return count > 1 ? [...paragraphs.slice(0, at + 1), ...paragraphs.slice(end + 1)] : paragraphs;
}

const CODE_MARK = "\0";
// Whether a reply asks the person in its last two paragraphs, its sources and the options it lists aside. What it asks above a block of code,
// such as a command to run, may have two paragraphs after it.
function asksPerson(text) {
  const isSaid = (line) => !OPTION.test(line) || QUESTION.test(line.trimEnd());
  const said = text.replace(BLOCK, `\n\n${CODE_MARK}\n\n`).replace(ASKS_IN_CODE, "$1?").replace(INLINE, " ").trimEnd().replace(SOURCES, "");
  const all = said.split(/\n\s*\n/).map((p) => p.split("\n").filter(isSaid).join("\n").trim()).filter(Boolean);
  const paragraphs = withoutOptions(all.filter((p) => p !== CODE_MARK));
  const last = paragraphs.slice(-2);
  const above = paragraphs.at(-3);
  const isAsked = (p) => QUESTION.test(p) && !RHETORICAL.test(p) && !SELF_ANSWERED.test(p);
  if (last.some(isAsked)) return true;
  const isAboveCode = above !== undefined && all[all.lastIndexOf(above) + 1] === CODE_MARK;
  if (isAboveCode && /[?？]$/.test(lastAsked(above)) && TO_PERSON.test(lastAsked(above))) return true;
  return REQUEST.test((isAboveCode ? [above, ...last] : last).join("\n\n").replace(QUOTED, " "));
}

// A turn that ends on a question waits for the person's answer. One that started or messaged a nested session waits
// for that session, and the app wakes the lead when the session ends its turn. One that scheduled its own wake-up waits
// for that; a schedule of an earlier request may repeat all session and holds nothing.
function waitsOnOthers(input, lines, own) {
  const sinceNote = own.slice(own.findLastIndex((l) => opensTurn(l) && SESSION_ENDED.test(textOf(l.message?.content))) + 1);
  const { results } = scan(sinceNote);
  const isWakeSet = Array.isArray(input.session_crons) && input.session_crons.length > 0;
  for (const { id, name, input: args } of toolUses(sinceNote)) {
    const waits = LINKED.has(name) || (name === "SendMessage" && String(args?.to).startsWith("local_")) || (isWakeSet && WAKES.has(name));
    if (waits && results.has(id) && !results.get(id).failed) return true;
  }
  // A question from before a report or a note came in is still open, unless the plan went on after it.
  const sincePlan = own.slice(own.findLastIndex((l) => [...toolUses([l])].some((u) => PLAN_TOOLS.includes(u.name))) + 1);
  return replies(sincePlan).slice(0, -1).some(asksPerson) || asksPerson(String(input.last_assistant_message ?? "").trim() || currentReply(input, lines));
}

// A background subagent, which lists itself as running, is woken again when work it
// launched ends, so it has not finished. A foreground one is not woken again, and the
// session's list also holds other agents' work.
function waitingOnOwn(input, lines) {
  const ids = new Set(running(input));
  return ids.delete(String(input.agent_id)) && named(lines, ids).size > 0;
}

// The rules a hook puts above a worker's brief, and the line that sends a worker to them, name the file on the first line. Further down it is what the brief is about.
function hasWorkerRules(lines) {
  const first = lines.find((l) => l?.type === "user");
  return /^\s*[^\n]*\bworker\.md\b/.test(textOf(first?.message?.content));
}

// Claude Code can deliver the report as the message of a closing SubagentHandback call,
// and last_assistant_message then holds only the text beside it. Undefined when the answer is a StructuredOutput call, whose schema is its form.
function report(input, lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    const content = lines[i]?.type === "assistant" ? lines[i].message?.content : undefined;
    if (!Array.isArray(content)) continue;
    const handback = content.find((b) => b?.type === "tool_use" && b.name === "SubagentHandback");
    if (handback) return typeof handback.input?.message === "string" ? handback.input.message : "";
    if (content.some((b) => b?.type === "tool_use" && b.name === "StructuredOutput")) return undefined;
    if (textOf(content).trim()) break;
  }
  return typeof input.last_assistant_message === "string" ? input.last_assistant_message : "";
}

async function sendBack(input, io, { cycle, request, done }, agent, checks, last) {
  const n = done.filter((c) => c.agent === agent).length;
  if (agent === "main") await saveFact(input, io, "sent", request, `${cycle}-${n}`, { cycle, reasons: Object.keys(checks), last });
  await saveFact(input, io, "continue", cycle, `${agent}-${n}`, { agent, reasons: Object.keys(checks) });
  return { context: [HEAD, ...Object.values(checks)].join("\n\n") };
}

// An adaptive compaction parks the plan: its summary keeps the open items, so only lines from the last such compaction on count.
function sinceAdaptive(lines) {
  const boundaries = boundaryIndexes(lines);
  for (let b = boundaries.length - 1; b >= 0; b--) {
    for (let i = boundaries[b] - 1; i > (boundaries[b - 1] ?? -1) && !isPrompt(lines[i]); i--)
      if (asksCompaction(lines[i])) return lines.slice(boundaries[b]);
  }
  return lines;
}

// Subagents' reports and the app's notes open cycles of their own within a request, so its checks look at the whole request, but for what
// an earlier cycle was already sent back for. Returns where in the request's lines each check starts. `reviewed`: when the review of the code before that began, as a subagent at work then may have written more.
async function uncovered(input, io, { cycle, request }, lines) {
  const sent = (await facts(input, io, "sent", request)).filter((f) => f.cycle !== cycle);
  const cycles = [];
  for (const [i, l] of lines.entries()) {
    if (!l?.promptId || !opensTurn(l) || isNotification(textOf(l.message?.content)) || cycles.some((c) => c.id === l.promptId)) continue;
    cycles.push({ id: l.promptId, start: i });
    if (l.promptId === cycle) break;
  }
  return (check) => {
    // A plan that went on after its reminder is open again.
    if (check === "plan") return { start: lines.findLastIndex((l) => [...toolUses([l])].some((u) => sent.some((f) => f.reasons.includes("plan") && f.last === u.id))) + 1 };
    for (let i = cycles.length - 2; i >= 0; i--) {
      const review = check === "bugReview" ? lines.slice(cycles[i].start, cycles[i + 1].start).findLast((l) => startedReview([l])) : undefined;
      if (review || sent.some((f) => f.cycle === cycles[i].id && f.reasons.includes(check))) return { start: cycles[i + 1].start, reviewed: review?.timestamp };
    }
    return { start: 0 };
  };
}

// A turn's end reads the last megabyte, which holds the whole request most of the time: all of a long session, up to 16 MB, took about 80 ms.
// What came before the request counts only for its plan, its subagents and work that still runs. `began`: the folder the session started in.
const NEAR_BYTES = 1024 * 1024;
const HEAD_BYTES = 64 * 1024;
const PAST_TOOLS = new Set([...PLAN_TOOLS, "Agent", "Task"]);
const needsPast = (own) =>
  own.some((l) => l?.type === "user" && (l.toolUseResult?.agentId !== undefined || l.origin?.kind === "peer")) || [...toolUses(own)].some(({ name }) => PAST_TOOLS.has(name));
const cwdOf = (lines) => lines.find((l) => l?.cwd)?.cwd;
const reads = new WeakMap();
function requestLines(input, io, request) {
  // An event's checks run at once on one `input` and share the read.
  if (!reads.has(input)) reads.set(input, nearOrAll(input, io, request));
  return reads.get(input);
}
async function nearOrAll(input, io, request) {
  if (!running(input).length) {
    const lines = await readLines(input.transcript_path, io, undefined, NEAR_BYTES);
    const at = lines.findIndex((l) => l?.type === "user" && l.promptId === request);
    // A tool's result has the id too, so only a prompt is the request's first line.
    if (at >= 0 && isPrompt(lines[at]) && !needsPast(lines.slice(at))) return { lines, began: async () => cwdOf(parseJsonl((await io.head(input.transcript_path, HEAD_BYTES)) ?? "")) ?? cwdOf(lines) };
  }
  const lines = await readLines(input.transcript_path, io);
  return { lines, began: async () => cwdOf(lines) };
}

export async function stop(input, io) {
  if (input.stop_hook_active) return;
  const b = await budget(input, io);
  if (!b) return;
  const printed = await isPrinted(io);
  const reasons = b.done.filter((c) => c.agent === "main").flatMap((c) => c.reasons);
  const planLeft = reasons.filter((r) => r === "plan").length < MAIN_PLAN_CAP;
  const reachLeft = !reasons.includes("reach");
  const simplifyLeft = !printed && !reasons.includes("simplify");
  const bugReviewLeft = !printed && !reasons.includes("bugReview");
  if (!planLeft && !reachLeft && !simplifyLeft && !bugReviewLeft) return;
  const { lines, began } = await requestLines(input, io, b.request);
  const start = cycleStart(lines, b.request);
  const own = lines.slice(start);
  const open = planState(sinceAdaptive(lines), own);
  if (leadWaits(input, lines, running(input).length ? planStart(lines, start, open) : start)) return;
  const from = await uncovered(input, io, b, own);
  const checks = {};
  // A plan this request never touched was left by the user, who may have interrupted it; it is not this turn's to finish.
  if (planLeft && input.permission_mode !== "plan" && [...toolUses(own.slice(from("plan").start))].some((u) => PLAN_TOOLS.includes(u.name)) && !waitsOnOthers(input, lines, own) && open.length) checks.plan = openItems(open);
  if (reachLeft) {
    const note = await reach(own.slice(from("reach").start), io);
    if (note) checks.reach = note;
  }
  if (simplifyLeft || bugReviewLeft) {
    const agents = await readAgents(input, lines, start, io);
    const counted = new Map();
    const code = (check) => {
      const { start, reviewed } = from(check);
      const key = `${start} ${reviewed}`;
      if (!counted.has(key)) counted.set(key, count(start, reviewed));
      return counted.get(key);
    };
    const count = async (start, reviewed) => {
      const lead = own.slice(start);
      const transcripts = [lead, ...agents.map((a) => (start ? since(a.lines, a.launched < Date.parse(reviewed) ? reviewed : lead[0]?.timestamp) : a.lines))];
      const { root, byFile } = await codeLeft(transcripts, input, await began(), io);
      return { transcripts, root, byFile, n: total(byFile) };
    };
    if (bugReviewLeft) {
      const { transcripts, root, byFile, n } = await code("bugReview");
      if (n >= BUG_REVIEW_LINES && !startedReview(transcripts[0]) && (await reviewsBugs(io))) checks.bugReview = bugReview(root, byFile, n);
    }
    if (simplifyLeft) {
      const { transcripts, n } = await code("simplify");
      const note = simplify(input, transcripts, n);
      if (note) checks.simplify = note;
    }
  }
  if (!Object.keys(checks).length) return;
  const last = printed ? PRINTED : (await startedBySession(io, input.transcript_path)) && TO_STARTER;
  // An answer in the wrong language is asked for again.
  if (checks.plan && !last && !(await otherLanguage(input, io))) checks.plan += DONE;
  const sent = await sendBack(input, io, b, "main", checks, [...toolUses(own)].at(-1)?.id);
  return last ? { context: `${sent.context}\n\n${last}` } : sent;
}

// The transcript can lag behind the message that ended the turn.
function currentReply(input, lines) {
  const text = replies(lines).at(-1);
  const last = typeof input.last_assistant_message === "string" ? input.last_assistant_message.trim() : "";
  return last && !text.trimEnd().endsWith(last) ? `${text}\n${last}` : text;
}

// The language the person set and how much of the reply is in it, where the reply is in another one.
async function otherLanguage(input, io) {
  const language = await readLanguage(io);
  if (!language) return;
  const { request } = await readCycle(input, io);
  const { lines } = await requestLines(input, io, request);
  if (leadWaits(input, lines, cycleStart(lines, request))) return;
  const { letters, ratio } = share(currentReply(input, lines), language);
  if (letters < REPLY_LETTERS || ratio >= MINIMUM) return;
  // The notes before the answer were in the other language, but a rewrite would only say the answer again.
  const answer = share(input.last_assistant_message ?? "", language);
  if (answer.letters >= REPLY_LETTERS && answer.ratio >= MINIMUM) return;
  if (lines.slice(cycleStart(lines, request)).some((l) => isPrompt(l) && asksOtherLanguage(textOf(l.message?.content), language))) return;
  if (await isPrinted(io)) return;
  return { language, ratio };
}

export async function replyLanguage(input, io) {
  const { cycle } = await readCycle(input, io);
  if ((await facts(input, io, "language", cycle)).length) return;
  const { language, ratio } = (await otherLanguage(input, io)) ?? {};
  if (!language) return;
  await saveFact(input, io, "language", cycle, "rewrite", { ratio });
  return {
    context: `${LANGUAGE_HEAD} Your reply was ${Math.floor(ratio * 100)}% ${language.name}. Write the same content again in ${language.name}, with no apology or preface. Keep code, commands, identifiers, paths, URLs and quoted text as they are. If the user asked for this text in another language, end the turn instead.`,
  };
}

export async function subagentStop(input, io) {
  if (!input.agent_type || input.stop_hook_active) return;
  const b = await budget(input, io);
  if (!b) return;
  const agent = agentKey(input);
  const used = new Set(b.done.filter((c) => c.agent === agent).flatMap((c) => c.reasons));
  const lines = await readLines(input.agent_transcript_path, io);
  if (waitingOnOwn(input, lines)) return;
  const text = report(input, lines);

  const checks = {};
  if (text !== undefined && !text.trim()) {
    if (!used.has("empty")) checks.empty = EMPTY;
  } else if (text !== undefined && !used.has("status") && hasWorkerRules(lines) && !hasStatus(text)) checks.status = NO_STATUS;
  if (!used.has("plan")) {
    const open = planState(lines);
    if (open.length) checks.plan = openItems(open);
  }
  if (!used.has("reach")) {
    const note = await reach(lines, io);
    if (note) checks.reach = note;
  }
  if (!Object.keys(checks).length) return;
  return sendBack(input, io, b, agent, checks);
}
