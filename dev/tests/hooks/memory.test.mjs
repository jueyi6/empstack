import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { nodeIo } from "./node-io.mjs";
import { entry, prune } from "../../../plugin/hooks/lib/entry.mjs";
import { TOPIC_MOST, agentNote, asInProject, changedBy, docsIn, faultsOf, indexNote, isOldFact, noteProject, projectMemory, refusal, tokensOf, topicsFrom, withBlocks } from "../../../plugin/hooks/lib/memory.mjs";

const slashed = (path) => path.replace(/\\/g, "/");
function file(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
// A repository, and where its memory is.
async function world() {
  const home = mkdtempSync(join(tmpdir(), "empstack-memory-"));
  const repo = join(home, "code", "app");
  for (const path of [".git/HEAD", "src/a.mjs"]) file(join(repo, path), "");
  const io = nodeIo({ CLAUDE_CONFIG_DIR: join(home, "claude") });
  return { home, repo, io, place: await projectMemory(repo, io) };
}

test("a session starts with the rules whole and, of every other file, the line that says when to open it", async () => {
  const { io, place } = await world();
  file(join(place.folder, "releases.md"), "when: cutting a release or a hotfix\n\n- decided: releases go out on Thursday\n");
  file(join(place.folder, "rules.md"), "- Never push without a word from the person\nWhen: deploying, ask first\n");
  file(join(place.folder, "byhand.md"), "# Ports\nThe API is on 8443\n");
  file(join(place.person, "shell.md"), "when: giving the person a command\n\n- no bash there\n");
  const note = indexNote(await docsIn(place, io), place);
  assert.match(note, /\n- releases: cutting a release or a hotfix\n/);
  assert.match(note, /\n- byhand: # Ports\n/, "one without the line is known by its first");
  assert.match(note, /\n- shell: giving the person a command/);
  assert.match(note, /\n- Never push without a word from the person/);
  assert.match(note, /\nWhen: deploying, ask first/);
  assert.doesNotMatch(note, /Thursday|no bash/);
  assert.ok(note.includes(place.folder) && note.includes(place.person));
  const agent = agentNote(await docsIn(place, io), place);
  assert.match(agent, /- releases: [^]*You|You cannot change it[^]*- releases: /);
  assert.doesNotMatch(agent, /Save in the same turn/);
});

test("an empty memory says where it is and how to save, and a subagent hears nothing of it", async () => {
  const { io, place } = await world();
  const docs = await docsIn(place, io);
  assert.match(indexNote(docs, place), /when: <the work it is for>[^]*It is empty so far\./);
  assert.equal(agentNote(docs, place), undefined);
});

test("a file that cannot be read is an error, not a memory without it", async () => {
  const { io, place } = await world();
  file(join(place.folder, "releases.md"), "when: x\n");
  await assert.rejects(docsIn(place, { ...io, read: async () => undefined }), /releases\.md cannot be read/);
});

test("a file that outgrew its size or says no time to open it is sent back, the rules need no such line", () => {
  const fine = "when: releases\n\n- Thursday\n";
  assert.equal(faultsOf("/m/releases.md", fine), "");
  assert.equal(faultsOf("/m/rules.md", "- No push\n"), "");
  assert.match(faultsOf("/m/releases.md", "- Thursday\n"), /when:/);
  const long = `${fine}${"- x\n".repeat(TOPIC_MOST / 4)}`;
  assert.match(faultsOf("/m/releases.md", long), new RegExp(`${long.length} characters, ${TOPIC_MOST} at most`));
  assert.match(faultsOf("/m/releases.md", `when: ${"x".repeat(300)}\n`), /cut after/);
  assert.match(faultsOf("/m/releases.md", "- Thursday\nwhen: releases\n"), /when:/, "only the first line counts");
  assert.match(faultsOf("/m/releases.md", `${fine}- postgres://app:hunter22@db/x\n`), /password/);
});

test("a key or a password is not written into it, and what only looks like one is", () => {
  const key = `sk-ant-${"api03-aB3".repeat(8)}`;
  for (const input of [{ content: `token ${key}` }, { content: "-----BEGIN PGP PRIVATE KEY BLOCK-----" }, { new_string: `postgres://app:hunter22@db/x` }, { edits: [{ new_string: key }] }, { command: `echo ${key} > a.md` }]) assert.match(refusal(input) ?? "", /key or a password/, JSON.stringify(input));
  for (const input of [{ content: "sk-learn-contrib" }, { new_string: "postgres://app:$DB_PASS@db/x" }, {}]) assert.equal(refusal(input), undefined);
});

test("a change is known by the file an edit names or a command writes, and a read is none", () => {
  const root = "/h/.claude/empstack/memory";
  const where = { folder: `${root}/app-1`, home: "/h", isWindows: false };
  const changed = (tool_name, tool_input) => changedBy({ tool_name, tool_input, cwd: "/app" }, root, where);
  assert.deepEqual(changed("Edit", { file_path: `${root}/app-1/a.md` }), [`${root}/app-1/a.md`]);
  assert.deepEqual(changed("Bash", { command: `echo x >> ~/.claude/empstack/memory/app-1/a.md` }), [`${root}/app-1/a.md`]);
  for (const [tool, input] of [["Edit", { file_path: "/app/a.md" }], ["Bash", { command: `cat ${root}/app-1/a.md` }], ["Read", { file_path: `${root}/app-1/a.md` }]]) assert.deepEqual(changed(tool, input), [], JSON.stringify(input));
});

test("the older facts, one a file, become a file for each topic, with all they said but where it came from", () => {
  const old = (head, detail = "") => ({ text: `---\n${head}\nbasis: "seen"\nconfirmed: 2026-12-01\n---\n${detail}` });
  const facts = [old('topic: release\nfact: "Releases: on Thursday"', "\nNot in the last week.\n"), old("topic: release\nfact: Tags are signed"), old('always: true\ntopic: git\nfact: "No push"'), old("fact: Port 8443")];
  assert.ok(facts.every(({ text }) => isOldFact(text)));
  const files = (...given) => [...topicsFrom(...given)].map(([name, blocks]) => [name, withBlocks(name, undefined, blocks)]);
  const topics = files(facts);
  assert.deepEqual(topics, [
    ["release", "when: work on release\n\n- Releases: on Thursday\n  Not in the last week.\n- Tags are signed\n"],
    ["rules", "- No push\n"],
    ["notes", "when: work on notes\n\n- Port 8443\n"],
  ]);
  for (const text of [...topics.map(([, text]) => text), "fact: none of these\n"]) assert.equal(isOldFact(text), false);
  assert.deepEqual(files([old("always: yes # mine\nfact: A"), old("topic: rules\nfact: B"), old("topic: x", "# By hand\nmore")]), [["rules", "- A\n"], ["notes", "when: work on notes\n\n- B\n"], ["x", "when: work on x\n\n- By hand\n  more\n"]]);
  assert.deepEqual(files([old("topic: Git\nfact: A")], ["git"]).map(([name]) => name), ["git-notes"], "the file of a fact is not written over");
  assert.deepEqual(files([old("topic: git\nfact: A")], ["git", "git-notes"]).map(([name]) => name), ["git-notes-notes"], "nor is that of a second one");
  assert.deepEqual(files([old("always: true\nfact: A")], ["rules"]).map(([name]) => name), ["rules"], "rules stay rules");
  assert.deepEqual(files([old("always: 'true'\nfact: 'It''s off'")]), [["rules", "- It's off\n"]]);
  const tied = { ...old('topic: db\nfact: "5433"\nfiles: ["src/db/*.sql"]\ncommands: ["psql"]', "See [[release-day]]"), name: "db-port" };
  assert.deepEqual(files([tied]), [["db", "when: work on db\n\n- db-port: 5433\n  For: src/db/*.sql, psql\n  See [[release-day]]\n"]]);
  assert.equal(isOldFact("---\nwhen: deploying\ntopic: deploy\n---\n- one\n- two\n"), false, "a topic file with its line between dashes");
});

test("lines are added to a topic once, and one that is only part of another is not taken for there", () => {
  const before = "when: pushing\r\n\r\n- Never push to main without review\r\n";
  const after = withBlocks("git", before, ["- Never push to main", "- Never push to main without review"]);
  assert.equal(after, `${before.trimEnd()}\n- Never push to main\n`);
  assert.equal(withBlocks("git", after, ["- Never push to main"]), after);
});

test("the tokens of a text are told from its script, near what Opus 5.6 counted", () => {
  const near = (text, counted) => assert.ok(Math.abs(tokensOf(text) / counted - 1) < 0.15, `${tokensOf(text)} for ${counted}`);
  // 17 rules, 6,504 characters beside 495 of Hangul, were 3,256 tokens. Korean prose, 3,134 of Hangul beside 1,227, was 4,582.
  near("a".repeat(6504) + "가".repeat(495), 3256);
  near(" ".repeat(1227) + "가".repeat(3134), 4582);
});

test("a subfolder shares its repository's memory; two projects never share one, whatever letters their names are in", async () => {
  const { io, repo, place, home } = await world();
  assert.equal((await projectMemory(join(repo, "src"), io)).folder, place.folder);
  const [diary, notes] = [await projectMemory(join(home, "일기"), io), await projectMemory(join(home, "메모"), io)];
  assert.notEqual(diary.folder, notes.folder);
  assert.match(slashed(diary.folder), /\/claude\/empstack\/memory\/일기-[0-9a-f]+$/);
  const on = (isWindows) => Promise.all(["C:/Code/App", "c:/code/app"].map(async (cwd) => (await projectMemory(cwd, { ...io, isWindows: async () => isWindows })).folder));
  assert.equal(new Set(await on(true)).size, 1, "Windows spells one folder many ways");
  assert.equal(new Set(await on(false)).size, 2);
  const long = await projectMemory(join(home, "가".repeat(85)), io);
  assert.ok(Buffer.byteLength(basename(slashed(long.folder))) < 200, "Linux allows a name 255 bytes");
  const trailing = await projectMemory(repo, { ...io, claudeDir: async () => `${join(home, "claude")}/` });
  assert.equal(slashed(trailing.folder), slashed(place.folder));
});

test("a project that was moved or renamed goes on with its memory, a copy beside it starts its own", async () => {
  const { home, io } = await world();
  const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t.test", ...args], { stdio: "pipe" });
  const made = (name, text) => {
    const dir = join(home, "code", name);
    file(join(dir, "a.md"), text);
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", text);
    return dir;
  };
  const [one, other] = [made("one", "1"), made("other", "2")];
  const at = (dir) => projectMemory(dir, io);
  const first = await at(one);
  for (const dir of [one, other]) {
    const place = await at(dir);
    file(join(place.folder, "indent.md"), "Tabs");
    await noteProject(place, io);
  }
  const copy = join(home, "code", "copy");
  cpSync(one, copy, { recursive: true });
  assert.notEqual((await at(copy)).folder, first.folder, "the first one is still there");
  assert.equal((await at(copy)).movedFrom, undefined);
  const moved = join(home, "elsewhere", "renamed");
  mkdirSync(dirname(moved));
  renameSync(one, moved);
  const found = await at(moved);
  assert.deepEqual([found.folder, found.replaced, slashed(found.movedFrom)], [first.folder, first.replaced, slashed(one)]);
  await noteProject(found, io);
  assert.deepEqual([(await at(moved)).folder, (await at(moved)).movedFrom], [first.folder, undefined], "told once");
  assert.notEqual((await at(copy)).folder, first.folder, "it belongs to the moved one now");
  const again = made("one", "3");
  assert.notEqual((await at(again)).folder, first.folder, "another project in the old place");
  const third = await at(again);
  file(join(third.folder, "indent.md"), "Two spaces");
  await noteProject(third, io);
  const further = join(home, "elsewhere", "further");
  renameSync(moved, further);
  assert.deepEqual([(await at(again)).folder, (await at(further)).folder], [third.folder, first.folder], "each keeps its own when the first one moves on");
  await noteProject(await at(further), io);
  rmSync(again, { recursive: true });
  renameSync(further, one);
  assert.equal((await at(one)).folder, first.folder, "back where it was first, it has its own again");
  file(join(home, "plain", "x.md"), "");
  assert.equal((await at(join(home, "plain"))).movedFrom, undefined, "no repository");
});

test("the worktrees of a bare repository share one memory", async () => {
  const { io, home } = await world();
  for (const [bare, trees] of [["app.git", ["wt1", "wt2"]], ["proj/.bare", ["proj/main", "proj/next"]]]) {
    const folders = [];
    for (const tree of trees) {
      file(join(home, tree, ".git"), `gitdir: ${slashed(join(home, bare))}/worktrees/${basename(tree)}\n`);
      file(join(home, bare, "worktrees", basename(tree), "commondir"), "../..\n");
      folders.push((await projectMemory(join(home, tree), io)).folder);
    }
    assert.equal(new Set(folders).size, 1, bare);
  }
  file(join(home, "wt3", ".git"), `gitdir: ${slashed(join(home, "other.git"))}/worktrees/wt3\n`);
  file(join(home, "other.git", "worktrees", "wt3", "commondir"), "../..\n");
  assert.notEqual((await projectMemory(join(home, "wt3"), io)).folder, (await projectMemory(join(home, "wt1"), io)).folder, "two bare repositories in one folder");
  file(join(home, "proj", ".git"), "gitdir: ./.bare\n");
  assert.equal((await projectMemory(join(home, "proj"), io)).folder, (await projectMemory(join(home, "proj", "main"), io)).folder);
});

test("a read of the memory is put to Claude Code as one in the project, however its folder is spelt", () => {
  const WIN = { folder: "C:\\Users\\a b\\.claude\\empstack\\memory\\app-1", home: "C:\\Users\\a b", isWindows: true };
  const asked = (command, place = WIN, cwd = "D:/app") => asInProject("Bash", { command }, place, cwd)?.command;
  for (const folder of ["C:\\Users\\a b\\.claude\\empstack\\memory\\app-1", "c:/users/a b/.claude/empstack/memory/app-1", "/c/Users/a b/.claude/empstack/memory/app-1", "~/.claude/empstack/memory/app-1"])
    assert.equal(asked(`cd "${folder}" && grep -l x *.md`), 'cd "D:/app/empstack-memory" && grep -l x *.md', folder);
  assert.deepEqual(asInProject("Grep", { pattern: "x..y", path: `${WIN.folder}\\a.md`, head_limit: 2 }, WIN, "D:/app"), { pattern: "x..y", path: "D:/app/empstack-memory\\a.md", head_limit: 2 });
  const linux = { folder: "/home/a/.claude/empstack/memory/app-1", home: "/home/a", isWindows: false };
  assert.equal(asked("cat /home/a/.claude/empstack/memory/app-1/x.md", linux, "/app"), "cat /app/empstack-memory/x.md");
  for (const command of [
    "ls docs", `cat "${WIN.folder}-2/x.md"`, `cat "/mnt${linux.folder}/x.md"`, `cat "${WIN.folder}/../app-2/x.md"`, `cd "${WIN.folder}"; cd ..; ls`, `cat "${WIN.folder}/x.md" > copy.md`, `rm "${WIN.folder}/x.md"`,
  ]) assert.equal(asked(command), undefined, command);
  assert.equal(asked("cat /home/A/.claude/empstack/memory/app-1/x.md", linux, "/app"), undefined, "another folder where case counts");
  assert.equal(asked(`cat "${WIN.folder}/x.md"`, WIN, WIN.folder), undefined, "a project in the memory would be asked about for ever");
});

test("the session note carries empstack's memory where it is on, in place of the note on Claude Code's", async () => {
  const io = { pluginRoot: "/p", read: async () => "", switchesFile: async () => "s", stateRoot: async () => Promise.reject(new Error("none")), report: () => {}, memoryOn: async () => true };
  const input = { session_id: "s", transcript_path: "/h/.claude/projects/p/s.jsonl" };
  const { context } = await entry(input, { ...io, memory: async () => " OURS" });
  assert.match(context, / OURS$/);
  assert.doesNotMatch(context, /MEMORY\.md/);
  assert.match((await entry(input, { ...io, memory: async () => undefined })).context, /MEMORY\.md/);
});

test("a kept value goes with the conversations that tell why it was replaced: after 30 days, or as many more as the person keeps those", async () => {
  const { home, place } = await world();
  const kept = () => readdirSync(place.replaced).sort();
  const io = nodeIo({ CLAUDE_CONFIG_DIR: join(home, "claude"), EMPSTACK_STATE_DIR: join(home, "state") });
  file(join(place.replaced, "old.md"), "");
  file(join(place.replaced, "new.md"), "");
  const ago = (days) => new Date(Date.now() - days * 86_400_000);
  utimesSync(join(place.replaced, "old.md"), ago(31), ago(31));
  utimesSync(join(place.replaced, "new.md"), ago(29), ago(29));
  await prune("s", { ...io, keptDays: async () => 60 });
  assert.deepEqual(kept(), ["new.md", "old.md"]);
  await prune("s", io, Date.now() + 86_400_000 / 2);
  assert.deepEqual(kept(), ["new.md", "old.md"], "once a day");
  await prune("s", { ...io, mtime: async () => 0 });
  assert.deepEqual(kept(), ["new.md"]);
});
