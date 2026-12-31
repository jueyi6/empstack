import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { answered, findUnneeded, offer, offeredNow } from "../../../plugin/hooks/lib/memory-unneeded.mjs";
import { asksNote, printOf } from "../../../plugin/hooks/lib/memory-check.mjs";
import { projectEntries } from "../../../plugin/hooks/lib/memory.mjs";
import { nodeIo } from "./node-io.mjs";

const NOW = new Date(2026, 11, 28, 9, 30);
function world(facts) {
  const root = mkdtempSync(join(tmpdir(), "unneeded-"));
  const place = { folder: join(root, "memory", "repo"), person: join(root, "memory", "person"), replaced: join(root, "replaced"), roots: [root], isWindows: process.platform === "win32" };
  const io = nodeIo();
  io.put ??= async (path, was, text) => ((await io.read(path)) === was ? io.replace(path, text) : Promise.reject(new Error("changed meanwhile")));
  mkdirSync(place.folder, { recursive: true });
  const path = (subject) => join(place.folder, `${subject}.md`);
  const set = (subject, fact, detail = "") => writeFileSync(path(subject), `---\ntopic: t\nfact: "${fact}"\nbasis: "read"\nconfirmed: 2026-12-01\n---\n${detail && `\n${detail}\n`}`);
  for (const [subject, fact] of Object.entries(facts)) set(subject, ...[fact].flat());
  const asked = [];
  const search = async (...names) => {
    const ask = async (prompt) => (asked.push(prompt), `Here:\n${JSON.stringify(names.map((subject) => ({ subject, why: "finished" })))}`);
    await offer(await findUnneeded(place, io, ask, "Korean"), place, io);
    return (await offeredNow(place, io)).map(({ subject }) => subject);
  };
  return { place, io, path, set, asked, search };
}

test("what a model names is offered, each fact is judged once, and again when it changes", async () => {
  const { set, asked, search } = world({ done: "The port is finished", rule: "Push only when asked" });
  assert.deepEqual(await search("done", "nobody"), ["done"]);
  assert.match(asked[0], /in Korean[^]*<fact name="rule">\nfact: Push only when asked/);
  assert.deepEqual([await search("rule"), asked.length], [["done"], 1], "nothing is new, so nothing is asked");
  set("done", "The port moved to 8443");
  assert.deepEqual(await search(), [], "what says something else now was not judged");
  assert.doesNotMatch(asked[1], /Push only/);
});

test("one that the person keeps is never offered again, one they delete goes with its text kept and no link left to it", async () => {
  const { place, io, path, asked, search } = world({ a: "Done", b: "Gone", c: ["Stays", "See [[a]] and [[b]]."] });
  await search("a", "b");
  assert.equal(await answered(["a"], false, place, io, NOW), 1);
  assert.equal(existsSync(path("a")), true);
  assert.equal(await answered(["b", "c"], true, place, io, NOW), 1, "only what is offered");
  assert.deepEqual([existsSync(path("b")), existsSync(path("c"))], [false, true]);
  assert.match(readFileSync(path("c"), "utf8"), /See \[\[a\]\] and b\./);
  assert.match(readFileSync(join(place.replaced, readdirSync(place.replaced)[0]), "utf8"), /deleted by the person[^]*Gone/);
  assert.deepEqual(await search("a"), []);
  assert.doesNotMatch(asked[1] ?? "", /name="a"/);
});

test("a fact that changed since it was offered is not deleted", async () => {
  const { place, io, path, set, search } = world({ a: "Done" });
  await search("a");
  set("a", "It is back");
  assert.equal(await answered(["a"], true, place, io, NOW), 0);
  assert.equal(existsSync(path("a")), true);
});

test("a batch whose answer cannot be read is asked about again, and the others count", async () => {
  const { place, io } = world(Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`f${i}`, ["Fact", "x".repeat(1400)]])));
  const errors = [];
  let calls = 0;
  await offer(await findUnneeded(place, io, async () => (calls++ ? "[]" : "sorry"), "English", (error) => errors.push(error)), place, io);
  assert.deepEqual([calls, errors.length], [2, 1]);
  await findUnneeded(place, io, async () => (calls++, "[]"));
  assert.equal(calls, 3);
});

test("a link that becomes a plain name changes no answer: a kept fact stays kept, an offered one offered, an open question open", async () => {
  const { place, io, search } = world({ b: "Gone", kept: ["Kept", "See [[b]]."], offered: ["Offered", "See [[b]]."] });
  await search("b", "kept", "offered");
  await answered(["kept"], false, place, io, NOW);
  const was = await printOf((await projectEntries(place, io)).get("kept"));
  writeFileSync(join(place.folder, ".check.json"), JSON.stringify({ done: 1, asks: [{ subject: "kept", says: "Kept", source: "x", quote: "y", now: null, was }] }));
  await answered(["b"], true, place, io, NOW);
  assert.deepEqual(await search("kept"), ["offered"]);
  assert.match(await asksNote(place, io), /`kept` says "Kept"/);
});

test("a store that is there and cannot be read stops the work instead of being written anew", async () => {
  const { place, io, search } = world({ a: "Done", b: "Kept" });
  await search("a", "b");
  const read = io.read;
  io.read = async (path) => (path.endsWith(".unneeded.json") ? undefined : read(path));
  await assert.rejects(answered(["b"], false, place, io, NOW), /cannot be read/);
  io.read = read;
  assert.deepEqual((await offeredNow(place, io)).map(({ subject }) => subject), ["a", "b"]);
});

test("a fact kept while a second search was asking is not offered by it, and an edit meanwhile leaves it unjudged", async () => {
  const { place, io, set, search } = world({ a: "Done", b: "Old" });
  const late = await findUnneeded(place, io, async () => {
    set("b", "New");
    return '[{"subject": "a", "why": "x"}, {"subject": "a", "why": "twice"}, {"subject": "b", "why": "x"}]';
  });
  assert.deepEqual(late.found.map(({ subject }) => subject), ["a", "b"], "each once");
  await search("a");
  await answered(["a"], false, place, io, NOW);
  await offer(late, place, io);
  assert.deepEqual(await offeredNow(place, io), []);
});

test("a fact whose file cannot be read is neither asked about nor deleted", async () => {
  const { place, io, path, asked, search } = world({ a: "Done", b: "Other" });
  await search("a");
  const read = io.read;
  io.read = async (at) => (at.endsWith("a.md") ? undefined : read(at));
  assert.equal(await answered(["a"], true, place, io, NOW), 0);
  writeFileSync(path("c"), '---\nfact: "C"\nbasis: "read"\n---\n');
  io.read = async (at) => (at.endsWith("c.md") ? undefined : read(at));
  await search();
  assert.equal(asked.length, 1);
  assert.equal(existsSync(path("a")), true);
});

test("links from the person's own facts go too, both files of one subject are shown, and any name can be one", async () => {
  const { place, io, set, search } = world({ "db-port": "One", constructor: "Done" });
  set("db_port", "Two");
  mkdirSync(place.person, { recursive: true });
  const mine = join(place.person, "mine.md");
  writeFileSync(mine, '---\nfact: "Mine"\nbasis: "read"\n---\n\nSee [[db-port]].\n');
  await search("db-port", "constructor");
  set("later", "New");
  assert.deepEqual((await search()).sort(), ["constructor", "db-port"]);
  assert.match((await offeredNow(place, io)).find(({ subject }) => subject === "db-port").fact, /One.*Two|Two.*One/);
  await answered(["db-port"], true, place, io, NOW);
  assert.match(readFileSync(mine, "utf8"), /See db-port\./);
});

test("a damaged store counts as an empty one", async () => {
  const { place, search } = world({ a: "Done" });
  writeFileSync(join(place.folder, ".unneeded.json"), '{"judged": null, "offered": 3}');
  assert.deepEqual(await search("a"), ["a"]);
});
