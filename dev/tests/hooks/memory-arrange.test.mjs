import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nodeIo } from "./node-io.mjs";
import { factsIn, projectMemory } from "../../../plugin/hooks/lib/memory.mjs";
import { arrangePrompt, dueArrange, keepArranged, merge, planned } from "../../../plugin/hooks/lib/memory-arrange.mjs";

const NOW = new Date(2026, 11, 28, 9);
function file(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
const entry = (fact, more = "", detail = "") => `---\nfact: "${fact}"\nbasis: "measured"\n${more}confirmed: 2026-12-01\n---\n${detail && `\n${detail}\n`}`;
// A project whose memory holds `files`, some of the person's in `onPerson`.
async function world(files, onPerson = {}) {
  const home = mkdtempSync(join(tmpdir(), "empstack-arrange-"));
  const repo = join(home, "app");
  file(join(repo, ".git/HEAD"), "");
  const io = nodeIo({ CLAUDE_CONFIG_DIR: join(home, "claude") });
  io.put = async (path, was, text) => ((await io.read(path)) === was ? io.replace(path, text) : Promise.reject(new Error("changed meanwhile")));
  const place = await projectMemory(repo, io);
  for (const [name, text] of Object.entries(files)) file(join(place.folder, `${name}.md`), text);
  for (const [name, text] of Object.entries(onPerson)) file(join(place.person, `${name}.md`), text);
  const read = (name, folder = place.folder) => readFileSync(join(folder, `${name}.md`), "utf8");
  const names = (folder = place.folder) => (existsSync(folder) ? readdirSync(folder) : []).filter((name) => name.endsWith(".md")).sort();
  return { io, place, read, names, facts: () => factsIn(place, io) };
}
const UNFILED = { "release-day": entry("Thursday"), language: entry("Answer in Korean"), pane: entry("The pane polls", "topic: ui\n") };

test("facts without a topic are put in order once a day, beside those that have one", async () => {
  const { place, io, facts } = await world(UNFILED);
  const due = await dueArrange(place, io, NOW);
  assert.match(arrangePrompt(due.facts), /\n- language \(-, 2026-12-01\): Answer in Korean\n- pane \(ui, 2026-12-01\): The pane polls\n- release-day \(-, 2026-12-01\): Thursday\n/);
  file(due.marker, due.started);
  assert.equal(await dueArrange(place, io, new Date(2026, 11, 28, 20)), undefined);
  assert.ok(await dueArrange(place, io, new Date(2026, 11, 29, 10)));
  assert.equal((await facts()).length, 3);
  const { place: filed, io: other } = await world({ pane: UNFILED.pane });
  assert.equal(await dueArrange(filed, other, NOW), undefined);
});

test("a file that cannot be read is not put in order and holds up no other", async () => {
  const { place, io, read } = await world({ pane: UNFILED.pane });
  mkdirSync(join(place.folder, "folder.md"));
  assert.equal(await dueArrange(place, io, NOW), undefined);
  file(join(place.folder, "release-day.md"), UNFILED["release-day"]);
  const { facts } = await dueArrange(place, io, NOW);
  const plan = planned('{"topics": {"release": ["folder", "release-day"]}}', facts);
  assert.deepEqual([...plan.topics.keys(), ...plan.missing], ["release-day"]);
  await keepArranged({ ...plan, topics: new Map([["folder", "release"], ...plan.topics]) }, place, io);
  assert.match(read("release-day"), /^---\ntopic: release\n/);
});

test("each gets its topic, a rule its mark, and what holds in every project moves to the person's folder", async () => {
  const { place, io, read, names, facts } = await world({ ...UNFILED, bare: "By hand, without a head.", crlf: "---\r\nfact: Tabs\r\n---\r\nAlways.\r\n" }, { editor: entry("Vim", "topic: computer\n") });
  const plan = planned('```json\n{"topics": {"Release": ["release-day", "made-up"], "answers": ["language", "bare"], "code": ["crlf", "pane"]}, "always": ["language", "pane"], "everywhere": ["language", "pane"], "same": [["release-day", "made-up"], ["pane"]]}\n```', await facts());
  assert.deepEqual([plan.missing, plan.same], [[], []]);
  await keepArranged(plan, place, io);
  assert.equal(read("release-day"), entry("Thursday").replace("---\n", "---\ntopic: release\n"));
  assert.equal(read("language", place.person), entry("Answer in Korean").replace("---\n", "---\ntopic: answers\nalways: true\n"));
  assert.equal(read("bare"), "---\ntopic: answers\n---\nBy hand, without a head.");
  assert.equal(read("crlf"), "---\r\ntopic: code\r\nfact: Tabs\r\n---\r\nAlways.\r\n");
  assert.equal(read("pane"), UNFILED.pane, "what was filed before stays as it is");
  assert.deepEqual([names(), names(place.person)], [["bare.md", "crlf.md", "pane.md", "release-day.md"], ["editor.md", "language.md"]]);
});

test("rules are taken as such only while all of them fit what a session starts with, and a name the person has already stays here", async () => {
  const long = (n) => entry(`Rule ${n}`, "", "x".repeat(1400));
  const { place, io, facts, names } = await world({ ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [`rule-${n}`, long(n)])), editor: entry("Emacs") }, { editor: entry("Vim", "topic: computer\n") });
  const all = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `rule-${n}`);
  await keepArranged(planned(JSON.stringify({ topics: { rules: [...all, "editor"] }, always: all, everywhere: ["editor"], same: [] }), await facts()), place, io);
  assert.deepEqual((await facts()).filter(({ isAlways }) => isAlways).map(({ name }) => name), all.slice(0, 7));
  assert.ok(names().includes("editor.md"));
});

test("a fact the answer leaves out is named, and an answer that is none is no plan", async () => {
  const { facts } = await world(UNFILED);
  assert.deepEqual(planned('{"topics": {"release": ["release-day"]}}', await facts()).missing, ["language"]);
  assert.equal(planned("I sorted them.", await facts()), undefined);
});

const PAIR = { "measuring-method": entry("Measure 3 runs", 'topic: tests\nfiles: ["dev/"]\n', "On `node`."), "measuring-method-2": entry("Measure 5 runs", "topic: tests\n").replace("2026-12-01", "2026-12-20"), other: entry("Links to it", "topic: tests\n", "See [[measuring-method-2]].") };
const ONE = { subject: "measuring-method", fact: "Measure 5 runs", basis: "measured", detail: "On `node`." };

test("two entries about the same thing become one, with what either was tied to, the later date and the old ones kept", async () => {
  const { place, io, read, names } = await world(PAIR);
  file(join(place.roots[0], "dev", "a.mjs"), "");
  const asked = [];
  const isMerged = await merge(["measuring-method", "measuring-method-2"], place, io, async (prompt) => (asked.push(prompt), JSON.stringify(ONE)));
  assert.deepEqual([isMerged, asked.length], [true, 1]);
  assert.match(asked[0], /<entry name="measuring-method" confirmed="2026-12-01">[^]*Measure 3 runs[^]*<entry name="measuring-method-2" confirmed="2026-12-20">/);
  assert.deepEqual(names(), ["measuring-method.md", "other.md"]);
  assert.match(read("measuring-method"), /topic: tests\nfact: "Measure 5 runs"[^]*files: \["dev\/"\]\nconfirmed: 2026-12-20\n/);
  assert.match(read("other"), /\[\[measuring-method\]\]/);
  assert.equal(readdirSync(place.replaced).length, 2);
});

test("a merged entry that says what neither does goes back once, and two that are not the same stay", async () => {
  const { place, io, names, read } = await world(PAIR);
  file(join(place.roots[0], "dev", "a.mjs"), "");
  const answers = [{ ...ONE, fact: "Measure 7 runs" }, ONE];
  const asked = [];
  assert.equal(await merge(["measuring-method", "measuring-method-2"], place, io, async (prompt) => (asked.push(prompt), JSON.stringify(answers.shift()))), true);
  assert.match(asked[1], /"7"/);
  assert.match(read("measuring-method"), /5 runs/);
  const { place: apart, io: other, names: still } = await world(PAIR);
  assert.equal(await merge(["measuring-method", "measuring-method-2"], apart, other, async () => '{"keep": true}'), false);
  assert.equal(await merge(["measuring-method", "measuring-method-2"], apart, other, async () => JSON.stringify({ ...ONE, detail: "x".repeat(1600) })), false);
  assert.deepEqual(still(), ["measuring-method-2.md", "measuring-method.md", "other.md"]);
  assert.equal(names().length, 2);
});

test("an entry that changed while the merged one was written keeps its new value", async () => {
  const { place, io, names, read } = await world(PAIR);
  file(join(place.roots[0], "dev", "a.mjs"), "");
  const isMerged = await merge(["measuring-method", "measuring-method-2"], place, io, async () => {
    file(join(place.folder, "measuring-method.md"), entry("Measure 9 runs", "topic: tests\n"));
    return JSON.stringify(ONE);
  });
  assert.equal(isMerged, false);
  assert.match(read("measuring-method"), /Measure 9 runs/);
  assert.equal(names().length, 3);
});

test("an old text is kept under the time it went, not under the day the fact was confirmed", async () => {
  const { place, io } = await world(PAIR);
  file(join(place.roots[0], "dev", "a.mjs"), "");
  await merge(["measuring-method", "measuring-method-2"], place, io, async () => JSON.stringify(ONE));
  assert.ok(readdirSync(place.replaced).every((name) => !name.includes("2026-12-20")), readdirSync(place.replaced).join(" "));
});

test("groups that share a name are one group", async () => {
  const { facts } = await world({ a: entry("1"), b: entry("2"), c: entry("3"), d: entry("4"), e: entry("5") });
  const topics = { all: ["a", "b", "c", "d", "e"] };
  assert.deepEqual(planned(JSON.stringify({ topics, same: [["a", "b"], ["d", "e"], ["c", "a"]] }), await facts()).same.map((group) => [...group].sort()), [["d", "e"], ["a", "b", "c"]]);
});
