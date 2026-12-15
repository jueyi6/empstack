import { test } from "node:test";
import assert from "node:assert/strict";
import { SESSIONS, foldListing, foldedListing, recordCall, recordSession } from "../../../plugin/hooks/lib/skill-listing.mjs";

const HEAD = "The following skills are available for use with the Skill tool:\n\n";
const listing = (...lines) => HEAD + lines.join("\n");
const LISTING = listing(
  "- docx: Use this skill whenever the user wants Word documents.",
  "- claude-api: Reference for the Claude API.",
  "TRIGGER — read FIRST whenever the prompt names Claude.",
  "- dataviz",
  "- empstack:diagram: Draw a flow as a picture.",
  "- simplify: Review the changed code.",
);
const NAMES = new Set(["docx", "claude-api", "dataviz", "empstack:diagram", "simplify"]);

// Every call waits a turn, so calls at once interleave as they do in the module.
const world = () => {
  const files = new Map();
  const tick = () => new Promise((done) => setImmediate(done));
  return {
    files,
    read: async (path) => (await tick(), files.get(path)),
    write: async (path, text) => (await tick(), void files.set(path, text)),
    exists: async (path) => files.has(path),
    remove: async (path) => void files.delete(path),
    list: async (dir) => [...files.keys()].filter((f) => f.startsWith(`${dir}/`) && !f.slice(dir.length + 1).includes("/")).map((f) => ({ name: f.slice(dir.length + 1), mtime: 0 })),
  };
};
const DIR = "/state/repos/repo-1/skills";
const record = (io, sid, at, calls = []) => io.files.set(`${DIR}/${sid}.json`, JSON.stringify({ at, calls }));
const earlier = (io, calls = {}) => {
  for (let i = 0; i < SESSIONS; i++) record(io, `old-${i}`, 1000 + i, calls[i] ?? []);
};
const fold = (io, text = LISTING) => foldedListing(text, DIR, "now", io, { names: NAMES, own: "empstack" });

test("a skill folded keeps its `- name` line alone, its description's further lines with it, and every other line stays", () => {
  const folded = foldListing(LISTING, (name) => name === "docx" || name === "claude-api");
  assert.equal(folded, listing("- docx", "- claude-api", "- dataviz", "- empstack:diagram: Draw a flow as a picture.", "- simplify: Review the changed code."));
});

test("a listing in another shape passes through as it came", () => {
  const all = () => true;
  for (const text of [
    LISTING.replace("The following skills", "These skills"),
    LISTING.replace(/\n/g, "\r\n"),
    HEAD + "Skills:\n- docx: Word documents.",
    "",
  ])
    assert.equal(foldListing(text, all), text);
});

test("a `- ` line inside a description ends what folding drops, and one not a skill's name never folds", () => {
  const text = listing("- docx: Word documents.", "- the user asks for a memo", "- simplify: Review code.", "- note: a line of simplify's description.", "- dataviz");
  const folded = foldListing(text, (name) => name === "docx");
  assert.equal(folded, listing("- docx", "- the user asks for a memo", "- simplify: Review code.", "- note: a line of simplify's description.", "- dataviz"));
});

test("a name that starts more than one line never folds, so a line of a description that names a skill stays as it is", () => {
  const text = listing("- simplify: Review code. Before it:", "- docx: run first on Word files.", "- docx: Word documents.", "- pdf: PDF files.");
  assert.equal(foldListing(text, (name) => name === "docx" || name === "pdf"), listing("- simplify: Review code. Before it:", "- docx: run first on Word files.", "- docx: Word documents.", "- pdf"));
});

test("what follows the entries after a blank line stays, even after a folded entry", () => {
  const text = LISTING + "\n\nA script loads one with `await tools.Skill({skill: \"name\"})`.";
  assert.equal(foldListing(text, (name) => name === "simplify"), text.replace("- simplify: Review the changed code.", "- simplify"));
});

test(`nothing folds until ${SESSIONS} earlier sessions of the repository are recorded`, async () => {
  const io = world();
  for (let i = 0; i < SESSIONS - 1; i++) record(io, `old-${i}`, 1000 + i);
  record(io, "now", 5000);
  assert.equal(await fold(io), LISTING, "this session does not count");
  record(io, `old-${SESSIONS - 1}`, 900);
  assert.equal(await fold(io), listing("- docx", "- claude-api", "- dataviz", "- empstack:diagram: Draw a flow as a picture.", "- simplify"));
});

test("a skill called in any of the last sessions keeps its description, by its listed name or the bare one; empstack's own never fold", async () => {
  const io = world();
  earlier(io, { 3: ["docx"], 19: ["api"] });
  assert.equal(await fold(io), LISTING.replace("- simplify: Review the changed code.", "- simplify").replace("- claude-api: Reference for the Claude API.\nTRIGGER — read FIRST whenever the prompt names Claude.", "- claude-api"));
  const bare = world();
  earlier(bare, { 0: ["docx"], 1: ["simplify"] });
  const named = new Set([...NAMES, "anthropic-skills:docx"]);
  assert.equal(await foldedListing(listing("- anthropic-skills:docx: Word.", "- simplify: Review."), DIR, "now", bare, { names: named, own: "empstack" }), listing("- anthropic-skills:docx: Word.", "- simplify: Review."));
});

test("only the newest sessions count, and a name the session's commands do not list never folds", async () => {
  const io = world();
  earlier(io);
  record(io, "oldest", 1, ["simplify", "docx"]);
  const folded = await foldedListing(LISTING, DIR, "now", io, { names: new Set(["simplify"]), own: "empstack" });
  assert.equal(folded, LISTING.replace("- simplify: Review the changed code.", "- simplify"));
});

test("a session is recorded once, with its calls, the bare name of a slash spelling, each name once", async () => {
  const io = world();
  await recordSession(DIR, "s1", io, 10);
  await Promise.all([recordCall(DIR, "s1", io, "docx", 11), recordCall(DIR, "s1", io, "/simplify", 12), recordCall(DIR, "s1", io, "docx", 13)]);
  await recordSession(DIR, "s1", io, 20);
  assert.deepEqual(JSON.parse(io.files.get(`${DIR}/s1.json`)), { at: 10, calls: ["docx", "simplify"] });
  await recordCall(DIR, "s2", io, "pdf", 30);
  assert.deepEqual(JSON.parse(io.files.get(`${DIR}/s2.json`)), { at: 30, calls: ["pdf"] }, "a session begun before the record began");
});

test(`a new session leaves the ${SESSIONS * 2} newest records and removes older ones`, async () => {
  const io = world();
  for (let i = 0; i < SESSIONS * 2 + 3; i++) record(io, `old-${i}`, 100 + i);
  await recordSession(DIR, "new", io, 9999);
  const left = [...io.files.keys()].map((f) => f.slice(DIR.length + 1)).sort();
  assert.equal(left.length, SESSIONS * 2);
  assert.ok(left.includes("new.json") && !left.includes("old-0.json") && !left.includes("old-3.json") && left.includes("old-4.json"));
});

test("past the limit, records that cannot be read go first", async () => {
  const io = world();
  for (let i = 0; i < SESSIONS * 2; i++) record(io, `old-${i}`, 100 + i);
  io.files.set(`${DIR}/broken.json`, "{");
  await recordSession(DIR, "new", io, 9999);
  const left = [...io.files.keys()].map((f) => f.slice(DIR.length + 1));
  assert.equal(left.length, SESSIONS * 2);
  assert.ok(!left.includes("broken.json") && !left.includes("old-0.json") && left.includes("old-1.json") && left.includes("new.json"));
});

test("a record that cannot be read counts as no session", async () => {
  const io = world();
  earlier(io);
  io.files.set(`${DIR}/old-0.json`, "{");
  assert.equal(await fold(io), LISTING);
});
