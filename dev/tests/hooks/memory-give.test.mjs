import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nodeIo } from "./node-io.mjs";
import { factsIn, projectMemory, textOf } from "../../../plugin/hooks/lib/memory.mjs";
import { commandFacts, fileFacts, giveNote, tiedFacts, weighs } from "../../../plugin/hooks/lib/memory-give.mjs";
import { commandPrompt, isRequest, pickPrompt, pickedIn } from "../../../plugin/hooks/lib/memory-pick.mjs";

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
  for (const command of ["sed -n 1,20p src/pane.ts", "cat ./src/pane.ts | head", `cat "${join(repo, "src", "pane.ts").replace(/\\/g, "/")}"`, "cd src && cat pane.ts", "cd src; (cat pane.ts)", "node -e 1 && git diff -- src/pane.ts", "echo x >src/pane.ts", "(cd docs && ls); cat src/pane.ts", "cd -- src && cat pane.ts", "pushd src; cat pane.ts", "git show HEAD:src/pane.ts"])
    assert.deepEqual(got(command), ["pane"], command);
  for (const command of ["Get-Content src\\pane.ts -TotalCount 5", "Set-Location src; Get-Content pane.ts", "sl -Path src; gc pane.ts"]) assert.deepEqual(got(command, "PowerShell"), ["pane"], command);
  assert.deepEqual(got("cat src/pane.ts src/db/a.sql"), ["pane", "sql"]);
  for (const command of ["cat pane.ts", "ls src", "echo done"]) assert.deepEqual(got(command), [], command);
});

test("what holds in every project is tied to a name at any depth, a project's own fact to the one file", async () => {
  const { repo, place, all } = await world({ root: { files: ["package.json"] }, tests: { files: ["*.test.mjs"] } }, { npm: { files: ["package.json"] } });
  const got = (file_path) => named(fileFacts({ tool: "Read", file_path }, all, place, repo));
  for (const files of [["."], [""]]) assert.deepEqual(["src/x.ts", join(repo, "..", "x.ts")].map((path) => fileFacts({ tool: "Read", file_path: path }, [{ ...all[0], files }], place, repo).length), [1, 0], "the project itself");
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

test("a fact on a command that only reads need not come before it", async () => {
  const { all } = await world({ find: { commands: ["find"] }, print: { commands: ["claude -p"] }, tag: { commands: ["git tag"] } });
  const got = (command) => tiedFacts({ tool: "Bash", command }, all).map(({ fact, isRead }) => `${fact.name} ${isRead}`);
  assert.deepEqual(got('find . -name "*.png" | wc -l'), ["find true"]);
  assert.deepEqual(got("find . -type f > /tmp/list.txt; node build.mjs"), ["find true"], "what stands beside it is another command");
  assert.deepEqual(got("find . -name x -delete"), ["find false"]);
  assert.deepEqual([got("git tag --sort=-creatordate"), got("git tag v1")], [["tag true"], ["tag false"]]);
  for (const command of ["git tag --sort=refname -l 'v*'", "git tag -n3", "git tag --merged main --sort=refname"]) assert.deepEqual(got(command), ["tag true"], command);
  for (const command of ["git tag --sort=refname v9", "git tag --sort=refname -d v9", "git tag --format=x -a v9"]) assert.deepEqual(got(command), ["tag false"], command);
  assert.deepEqual(got("claude -p hi"), ["print false"]);
});

test("a change of the project and what is hard to take back weigh, a look, a note to itself and an unknown program do not", async () => {
  const { repo, home, place: found } = await world({});
  const place = { ...found, temp: join(home, "temp") };
  const [repoAt, tempAt] = [repo, place.temp].map((path) => path.replace(/\\/g, "/"));
  const is = (command, tool = "Bash") => weighs({ tool, command }, place, repo);
  for (const command of ["git commit -m x", "git -C web push", "cd src && git merge main", "gh pr create", "npm install", "npm ci", "npm run release:web", "npx vercel deploy", "./deploy.sh", "node tools/release.mjs 1.2", "docker push app", "sed -i s/a/b/ src/pane.ts", "echo x > src/pane.ts", "rm -rf src", `cp "${tempAt}/a" src/a`, "curl -X POST https://x.test", "curl -d a=1 https://x.test", "taskkill //PID 4", "tee src/a < b"]) assert.equal(is(command), true, command);
  for (const command of ["tasklist", "claude --version", "node --version", "npm test", "npm run build", "node x.mjs", "git log --grep push", "git fetch", "gh pr view 1", "curl https://x.test", `cat > "${tempAt}/a.mjs" <<'E'\nrm -rf src\nE`, `cp src/pane.ts "${tempAt}/a"`, `rm -rf "${tempAt}/a"`, "rm $S/a", "echo x > /dev/null", "npm test 2>&1 | tail -3"]) assert.equal(is(command), false, command);
  assert.deepEqual([is("Remove-Item src\\pane.ts", "PowerShell"), is("Get-Content src\\pane.ts", "PowerShell")], [true, false]);
  const edit = (file_path) => weighs({ tool: "Write", file_path }, place, repo);
  assert.deepEqual([edit("src/pane.ts"), edit(`${tempAt}/note.md`), edit(join(home, "app-worktree", "a.ts"))], [true, false, true]);
  assert.equal(weighs({ tool: "Write", file_path: `${repoAt}/a.ts` }, { ...place, temp: home }, repo), true, "a project that lies in the temporary folder");
  assert.deepEqual([weighs({ tool: "Agent", prompt: "x" }, place, repo), weighs({ tool: "Glob", pattern: "*" }, place, repo)], [true, false]);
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

test("the one who picks gets each fact's line, the end of what was said before, and the request", async () => {
  const { all } = await world({ "release-day": { fact: "Thursday", detail: "never told" }, freeze: { fact: "No release in the last week of the year" } });
  const promptOf = (request) => pickPrompt(all, request).map(({ text }) => text).join("");
  const prompt = promptOf({ before: `${"x".repeat(5000)} Shall I release it?`, text: "응" });
  assert.match(prompt, /<facts>\n- freeze: No release in the last week of the year\n- release-day: Thursday\n<\/facts>/);
  assert.match(prompt, /<before>\n…x+ Shall I release it\?\n<\/before>\n\n<request>\n응\n<\/request>$/);
  assert.ok(!prompt.includes("never told") && prompt.length < 6000);
  assert.doesNotMatch(promptOf({ text: "Release it" }), /\n<before>/);
  const long = promptOf({ text: `Fix this: ${"y".repeat(50_000)} and nothing else` });
  assert.ok(long.length < 10_000 && /Fix this: y+\n…\ny+ and nothing else/.test(long), "a pasted log is cut in the middle");
});

test("the one who picks for a command gets the lines, what was said before, and the command with what it is for", async () => {
  const { all } = await world({ tokens: { fact: "Repeat each arm", detail: "never told" } });
  const prompt = commandPrompt(all, { before: "I will measure it.", command: "claude -p hi", description: "Measure" }).map(({ text }) => text).join("");
  assert.match(prompt, /<facts>\n- tokens: Repeat each arm\n<\/facts>\n\n<before>\nI will measure it\.\n<\/before>\n\n<command>\nMeasure\nclaude -p hi\n<\/command>$/);
  assert.match(commandPrompt(all, { command: "claude -p hi" })[1].text, /^\n\n<command>\nclaude -p hi\n<\/command>$/);
});

test("what is picked is in the order given, without the names that are none", async () => {
  const { all } = await world({ "release-day": {}, freeze: {}, Tagging_Rules: {} });
  const got = (answer) => pickedIn(answer, all)?.map(({ name }) => name);
  assert.deepEqual(got('{"take": ["release-day", "made-up", "freeze", "release-day", 7]}'), ["release-day", "freeze"]);
  assert.deepEqual(got('Here:\n```json\n{"take": ["`Tagging_Rules`", "freeze.md"]}\n```'), ["Tagging_Rules", "freeze"]);
  assert.deepEqual(got('{"take": []}'), []);
  assert.deepEqual(got('For {this}: {"take": ["freeze"], "why": "a \\"}\\" in it"}\nLeft out: {"release-day"}.'), ["freeze"], "braces around the answer");
  for (const answer of ['The line `if (x) {` counts.\n{"take": ["freeze"]}', '{{"take": ["freeze"]}}', 'For `{}` nothing.\n{"take": ["freeze"]}']) assert.deepEqual(got(answer), ["freeze"], answer);
  for (const none of ["I cannot tell.", '{"take": "freeze"}', ""]) assert.equal(got(none), undefined, none);
});

test("a message without words asks for nothing", () => {
  for (const text of ["", "  ", "...", undefined]) assert.equal(isRequest(text), false);
  for (const text of ["응", "go", "1"]) assert.equal(isRequest(text), true);
});

test("a fact tied to a command that starts another one is held by what it starts", async () => {
  for (const command of ["npx playwright test", "sudo systemctl restart", "time npm test", "NODE_ENV=test npm test"]) {
    const { all } = await world({ one: { commands: [command] } });
    assert.deepEqual(named(commandFacts({ tool: "Bash", command: `${command} now` }, all)), ["one"], command);
    assert.deepEqual(named(commandFacts({ tool: "Bash", command: "npm run build" }, all)), [], command);
  }
});

test("the word after an option that takes no value is the command", async () => {
  const { all } = await world({ push: { commands: ["git push"] } });
  const got = (command) => named(commandFacts({ tool: "Bash", command }, all));
  assert.deepEqual([got("git --no-pager stash push"), got("git --no-pager push"), got("git -C web push")], [[], ["push"], ["push"]]);
});
