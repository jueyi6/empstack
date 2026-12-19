import { test } from "node:test";
import assert from "node:assert/strict";
import { entry, slimMemory } from "../../../plugin/hooks/lib/entry.mjs";

const io = (memoryOn) => ({
  pluginRoot: "/p/plugin",
  read: async () => "",
  switchesFile: async () => "switches.md",
  stateRoot: async () => { throw new Error("no state in this test"); },
  report: () => {},
  memoryOn: async () => memoryOn,
});

test("with auto memory on under empstack:slim, the session note names the memory folder next to the transcript and how to save", async () => {
  const { context } = await entry({ session_id: "s", transcript_path: "C:\\Users\\a\\.claude\\projects\\p\\s.jsonl" }, io(true));
  assert.match(context, /Persistent memory: `C:\\Users\\a\\.claude\\projects\\p\\memory`\./);
  assert.match(context, /MEMORY\.md/);
  const posix = await entry({ session_id: "s", transcript_path: "/home/a/.claude/projects/p/s.jsonl" }, io(true));
  assert.match(posix.context, /Persistent memory: `\/home\/a\/\.claude\/projects\/p\/memory`\./);
});

test("with auto memory off, or no transcript, the note says nothing about memory", async () => {
  for (const [input, on] of [[{ session_id: "s", transcript_path: "/p/s.jsonl" }, false], [{ session_id: "s" }, true]]) {
    const { context } = await entry(input, io(on));
    assert.doesNotMatch(context, /memory/i);
  }
});

test("the memory note is owed only when the main session runs empstack:slim and auto memory is on", () => {
  const slim = { agent: "empstack:slim" };
  assert.equal(slimMemory(slim), true);
  assert.equal(slimMemory({ ...slim, autoMemoryEnabled: true }), true);
  assert.equal(slimMemory({}), false, "with no agent setting the session runs Claude Code's prompt, memory section included");
  assert.equal(slimMemory({ agent: "" }), false);
  assert.equal(slimMemory({ agent: "other:agent" }), false);
  assert.equal(slimMemory({ ...slim, autoMemoryEnabled: false }), false);
  for (const value of ["1", "true", "TRUE"]) assert.equal(slimMemory({ ...slim, disableAutoMemory: value }), false);
  assert.equal(slimMemory({ ...slim, disableAutoMemory: "0" }), true);
});

// Files as Claude Code's io sees them; a path in `dirs` exists but reads as nothing, as a folder does.
const disk = (files, dirs = []) => {
  const key = (path) => path.replace(/\\/g, "/");
  const all = new Map(Object.entries(files).map(([path, text]) => [key(path), text]));
  return {
    ...io(true),
    exists: async (path) => all.has(key(path)) || dirs.map(key).includes(key(path)),
    read: async (path) => all.get(key(path)) ?? (key(path).endsWith("switches.md") ? "" : undefined),
  };
};
const PROJECTS = "C:\\Users\\a\\.claude\\projects";
const note = async (cwd, world) =>
  (await entry({ session_id: "s", cwd, transcript_path: `${PROJECTS}\\${cwd.replace(/[^a-zA-Z0-9]/g, "-")}\\s.jsonl` }, world)).context;

test("a session in a git worktree is pointed at the main checkout's memory folder, which Claude Code loads for every worktree", async () => {
  const world = disk({
    "C:\\r\\empstack\\.claude\\worktrees\\w\\.git": "gitdir: C:/r/empstack/.git/worktrees/w\n",
    "C:/r/empstack/.git/worktrees/w/commondir": "../..\n",
  });
  assert.match(await note("C:\\r\\empstack\\.claude\\worktrees\\w", world), /Persistent memory: `C:\\Users\\a\\\.claude\\projects\\C--r-empstack\\memory`\./);
});

test("a worktree whose .git file names its folder relative to itself still finds the main checkout", async () => {
  const world = disk({
    "C:\\r\\empstack\\.claude\\worktrees\\w\\.git": "gitdir: ../../../.git/worktrees/w\n",
    "C:/r/empstack/.git/worktrees/w/commondir": "../..\n",
  });
  assert.match(await note("C:\\r\\empstack\\.claude\\worktrees\\w", world), /Persistent memory: `C:\\Users\\a\\\.claude\\projects\\C--r-empstack\\memory`\./);
});

test("a session in a subfolder of a repository is pointed at the repository root's memory folder", async () => {
  const world = disk({}, ["C:\\r\\empstack\\.git"]);
  assert.match(await note("C:\\r\\empstack\\plugin\\hooks", world), /Persistent memory: `C:\\Users\\a\\\.claude\\projects\\C--r-empstack\\memory`\./);
});

test("outside a repository the memory folder is the one named after the working folder", async () => {
  assert.match(await note("C:\\Users\\a\\notes", disk({})), /Persistent memory: `C:\\Users\\a\\\.claude\\projects\\C--Users-a-notes\\memory`\./);
});

test("an autoMemoryDirectory setting is the memory folder wherever the session runs", async () => {
  const world = { ...disk({}, ["C:\\r\\empstack\\.git"]), memoryDirectory: async () => "D:\\memory" };
  assert.match(await note("C:\\r\\empstack", world), /Persistent memory: `D:\\memory`\./);
});

const at = async (cwd, folder, world) => /Persistent memory: `([^`]+)`/.exec((await entry({ session_id: "s", cwd, transcript_path: `${PROJECTS}\\${folder}\\s.jsonl` }, world)).context)?.[1];

test("a project folder Claude Code did not name after the working folder (CLAUDE_CODE_PROJECT_DIR_NAME, or a cd since the session began) keeps its own memory folder", async () => {
  const world = disk({}, ["C:\\r\\empstack\\.git", "C:\\r\\other\\.git"]);
  assert.equal(await at("C:\\r\\empstack\\plugin", "work", world), `${PROJECTS}\\work\\memory`);
  assert.equal(await at("C:\\r\\other\\src", "C--r-empstack", world), `${PROJECTS}\\C--r-empstack\\memory`);
});

test("a main checkout whose folder name would pass 200 characters keeps the transcript's folder, which Claude Code shortens with a hash", async () => {
  const root = `C:\\${"d".repeat(200)}`;
  const cwd = `${root}\\sub`;
  const folder = cwd.replace(/[^a-zA-Z0-9]/g, "-");
  assert.equal(await at(cwd, folder, disk({}, [`${root}\\.git`])), `${PROJECTS}\\${folder}\\memory`);
});

test("an autoMemoryDirectory that is not absolute is ignored, as Claude Code ignores it", async () => {
  const world = { ...disk({}, ["C:\\r\\empstack\\.git"]), memoryDirectory: async () => "memory" };
  assert.equal(await at("C:\\r\\empstack\\plugin", "C--r-empstack-plugin", world), `${PROJECTS}\\C--r-empstack\\memory`);
});
