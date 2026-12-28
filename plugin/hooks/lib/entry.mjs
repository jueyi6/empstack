// The note every session starts with, and the daily clean-up of empstack's state.
import { segment } from "./layout.mjs";
import { PICK_MODEL } from "./model-calls.mjs";
import { folded, inside, isAbsolute, parent, under } from "./paths.mjs";
import { claudeCallValue, parseSwitches, readSwitches } from "./switchboard.mjs";

// Every session pays for this note, so it holds only which file to open when, and the rules any work needs.
// It sends the model straight to the file: one that has to open the entry skill first mostly opens neither.
export const note = (root) =>
  `empstack is this user's engineering workflow: short files of steps and checks in \`${root}/skills\`. Before you start work that fits one of these, read its file and say in one line that you take it. Work too big for one session, with no clear way there → \`empstack/playbooks/wayfinder.md\`. Otherwise, what to build is undecided, or the user wants to plan or be asked → \`grill/SKILL.md\`. A bug that reading the code cannot confirm → \`empstack/playbooks/bug-fix.md\`. Slowness → \`empstack/playbooks/perf-issue.md\`. A refactor → \`empstack/playbooks/refactoring.md\`. A twice-failed fix → \`principle-attack-the-premise/SKILL.md\`. A PR, shipping, multi-session work, an unattended run or other large work → the Skill \`empstack:empstack\`, which lists the rest. Small, clear work needs none of them. In any work, give your real judgment and push back when you disagree; lead replies with what changes for the user, give claims their evidence or call them a guess, and never hand the user a check you could run.`;

// empstack:slim's prompt lacks Claude Code's memory section, though Claude Code still loads MEMORY.md, so the note carries the save rules.
const memoryNote = (dir) =>
  ` Persistent memory: \`${dir}\`. Save what later sessions need and the repo does not record (who the user is, how they want you to work, project decisions, outside pointers): one file per fact with frontmatter \`name\`, \`description\`, \`metadata.type\` (user, feedback, project or reference), then a line \`- [Title](file.md) — hook\` in \`MEMORY.md\`. Update a file rather than add a duplicate, delete wrong ones, never save secrets.`;

const resolved = (base, path) =>
  isAbsolute(path) ? path : path.split(/[\\/]+/).reduce((dir, part) => (part === ".." ? parent(dir) : part === "." || part === "" ? dir : inside(dir, part)), base);

// The checkout around `cwd`, and for a worktree the git folder it shares: its .git file names its own git folder, whose commondir names the shared one.
export async function checkout(cwd, io) {
  for (let dir = cwd; ; dir = parent(dir)) {
    if (await io.exists(inside(dir, ".git"))) {
      const gitdir = /^gitdir:\s*(.+?)\s*$/m.exec((await io.read(inside(dir, ".git"))) ?? "")?.[1];
      const common = gitdir && (await io.read(inside(resolved(dir, gitdir), "commondir")))?.trim();
      return { dir, shared: common && resolved(resolved(dir, gitdir), common) };
    }
    if (parent(dir) === dir) return undefined;
  }
}
// The repository's main checkout, which its worktrees and subfolders share.
export async function mainCheckout(cwd, io) {
  const found = await checkout(cwd, io);
  return found?.shared && /[\\/]\.git$/.test(found.shared) ? parent(found.shared) : found?.dir;
}

// Where Claude Code keeps auto memory: autoMemoryDirectory, else the projects folder named after the main checkout, which is the transcript's own folder when the session runs there or outside a repository.
async function memoryFolder(transcript, cwd, io) {
  const set = await io.memoryDirectory?.();
  if (set && isAbsolute(set)) return set;
  const own = parent(transcript);
  const named = (path) => path.replace(/[^a-zA-Z0-9]/g, "-");
  // Only a folder Claude Code named after the working folder moves; CLAUDE_CODE_PROJECT_DIR_NAME, or a cd since the session began, leaves it.
  const root = cwd && own.slice(Math.max(own.lastIndexOf("/"), own.lastIndexOf("\\")) + 1) === named(cwd) && (await mainCheckout(cwd, io));
  const name = root && folded(root) !== folded(cwd) && named(root);
  // Claude Code shortens a name past 200 characters with a hash this cannot rebuild, so such a session keeps its own folder.
  return under(name && name.length <= 200 ? under(parent(own), name) : own, "memory");
}

export const isAutoMemoryOn = ({ autoMemoryEnabled, disableAutoMemory }) => autoMemoryEnabled !== false && !["1", "true"].includes(String(disableAutoMemory ?? "").toLowerCase());
export const slimMemory = ({ agent, ...settings }) => agent === "empstack:slim" && isAutoMemoryOn(settings);

const DEFAULTS = parseSwitches("");

// The plan is shown in any session, so approval is told in each; other switches are read where they apply.
function settings({ approval }) {
  const set = [
    approval === "on" && "subagent approval on, so show the delegation plan and spawn; with the empstack skill open, the first spawn of each request asks the person in a dialog",
  ].filter(Boolean);
  return set.length ? ` empstack switches: ${set.join(", ")}.` : "";
}

export async function entry(input, io) {
  // Not through io.later, whose other work would wait for the walk.
  void prune(input.session_id, io).catch((error) => io.report("SessionStart prune", error));
  const board = await readSwitches(io);
  const pickModel = claudeCallValue(board.models).model === "auto" ? ` ${PICK_MODEL}` : "";
  const builtin = async () => input.transcript_path && memoryFolder(input.transcript_path, input.cwd, io);
  const memory = (await io.memory?.(builtin)) ?? (input.transcript_path && (await io.memoryOn?.()) ? memoryNote(await builtin()) : "");
  const index = note(io.pluginRoot.replace(/\\/g, "/"));
  return { context: index + pickModel + settings(board) + memory };
}

// Claude Code deletes a transcript after 30 days, or the cleanupPeriodDays the person set, so state no hook wrote to for that long goes: session folders and compaction digests.
// Runs at session start at most daily, by a marker's mtime.
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_DAYS = 30;
// A cue's use is compared across versions, so the ledger outlasts the transcripts it was read from.
const LEDGER_DAYS = 180;

// Never under 30 days, whatever the person set, so a short setting does not make empstack forget its notes sooner.
async function keepMs(io) {
  const days = await io.keptDays?.();
  return Math.max(KEEP_DAYS, Number.isFinite(days) ? days : 0) * DAY_MS;
}

export async function prune(keepId, io, now = Date.now()) {
  const root = await io.stateRoot();
  const marker = under(root, "pruned");
  // A marker dated ahead, left by a clock that went back, is not a run today.
  const since = now - ((await io.mtime(marker)) ?? 0);
  if (since >= 0 && since < DAY_MS) return;
  await io.write(marker, "");
  const kept = await keepMs(io);
  await pruneOld(under(root, "sessions"), now, io, kept, segment(keepId));
  // A test run's output is read in the session that made it.
  await pruneOld(under(root, "test-runs"), now, io, 2 * DAY_MS, keepId);
  // What a session started, for its sidebar when it is opened again.
  await pruneOld(under(root, "children"), now, io, kept, segment(keepId));
  await pruneOld(under(root, "ledger"), now, io, Math.max(kept, LEDGER_DAYS * DAY_MS), `${segment(keepId)}.jsonl`);
  for (const { name } of await io.list(under(root, "digests"))) {
    const dir = under(root, "digests", name);
    // A resumed session's digest is the one its next compaction adds to.
    await pruneOld(dir, now, io, kept, `${segment(keepId)}.md`);
    await io.remove(dir);
  }
  // What an entry of the memory held before it was replaced or deleted (memory.mjs), there to undo that. Why it was is in the transcript, so both go at one time.
  const config = await io.claudeDir?.();
  const replaced = config && under(config, "empstack", "memory-replaced");
  for (const { name } of replaced ? await io.list(replaced) : []) {
    await pruneOld(under(replaced, name), now, io, kept);
    await io.remove(under(replaced, name));
  }
}

async function pruneOld(dir, now, io, kept, keep) {
  const isOld = ({ mtime }) => now - mtime > kept;
  for (const found of (await io.list(dir)).filter((found) => found.name !== keep && isOld(found))) {
    const path = under(dir, found.name);
    // A file written over leaves its folder's time as it was.
    if ((await io.list(path)).every(isOld)) await removeAll(path, io);
  }
}

async function removeAll(path, io) {
  for (const { name } of await io.list(path)) await removeAll(under(path, name), io);
  await io.remove(path);
}
