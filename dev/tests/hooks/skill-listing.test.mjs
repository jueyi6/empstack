import { test } from "node:test";
import assert from "node:assert/strict";
import { SESSIONS, pruneListing, prunedListing, recordCall, recordSession } from "../../../plugin/hooks/lib/skill-listing.mjs";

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

// Every call waits a turn, so calls at once interleave as they do in the module. Records are only replaced whole.
const world = () => {
  const files = new Map();
  const mtimes = new Map();
  const tick = () => new Promise((done) => setImmediate(done));
  return {
    files,
    mtimes,
    read: async (path) => (await tick(), files.get(path)),
    replace: async (path, text) => (await tick(), void files.set(path, text)),
    exists: async (path) => files.has(path),
    remove: async (path) => void files.delete(path),
    list: async (dir) => [...files.keys()].filter((f) => f.startsWith(`${dir}/`) && !f.slice(dir.length + 1).includes("/")).map((f) => ({ name: f.slice(dir.length + 1), mtime: mtimes.get(f) ?? 0 })),
  };
};
const HOUR = 60 * 60 * 1000;
const DIR = "/state/repos/repo-1/skills";
const record = (io, sid, at, calls = []) => io.files.set(`${DIR}/${sid}.json`, JSON.stringify({ at, calls }));
const earlier = (io, calls = {}) => {
  for (let i = 0; i < SESSIONS; i++) record(io, `old-${i}`, 1000 + i, calls[i] ?? []);
};
const prune = (io, text = LISTING) => prunedListing(text, DIR, "now", io, { skills: NAMES, own: "empstack" });

test("a skill pruninged keeps its `- name` line alone, its description's further lines with it, and every other line stays", () => {
  const pruned = pruneListing(LISTING, (name) => name === "docx" || name === "claude-api");
  assert.equal(pruned, listing("- docx", "- claude-api", "- dataviz", "- empstack:diagram: Draw a flow as a picture.", "- simplify: Review the changed code."));
});

test("a listing in another shape passes through as it came", () => {
  const all = () => true;
  for (const text of [
    LISTING.replace("The following skills", "These skills"),
    LISTING.replace(/\n/g, "\r\n"),
    HEAD + "Skills:\n- docx: Word documents.",
    "",
  ])
    assert.equal(pruneListing(text, all), text);
});

test("a `- ` line inside a description ends what pruning drops, and one not a skill's name is never pruned", () => {
  const text = listing("- docx: Word documents.", "- the user asks for a memo", "- simplify: Review code.", "- note: a line of simplify's description.", "- dataviz");
  const pruned = pruneListing(text, (name) => name === "docx");
  assert.equal(pruned, listing("- docx", "- the user asks for a memo", "- simplify: Review code.", "- note: a line of simplify's description.", "- dataviz"));
});

test("a name that starts more than one line is never pruned, so a line of a description that names a skill stays as it is", () => {
  const text = listing("- simplify: Review code. Before it:", "- docx: run first on Word files.", "- docx: Word documents.", "- pdf: PDF files.");
  assert.equal(pruneListing(text, (name) => name === "docx" || name === "pdf"), listing("- simplify: Review code. Before it:", "- docx: run first on Word files.", "- docx: Word documents.", "- pdf"));
});

test("a name that also starts a line of its own or under another prefix counts as said twice, so neither line is pruned", () => {
  const text = listing("- pdf: PDF files. Before it:", "- dataviz: run it on the charts.", "- dataviz", "- simplify: Review code. Also:", "- docx: Word files first.", "- anthropic-skills:docx: Word documents.", "- xlsx: Sheets.");
  const pruned = pruneListing(text, (name) => name !== "pdf" && name !== "simplify");
  assert.equal(pruned, text.replace("- xlsx: Sheets.", "- xlsx"));
});

test("what follows the entries after a blank line stays, even after a pruned entry", () => {
  const text = LISTING + "\n\nA script loads one with `await tools.Skill({skill: \"name\"})`.";
  assert.equal(pruneListing(text, (name) => name === "simplify"), text.replace("- simplify: Review the changed code.", "- simplify"));
});

test(`nothing is pruned until ${SESSIONS} earlier sessions of the repository are recorded`, async () => {
  const io = world();
  for (let i = 0; i < SESSIONS - 1; i++) record(io, `old-${i}`, 1000 + i);
  record(io, "now", 5000);
  assert.equal(await prune(io), LISTING, "this session does not count");
  record(io, `old-${SESSIONS - 1}`, 900);
  assert.equal(await prune(io), listing("- docx", "- claude-api", "- dataviz", "- empstack:diagram: Draw a flow as a picture.", "- simplify"));
});

test("a skill called in any of the last sessions keeps its description, by its listed name or the bare one; empstack's own are never pruned", async () => {
  const io = world();
  earlier(io, { 3: ["docx"], 19: ["api"] });
  assert.equal(await prune(io), LISTING.replace("- simplify: Review the changed code.", "- simplify").replace("- claude-api: Reference for the Claude API.\nTRIGGER — read FIRST whenever the prompt names Claude.", "- claude-api"));
  const bare = world();
  earlier(bare, { 0: ["docx"], 1: ["simplify"] });
  const synced = listing("- anthropic-skills:docx: Word.", "- anthropic-skills:pdf: PDF.", "- simplify: Review.");
  const skills = new Set([...NAMES, "pdf"]);
  assert.equal(await prunedListing(synced, DIR, "now", bare, { skills, own: "empstack" }), synced.replace("- anthropic-skills:pdf: PDF.", "- anthropic-skills:pdf"), "a synced skill, which the breakdown names bare");
});

test("only the newest sessions count, and a name that is no skill of the session is never pruned", async () => {
  const io = world();
  earlier(io);
  record(io, "oldest", 1, ["simplify", "docx"]);
  const pruned = await prunedListing(LISTING, DIR, "now", io, { skills: new Set(["simplify"]), own: "empstack" });
  assert.equal(pruned, LISTING.replace("- simplify: Review the changed code.", "- simplify"));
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
  await recordSession(DIR, "new", io, 2 * HOUR);
  const left = [...io.files.keys()].map((f) => f.slice(DIR.length + 1));
  assert.equal(left.length, SESSIONS * 2);
  assert.ok(!left.includes("broken.json") && !left.includes("old-0.json") && left.includes("old-1.json") && left.includes("new.json"));
});

test("past the limit, a record changed in the last hour stays though it cannot be read, as another session may be writing it", async () => {
  const io = world();
  for (let i = 0; i < SESSIONS * 2; i++) record(io, `old-${i}`, 100 + i);
  io.files.set(`${DIR}/busy.json`, "");
  io.mtimes.set(`${DIR}/busy.json`, 2 * HOUR - 60_000);
  await recordSession(DIR, "new", io, 2 * HOUR);
  const left = [...io.files.keys()].map((f) => f.slice(DIR.length + 1));
  assert.ok(left.includes("busy.json") && !left.includes("old-0.json") && left.includes("old-1.json") && left.includes("new.json"));
  assert.equal(left.length, SESSIONS * 2 + 1);
});

test("a record that cannot be read counts as no session", async () => {
  const io = world();
  earlier(io);
  io.files.set(`${DIR}/old-0.json`, "{");
  assert.equal(await prune(io), LISTING);
});

test("a session count set lower prunes after that many earlier sessions", async () => {
  const io = world();
  for (let i = 0; i < 5; i++) record(io, `old-${i}`, 1000 + i);
  const pruned = (sessions) => prunedListing(LISTING, DIR, "now", io, { skills: NAMES, own: "empstack", sessions });
  assert.equal(await pruned(undefined), LISTING);
  assert.notEqual(await pruned(5), LISTING);
});

test("a session count set higher keeps twice that many records", async () => {
  const io = world();
  for (let i = 0; i < SESSIONS * 3; i++) record(io, `old-${i}`, 100 + i);
  await recordSession(DIR, "new", io, 9999, SESSIONS + 10);
  assert.equal(io.files.size, (SESSIONS + 10) * 2);
});
