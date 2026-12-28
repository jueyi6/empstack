import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nodeIo } from "./node-io.mjs";
import { factsIn, projectMemory, textOf } from "../../../plugin/hooks/lib/memory.mjs";
import { commandFacts, fileFacts, giveNote } from "../../../plugin/hooks/lib/memory-give.mjs";

const NOW = new Date(2026, 11, 1, 12);
function file(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
// A repository whose memory holds `facts`, each by its subject.
async function world(facts, onPerson = {}) {
  const home = mkdtempSync(join(tmpdir(), "empstack-give-"));
  const repo = join(home, "app");
  for (const [path, text] of Object.entries({ ".git/HEAD": "", "src/pane.ts": "one\ntwo\n", "src/db/a.sql": "", "docs/plan.md": "" })) file(join(repo, path), text);
  const io = nodeIo({ CLAUDE_CONFIG_DIR: join(home, "claude") });
  const place = { ...(await projectMemory(repo, io)), home };
  const text = (fact) => textOf({ topic: "t", fact: "f", basis: "measured", detail: "", ...fact }, NOW);
  for (const [subject, fact] of Object.entries(facts)) file(join(place.folder, `${subject}.md`), text(fact));
  for (const [subject, fact] of Object.entries(onPerson)) file(join(place.person, `${subject}.md`), text(fact));
  return { repo, home, io, place, all: await factsIn(place, io) };
}
const named = (facts) => facts.map(({ name }) => name).sort();

test("a call that reads or changes a file brings the facts tied to it, however its path is written", async () => {
  const { repo, place, all } = await world({ pane: { files: ["src/pane.ts"] }, sql: { files: ["src/db/*.sql"] }, source: { files: ["src/"] }, plans: { files: ["docs"] }, loose: {} });
  const got = (tool, input, cwd = repo) => named(fileFacts({ tool, ...input }, all, place, cwd));
  for (const path of ["src/pane.ts", "./src/pane.ts", "src\\pane.ts", join(repo, "src", "pane.ts")]) assert.deepEqual(got("Read", { file_path: path }), ["pane", "source"], path);
  assert.deepEqual(got("Edit", { file_path: "db/a.sql" }, join(repo, "src")), ["source", "sql"]);
  assert.deepEqual(got("Write", { file_path: "src/db/new.sql" }), ["source", "sql"], "a file that is made");
  assert.deepEqual(got("Read", { file_path: "docs/plan.md" }), ["plans"]);
  assert.deepEqual(got("Read", { file_path: "docs2/plan.md" }), []);
  assert.deepEqual(got("Read", { file_path: join(repo, ".claude", "worktrees", "w1", "src", "pane.ts") }), ["pane", "source"], "a copy of it in a worktree");
  assert.deepEqual(got("Grep", { pattern: "src/pane.ts", path: "src" }), [], "a search opens none");
  assert.deepEqual(got("Read", {}), []);
});

test("a shell command counts as opening the files it names", async () => {
  const { repo, place, all } = await world({ pane: { files: ["src/pane.ts"] }, sql: { files: ["src/db/*.sql"] } });
  const got = (command, tool = "Bash") => named(fileFacts({ tool, command }, all, place, repo));
  for (const command of ["sed -n 1,20p src/pane.ts", "cat ./src/pane.ts | head", `cat "${join(repo, "src", "pane.ts").replace(/\\/g, "/")}"`, "cd src && cat pane.ts", "cd src; (cat pane.ts)", "node -e 1 && git diff -- src/pane.ts", "echo x >src/pane.ts"])
    assert.deepEqual(got(command), ["pane"], command);
  assert.deepEqual(got("Get-Content src\\pane.ts -TotalCount 5", "PowerShell"), ["pane"]);
  assert.deepEqual(got("cat src/pane.ts src/db/a.sql"), ["pane", "sql"]);
  for (const command of ["cat pane.ts", "ls src", "echo done"]) assert.deepEqual(got(command), [], command);
});

test("what holds in every project is tied to a name at any depth, a project's own fact to the one file", async () => {
  const { repo, place, all } = await world({ root: { files: ["package.json"] }, tests: { files: ["*.test.mjs"] } }, { npm: { files: ["package.json"] } });
  const got = (file_path) => named(fileFacts({ tool: "Read", file_path }, all, place, repo));
  assert.deepEqual(got("package.json"), ["npm", "root"]);
  assert.deepEqual(got("packages/a/package.json"), ["npm"]);
  assert.deepEqual(got("dev/tests/a.test.mjs"), ["tests"], "a pattern without a folder too");
});

test("a command brings the facts tied to its first words, with whatever options stand between them", async () => {
  const { all } = await world({ push: { commands: ["git push"] }, print: { commands: ["claude -p"] }, release: { commands: ["node dev/tools/release.mjs"] }, loose: {} });
  const got = (command, tool = "Bash") => named(commandFacts({ tool, command }, all));
  for (const command of ["git push", "git push origin main", "git -C /repo push --force", "npm test && git push", "(cd x; git push)", "sudo git push", "GIT_SSH=x git push"]) assert.deepEqual(got(command), ["push"], command);
  for (const command of ["git stash push", "git log --grep push", "echo git push", "git pull", 'git commit -m "push"', "gitpush"]) assert.deepEqual(got(command), [], command);
  assert.deepEqual(got("claude --model haiku -p hi"), ["print"]);
  assert.deepEqual(got("node ./dev/tools/release.mjs 1.2"), ["release"]);
  assert.deepEqual(got("git push", "PowerShell"), ["push"]);
  assert.deepEqual(named(commandFacts({ tool: "Read", file_path: "git push" }, all)), []);
});

test("a fact is given whole, with what it rests on and whether a file it is about changed since", async () => {
  const { repo, place, io } = await world({});
  const pane = { files: ["src/pane.ts", "src/"], prints: { "src/pane.ts": "0123456789" }, fact: "The pane polls", basis: 'user: "폴링으로"', detail: "Every 500 ms.\nNever faster." };
  file(join(place.folder, "pane.md"), textOf({ topic: "ui", ...pane }, NOW));
  const note = async () => giveNote(await factsIn(place, io), place, io);
  assert.equal(await note(), '- pane: The pane polls\n  Every 500 ms.\n  Never faster.\n  (user: "폴링으로"; confirmed 2026-12-01, and `src/pane.ts` has changed since)');
  const { printsOf } = await import("../../../plugin/hooks/lib/memory.mjs");
  file(join(place.folder, "pane.md"), textOf({ topic: "ui", ...pane, prints: await printsOf(pane.files, place, io) }, NOW));
  assert.match(await note(), /\(user: "폴링으로"; confirmed 2026-12-01\)$/);
  file(join(repo, "src", "pane.ts"), "one\r\ntwo\r\n");
  assert.match(await note(), /confirmed 2026-12-01\)$/, "another line ending is no change");
});

test("past what a session should be given at once, the rest come as their line and where to read them", async () => {
  const { place, io, all } = await world(Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`fact-${String(i).padStart(2, "0")}`, { fact: `value ${i}`, detail: "d".repeat(900) }])));
  const note = await giveNote(all, place, io);
  assert.ok(note.length < 12_500, String(note.length));
  assert.equal(note.match(/^- fact-\d\d: value \d+/gm).length, 20);
  assert.match(note, /\n- fact-19: value 19 \[more in `[^`]+fact-19\.md`\]/);
  assert.match(note, /^- fact-00: value 0\n {2}d/);
});
