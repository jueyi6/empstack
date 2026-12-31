import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nodeIo } from "./node-io.mjs";
import { change, factsIn, printsOf, projectMemory } from "../../../plugin/hooks/lib/memory.mjs";
import { indexNote } from "../../../plugin/hooks/lib/memory-start.mjs";
import { keepArranged } from "../../../plugin/hooks/lib/memory-arrange.mjs";
import { retied } from "../../../plugin/hooks/lib/memory-ties.mjs";
import { applied, asksNote, checkTimes, dueCheck, newsNote, reviewed, toldPerson } from "../../../plugin/hooks/lib/memory-check.mjs";

const NOW = new Date(2026, 11, 28, 9, 30);
const HOUR = 3600_000;
const later = (days, hours = 0) => new Date(NOW.getTime() + (days * 24 + hours) * HOUR);
const file = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const entryText = ({ fact, basis = "measured on v2.1", confirmed = "2026-12-01", detail = "" }) =>
  `---\nfact: ${JSON.stringify(fact)}\nbasis: ${JSON.stringify(basis)}\nconfirmed: ${confirmed}\n---\n${detail && `\n${detail}\n`}`;

// Each commit a minute after the one before, since the newest counts.
let minutes = 0;
const git = (dir, ...args) => {
  const date = `${1_700_000_000 + 60 * minutes++} +0000`;
  const { status, stdout, stderr } = spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  assert.equal(status, 0, stderr);
  return stdout.trim();
};
const commit = (dir, message, files) => {
  for (const [path, text] of Object.entries(files)) file(join(dir, path), text);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", message);
  return git(dir, "rev-parse", "HEAD");
};

async function settled(report, place, io, ask, now) {
  return applied(await reviewed(report, place, io, ask), place, io, now);
}

// A repository whose pane has a spinner, made once and copied for each world.
let made;
function repository() {
  if (made) return made;
  const repo = mkdtempSync(join(tmpdir(), "empstack-memory-check-"));
  git(repo, "init", "-q", "-b", "main");
  commit(repo, "start", { "README.md": "An app.\n", "docs/notes.md": "", "src/gauge.ts": "", "lib/old.mjs": "" });
  for (const path of ["docs", "src", "lib"]) rmSync(join(repo, path), { recursive: true });
  return (made = { repo, sha: commit(repo, "feat(pane): turn a mark while an agent runs", { "src/pane.ts": "const ticker = every(500, turn)\n\nconst version = 3\n}\n" }) });
}
// It and a memory of `entries`.
async function world(entries = {}, { isGit = true, cwd = (repo) => repo } = {}) {
  const home = mkdtempSync(join(tmpdir(), "empstack-memory-check-"));
  const repo = join(home, "code", "app");
  const { sha } = isGit ? repository() : {};
  if (isGit) cpSync(made.repo, repo, { recursive: true });
  else file(join(repo, "src/pane.ts"), "const ticker = every(500, turn)\n");
  const io = nodeIo({ CLAUDE_CONFIG_DIR: join(home, "claude") });
  io.put = async (path, was, text) => ((await io.read(path)) === was ? io.replace(path, text) : Promise.reject(new Error("changed meanwhile")));
  const place = await projectMemory(await cwd(repo, home), io);
  const path = (subject) => join(place.folder, `${subject}.md`);
  for (const [subject, entry] of Object.entries(entries)) file(path(subject), typeof entry === "string" ? entry : entryText(entry));
  // The words of each correction are written by a second call, which here takes the reviewer's own unless told otherwise.
  const asked = [];
  const settle = (found, now = NOW, write = (n) => [{ n, says: found[n - 1].says, now: found[n - 1].now }]) => {
    const ask = async (prompt) => {
      asked.push(prompt);
      const left = [...prompt.matchAll(/^Words: ([^]*?)\nShown by: /gm)].map(([, says]) => found.findIndex((f) => f.says === says) + 1);
      return JSON.stringify(left.flatMap((n, i) => write(n).map((one) => ({ ...one, n: i + 1 }))));
    };
    return settled(typeof found === "string" ? found : `Looked at all of it.\n\n\`\`\`json\n${JSON.stringify(found, null, 1)}\n\`\`\``, place, io, ask, now);
  };
  // One from its start to its end, as a session makes it.
  const check = async (found, now = NOW) => {
    const { marker, started } = await dueCheck(place, io, now);
    await io.replace(marker, started);
    return settle(found, now);
  };
  const kept = () => (existsSync(place.replaced) ? readdirSync(place.replaced) : []).sort();
  return { home, repo, sha, io, place, path, asked, settle, check, kept, has: (subject) => existsSync(path(subject)), read: (subject) => readFileSync(path(subject), "utf8"), keptText: (at = 0) => readFileSync(join(place.replaced, kept()[at]), "utf8") };
}
const PANE = { fact: "The pane shows running agents only", detail: "Left out: per-call sizes, a 500 ms spinner, a cost column.\nThe pane is drawn by `src/pane.ts`." };
const SPINNER = { subject: "pane", says: ", a 500 ms spinner", source: "src/pane.ts", quote: "const ticker = every(500, turn)", now: "" };

test("a check is due once an entry is a week old, and then a week after the last one if the repository or the memory changed since", async () => {
  const { repo, io, place, check, path } = await world({ pane: { ...PANE, confirmed: "2026-12-22" } });
  const isDue = async (now) => (await dueCheck(place, io, now)) !== undefined;
  assert.deepEqual([await isDue(NOW), await isDue(later(1))], [false, true]);
  await check([], later(1));
  assert.deepEqual([await isDue(later(1, 25)), await isDue(later(20))], [false, false]);
  commit(repo, "next", { "src/b.ts": "" });
  assert.deepEqual([await isDue(later(7)), await isDue(later(8, 1))], [false, true]);
  await check([], later(9));
  assert.equal(await isDue(later(17)), false);
  file(path("other"), entryText({ fact: "Another" }));
  assert.equal(await isDue(later(17)), true);
});

const tiedText = (fact, files, more = "") => entryText({ fact }).replace("confirmed", `files: ${JSON.stringify(files)}\n${more}confirmed`);
test("a check marks the files of every entry as looked at, and the next one goes into those that changed since, with the others in a line", async () => {
  const { repo, io, place, path, read, check, sha } = await world({ pane: tiedText(PANE.fact, ["src/pane.ts", "src/"], 'prints: {"src/pane.ts":"0123456789"}\n'), readme: tiedText("The readme is one line", ["README.md"]), folder: tiedText("One file in each", ["src/"]), loose: { fact: "Prices are in cents" } });
  const first = await dueCheck(place, io, NOW);
  assert.equal(first.task.match(/<entry /g).length, 4, "the first one goes into all");
  assert.doesNotMatch(first.task, /<others>|<commits>/);
  await check([SPINNER].slice(1));
  const print = async (name) => (await printsOf([name], place, io))[name];
  assert.match(read("pane"), new RegExp(`\nprints: {"src/pane.ts":"${await print("src/pane.ts")}"}\nfiles: .*\nconfirmed: 2026-12-01\n`));
  assert.match(read("readme"), new RegExp(`\nprints: {"README.md":"${await print("README.md")}"}\n`));
  assert.doesNotMatch(read("folder") + read("loose"), /prints/);
  assert.equal(await dueCheck(place, io, later(8)), undefined, "the marks are no change of the memory");

  commit(repo, "feat: a second line", { "src/pane.ts": "const ticker = every(900, turn)\n" });
  const { task } = await dueCheck(place, io, later(8));
  assert.deepEqual([...task.matchAll(/<entry name="([^"]+)">/g)].map(([, name]) => name), ["pane"]);
  assert.match(task, /<others>\n- folder: [^\n]*\n- loose: [^\n]*\n- readme: The readme is one line\n<\/others>/);
  assert.match(task, /<commits>\n[0-9a-f]+ feat: a second line\n<\/commits>/);
  assert.ok(!task.includes(sha.slice(0, 7)));
});

test("a fact that no file can show changed is read whole again when it is new, when it says something else, and every fourth week", async () => {
  const { repo, io, place, path, check } = await world({ loose: { fact: "Prices are in cents" }, other: { fact: "The host is in Paris" } });
  await check([]);
  const read = async (days) => [...((await dueCheck(place, io, later(days)))?.task ?? "").matchAll(/<entry name="([^"]+)">/g)].map(([, name]) => name);
  commit(repo, "docs: a word", { "README.md": "An app!\n" });
  assert.deepEqual(await read(8), []);
  file(path("loose"), entryText({ fact: "Prices are in euros" }));
  file(path("fresh"), entryText({ fact: "The queue holds 10" }));
  assert.deepEqual(await read(8), ["fresh", "loose"]);
  assert.deepEqual(await read(29), ["fresh", "loose", "other"]);
});

test("a fact follows its file to the name Git says it has now", async () => {
  const { repo, io, place, read } = await world({
    pane: tiedText(PANE.fact, ["src/pane.ts", "README.md"], 'prints: {"src/pane.ts":"0123456789"}\n'),
    folder: tiedText("One file in each", ["src/", "src/*.ts"]),
    gone: tiedText("It is no more", ["docs/notes.md"]),
  });
  git(repo, "mv", "src/pane.ts", "src/view.ts");
  git(repo, "commit", "-qm", "one");
  mkdirSync(join(repo, "app"));
  git(repo, "mv", "src/view.ts", "app/panel.ts");
  git(repo, "commit", "-qm", "two");
  rmSync(join(repo, "src"), { recursive: true });
  await retied(place, io);
  assert.match(read("pane"), /\nfiles: \["app\/panel\.ts","README\.md"\]\nprints: {"app\/panel\.ts":"0123456789"}\n/);
  assert.match(read("folder"), /\nfiles: \["app\/","app\/\*\.ts"\]\n/);
  assert.match(read("gone"), /\nfiles: \["docs\/notes\.md"\]\n/, "where it went nobody knows");
});

test("a fact about a name that two files had stays, and so does a line of a detail that looks like a field", async () => {
  const { repo, io, place, read } = await world({ odd: tiedText("The list is made by hand", ["src/list.ts"]), kept: `${tiedText("One file", ["src/one.ts"])}\nprints: keep this line\n` });
  const text = (word) => Array.from({ length: 20 }, (_, i) => `${word} ${i}`).join("\n");
  commit(repo, "a", { "src/list.ts": text("first"), "src/one.ts": text("one") });
  git(repo, "mv", "src/list.ts", "src/old.ts");
  git(repo, "mv", "src/one.ts", "src/two.ts");
  git(repo, "commit", "-qm", "b");
  commit(repo, "c", { "src/list.ts": text("second") });
  git(repo, "mv", "src/list.ts", "src/new.ts");
  git(repo, "commit", "-qm", "d");
  await retied(place, io);
  assert.match(read("odd"), /files: \["src\/list\.ts"\]/);
  assert.match(read("kept"), /files: \["src\/two\.ts"\][^]*\nprints: keep this line\n/);
});

test("a file that holds something else than the commit the reviewer read is not marked as looked at, nor is one that is not in it", async () => {
  const was = 'prints: {"src/pane.ts":"0123456789"}\n';
  const { home, repo, io, place, path, read, check } = await world({ pane: tiedText(PANE.fact, ["src/pane.ts"], was), readme: tiedText("The readme is one line", ["README.md"]), draft: tiedText("The draft is short", ["src/draft.ts"]), ports: tiedText("The port is 1", ["ports.local"]) });
  file(path("notes"), tiedText("The notes are long", [join(home, "notes.md").replace(/\\/g, "/")]));
  file(join(repo, "src/pane.ts"), "const ticker = every(900, turn)\n");
  file(join(repo, "src/draft.ts"), "");
  file(join(repo, "ports.local"), "");
  file(join(home, "notes.md"), "");
  file(join(repo, ".git/info/exclude"), "*.local\n");
  await check([]);
  assert.ok(read("pane").includes(was));
  assert.match(read("readme"), /\nprints: /);
  for (const name of ["draft", "ports", "notes"]) assert.doesNotMatch(read(name), /prints/, name);
  commit(repo, "feat: slower", {});
  const { task } = await dueCheck(place, io, later(8));
  assert.deepEqual([...task.matchAll(/<entry name="([^"]+)">/g)].map(([, name]) => name), ["draft", "notes", "pane", "ports"]);
});

test("an entry the person is writing meanwhile is not marked as looked at", async () => {
  const { io, place, path, read } = await world({ readme: tiedText("The readme is one line", ["README.md"]) });
  const { marker, started } = await dueCheck(place, io, NOW);
  await io.replace(marker, started);
  file(path("readme"), tiedText("The readme is two lines", ["README.md"]));
  await applied([], place, io, NOW);
  assert.doesNotMatch(read("readme"), /prints/);
});

test("a correction the check makes itself is no change that makes the next one due", async () => {
  const { io, place, check } = await world({ pane: PANE });
  await check([SPINNER]);
  assert.equal(await dueCheck(place, io, later(8)), undefined);
});

test("an empty memory is never due, and an entry with no day is", async () => {
  const empty = await world();
  assert.equal(await dueCheck(empty.place, empty.io, NOW), undefined);
  const byHand = await world({ pane: "The pane shows running agents only", view: PANE });
  const { task } = await dueCheck(byHand.place, byHand.io, NOW);
  for (const part of ['<entry name="pane">\nThe pane shows running agents only\n</entry>', entryText(PANE).trim()]) assert.ok(task.includes(part), part);
});

test("a try that came to nothing is followed by the next one a day later, then after two, four and seven", async () => {
  const { io, place, settle } = await world({ pane: PANE });
  let at = 0;
  for (const days of [1, 2, 4, 7, 7]) {
    const { marker, started } = await dueCheck(place, io, later(at));
    await io.replace(marker, started);
    await assert.rejects(settle("I could not finish.", later(at)), /list/);
    assert.equal(await dueCheck(place, io, later(at + days, -1)), undefined, `${days}`);
    at += days;
  }
  await settle([], later(at));
  assert.equal(await dueCheck(place, io, later(at + 6)), undefined);
});

test("a time that is still to come, as a clock that was ahead leaves it, holds nothing off", async () => {
  const { io, place, settle } = await world({ pane: PANE });
  await settle([], later(3650));
  file(join(place.folder, "other.md"), "Another");
  assert.ok(await dueCheck(place, io, NOW));
});

test("without git there is nothing to check against, so none is due", async () => {
  const { io, place } = await world({ pane: PANE }, { isGit: false });
  assert.equal(await dueCheck(place, io, NOW), undefined);
});

// A worktree on a branch of its own, `behind` commits back and `ahead` ones on.
const worktree = (behind, ahead) => (repo, home) => {
  const tree = join(home, "tree");
  git(repo, "worktree", "add", "-q", "-b", "side", tree, `HEAD~${behind}`);
  if (ahead) commit(tree, "ahead", { "src/pane.ts": "const ticker = none\nconst version = 4\n", "src/new.ts": "" });
  return tree;
};
const ON_SIDE = { ...SPINNER, quote: "const ticker = none" };
const GONE = { subject: "new", says: "src/new.ts", source: "src/new.ts", quote: null, now: "src/other.ts" };

test("what an older checkout says is not how things are now", async () => {
  const old = await world({ pane: PANE, first: { fact: "The app has README.md only" } });
  git(old.repo, "checkout", "-q", "--detach", "HEAD~1");
  assert.equal((await dueCheck(old.place, old.io, NOW)).tip, old.sha);
  const { corrected } = await old.settle([{ ...SPINNER, says: "`src/pane.ts`", source: "src/pane.ts", quote: null, now: "nothing" }, SPINNER]);
  assert.match(old.read("pane"), /`src\/pane\.ts`/);
  assert.equal(corrected.length, 1);
  const behind = await world({ pane: PANE }, { cwd: worktree(1, 0) });
  assert.equal((await dueCheck(behind.place, behind.io, NOW)).tip, behind.sha);
  assert.equal((await behind.settle([SPINNER])).corrected.length, 1);
});

test("on a branch that is not merged, only what is wrong there and on the default branch is wrong", async () => {
  for (const back of [0, 1]) {
    const { place, io, home, settle, sha } = await world({ pane: PANE, new: { fact: "The pane is in src/new.ts" } }, { cwd: worktree(back, 1) });
    const { tip } = await dueCheck(place, io, NOW);
    assert.equal(tip, git(join(home, "tree"), "rev-parse", "HEAD"));
    assert.deepEqual((await settle([SPINNER, ON_SIDE, GONE, { ...SPINNER, source: sha, quote: "+const version = 3" }].slice(0, back ? 4 : 3))).corrected, [], `${back}`);
  }
});

test("of a local branch and origin's the one further on counts, and what is checked out beside it where they went apart", async () => {
  const { repo, home, place, io, settle } = await world({ pane: PANE });
  const origin = join(home, "origin");
  git(home, "clone", "-q", "--bare", repo, origin);
  git(repo, "remote", "add", "origin", origin);
  const other = join(home, "other");
  git(home, "clone", "-q", origin, other);
  commit(other, "first", { "src/a.ts": "const first = 'from the other side'\n" });
  git(other, "push", "-q", "origin", "HEAD:main");
  git(repo, "fetch", "-q", "origin");
  assert.equal((await settle([{ ...SPINNER, source: "src/a.ts", quote: "const first = 'from the other side'" }])).corrected.length, 1);
  git(repo, "merge", "-q", "--ff-only", "origin/main");
  const ahead = commit(repo, "local", { "src/b.ts": "const only = 'here for now'\n" });
  assert.equal((await dueCheck(place, io, later(8))).tip, ahead);
  assert.equal((await settle([{ ...SPINNER, says: "per-call sizes", source: "src/b.ts", quote: "const only = 'here for now'" }])).corrected.length, 1);
  commit(other, "theirs", { "src/c.ts": "" });
  git(other, "push", "-q", "origin", "HEAD:main");
  git(repo, "fetch", "-q", "origin");
  assert.equal((await settle([{ ...SPINNER, says: "a cost column", source: "src/b.ts", quote: "const only = 'here for now'" }])).corrected.length, 0);
});

test("the default branch is found whatever it is called", async () => {
  // `setUp` returns the commit it should be. An older one is checked out, and `main` is gone unless a remote has it.
  const isFound = async (setUp) => {
    const { repo, sha, place, io } = await world({ pane: PANE });
    git(repo, "checkout", "-q", "--detach", "main");
    git(repo, "branch", "-D", "main");
    const add = (branch, at = sha) => git(repo, "branch", branch, at);
    const fetched = (name, branch, at = sha) => {
      if (!git(repo, "remote").split("\n").includes(name)) git(repo, "remote", "add", name, "x");
      git(repo, "update-ref", `refs/remotes/${name}/${branch}`, at);
    };
    const next = (from) => {
      git(repo, "checkout", "-q", "--detach", from);
      return commit(repo, "next", { "src/next.ts": `${minutes}` });
    };
    const tellsHead = (branch) => git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${branch}`);
    const want = setUp({ repo, sha, add, fetched, next, tellsHead }) ?? sha;
    git(repo, "checkout", "-q", "--detach", `${sha}~1`);
    return (await dueCheck(place, io, NOW))?.tip === want;
  };
  assert.equal(await isFound(({ add }) => void add("trunk")), true);
  assert.equal(await isFound(({ add }) => void add("prod")), false);
  assert.equal(await isFound(({ repo, add }) => void (add("prod"), git(repo, "config", "init.defaultBranch", "prod"))), true);
  assert.equal(await isFound(({ fetched, tellsHead }) => void (fetched("origin", "rel/next"), tellsHead("rel/next"))), true);
  assert.equal(await isFound(({ fetched }) => void fetched("upstream", "main")), true);
  const theirs = ({ sha, fetched, next }) => {
    fetched("origin", "main");
    fetched("bob", "main", next(sha));
  };
  assert.equal(await isFound(theirs), true, "someone else's fork");
  const leftBehind = ({ sha, add, next }) => {
    add("develop", next(`${sha}~1`));
    const now = next(sha);
    add("main", now);
    return now;
  };
  assert.equal(await isFound(leftBehind), true, "a branch left behind");
  const inFolder = ({ sha, add, next, fetched }) => {
    add("master");
    add("develop/login", next(sha));
    fetched("origin", "main/fix", next(sha));
  };
  assert.equal(await isFound(inFolder), true, "a branch in a folder of that name");
  const renamed = ({ sha, fetched, next, tellsHead }) => {
    fetched("origin", "master");
    tellsHead("master");
    const now = next(sha);
    fetched("origin", "main", now);
    return now;
  };
  assert.equal(await isFound(renamed), true, "a remote that names it as it was before");
});

test("work that goes on in another default branch is how things are", async () => {
  const { repo, place, io, settle } = await world({ pane: PANE });
  git(repo, "checkout", "-q", "-b", "develop");
  const ahead = commit(repo, "ahead", { "src/pane.ts": "const ticker = none\n" });
  git(repo, "checkout", "-q", "main");
  assert.equal((await dueCheck(place, io, NOW)).tip, ahead);
  assert.deepEqual((await settle([SPINNER])).corrected, []);
});

test("with no default branch known a branch speaks for itself, and an old commit only if no branch goes on from it", async () => {
  const one = await world({ pane: PANE, old: { fact: "Look at lib/old.mjs" } });
  git(one.repo, "branch", "-m", "stable");
  git(one.repo, "branch", "feature");
  git(one.repo, "checkout", "-q", "feature");
  const ahead = commit(one.repo, "feature", { "src/f.ts": "" });
  assert.equal((await dueCheck(one.place, one.io, NOW)).tip, ahead);
  git(one.repo, "checkout", "-q", "stable");
  assert.equal((await dueCheck(one.place, one.io, NOW)).tip, one.sha);
  git(one.repo, "checkout", "-q", "--detach", "stable");
  assert.equal(await dueCheck(one.place, one.io, NOW), undefined);
  git(one.repo, "branch", "-D", "feature");
  assert.equal((await dueCheck(one.place, one.io, NOW)).tip, one.sha);
  git(one.repo, "update-ref", "refs/remotes/origin/stable", ahead);
  assert.equal(await dueCheck(one.place, one.io, NOW), undefined);
  assert.deepEqual((await one.settle([SPINNER, { subject: "old", says: "lib/old.mjs", source: "lib/old.mjs", quote: null, now: "it" }])).corrected, []);
});

test("what another checkout stands on does not count", async () => {
  const { repo, place, io, sha, settle } = await world({ pane: PANE }, { cwd: (repo, home) => (git(repo, "worktree", "add", "-q", "--detach", join(home, "tree"), "HEAD"), join(home, "tree")) });
  git(repo, "checkout", "-q", "-b", "older", "HEAD~1");
  commit(repo, "aside", { "src/aside.ts": "" });
  assert.equal((await dueCheck(place, io, NOW)).tip, sha);
  assert.equal((await settle([SPINNER])).corrected.length, 1);
});

test("a bare repository beside its worktrees has no files of its own to be missing", async () => {
  const { home, place, io, settle, read } = await world(
    { pane: PANE },
    {
      cwd: (repo, home) => {
        const box = join(home, "box");
        git(home, "clone", "-q", "--bare", repo, join(box, ".bare"));
        file(join(box, ".git"), "gitdir: ./.bare\n");
        git(join(box, ".bare"), "worktree", "add", "-q", "-b", "side", join(box, "side"));
        commit(join(box, "side"), "ahead", { "src/d.ts": "" });
        return join(box, "side");
      },
    },
  );
  assert.ok(await dueCheck(place, io, NOW));
  const isMissing = { ...SPINNER, says: "`src/pane.ts`", quote: null, now: "nothing" };
  await settle([isMissing]);
  assert.match(read("pane"), /`src\/pane\.ts`/);
  // Gone on the branch, still there on the default one, which no checkout has on disk.
  rmSync(join(home, "box", "side", "src/pane.ts"));
  commit(join(home, "box", "side"), "moved", {});
  await settle([isMissing]);
  assert.match(read("pane"), /`src\/pane\.ts`/);
});

test("a correction changes the words it names and nothing else, says where it comes from, and keeps the old text", async () => {
  const { settle, read, kept, keptText } = await world({ pane: PANE, other: { fact: "Another" } });
  const before = read("pane");
  const { corrected, deleted, asks } = await settle([SPINNER, { ...SPINNER, says: "running agents only", now: 'running agents, each with a "mark"' }]);
  assert.deepEqual([corrected, deleted, asks], [[{ subject: "pane", fact: 'The pane shows running agents, each with a "mark"' }], [], []]);
  assert.equal(
    read("pane"),
    '---\nfact: "The pane shows running agents, each with a \\"mark\\""\nbasis: "measured on v2.1; src/pane.ts, checked 2026-12-28"\nconfirmed: 2026-12-01\n---\n\nLeft out: per-call sizes, a cost column.\nThe pane is drawn by `src/pane.ts`.\n',
  );
  assert.equal(kept().length, 1);
  assert.equal(keptText(), `<!-- corrected 2026-12-28 by the regular check -->\n${before.trim()}\n`);
});

test("the words of a correction come from a call that sees the entry and what shows it wrong, and can mend two places or none", async () => {
  const twice = { fact: "Left out of the pane: a spinner, a cost column", detail: 'The spinner was "busy". A cost column is too wide.' };
  const { settle, read, asked } = await world({ pane: twice, view: PANE });
  const found = [{ ...SPINNER, says: 'The spinner was "busy".', now: "The pane has a spinner." }, { ...SPINNER, subject: "view", now: "It is there." }];
  const write = (n) => (n === 1 ? [{ says: "a spinner, a cost column", now: "a cost column" }, { says: 'The spinner was "busy". ', now: "" }] : [{ says: ", a 500 ms spinner", now: null }]);
  const result = await settle(found, NOW, write);
  assert.deepEqual([result.corrected, asked.length], [[{ subject: "pane", fact: "Left out of the pane: a cost column" }], 1]);
  assert.match(read("pane"), /fact: "Left out of the pane: a cost column"\n[^]*\n\nA cost column is too wide\.\n$/);
  assert.equal(read("view"), entryText(PANE));
  for (const part of [twice.fact, twice.detail, found[0].says, "src/pane.ts", SPINNER.quote, found[0].now]) assert.ok(asked[0].includes(part), part);
  await assert.rejects(reviewed(`\`\`\`json\n${JSON.stringify(found.slice(1))}\n\`\`\``, ...(await world({ view: PANE }).then(({ place, io }) => [place, io])), async () => "no"), /writer/);
});

test("nothing is asked of a second call when no finding stands", async () => {
  const { settle, asked } = await world({ pane: PANE });
  await settle([{ ...SPINNER, quote: "not there" }]);
  await settle([{ ...SPINNER, source: "src/pane.ts", now: null }]);
  assert.deepEqual(asked, []);
});

test("words taken out leave the basis as it is, no empty bullet and no space at a line's end", async () => {
  const { settle, read } = await world({ open: { fact: "Two things are open", detail: "- a spinner in the pane\n- a cost column, with a spinner\n- a gauge" } });
  await settle([{ ...SPINNER, subject: "open", says: "a spinner in the pane" }, { ...SPINNER, subject: "open", says: "with a spinner" }]);
  assert.equal(read("open"), entryText({ fact: "Two things are open", detail: "- a cost column,\n- a gauge" }));
});

test("a finding counts only when what it quotes is there", async () => {
  const { repo, sha, home, settle, read, path } = await world({ pane: PANE, spinner: { fact: "The pane has a spinner since the user asked for one" }, notes: { fact: "Notes are in docs/notes.md", detail: "x and x" }, names: { fact: "Kept: pane, ticker and gauge" }, never: { fact: "Thursday, with npm, by ~/.config/app/keys.json, /opt/tool/run.sh and proto/x.ts" } });
  commit(repo, "docs", { "src/ticker/README.md": "" });
  git(repo, "checkout", "-q", "-b", "side");
  const side = commit(repo, "feat: only here", { "src/side.ts": "", "proto/x.ts": "" });
  git(repo, "checkout", "-q", "main");
  file(join(home, "outside.txt"), "const ticker = every(500, turn)");
  const before = read("pane");
  const missing = { subject: "notes", says: "docs/notes.md", source: "docs/notes.md", quote: null, now: "the wiki" };
  const unbacked = [
    { ...SPINNER, quote: "const ticker = every(1000, turn)" },
    { ...SPINNER, quote: "" },
    { ...SPINNER, quote: "-" },
    { ...SPINNER, quote: "}" },
    { ...SPINNER, source: "./", quote: "README.md" },
    { ...SPINNER, quote: "ticker" },
    { ...SPINNER, quote: null },
    { ...SPINNER, source: "src/none.ts" },
    { ...SPINNER, source: join(home, "outside.txt") },
    { ...SPINNER, source: "../../outside.txt" },
    { ...SPINNER, source: side, quote: "feat: only here" },
    { ...SPINNER, source: "pane", quote: "Left out: per-call sizes" },
    { ...SPINNER, source: path("pane"), quote: "Left out: per-call sizes" },
    { ...SPINNER, says: ", a 600 ms spinner" },
    { ...SPINNER, subject: "none" },
    { ...SPINNER, now: undefined },
    { ...SPINNER, says: "" },
    { ...missing, subject: "notes", says: "x", source: "src/pane.ts", quote: "const version = 3" },
    { ...missing, source: "docs/other.md" },
    { ...missing, source: "lib/old.mjs" },
    { ...SPINNER, subject: "names", says: "ticker", source: "docs/ticker.md", quote: null },
    { ...SPINNER, subject: "names", says: "pane", source: "docs/pane.md", quote: null },
    // Git never had these: a word, a program, a file elsewhere, one on another branch.
    ...["Thursday", "npm", "~/.config/app/keys.json", "/opt/tool/run.sh", "proto/x.ts"].map((says) => ({ subject: "never", says, source: says, quote: null, now: "nothing" })),
    "words",
  ];
  const { corrected, asks } = await settle(unbacked);
  assert.deepEqual([corrected, asks], [[], []]);
  assert.equal(read("pane"), before);
  const backed = [
    { ...SPINNER, source: "src/pane.ts:1", quote: "const  ticker = every(500,\n turn)" },
    { ...SPINNER, source: join(repo, "src/pane.ts") },
    { ...SPINNER, quote: "src/pane.ts:1:const ticker = every(500, turn)" },
    { ...SPINNER, source: sha, quote: `${sha.slice(0, 7)} feat(pane): turn a mark while an agent runs` },
    { ...SPINNER, source: sha.slice(0, 8), quote: "feat(pane): turn a mark while an agent runs" },
    { ...SPINNER, source: `commit ${sha}`, quote: "+const ticker = every(500, turn)" },
    { ...SPINNER, source: "spinner", quote: "The pane has a spinner" },
    { ...SPINNER, source: "spinner.md", quote: "The pane has a spinner" },
    missing,
    { ...SPINNER, subject: "names", says: "Kept: pane, ticker and gauge", source: "src/gauge.ts", quote: null, now: "Kept: pane and ticker" },
  ];
  for (const one of backed) {
    file(path("pane"), before);
    const { corrected } = await settle([one]);
    assert.deepEqual(corrected.map(({ subject }) => subject), [one.subject], JSON.stringify(one));
  }
});

test("a file is gone only where nothing of its name is left, in any folder, on the disk or in a submodule", async () => {
  const fact = "Look at form.mjs, src/x.ts, local.json, notes/설계.md, sub/y.ts, secret/key.txt, draft.md, attic, app/[id].ts, [slug].ts, old.mjs and lib.mjs";
  const { repo, settle } = await world({ names: { fact } }, { cwd: worktree(0, 0) });
  commit(repo, "files", { "secret/key.txt": "", "sub/y.ts": "", "form.mjs": "", "src/x.ts": "", "local.json": "", "notes/설계.md": "", "lib.mjs": "", "draft.md": "", "attic/a.md": "", "attic/form.mjs": "", "app/[id].ts": "", "app/[slug].ts": "" });
  for (const path of ["secret", "sub", "form.mjs", "src/x.ts", "local.json", "notes", "lib.mjs", "draft.md", "attic", "app"]) rmSync(join(repo, path), { recursive: true });
  commit(repo, "moved", { "plugin/lib/form.mjs": "", "packages/web/src/x.ts": "", ".gitignore": "local.json\nsecret/\n", "docs/설계.md": "", "lib/a.mjs": "" });
  git(repo, "update-index", "--add", "--cacheinfo", `160000,${git(repo, "rev-parse", "HEAD")},sub`);
  git(repo, "commit", "-qm", "submodule");
  file(join(repo, "local.json"), "{}");
  file(join(repo, "draft.md"), "not added yet");
  // A program the repository's configuration names, which git starts to look at its index.
  writeFileSync(join(repo, "..", "watch.sh"), "#!/bin/sh\necho ran > ../ran.txt\n", { mode: 0o755 });
  git(repo, "config", "core.fsmonitor", join(repo, "..", "watch.sh").replaceAll("\\", "/"));
  const gone = (says, source = says) => ({ subject: "names", says, source, quote: null, now: "it" });
  const { corrected } = await settle([...["form.mjs", "src/x.ts", "local.json", "sub/y.ts", "secret/key.txt", "draft.md", "lib.mjs"].map((path) => gone(path)), gone("form.mjs", "attic/form.mjs")]);
  assert.deepEqual(corrected, []);
  const claims = async (...path) => (await settle([gone(...path)])).corrected.length;
  assert.equal(await claims("old.mjs"), 1);
  assert.equal(await claims("attic", "attic/"), 1);
  // Git had it at this very path, so one of its name in another folder is another file.
  assert.equal(await claims("notes/설계.md"), 1);
  assert.equal(await claims("app/[id].ts"), 1);
  assert.equal(await claims("[slug].ts"), 1);
  assert.equal(existsSync(join(repo, "..", "ran.txt")), false);
});

test("an entry goes whole or not at all", async () => {
  const taken = (subject, ...all) => all.map((says) => ({ ...SPINNER, subject, says }));
  const one = { fact: "Port is 1", detail: "Set in ci.yml." };
  const { settle, has, read, kept } = await world({ gone: one, half: one, open: one, asked: one, two_files: { fact: "Backups run at night" }, "two-files": { fact: "Port is 1" }, target: { fact: "No spinner" }, link: { fact: "Left out: a spinner", detail: "See the pane." }, late: { fact: "The port is set", detail: "See the view." } });
  const { corrected, deleted, asks } = await settle([
    ...taken("gone", "Port is 1", "Set in ci.yml."),
    ...taken("half", "Port is 1"),
    ...taken("open", "Port is 1"),
    { ...SPINNER, subject: "open", says: "Set in ci.yml.", now: null },
    { ...SPINNER, subject: "asked", says: "ci.yml", now: null },
    ...taken("asked", "Port is 1", "Set in ci.yml."),
    ...taken("two-files", "Port is 1"),
    { ...SPINNER, subject: "late", says: "the view", now: "[[gone]]" },
    { ...SPINNER, subject: "link", says: "the pane", now: "[[target]]" },
    ...taken("target", "No spinner"),
  ]);
  assert.deepEqual([corrected.map(({ subject }) => subject), deleted], [["link"], ["gone"]]);
  assert.deepEqual([...new Set(asks.map(({ subject }) => subject))], ["half", "open", "asked", "two-files", "late", "target"]);
  assert.deepEqual(["gone", "half", "open", "asked", "two_files", "two-files", "target"].map(has), [false, true, true, true, true, true, true]);
  assert.equal(read("half"), entryText(one));
  assert.equal(kept().length, 2);
});

test("an entry of which nothing holds is deleted, unless another links to it", async () => {
  const { settle, has, kept, keptText, read } = await world({
    pane: PANE,
    linked: { fact: "The pane has no spinner" },
    from: { fact: "See [[linked]]" },
  });
  const whole = (subject, says) => ({ ...SPINNER, subject, says });
  const { corrected, deleted, asks } = await settle([whole("pane", PANE.fact), whole("pane", PANE.detail), whole("linked", "The pane has no spinner")]);
  assert.deepEqual([corrected, deleted, asks.map(({ subject }) => subject)], [[], ["pane"], ["linked"]]);
  assert.deepEqual([has("pane"), has("linked")], [false, true]);
  assert.equal(kept().length, 1);
  assert.match(keptText(), /^<!-- deleted 2026-12-28 by the regular check -->\n---\nfact: "The pane shows running agents only"/);
  assert.equal(read("linked"), entryText({ fact: "The pane has no spinner" }));
});

test("the fact line of what the person said is theirs to change; a sentence beside it is not", async () => {
  const theirs = { ...PANE, basis: 'user, 2026-12-01: "도는 표시는 빼"' };
  const { settle, read, io, place, path } = await world({ pane: theirs });
  const about = { ...SPINNER, says: PANE.fact, now: "The pane shows a spinner" };
  const forms = ['"도는 표시는 빼" (2026-12-01)', '"keep it out", 2026-12-01', 'user on 2026-12-01: "out"', "the user in chat, 2026-12-01", "사용자님이 빼라고 함", 'Asked, they said "out"', "the person's own words, 2026-12-01", "user decided each, 2026-12-08", "Jueyi: ship it", "Jueyi decided on v2.1", "decision of the owner, v2.1", "we agreed on this in docs/plan.md", "my choice after the test", '"keep it out" (docs/plan.md)', "결정 2026-12-01: v2.1", "Jueyi prefers it so, see docs/plan.md", "2026-12-01 지시, 버전 0.15부터", ""];
  const many = await world(Object.fromEntries(forms.map((basis, i) => [`e${i}`, { ...PANE, basis }])));
  assert.deepEqual((await many.settle(forms.map((_, i) => ({ ...about, subject: `e${i}` })))).corrected, []);
  for (const [i, basis] of forms.entries()) assert.equal(many.read(`e${i}`), entryText({ ...PANE, basis }));
  // What the list of words misses, the call that writes the corrections can still tell.
  const abroad = { ...PANE, basis: "auf Wunsch von Jueyi, v2.1" };
  for (const person of [true, false]) {
    const one = await world({ pane: abroad });
    const { corrected, asks } = await one.settle([about], NOW, () => [{ says: about.says, now: about.now, person }]);
    assert.deepEqual([corrected.length, asks.length], person ? [0, 1] : [1, 0]);
  }
  const folded = await world({ pane: "---\nfact: The pane is quiet\nbasis: >-\n  the user said\n  so\n---\nIt has no spinner.\n", bom: `\uFEFF${entryText(theirs)}` });
  const { asks: open } = await folded.settle([{ ...SPINNER, says: "is quiet", now: "is loud" }, { ...SPINNER, says: "no spinner", now: "a spinner" }, { ...about, subject: "bom" }]);
  assert.equal(open.length, 2);
  assert.equal(folded.read("pane"), "---\nfact: The pane is quiet\nbasis: >-\n  the user said\n  so\n---\nIt has a spinner.\n");
  const { corrected, asks } = await settle([about, SPINNER]);
  assert.deepEqual(corrected, [{ subject: "pane" }]);
  assert.deepEqual(asks.map(({ says, now }) => [says, now]), [[PANE.fact, "The pane shows a spinner"]]);
  assert.equal(read("pane"), entryText({ ...theirs, detail: PANE.detail.replace(", a 500 ms spinner", "") }));
  const note = await asksNote(place, io);
  assert.match(note, /`pane`/);
  assert.ok(note.includes(PANE.fact) && note.includes("src/pane.ts") && note.includes("The pane shows a spinner"));
  // Whatever the person answers, the entry is saved anew, and that ends the question.
  await change({ subject: "pane", topic: "ui", fact: PANE.fact, basis: 'user, 2026-12-28: "그대로 둬"', replaces: ["pane"] }, place, new Map([["pane", readFileSync(path("pane"), "utf8").trim()]]), io, NOW);
  assert.equal(await asksNote(place, io), "");
});

test("of two entries that contradict each other with nothing to settle it, neither changes and a session is told", async () => {
  const { settle, read, io, place } = await world({ day: { fact: "Releases go out on Thursday" }, week: { fact: "Friday is release day" } });
  const { corrected, asks } = await settle([{ subject: "day", says: "Thursday", source: "week", quote: "Friday is release day", now: null }]);
  assert.deepEqual([corrected, asks.length], [[], 1]);
  assert.equal(read("day"), entryText({ fact: "Releases go out on Thursday" }));
  assert.match(await asksNote(place, io), /Thursday[^]*`week`|Thursday[^]*week[^]*Friday/);
});

test("a correction the memory's own rules refuse is not made but told", async () => {
  const { settle, read } = await world({ pane: { ...PANE, detail: `${PANE.detail}\n${"x".repeat(1380)}` } });
  const before = read("pane");
  const refused = [
    { says: PANE.fact, now: "y".repeat(151) },
    { says: PANE.fact, now: "two\nlines" },
    { now: "z".repeat(200) },
    { now: ", see [[none]]" },
    { now: ", see `src/none.ts`" },
    { now: ", which was reversed" },
  ];
  for (const one of refused) {
    const { corrected, asks } = await settle([{ ...SPINNER, ...one }]);
    assert.deepEqual([corrected, asks.length], [[], 1], one.now.slice(0, 20));
  }
  assert.equal(read("pane"), before);
});

test("an entry already past the length the tool takes can still be corrected if that does not lengthen it", async () => {
  const { settle, read } = await world({ pane: { ...PANE, detail: `${PANE.detail}\n${"x".repeat(2000)}` } });
  assert.equal((await settle([{ ...SPINNER, now: ", a mark" }])).corrected.length, 1);
  assert.match(read("pane"), /sizes, a mark, a cost/);
});

test("an entry the person is saving at that moment is left to them, and the rest is still corrected", async () => {
  const { check, read, io, path, place } = await world({ pane: PANE, view: PANE });
  const put = io.put;
  io.put = async (at, was, text) => {
    if (at === path("pane")) file(at, "by hand");
    return put(at, was, text);
  };
  const { corrected, failed } = await check([SPINNER, { ...SPINNER, subject: "view" }]);
  assert.deepEqual([corrected, failed.map(({ subject }) => subject)], [[{ subject: "view" }], ["pane"]]);
  assert.ok(await dueCheck(place, io, later(8)), "what was not written is looked at again");
  assert.equal(read("pane"), "by hand");
});

test("an entry stays while the one whose link to it was to go could not be written", async () => {
  const { check, has, io, path } = await world({ from: { fact: "The pane is quiet", detail: "See [[pane]]." }, pane: { fact: "No spinner" } });
  const put = io.put;
  io.put = async (at, was, text) => {
    if (at === path("from")) file(at, `${was}By hand.\n`);
    return put(at, was, text);
  };
  const { deleted, failed } = await check([{ ...SPINNER, subject: "from", says: "See [[pane]]." }, { ...SPINNER, says: "No spinner" }]);
  assert.deepEqual([deleted, failed.map(({ subject }) => subject), has("pane")], [[], ["from", "pane"], true]);
});

test("an entry stays while the one that links to it and was to go with it could not be deleted", async () => {
  const { check, has, io, path } = await world({ from: { fact: "See [[pane]]" }, pane: { fact: "No spinner" } });
  const remove = io.remove;
  io.remove = async (at) => (at === path("from") ? undefined : remove(at));
  const { deleted, failed } = await check([{ ...SPINNER, subject: "from", says: "See [[pane]]" }, { ...SPINNER, says: "No spinner" }]);
  assert.deepEqual([deleted, failed.map(({ subject }) => subject), has("pane")], [[], ["from", "pane"], true]);
});

test("an entry another session saves before its files are marked is no failure, and one that cannot be written is", async () => {
  const run = async (meanwhile) => {
    const { io, place, path } = await world({ readme: tiedText("The readme is one line", ["README.md"]) });
    const { marker, started } = await dueCheck(place, io, NOW);
    await io.replace(marker, started);
    meanwhile(io, path("readme"));
    const { failed } = await applied([], place, io, NOW);
    return [failed.map(({ subject }) => subject), (await dueCheck(place, io, later(8))) !== undefined];
  };
  const put = (io, at, before) => {
    const own = io.put;
    io.put = async (...args) => (before(at), own(...args));
  };
  assert.deepEqual(await run((io, at) => put(io, at, () => file(at, tiedText("The readme is two lines", ["README.md"])))), [[], true]);
  assert.deepEqual(await run((io, at) => put(io, at, () => { throw new Error("denied"); })), [["readme"], true]);
});

test("an entry written by hand is corrected in the form it has", async () => {
  const { settle, read } = await world({ pane: "---\nfact: The pane has no spinner: too busy\nbasis: measured\nowner: me\n---\nLeft out: a 500 ms spinner.\n", plain: "Left out: sizes, a 500 ms spinner.\n" });
  await settle([{ ...SPINNER, says: "has no spinner: too busy", now: "is quiet" }, { ...SPINNER, subject: "plain" }]);
  assert.equal(read("pane"), '---\nfact: "The pane is quiet"\nbasis: "measured; src/pane.ts, checked 2026-12-28"\nowner: me\n---\nLeft out: a 500 ms spinner.\n');
  assert.equal(read("plain"), "Left out: sizes.\n");
  const said = await world({ pane: "---\nfact: The pane has no spinner\nbasis: the user, 2026-12-01: 'no spinner'\n---\nIt is quiet.\n" });
  const { asks } = await said.settle([{ ...SPINNER, says: "has no spinner", now: "has a spinner" }, { ...SPINNER, says: "quiet", now: "loud" }]);
  assert.deepEqual([asks.length, said.read("pane")], [1, "---\nfact: The pane has no spinner\nbasis: \"the user, 2026-12-01: 'no spinner'; src/pane.ts, checked 2026-12-28\"\n---\nIt is loud.\n"]);
});

test("the marker is no entry, and the index does not show it", async () => {
  const { settle, io, place } = await world({ pane: PANE });
  await settle([]);
  assert.match(await indexNote(await factsIn(place, io), place, io), /holds this:\n- pane: /);
  assert.equal(await asksNote(place, io), "");
});

test("what changed is told to the conversation and to the person, and a check that changed nothing says nothing", async () => {
  const { settle, place } = await world({ pane: PANE, view: PANE, gone: { fact: "No spinner" } });
  const result = await settle([SPINNER, { ...SPINNER, subject: "view", says: "running agents only", now: "agents and a spinner" }, { ...SPINNER, subject: "gone", says: "No spinner" }]);
  const news = newsNote(result);
  assert.match(news, /`view`[^\n]*The pane shows agents and a spinner/);
  assert.match(news, /`pane`/);
  assert.match(news, /`gone`/);
  for (const language of ["English", "Korean", undefined]) {
    const told = toldPerson(result, place, language);
    for (const word of ["pane", "view", "gone", place.replaced]) assert.ok(told.includes(word), `${language}: ${word}`);
  }
  assert.match(toldPerson(result, place, "Korean"), /[가-힣]/);
  const none = await settle([]);
  assert.deepEqual([newsNote(none), toldPerson(none, place)], ["", ""]);
  // What is left open is for a session to settle, so the person hears nothing of it.
  const open = await settle([{ ...SPINNER, subject: "view", says: "agents and a spinner", now: null }]);
  assert.deepEqual([open.asks.length, toldPerson(open, place)], [1, ""]);
  assert.match(newsNote(open), /do not ask the person/);
});

test("the memory is read again when the report comes, so an entry gone meanwhile stays gone", async () => {
  const { path, place, io, has } = await world({ pane: PANE });
  const report = `\`\`\`json\n${JSON.stringify([SPINNER])}\n\`\`\``;
  const fixes = await reviewed(report, place, io, async () => JSON.stringify([{ n: 1, says: SPINNER.says, now: "" }]));
  assert.equal(fixes.length, 1);
  rmSync(path("pane"));
  assert.deepEqual((await applied(fixes, place, io, NOW)).corrected, []);
  assert.equal(has("pane"), false);
});

test("a question stays open over the next checks until its entry is saved anew", async () => {
  const { repo, settle, io, place, path } = await world({ pane: PANE, view: PANE });
  await settle([{ ...SPINNER, now: null }]);
  commit(repo, "next", { "src/b.ts": "" });
  await settle([{ ...SPINNER, subject: "view", now: null }], later(8));
  await settle([{ ...SPINNER, now: null }], later(16));
  const note = await asksNote(place, io);
  assert.deepEqual([note.split("- `pane`").length, note.split("- `view`").length], [2, 2]);
  file(path("pane"), entryText({ ...PANE, confirmed: "2026-12-28" }));
  assert.doesNotMatch(await asksNote(place, io), /- `pane`/);
  await settle([], later(24));
  assert.doesNotMatch(await asksNote(place, io), /- `pane`/);
});

test("a correction elsewhere in its entry leaves a question open, one of its own words ends it", async () => {
  const { settle, io, place } = await world({ pane: PANE });
  await settle([{ ...SPINNER, now: null }]);
  await settle([{ ...SPINNER, says: "per-call sizes", now: "no sizes" }], later(8));
  assert.match(await asksNote(place, io), /- `pane` says ", a 500 ms spinner"/);
  // Others before and after it are more questions, the same doubt in other words is the same one.
  await settle([{ ...SPINNER, says: "Left out", now: null }, { ...SPINNER, says: "drawn by", now: null }], later(10));
  assert.equal((await asksNote(place, io)).split("- `pane` says").length, 4);
  await settle([{ ...SPINNER, says: "a 500 ms spinner, a cost column", now: null }], later(12));
  const note = await asksNote(place, io);
  assert.deepEqual([note.split("- `pane` says").length, /a 500 ms spinner, a cost/.test(note)], [4, true]);
  await settle([{ ...SPINNER, says: "a 500 ms spinner", now: "a gauge" }, { ...SPINNER, says: "drawn by", now: "made in" }, { ...SPINNER, says: "Left out", now: "Not in it" }], later(16));
  assert.equal(await asksNote(place, io), "");
});

test("a quotation is not reworded, code in quotes is", async () => {
  const quoted = {
    double: 'User, 2026-12-01: "the port is 5432, always".',
    second: 'The "port", as the user has it: "it is 5432, always".',
    corner: "설명: 「그건 5432 고정」.",
    curly: "User: “the port is 5432”.",
    single: "It's so. User: 'the port is 5432, always'.",
    line: "User:\n> the port is 5432",
    inch: 'It is 5" wide. User: "the port is 5432".',
    curlysingle: "User: ‘it’s 5432, always’.",
    title: "책 《포트는 5432》.",
    middle: 'User: "keep it.\nThe port is 5432.\nAlways".',
    escaped: 'User: "the \\"port\\" is 5432, always".',
    inner: "User: 'it's 5432 now'.",
  };
  const others = { code: 'The file has `"name": "port 5432 now"`.', word: 'Not "5432" but a name.', bare: "It's 5432 for the users' sake, isn't it.", below: '> a quote\nThe port is 5432.', beside: 'Of "one or two" it is 5432, "not another".', apart: 'It is 5" wide.\n\nThe port is 5432.\n\nIt is 5" wide.', before: 'It is 5" wide.\n\nThe port is 5432.', after: 'The port is 5432.\n\nIt is 5" wide.' };
  const all = { ...quoted, ...others };
  const entries = Object.fromEntries(Object.entries(all).map(([name, detail]) => [name, { fact: "The port is fixed", detail }]));
  const { settle, read } = await world({ ...entries, fact: { fact: 'The label is "port 5432, always"', detail: "x" } });
  const one = (subject, says = "5432") => ({ ...SPINNER, subject, says, now: says.replace("5432", "5433") });
  const { asks } = await settle([...Object.keys(all).map((name) => one(name)), one("fact")]);
  assert.deepEqual(asks.map(({ subject }) => subject), [...Object.keys(quoted), "fact"]);
  for (const name of Object.keys(others)) assert.match(read(name), /5433/, name);
  assert.equal((await settle([{ ...SPINNER, subject: "line", says: "User:\n> the port is 5432" }])).asks.length, 1);
});

test("a fact of which only its full stop would be left goes whole or not at all", async () => {
  const { settle, has, read } = await world({ port: { fact: "The port is 5433." }, more: { fact: "The port is 5433.", detail: "Set in ci.yml." } });
  const { corrected, deleted, asks } = await settle([{ ...SPINNER, subject: "port", says: "The port is 5433" }, { ...SPINNER, subject: "more", says: "The port is 5433" }]);
  assert.deepEqual([corrected, deleted, asks.length, has("port")], [[], ["port"], 1, false]);
  assert.match(read("more"), /5433\./);
});

test("work on the disk that is not committed yet can show an entry right", async () => {
  const { repo, settle, read } = await world({ pane: { fact: "The version is 3", detail: "Ticks at 500." }, view: PANE });
  file(join(repo, "src/pane.ts"), "const ticker = every(500, turn)\r\n\r\nconst version = 4\r\n}\r\n");
  const one = { ...SPINNER, subject: "pane", says: "version is 3", quote: "const version = 3", now: "version is three" };
  assert.deepEqual((await settle([one, { ...SPINNER, subject: "view" }])).corrected, [{ subject: "view" }]);
  file(join(repo, "src/pane.ts"), "const ticker = every(500, turn)\r\n\r\nconst version = 3\r\n}\r\n");
  assert.equal((await settle([one])).corrected.length, 1);
  assert.match(read("pane"), /version is three/);
  // A checkout can leave files out, stand on an older commit, or hold a file that commit does not know.
  rmSync(join(repo, "src/pane.ts"));
  assert.equal((await settle([{ ...one, subject: "view", says: "a cost column", now: "a gauge" }])).corrected.length, 1);
  git(repo, "checkout", "-q", "--", "src/pane.ts");
  commit(repo, "faster", { "src/pane.ts": "const ticker = every(100, turn)\n" });
  const faster = (says, now) => settle([{ ...one, subject: "Pane.md", says, quote: "const ticker = every(100, turn)", now }]);
  git(repo, "checkout", "-q", "--detach", "main~1");
  assert.deepEqual((await faster("Ticks at 500.", "Ticks at 100.")).corrected, [{ subject: "pane" }]);
  git(repo, "checkout", "-q", "--detach", "main~2");
  file(join(repo, "src/pane.ts"), "not added yet");
  assert.equal((await faster("Ticks at 100.", "It ticks.")).corrected.length, 1);
});

test("filing an entry under a topic, as a rule, leaves a question open", async () => {
  const { settle, io, place, path } = await world({ pane: PANE });
  await settle([{ ...SPINNER, now: null }]);
  await keepArranged({ topics: new Map([["pane", "ui"]]), always: ["pane"], everywhere: new Set() }, place, io);
  assert.match(readFileSync(path("pane"), "utf8"), /^---\ntopic: ui\nalways: true\n/);
  assert.match(await asksNote(place, io), /- `pane` says/);
});

test("a link that follows its entry to a new name leaves a question open", async () => {
  const { settle, io, place, path } = await world({ pane: { ...PANE, detail: `${PANE.detail} See [[view]].` }, view: { fact: "The view is wide" } });
  await settle([{ ...SPINNER, now: null }]);
  await change({ subject: "sight", topic: "ui", fact: "The view is wide", basis: "measured on v2.1", replaces: ["view"] }, place, new Map([["view", readFileSync(path("view"), "utf8").trim()]]), io, NOW);
  assert.match(readFileSync(path("pane"), "utf8"), /\[\[sight\]\]/);
  assert.match(await asksNote(place, io), /- `pane` says/);
});

test("what was corrected is told although the check cannot be noted as done", async () => {
  const { settle, io, place } = await world({ pane: PANE });
  const { replace } = io;
  io.replace = async (at, text) => (at.endsWith(".check.json") ? Promise.reject(new Error("full")) : replace(at, text));
  const { corrected, failed } = await settle([SPINNER]);
  assert.deepEqual([corrected.length, failed.length], [1, 1]);
  assert.ok(await dueCheck(place, io, NOW));
});

test("a report may hold a fence in one of its values, and words over several lines of a file from Windows", async () => {
  const { settle, read } = await world({ pane: entryText({ ...PANE, detail: "One:\na spinner\nis out." }).replace(/\n/g, "\r\n") });
  const { corrected } = await settle([{ ...SPINNER, says: "a spinner\nis out", now: "```json\nis in" }]);
  assert.equal(corrected.length, 1);
  assert.ok(read("pane").endsWith("One:\r\n```json\r\nis in.\r\n"));
});

test("what changed while the reviewer worked is looked at by the next check", async () => {
  const run = async (meanwhile) => {
    const { repo, io, place, settle, path } = await world({ pane: PANE });
    const { marker, started } = await dueCheck(place, io, NOW);
    await io.replace(marker, started);
    meanwhile?.({ repo, path });
    await settle([SPINNER], later(0, 1));
    return (await dueCheck(place, io, later(8))) !== undefined;
  };
  assert.equal(await run(), false);
  assert.equal(await run(({ repo }) => commit(repo, "meanwhile", { "src/b.ts": "" })), true);
  assert.equal(await run(({ path }) => file(path("new"), entryText({ fact: "New" }))), true);
});

test("the memory's lock is held for a part of the files at a time, which are written side by side", async () => {
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`readme-${i}`, tiedText(`The readme has line ${i}`, ["README.md"])]));
  const { io, place, read } = await world({ pane: PANE, view: PANE, ...many });
  const { marker, started } = await dueCheck(place, io, NOW);
  await io.replace(marker, started);
  const locks = [];
  let [isHeld, now, most] = [false, 0, 0];
  const locked = async (work) => {
    assert.equal(isHeld, false);
    isHeld = true;
    locks.push(0);
    return work().finally(() => (isHeld = false));
  };
  const { put, replace } = io;
  io.put = async (...args) => {
    assert.ok(isHeld);
    locks[locks.length - 1]++;
    most = Math.max(most, ++now);
    await new Promise((go) => setTimeout(go, 5));
    return put(...args).finally(() => now--);
  };
  io.replace = async (...args) => (assert.ok(isHeld), replace(...args));
  const fixes = [SPINNER, { ...SPINNER, subject: "view" }];
  const { corrected, failed } = await applied(fixes, place, io, NOW, locked);
  assert.deepEqual([corrected.map(({ subject }) => subject), failed], [["pane", "view"], []]);
  assert.deepEqual(locks, [2, 50, 10, 0]);
  assert.ok(most > 1 && most <= 20, `${most} at once`);
  assert.match(read("readme-59"), /\nprints: /);
});

test("an entry another session saves between two parts is looked at by the next check, and its question has ended", async () => {
  const run = async (meanwhile) => {
    const { io, place, path } = await world({ pane: PANE, view: PANE });
    const { marker, started } = await dueCheck(place, io, NOW);
    await io.replace(marker, started);
    let count = 0;
    const locked = async (work) => {
      if (count++ === 1) meanwhile(path);
      return work();
    };
    const { failed } = await applied([{ ...SPINNER, now: null }], place, io, NOW, locked);
    assert.deepEqual(failed, []);
    return [(await dueCheck(place, io, later(8))) !== undefined, (await asksNote(place, io)).includes("- `pane`")];
  };
  assert.deepEqual(await run(() => {}), [false, true]);
  assert.deepEqual(await run((path) => file(path("pane"), entryText({ ...PANE, basis: "seen again" }))), [true, false]);
  assert.deepEqual(await run((path) => file(path("new"), entryText({ fact: "New" }))), [true, true]);
});

test("a correction leaves the text around it alone", async () => {
  const detail = "Run it:  \n\n```diff\n-\n+\n* \n```\n\n\n\n1. one\n2. a spinner\n3. two spaces  here\n\nThe path is C:\\x and a spinner too.";
  const { settle, read } = await world({ pane: { ...PANE, detail } });
  await settle([{ ...SPINNER, says: "a spinner too", now: "no more" }, { ...SPINNER, says: "2. a spinner" }, { ...SPINNER, says: "is C:\\\\x and", now: "is C:\\y and" }]);
  const after = detail.replace("a spinner too", "no more").replace("2. a spinner\n", "").replace("C:\\x", "C:\\y");
  assert.equal(read("pane"), entryText({ ...PANE, basis: "measured on v2.1; src/pane.ts, checked 2026-12-28", detail: after }));
  const crlf = await world({ pane: entryText({ ...PANE, detail: "- a\n- a spinner\n- b" }).replace(/\n/g, "\r\n") });
  await crlf.settle([{ ...SPINNER, says: "a spinner" }, { ...SPINNER, says: "running agents only", now: "all" }]);
  assert.equal(crlf.read("pane"), entryText({ fact: "The pane shows all", basis: "measured on v2.1; src/pane.ts, checked 2026-12-28", detail: "- a\n- b" }).replace(/\n/g, "\r\n"));
});

test("the person sets how many days lie between two checks, or none, and one they ask for waits for nothing", async () => {
  const { place, io, settle } = await world({ pane: { fact: "The pane polls", basis: "read" } });
  await settle([]);
  const isDue = async (now, when) => (await dueCheck(place, io, now, when)) !== undefined;
  writeFileSync(join(place.folder, "new.md"), '---\nfact: "New"\nbasis: "read"\n---\n');
  assert.deepEqual([await isDue(later(2), { days: 3 }), await isDue(later(4), { days: 3 }), await isDue(later(8), { days: 14 }), await isDue(later(15), { days: 14 })], [false, true, false, true]);
  assert.equal(await isDue(later(99), { days: 0 }), false);
  assert.equal(await isDue(later(0), { days: 0, isAsked: true }), true);
  assert.deepEqual(await checkTimes(place, io, 14), { done: NOW.getTime(), next: later(14).getTime() });
  assert.equal((await checkTimes(place, io, 0)).next, undefined);
});

test("a check asked for where nothing changed since the last one has nothing to compare", async () => {
  const { place, io, settle } = await world({ pane: '---\nfact: "The pane polls"\nbasis: "read"\nfiles: ["src/pane.ts"]\n---\n' });
  const { marker, started } = await dueCheck(place, io, NOW);
  writeFileSync(marker, started);
  await settle([]);
  assert.equal(await dueCheck(place, io, later(1), { isAsked: true }), undefined);
});
