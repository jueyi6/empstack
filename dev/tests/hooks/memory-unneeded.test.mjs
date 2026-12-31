import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { dueSearch, findUnneeded, personPlace, removed, retrySearch } from "../../../plugin/hooks/lib/memory-unneeded.mjs";
import { asksNote, printOf } from "../../../plugin/hooks/lib/memory-check.mjs";
import { projectEntries } from "../../../plugin/hooks/lib/memory.mjs";
import { nodeIo } from "./node-io.mjs";

const NOW = new Date(2026, 11, 28, 9, 30);
const named = (...names) => `Here:\n${JSON.stringify(names.map((subject) => ({ subject, why: "finished" })))}`;
function world(facts) {
  const root = mkdtempSync(join(tmpdir(), "unneeded-"));
  const place = { folder: join(root, "memory", "repo"), person: join(root, "memory", "person"), replaced: join(root, "replaced"), roots: [root], isWindows: process.platform === "win32" };
  const io = nodeIo();
  io.put ??= async (path, was, text) => ((await io.read(path)) === was ? io.replace(path, text) : Promise.reject(new Error("changed meanwhile")));
  mkdirSync(place.folder, { recursive: true });
  const path = (subject) => join(place.folder, `${subject}.md`);
  const set = (subject, fact, detail = "", { basis = "read", more = "" } = {}) => writeFileSync(path(subject), `---\ntopic: t\nfact: "${fact}"\nbasis: ${JSON.stringify(basis)}\n${more}confirmed: 2026-12-01\n---\n${detail && `\n${detail}\n`}`);
  for (const [subject, fact] of Object.entries(facts)) set(subject, ...[fact].flat());
  const asked = [];
  const errors = [];
  const failed = (error) => errors.push(error.message);
  // `first` names what the first look finds, `second` what the second does.
  const look = (first, second = first) => findUnneeded(place, io, async (prompt) => (asked.push(prompt), named(...(/A first look/.test(prompt) ? second : first))), failed);
  const check = async (first, second, locked) => removed(await look(first, second), place, io, NOW, locked, failed);
  const left = () => readdirSync(place.folder).filter((name) => name.endsWith(".md")).map((name) => name.slice(0, -3));
  return { root, place, io, path, set, asked, errors, look, check, left };
}

test("a fact goes only when a second look names it too, with its text and the reason kept", async () => {
  const { place, asked, check, left } = world({ done: "The port is finished", maybe: "The bench ran twice", rule: "Push only when asked" });
  assert.deepEqual(await check(["done", "maybe", "nobody"], ["done", "rule"]), ["done"]);
  assert.deepEqual(left(), ["maybe", "rule"]);
  assert.equal(asked.length, 2);
  assert.match(asked[1], /<fact name="done">[^]*<fact name="maybe">/);
  assert.doesNotMatch(asked[1], /<fact name="rule">/);
  assert.match(asked[1], /- rule: Push only when asked/, "what stays is told in a line, for facts it says better");
  assert.match(readFileSync(join(place.replaced, readdirSync(place.replaced)[0]), "utf8"), /deleted 2026-12-28 by the regular check: finished[^]*The port is finished/);
});

test("each fact is judged once, and again when it changes", async () => {
  const { set, asked, check, left } = world({ a: "One", b: "Two" });
  await check([]);
  assert.deepEqual([await check(["a"]), asked.length], [[], 1], "nothing is new, so nothing is asked");
  set("a", "Three");
  assert.deepEqual(await check(["a"]), ["a"]);
  assert.doesNotMatch(asked[1], /<fact name="b">/);
  assert.deepEqual(left(), ["b"]);
});

test("a fact judged to be needed is judged again after three months, since the work it was for can be over", async () => {
  const { place, io, asked } = world({ a: "One" });
  const later = (days) => new Date(NOW.getTime() + days * 24 * 3600_000);
  const run = async (now) => removed(await findUnneeded(place, io, async (prompt) => (asked.push(prompt), "[]"), undefined, now), place, io, now);
  for (const days of [0, 80]) await run(later(days));
  assert.equal(asked.length, 1);
  await run(later(91));
  await run(later(92));
  assert.equal(asked.length, 2);
  // As an earlier version left it, without a day.
  writeFileSync(join(place.folder, ".unneeded.json"), JSON.stringify({ judged: { a: await printOf((await projectEntries(place, io)).get("a")) } }));
  await run(later(200));
  await run(later(289));
  assert.equal(asked.length, 2);
  await run(later(291));
  assert.equal(asked.length, 3);
});

test("the search is due by its own days, in a folder without Git too, and one session at a time takes it", async () => {
  const { place, io, set } = world({});
  const later = (days) => new Date(NOW.getTime() + days * 24 * 3600_000);
  assert.equal(await dueSearch(place, io, NOW), undefined, "nothing to look at");
  set("a", "One");
  assert.equal(await dueSearch(place, io, new Date(2026, 11, 3)), undefined, "all of it is young");
  const due = await dueSearch(place, io, NOW);
  await io.replace(due.marker, due.started);
  assert.equal(await dueSearch(place, io, later(6)), undefined);
  assert.ok(await dueSearch(place, io, later(8)));
  assert.equal(await dueSearch(place, io, later(8), 0), undefined, "switched off");
  await removed(await findUnneeded(place, io, async () => "[]", undefined, NOW), place, io, NOW);
  assert.equal(await dueSearch(place, io, later(6)), undefined, "what is judged keeps the day");
  await retrySearch(place, io, NOW);
  assert.deepEqual([await dueSearch(place, io, later(0.5)), Boolean(await dueSearch(place, io, later(1.1)))], [undefined, true], "one that failed goes again a day later");
  await retrySearch(place, io, NOW);
  assert.deepEqual([await dueSearch(place, io, later(1.5)), Boolean(await dueSearch(place, io, later(2.1)))], [undefined, true], "then after two");
});

test("the facts of every project are searched too, and one that a project's fact links to stays", async () => {
  const { place, io, set } = world({ mine: ["Here", "See [[linked]]."] });
  mkdirSync(place.person, { recursive: true });
  const put = (name, basis = "read") => writeFileSync(join(place.person, `${name}.md`), `---\ntopic: t\nfact: "Done"\nbasis: ${JSON.stringify(basis)}\nconfirmed: 2026-12-01\n---\n`);
  put("over"), put("linked"), put("told", 'user: "always"');
  const person = personPlace(place);
  const prompts = [];
  const gone = await removed(await findUnneeded(person, io, async (prompt) => (prompts.push(prompt), named("over", "linked", "told"))), person, io, NOW);
  assert.deepEqual(gone, ["over"]);
  assert.match(prompts[0], /every project of one person/);
  assert.match(readFileSync(join(person.replaced, readdirSync(person.replaced)[0]), "utf8"), /Done/);
  assert.deepEqual(readdirSync(place.person).filter((name) => name.endsWith(".md")), ["linked.md", "told.md"]);
});

test("a rule and what rests on a person's word are never asked about nor deleted", async () => {
  const { set, asked, check, left } = world({ done: "Done" });
  set("rule", "Answer briefly", "", { more: "always: true\n" });
  set("quoted", "Ship on Friday", "", { basis: 'user, 2026-12-01: "on Friday"' });
  set("wanted", "금요일에 냄", "", { basis: "사용자 결정, 2026-12-01" });
  assert.deepEqual(await check(["done", "rule", "quoted", "wanted"]), ["done"]);
  assert.deepEqual(left(), ["quoted", "rule", "wanted"]);
  for (const prompt of asked) assert.doesNotMatch(prompt, /<fact name="(?:rule|quoted|wanted)">/);
});

test("one that changed, became a rule or went since it was looked at is left alone", async () => {
  const { place, io, set, path, look, left, errors } = world({ a: "Done", b: "Done too", c: "Gone", d: "Over" });
  const search = await look(["a", "b", "c", "d"]);
  set("a", "It is back");
  set("b", "Done too", "", { more: "always: true\n" });
  rmSync(path("c"));
  assert.deepEqual(await removed(search, place, io, NOW), ["d"]);
  assert.deepEqual([left(), errors], [["a", "b"], []]);
});

test("a look whose answer cannot be read deletes nothing, and its facts are asked about again", async () => {
  const { place, io, left } = world(Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`f${i}`, ["Fact", "x".repeat(1400)]])));
  const errors = [];
  const run = async (ask) => removed(await findUnneeded(place, io, ask, (error) => errors.push(error)), place, io, NOW);
  let calls = 0;
  await run(async () => (calls++ ? "[]" : "sorry"));
  assert.deepEqual([calls, errors.length], [2, 1]);
  const again = [];
  assert.deepEqual(await run(async (prompt) => (again.push(prompt), again.length === 1 ? named(...[...prompt.matchAll(/<fact name="(f\d+)">/g)].slice(0, 2).map(([, name]) => name)) : "sorry")), []);
  assert.deepEqual([again.length, errors.length, left().length], [2, 2, 60]);
  const open = [];
  await run(async (prompt) => (open.push(prompt), "[]"));
  assert.equal(open.join().match(/<fact name="f/g).length, 2, "the two that only the first look named");
});

test("a link to one that goes leaves its name, also in the person's own facts, and changes no answer", async () => {
  const { place, io, set, check, path, asked } = world({ "db-port": "One", constructor: "Done", kept: ["Kept", "See [[db-port]] and [[other]]."], other: "Other" });
  set("db_port", "Two");
  mkdirSync(place.person, { recursive: true });
  const mine = join(place.person, "mine.md");
  writeFileSync(mine, '---\nfact: "Mine"\nbasis: "read"\n---\n\nSee [[db-port]].\n');
  const was = await printOf((await projectEntries(place, io)).get("kept"));
  writeFileSync(join(place.folder, ".check.json"), JSON.stringify({ done: 1, asks: [{ subject: "kept", says: "Kept", source: "x", quote: "y", now: null, was }] }));
  assert.deepEqual((await check(["db-port", "constructor"])).sort(), ["constructor", "db-port"]);
  assert.deepEqual([existsSync(path("db-port")), existsSync(path("db_port"))], [false, false]);
  assert.match(readFileSync(path("kept"), "utf8"), /See db-port and \[\[other\]\]\./);
  assert.match(readFileSync(mine, "utf8"), /See db-port\./);
  assert.match(await asksNote(place, io), /`kept` says "Kept"/);
  const before = asked.length;
  await check(["kept"]);
  assert.equal(asked.length, before);
});

test("many go some at a time under the lock, and a part that fails is told and leaves the others", async () => {
  const names = Array.from({ length: 120 }, (_, i) => `f${i}`);
  const { check, left, errors } = world(Object.fromEntries(names.map((name) => [name, "Done"])));
  let holds = 0;
  const gone = await check(names, names, (work) => (++holds === 3 ? Promise.reject(new Error("no lock")) : work()));
  // What was judged, then three parts.
  assert.deepEqual([holds, gone.length, left().length, errors], [4, 70, 50, ["no lock"]]);
  assert.equal((await check(names)).length, 50, "they are asked about again");
});

test("what went before a part failed is still named", async () => {
  const { io, check, left, errors } = world({ a: "Done", b: "Done", c: "Done" });
  const remove = io.remove;
  io.remove = async (path) => (path.endsWith("b.md") ? Promise.reject(new Error("in use")) : remove(path));
  const gone = await check(["a", "b", "c"]);
  assert.deepEqual([gone, left(), errors], [["a", "c"], ["b"], ["in use"]]);
});

test("a store that is there and cannot be read stops the work instead of being written anew, a damaged one counts as empty", async () => {
  const { place, io, look, check, left } = world({ a: "Done", b: "Kept" });
  await check([]);
  const read = io.read;
  io.read = async (path) => (path.endsWith(".unneeded.json") ? undefined : read(path));
  await assert.rejects(look(["a"]), /cannot be read/);
  io.read = read;
  assert.deepEqual(await check(["a"]), []);
  writeFileSync(join(place.folder, ".unneeded.json"), '{"judged": null}');
  assert.deepEqual([await check(["a"]), left()], [["a"], ["b"]]);
});

test("a fact whose file cannot be read is neither asked about nor deleted", async () => {
  const { io, asked, look, left, place } = world({ a: "Done", b: "Other" });
  const search = await look(["a"]);
  const read = io.read;
  io.read = async (at) => (at.endsWith("a.md") ? undefined : read(at));
  assert.deepEqual(await removed(search, place, io, NOW), []);
  asked.length = 0;
  await look([]);
  assert.doesNotMatch(asked.join(), /name="a"/);
  assert.deepEqual(left(), ["a", "b"]);
});

test("whatever does not name something looked at counts as someone's word, also where the head cannot be read", async () => {
  const { set, path, check, left } = world({ done: "Done" });
  set("named", "Port 8443", "", { basis: "Dana in the call of 2026-12-01" });
  set("empty", "Port 8444", "", { basis: "" });
  writeFileSync(path("folded"), '---\ntopic: t\nfact: "Ship on Friday"\nbasis: >\n  user, 2026-12-01: "on Friday"\n---\n');
  writeFileSync(path("late"), '\n---\ntopic: t\nfact: "Answer briefly"\nbasis: "read"\nalways: true\n---\n');
  assert.deepEqual(await check(["done", "named", "empty", "folded", "late"]), ["done"]);
  assert.deepEqual(left(), ["empty", "folded", "late", "named"]);
});

test("of two that say the same, two sessions at once leave one", async () => {
  const { place, io, look, left } = world({ a: "The port is 8443", b: "It is port 8443" });
  const [one, two] = [await look(["a"]), await look(["b"])];
  assert.deepEqual([await removed(one, place, io, NOW), await removed(two, place, io, NOW), left()], [["a"], [], ["b"]]);
  const { place: at, io: its, look: again, set, left: rest } = world({ a: "The port is 8443", b: "It is port 8443" });
  const late = await again(["a", "b"], ["a"]);
  set("b", "The host is new");
  assert.deepEqual([await removed(late, at, its, NOW), rest()], [[], ["a", "b"]], "what said it better says something else now");
});

test("one tied to a command since it was looked at is left alone", async () => {
  const { place, io, set, look } = world({ a: "Done" });
  const search = await look(["a"]);
  set("a", "Done", "", { more: 'commands: ["git push"]\n' });
  assert.deepEqual(await removed(search, place, io, NOW), []);
});

test("links between those of different parts keep none of them", async () => {
  const names = Array.from({ length: 60 }, (_, i) => `f${i}`);
  const { check, left } = world(Object.fromEntries(names.map((name, i) => [name, ["Done", `See [[f${(i + 30) % 60}]].`]])));
  assert.equal((await check(names)).length, 60);
  assert.deepEqual(left(), []);
});

test("an answer in another form settles nothing", async () => {
  for (const answer of ['[{"name": "a", "reason": "finished"}]', '[{"subject": "a"}]']) {
    const { place, io } = world({ a: "Done" });
    const errors = [];
    assert.deepEqual((await findUnneeded(place, io, async () => answer, (error) => errors.push(error))).judged, {});
    assert.equal(errors.length, 1);
  }
});

test("a link that cannot be rewritten is told and leaves the answers of the others, and one whose target stays is left", async () => {
  const { place, io, path, check, asked, errors, left } = world({ a: "Done", b: "Stuck", both: "Here", k1: ["One", "See [[a]], [[b]] and [[both]]."], k2: ["Two", "See [[a]]."] });
  mkdirSync(place.person, { recursive: true });
  writeFileSync(join(place.person, "both.md"), '---\nfact: "There"\nbasis: "read"\n---\n');
  const was = await printOf((await projectEntries(place, io)).get("k1"));
  writeFileSync(join(place.folder, ".check.json"), JSON.stringify({ done: 1, asks: [{ subject: "k1", says: "One", source: "x", quote: "y", now: null, was }] }));
  const { put, remove } = io;
  io.put = async (at, ...texts) => (at.endsWith("k2.md") ? Promise.reject(new Error("in use")) : put(at, ...texts));
  io.remove = async (at) => (at.endsWith("b.md") ? Promise.reject(new Error("stuck")) : remove(at));
  assert.deepEqual(await check(["a", "b", "both"]), ["a", "both"]);
  assert.deepEqual([left(), errors.sort()], [["b", "k1", "k2"], ["in use", "stuck"]]);
  assert.match(readFileSync(path("k1"), "utf8"), /See a, \[\[b\]\] and \[\[both\]\]\./);
  assert.match(await asksNote(place, io), /`k1` says "One"/);
  const before = asked.length;
  await check([]);
  assert.doesNotMatch(asked.slice(before).join(), /<fact name="k1">/);
});

test("one that rests on a note alone, or is marked as the person's, is never deleted, one marked as not theirs is", async () => {
  const { set, check, left } = world({});
  const basis = "Claude Code's memory `plan`, saved 2026-12-14";
  set("note", "On by default", "", { basis });
  set("marked", "Off by default", "", { basis: "read in the code", more: "person: true\n" });
  set("found", "Port 8443", "", { basis, more: "person: false\n" });
  assert.deepEqual(await check(["note", "marked", "found"]), ["found"]);
  assert.deepEqual(left(), ["marked", "note"]);
});
