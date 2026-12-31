import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isTheirs, parts } from "../../../plugin/hooks/lib/memory.mjs";
import { settled } from "../../../plugin/hooks/lib/memory-whose.mjs";
import { nodeIo } from "./node-io.mjs";

const NOTE = "Claude Code's memory `plan`, saved 2026-12-14";

test("the name of the note a fact was taken over from is no look at the code", () => {
  for (const [basis, isPerson, wanted] of [
    [NOTE, undefined, true],
    ["Claude Code's memory `plan`, `code-review`, `test`", undefined, true],
    [`${NOTE}; docs/reference.md, checked 2026-12-28`, undefined, true],
    [`${NOTE}, which keeps what the person told, not in their words`, false, true],
    [`Measured over 12 runs; ${NOTE}`, undefined, true],
    [`Measured over 12 runs; ${NOTE}`, false, false],
    ["Triage. Claude Code's memory `plan`, saved 2026-12-14", undefined, true],
    ["Taken from Claude Code's memory `plan`", undefined, true],
    ["Claude Code's memory `a`, saved 2026-12-14, `code-review`, saved 2026-12-15", undefined, true],
    ["As Claude Code has it", undefined, true],
    ["Seen in the log of 2.1.358", undefined, false],
    [`Skill triage 2026-12-08, user decided each item; ${NOTE}`, false, true],
    [`user: "on"; ${NOTE}`, undefined, true],
    [NOTE, false, false],
    ["Seen in the log of 2.1.358", true, true],
    ["", undefined, true],
  ])
    assert.equal(isTheirs({ basis, isPerson }), wanted, `${basis} ${isPerson}`);
});

function world(facts, notes = {}) {
  const root = mkdtempSync(join(tmpdir(), "whose-"));
  const place = { folder: join(root, "memory", "repo"), person: join(root, "memory", "person"), replaced: join(root, "replaced"), roots: [root], isWindows: process.platform === "win32" };
  const source = join(root, "notes");
  const io = nodeIo();
  io.put = async (path, was, text) => ((await io.read(path)) === was ? io.replace(path, text) : Promise.reject(new Error("changed meanwhile")));
  for (const dir of [place.folder, source]) mkdirSync(dir, { recursive: true });
  const path = (subject) => join(place.folder, `${subject}.md`);
  const set = (subject, basis, eol = "\n") => writeFileSync(path(subject), ["---", "topic: t", `fact: "About ${subject}"`, `basis: ${JSON.stringify(basis)}`, "confirmed: 2026-12-01", "---", ""].join(eol));
  for (const [subject, basis] of Object.entries(facts)) set(subject, basis);
  for (const [name, text] of Object.entries(notes)) writeFileSync(join(source, `${name}.md`), text);
  const asked = [];
  const errors = [];
  const run = (answer, locked) => settled(place, source, io, async (prompt) => (asked.push(prompt), typeof answer === "function" ? answer(prompt) : JSON.stringify(answer)), locked, (error) => errors.push(error.message));
  const mark = (subject) => parts(readFileSync(path(subject), "utf8")).isPerson;
  return { place, io, path, set, asked, errors, run, mark };
}

test("each fact whose origin is only a note is marked once by what the note says", async () => {
  const { run, mark, asked, path } = world({ on: NOTE, port: NOTE, said: 'user: "yes"', seen: "Read in the log", measured: `Measured in 3 runs; ${NOTE}` }, { plan: "---\ntype: feedback\n---\nDefault on, the user's choice. The port is 8443." });
  await run({ person: ["on"], others: ["port", "measured", "seen"] });
  assert.deepEqual([mark("on"), mark("port"), mark("measured"), mark("said"), mark("seen")], [true, false, false, undefined, undefined]);
  assert.equal(asked.length, 2);
  assert.match(asked[0], /<note name="plan" type="feedback">[^]*the user's choice[^]*<fact name="on">/);
  assert.match(readFileSync(path("on"), "utf8"), /^---\nperson: true\ntopic: t\nfact: "About on"\n/);
  await run({ person: [], others: [] });
  assert.equal(asked.length, 2, "nothing is left to ask");
});

test("a fact the answer leaves out or names twice counts as the person's, one whose note is gone stays unmarked and so protected", async () => {
  const { run, mark, asked, errors } = world({ out: NOTE, twice: NOTE, gone: "Claude Code's memory `lost`, saved 2026-12-14", ok: NOTE }, { plan: "Text." });
  await run({ person: ["twice"], others: ["twice", "ok"] });
  assert.deepEqual([mark("out"), mark("twice"), mark("gone"), mark("ok")], [true, true, undefined, false]);
  assert.doesNotMatch(asked[0], /<fact name="gone">/);
  assert.deepEqual(errors, []);
  await run({ person: [], others: ["out", "gone"] });
  assert.equal(asked.length, 2, "no question is paid for twice");
});

test("one from two notes is the person's if either says so, and only both make it no one's", async () => {
  const both = "Claude Code's memory `a`, `b`, saved 2026-12-14";
  const { run, mark, asked } = world({ one: both, none: both, half: "Claude Code's memory `a`, `lost`, saved 2026-12-14" }, { a: "Note A.", b: "Note B." });
  await run((prompt) => JSON.stringify(/Note A/.test(prompt) ? { person: [], others: ["one", "none", "half"] } : { person: ["one"], others: ["none"] }));
  assert.equal(asked.length, 4);
  assert.deepEqual([mark("one"), mark("none"), mark("half")], [true, false, true], "with one note gone nobody can say that it was not theirs");
  await run({ person: [], others: ["half"] });
  assert.equal(asked.length, 4);
});

test("a call that fails is told and leaves its facts for the next check, and so does an edit meanwhile", async () => {
  const { run, mark, errors, set } = world({ x: "Claude Code's memory `a`, saved 2026-12-14", y: "Claude Code's memory `b`, saved 2026-12-14", z: "Claude Code's memory `b`, saved 2026-12-14" }, { a: "Note A.", b: "Note B." });
  await run((prompt) => {
    if (/Note A/.test(prompt)) return "sorry";
    set("z", 'user: "no"');
    return '{"person": [], "others": ["y", "z"]}';
  });
  assert.deepEqual([errors.length, mark("x"), mark("y"), mark("z")], [1, undefined, false, undefined]);
});

test("lines that end as on Windows keep their ends, and a memory with no notes left asks nobody", async () => {
  const { set, run, mark, path } = world({}, { plan: "Text." });
  set("crlf", NOTE, "\r\n");
  await run({ person: [], others: ["crlf"] });
  assert.equal(mark("crlf"), false);
  assert.doesNotMatch(readFileSync(path("crlf"), "utf8"), /[^\r]\n/);
  const { run: again, asked } = world({ x: NOTE });
  await again({ person: [], others: ["x"] });
  assert.equal(asked.length, 0);
});

test("a fact is no longer the person's only when two looks at its note say so", async () => {
  const { run, mark, asked } = world({ a: NOTE, b: NOTE, c: NOTE }, { plan: "Text." });
  await run(() => JSON.stringify(asked.length === 1 ? { person: ["c"], others: ["a", "b"] } : { person: ["b"], others: ["a"] }));
  assert.deepEqual([mark("a"), mark("b"), mark("c"), asked.length], [false, true, true, 2]);
  assert.doesNotMatch(asked[1], /<fact name="c">/);
});

test("when the second look fails, the facts it was asked about stay unmarked", async () => {
  const { run, mark, asked, errors } = world({ a: NOTE }, { plan: "Text." });
  await run(() => (asked.length === 1 ? '{"person": [], "others": ["a"]}' : "sorry"));
  assert.deepEqual([mark("a"), errors.length], [undefined, 1]);
});
