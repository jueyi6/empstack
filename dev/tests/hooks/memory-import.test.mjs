import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeIo } from "./node-io.mjs";
import { parts } from "../../../plugin/hooks/lib/memory.mjs";
import { PIECE, dueImport, endRun, keepUnit, knownIn, moved, notesOf, promptOf, readAnswer, unitsOf, waitingNote } from "../../../plugin/hooks/lib/memory-import.mjs";

const io = nodeIo({});
const note = (name, body, { type = "project", date = "2026-12-05" } = {}) => ({ name, type, date, body });
const RELEASE = note("release", 'Releases go out on Tuesday. The user, 2026-12-04: "목요일은 은행 배치랑 겹쳐". Never on a Friday: run `npm run ship` before 15:00.', { type: "feedback" });
const PORT = note("port", "The port is 8443.");
const answer = (entries, left = []) => JSON.stringify({ entries, left });
const entry = (more) => ({ note: "release", subject: "release-day", fact: "Releases go out on Tuesday, never on a Friday", basis: 'user, 2026-12-04: "목요일은 은행 배치랑 겹쳐"', detail: "Run `npm run ship` before 15:00.", from: [1, 2, 3], ...more });
const port = { note: "port", subject: "staging-port", fact: "The staging port is 8443", basis: "", detail: "", from: [4] };
const [[PIECE_1]] = unitsOf([RELEASE]);

// A folder as Claude Code keeps it.
function folder(files) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-notes-"));
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(dir, name), text);
    utimesSync(join(dir, name), new Date(2026, 10, 3, 12), new Date(2026, 10, 3, 12));
  }
  return dir;
}

test("a note is its text with what its front matter and the index say of it, its type and the day it was saved", async () => {
  const dir = folder({
    "MEMORY.md": "# Memory\n\n- [Release day](release.md) — Tuesday, ship before 15:00\n- Cloudy is a project of its own.\n",
    "release.md": '---\nname: release\ndescription: "when to release: \\"Tuesday\\""\nmetadata:\n  type: feedback\n  modified: 2026-12-05T10:00:00.000Z\n---\n\nReleases go out on Tuesday.\n',
    "bare.md": "The staging port is 8443.\r\nIt was picked by the host.\r\n",
    "notes.txt": "no note",
  });
  assert.deepEqual(await notesOf(dir, io), [
    { name: "bare", type: "", date: "2026-11-03", body: "The staging port is 8443.\r\nIt was picked by the host." },
    { name: "release", type: "feedback", date: "2026-12-05", body: 'when to release: "Tuesday"\n\nRelease day: Tuesday, ship before 15:00\n\nReleases go out on Tuesday.' },
    { name: "MEMORY", type: "", date: "2026-11-03", body: "- Cloudy is a project of its own." },
  ]);
  assert.deepEqual(await notesOf(join(dir, "none"), io), []);
});

test("short notes go to the model together, a long one alone in parts, each sentence once and numbered through its call", () => {
  const long = note("long", Array.from({ length: 200 }, (_, i) => `Sentence ${i} says ${"x".repeat(80)}.`).join(" "));
  const units = unitsOf([RELEASE, long, PORT]);
  assert.deepEqual(units.map((unit) => [...new Set(unit.flat().map(({ name }) => name))]), [["release", "port"], ["long"]]);
  assert.deepEqual(units[0][0].map(({ isPart, sentences }) => [isPart, sentences.map(({ n }) => n)]), [[false, [1, 2, 3]], [false, [4]]]);
  assert.ok(units[1].length > 1);
  for (const [{ isPart, sentences }] of units[1]) {
    assert.ok(isPart);
    assert.deepEqual(sentences.map(({ n }) => n), sentences.map((_, i) => i + 1));
    assert.ok(sentences.reduce((sum, { text }) => sum + text.length, 0) <= PIECE);
  }
  assert.equal(units[1].flat().flatMap(({ sentences }) => sentences.map(({ text }) => text)).join(" "), long.body);
  assert.match(promptOf(units[0][0], [{ subject: "indent", fact: "Tabs" }]), /- indent: Tabs[\s\S]*<note name="release" type="feedback" saved="2026-12-05">\n\[1\] Releases go out on Tuesday\.\n\[2\] The user/);
});

test("an answer that holds every sentence and says only what the note says is taken", () => {
  const { entries, wrong, lost, broken } = readAnswer(`Here it is:\n\`\`\`json\n${answer([entry()])}\n\`\`\``, PIECE_1);
  assert.deepEqual([wrong, lost, broken], [[], [], []]);
  assert.equal(entries[0].subject, "release-day");
});

for (const [name, given, told] of [
  ["a sentence that is nowhere", answer([entry({ from: [1, 2] })]), /^\[3\] is neither in an entry nor left out: Never on a Friday/],
  ["one left out without a reason of the list", answer([entry({ from: [1, 2] })], [{ from: [3], why: "boring" }]), /^\[3\] is neither/],
  ["a quotation nobody said", answer([entry({ basis: 'user: "화요일에 내자"' })]), /does not say "화요일에 내자"/],
  ["a number the note does not have", answer([entry({ detail: "Run `npm run ship` before 16:00." })]), /does not say "16:00"/],
  ["a command it does not have", answer([entry({ detail: "Run `npm publish` before 15:00." })]), /does not say "npm publish"/],
  ["a fact line that is too long", answer([entry({ fact: "x".repeat(151) })]), /151 characters, 150 at most/],
  ["a detail that is too long", answer([entry({ detail: "x".repeat(1501) })]), /1501 characters, 1500 at most/],
  ["no subject", answer([entry({ subject: "" })]), /`subject` is missing/],
  ["no JSON", "I moved them all.", /not the JSON/],
])
  test(`an answer with ${name} is wrong, and its note is not taken`, () => {
    const { wrong, broken } = readAnswer(given, PIECE_1);
    assert.equal(wrong.length, 1, wrong.join("\n"));
    assert.match(wrong[0], told);
    assert.deepEqual(broken, ["release"]);
  });

test("what is said exactly and stands in no entry is named once, since only the model can say whether it is over", async () => {
  const first = answer([entry({ detail: "" })]);
  const { wrong, lost } = readAnswer(first, PIECE_1);
  assert.deepEqual(wrong, []);
  assert.deepEqual(lost, ['[3] is in an entry without "15:00", "npm run ship"']);
  const asked = [];
  const { entries } = await moved([PIECE_1], [], async (prompt) => (asked.push(prompt), first));
  assert.equal(asked.length, 2);
  assert.match(asked[1], /\[3\] is in an entry without "15:00", "npm run ship"/);
  assert.equal(entries.length, 1);
});

// The memory of a project, and Claude Code's notes of it.
function world(notes, entries = {}) {
  const place = { folder: folder(Object.fromEntries(Object.entries(entries).map(([subject, fact]) => [`${subject}.md`, `---\nfact: "${fact}"\nbasis: "read in ci.yml"\nconfirmed: 2026-12-01\n---\n`]))) };
  const source = folder(notes);
  const names = () => readdirSync(place.folder).filter((name) => name.endsWith(".md")).sort();
  return { place, source, names, read: (subject) => readFileSync(join(place.folder, `${subject}.md`), "utf8") };
}
const NOTES = { "release.md": `---\ntype: feedback\nmodified: 2026-12-05T10:00:00.000Z\n---\n${RELEASE.body}\n`, "port.md": PORT.body };
const AT = new Date(2026, 11, 28, 9);
const later = (hours) => new Date(AT.getTime() + hours * 3600_000);

test("a wrong answer goes back with what is wrong; a note that stays wrong waits for a later run, and the others of its call are taken", async () => {
  const { place, source, names } = world(NOTES);
  const { notes } = await dueImport(place, source, io, AT);
  const [unit] = unitsOf(notes);
  const [ship, staged] = [entry({ from: [2, 3, 4] }), { ...port, from: [1] }];
  const answers = [answer([entry({ from: [2] }), staged]), answer([ship, staged])];
  const mended = await moved(unit, [], async () => answers.shift());
  assert.deepEqual([mended.entries.map(({ subject }) => subject), [...mended.broken]], [["release-day", "staging-port"], []]);
  let calls = 0;
  const stuck = await moved(unit, [], async () => (calls++, answer([entry({ from: [2] }), staged])));
  assert.deepEqual([[...stuck.broken], calls], [["release"], 3]);
  assert.equal(await keepUnit(stuck, unit, place, io, AT), 1);
  assert.deepEqual(names(), ["staging-port.md"]);
  assert.equal(await endRun(place, source, io), 1);
  assert.equal(await dueImport(place, source, io, later(23)), undefined);
  assert.deepEqual((await dueImport(place, source, io, later(25))).notes.map(({ name }) => name), ["release"]);
});

test("an entry has the day of its note, rests on the note where it says nothing, holds no link, and takes no other's place", async () => {
  const { place, names, read } = world({}, { "release-day": "Thursday" });
  const unit = unitsOf([RELEASE, note("port", "The port is 8443, see [[release]].")]);
  const { entries } = readAnswer(answer([entry(), { ...port, detail: "See [[release]]." }, entry({ fact: "Never on a Friday", basis: "decided by the user", detail: "", from: [3] })]), unit[0][0]);
  assert.equal(await keepUnit({ entries, broken: new Set() }, unit[0], place, io, AT), 3);
  assert.deepEqual(names(), ["release-day-2.md", "release-day-3.md", "release-day.md", "staging-port.md"]);
  assert.match(read("release-day"), /Thursday/);
  assert.match(read("release-day-2"), /\nconfirmed: 2026-12-05\n/);
  assert.equal(parts(read("release-day-2")).basis, "user, 2026-12-04: \"목요일은 은행 배치랑 겹쳐\"; Claude Code's memory `release`, saved 2026-12-05");
  assert.match(parts(read("release-day-3")).basis, /^Claude Code's memory `release`, saved 2026-12-05, which keeps what the person told/);
  assert.equal(parts(read("staging-port")).detail, "See release.");
  assert.deepEqual((await knownIn(place, io)).map(({ subject }) => subject), ["release-day"]);
});

test("an entry is tied to the files that are there and the commands its note names", async () => {
  const { place, read } = world({});
  const at = { ...place, roots: [folder({ "deploy.sh": "" })] };
  const unit = unitsOf([RELEASE])[0];
  const { entries, wrong } = readAnswer(answer([entry({ files: ["./deploy.sh", "gone.sh", 7], commands: ["npm run ship"] })]), unit[0]);
  assert.deepEqual(wrong, []);
  await keepUnit({ entries, broken: new Set() }, unit, at, io, AT);
  const { files, commands, prints } = parts(read("release-day"));
  assert.deepEqual([files, commands, prints], [["deploy.sh"], ["npm run ship"], {}], "without a print, since the note is older than what the file holds now");
  assert.match(readAnswer(answer([entry({ commands: ["npm publish"] })]), unit[0]).wrong[0], /does not say "npm publish"/);
});

test("a run is due while a note waits: not beside another run, soon after one whose session ended, later and later after one that failed, and not a sixth time", async () => {
  const { place, source } = world(NOTES);
  assert.equal(await dueImport(place, join(source, "none"), io, AT), undefined);
  const { marker, started } = await dueImport(place, source, io, AT);
  writeFileSync(marker, started);
  assert.equal(await dueImport(place, source, io, later(0.2)), undefined);
  assert.ok(await dueImport(place, source, io, later(0.5)));
  assert.ok(await dueImport(place, source, io, later(-1)), "a clock that was ahead holds nothing off");
  for (const days of [1, 2, 4, 7]) {
    await endRun(place, source, io);
    assert.equal(await dueImport(place, source, io, later(days * 24 - 1)), undefined, `${days} days`);
    assert.ok(await dueImport(place, source, io, later(days * 24 + 1)), `${days} days`);
  }
  await endRun(place, source, io);
  assert.equal(await dueImport(place, source, io, later(9999)), undefined);
});

test("once all notes are taken nothing is due, until Claude Code has written another", async () => {
  const { place, source } = world(NOTES);
  const [unit] = unitsOf(await notesOf(source, io));
  await keepUnit({ entries: [], broken: new Set() }, unit, place, io, AT);
  assert.equal(await endRun(place, source, io), 0);
  assert.equal(await dueImport(place, source, io, later(99)), undefined);
  writeFileSync(join(source, "new.md"), "Prices are in cents.");
  assert.deepEqual((await dueImport(place, source, io, later(99))).notes.map(({ name }) => name), ["new"]);
});

test("a session with neither is told where the waiting notes are and what the index says of them", async () => {
  const { place, source } = world({ ...NOTES, "MEMORY.md": "# Memory\n- [Release day](release.md) — Tuesday\n- Cloudy is a project of its own.\n" });
  const told = await waitingNote(place, source, io);
  assert.ok(told.includes(source));
  assert.match(told, /\n- \[Release day\]\(release\.md\) — Tuesday\n- Cloudy is a project of its own\.\n- port\.md$/);
  await keepUnit({ entries: [], broken: new Set(["port"]) }, unitsOf(await notesOf(source, io))[0], place, io, AT);
  assert.match(await waitingNote(place, source, io), /:\n- port\.md$/);
  await keepUnit({ entries: [], broken: new Set() }, unitsOf(await notesOf(source, io))[0], place, io, AT);
  assert.equal(await waitingNote(place, source, io), "");
  assert.equal(await waitingNote(place, join(source, "none"), io), "");
});

test("an entry is marked where the model says that it is the person's, and left for the check to look at otherwise", async () => {
  const root = mkdtempSync(join(tmpdir(), "empstack-import-"));
  const place = { folder: join(root, "memory"), person: join(root, "person"), replaced: join(root, "replaced"), roots: [root], isWindows: false };
  const unit = [PIECE_1];
  const { entries } = readAnswer(answer([entry({ subject: "yes", person: true }), entry({ subject: "no", person: false }), entry({ subject: "unsaid" }), entry({ subject: "odd", person: "no" })]), PIECE_1);
  await keepUnit({ entries, broken: new Set() }, unit, place, io);
  assert.deepEqual(["yes", "no", "unsaid", "odd"].map((name) => parts(readFileSync(join(place.folder, `${name}.md`), "utf8")).isPerson), [true, undefined, undefined, undefined]);
  assert.match(promptOf(PIECE_1), /`person`: true/);
});

test("a key in a note is taken over in no entry, and its sentence can be left out for that", () => {
  // Made up, and put together here so that no scanner takes it for a real one.
  const key = "gh" + "p_" + "a1B2c3D4e5".repeat(3);
  const [[piece]] = unitsOf([note("login", `Deploys log in with ${key}. The key is kept in CI.`)]);
  const one = (more) => entry({ note: "login", subject: "deploy-login", fact: "The deploy key is kept in CI", basis: "", detail: "", from: [2], ...more });
  const kept = readAnswer(answer([one({ detail: `It is ${key}.`, from: [1, 2] })]), piece);
  assert.match(kept.wrong.join("\n"), /holds a key or a password/);
  assert.match(readAnswer(answer([one({ commands: [`curl -u bot:${key}`], from: [1, 2] })]), piece).wrong.join("\n"), /holds a key or a password/);
  assert.deepEqual(kept.broken, ["login"]);
  assert.deepEqual(readAnswer(answer([one()], [{ from: [1], why: "secret" }]), piece).wrong, []);
});

test("a fact that a note of the same name in another project gave the person stays", async () => {
  const { place: mine, source } = world(NOTES);
  const unit = unitsOf(await notesOf(source, io))[0];
  const { name, date } = unit.flat()[0];
  const place = { ...mine, person: folder({ "language.md": `---\ntopic: t\nfact: "Answers in Korean"\nbasis: "Claude Code's memory \`${name}\`, saved ${date}"\nconfirmed: ${date}\n---\n` }) };
  await keepUnit({ entries: [], broken: new Set() }, unit, place, io, AT);
  assert.deepEqual(readdirSync(place.person), ["language.md"]);
});

test("a run that ended before it noted its notes as taken leaves no fact twice, and what was changed since stays", async () => {
  const { place, names, read, source } = world(NOTES);
  const unit = unitsOf(await notesOf(source, io))[0];
  const { entries } = readAnswer(answer([entry({ from: [2, 3, 4] }), { ...port, from: [1] }]), unit[0]);
  const { replace } = io;
  io.replace = async (path, text) => (path.endsWith(".import.json") ? Promise.reject(new Error("the session ended")) : replace(path, text));
  await assert.rejects(keepUnit({ entries, broken: new Set() }, unit, place, io, AT), /ended/);
  io.replace = replace;
  const changed = join(place.folder, "staging-port.md");
  writeFileSync(changed, read("staging-port").replace("8443", "8444").replace(/confirmed: .*/, "confirmed: 2026-12-20"));
  await keepUnit({ entries, broken: new Set() }, unit, place, io, AT);
  assert.deepEqual(names(), ["release-day.md", "staging-port.md"]);
  assert.match(read("staging-port"), /8444/);
  await keepUnit({ entries: [], broken: new Set() }, unit, place, io, AT);
  assert.equal(names().length, 2, "a note that is taken keeps its facts");
});
