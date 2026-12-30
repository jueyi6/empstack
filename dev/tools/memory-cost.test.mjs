import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addedNote, giveNote, heldBeside, heldNote, heldPick, mend, touchedNote } from "../../plugin/hooks/lib/memory-give.mjs";
import { pickedNote } from "../../plugin/hooks/lib/memory-pick.mjs";
import { agentNote, indexNote } from "../../plugin/hooks/lib/memory-start.mjs";
import { nodeIo } from "../tests/hooks/node-io.mjs";
import { notesIn, tally } from "./memory-cost.mjs";

const place = { folder: "/memory", replaced: "/replaced", roots: ["/app"], isWindows: false };
const io = nodeIo({});
const fact = (name, more = {}) => ({ name, path: `/memory/${name}.md`, topic: "t", fact: `about ${name}`, detail: "one\n\ntwo", basis: "measured", confirmed: "2026-12-01", isAlways: false, files: [], commands: [], prints: {}, ...more });
const given = (...names) => giveNote(names.map((name) => fact(name)), place, io);
const inside = (text) => notesIn(text).map(({ way, facts, isHeld }) => [way, facts.map(({ name }) => name), isHeld]);

let clock = 0;
const line = (type, more) => JSON.stringify({ type, timestamp: new Date(Date.UTC(2026, 11, 1) + clock++).toISOString(), ...more });
const context = (...content) => line("attachment", { attachment: { type: "hook_additional_context", content } });
const usage = { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 20 };
const request = (id, ...calls) => line("assistant", { message: { id, model: "claude-opus-5-6", usage, content: calls.map(([id, command, description]) => ({ type: "tool_use", id, name: "Bash", input: { command, description } })) } });
const refused = (tool_use_id, text) => line("user", { message: { content: [{ type: "tool_result", tool_use_id, is_error: true, content: `<tool_use_error>${text}</tool_use_error>` }] } });
const prompt = (content) => line("user", { message: { content } });
const compacted = () => line("system", { subtype: "compact_boundary" });
function told(...transcripts) {
  const all = tally();
  for (const lines of transcripts) {
    const read = all.transcript("main");
    lines.forEach(read);
  }
  return all.result();
}

test("every note that gives facts is found with its facts", async () => {
  const both = await given("a", "b");
  assert.deepEqual(inside(touchedNote(both, false)), [["file", ["a", "b"], false]]);
  assert.deepEqual(inside(heldNote(both, true)), [["command", ["a", "b"], true]]);
  assert.deepEqual(inside(heldPick(pickedNote(both, mend(false)))), [["request", ["a", "b"], true]]);
  assert.deepEqual(inside(heldBeside(["a"])), [["beside", [], true]]);
  assert.deepEqual(inside(`${addedNote(await given("a"))}\n${pickedNote(await given("b"), mend(false))}`), [["new", ["a"], false], ["request", ["b"], false]]);
  assert.deepEqual(inside("Context: 18k tokens in use"), []);
});

test("a start note gives the facts it tells whole, not the ones it only names", async () => {
  const few = [fact("a"), fact("b")];
  assert.deepEqual(inside(`empstack is a workflow.${await indexNote(few, place, io)}`), [["start", ["a", "b"], false]]);
  assert.deepEqual(inside(await agentNote(few, place, io)), [["start", ["a", "b"], false]]);
  const long = fact("long", { detail: "x".repeat(20_000) });
  assert.deepEqual(inside(await indexNote([fact("rule", { isAlways: true }), long], place, io)), [["start", ["rule"], false]]);
  assert.deepEqual(inside(await indexNote([long], place, io)), [["start", [], false]]);
});

test("a note's text is split between its facts and the words around them, and nothing after it counts", async () => {
  const text = heldNote(await given("a", "b"), false);
  const [{ facts, around }] = notesIn(`${text}\nAnother check's words`);
  // The words around keep one of the three line breaks between the four pieces.
  assert.equal(facts.reduce((sum, { chars }) => sum + chars, around) + 2, text.length);
});

test("a note is carried by each later request until a compaction", async () => {
  const note = context(touchedNote(await given("a"), false));
  const carried = (...lines) => told(lines).notes[0].carried;
  assert.equal(carried(note, request("m1")), 0, "the request it first goes with is its giving");
  assert.equal(carried(note, request("m1"), request("m1"), request("m2"), request("m3")), 2);
  assert.equal(carried(note, request("m1"), request("m2"), compacted(), request("m3")), 1);
});

test("what a forked session copied counts once, and its own requests carry the note too", async () => {
  const shared = [context(touchedNote(await given("a"), false)), request("m1")];
  const { notes } = told([...shared, request("m2")], [...shared, request("m3")]);
  assert.deepEqual(notes.map(({ carried }) => carried), [2]);
});

test("a held call sent again as it is costs the request that only sends it again", async () => {
  const held = heldNote(await given("a"), false);
  const outcome = (...lines) => {
    const { holds } = told([request("m1", ["t1", "git push", "Push"]), refused("t1", held), ...lines]);
    return holds.map(({ again, isAlone }) => [again?.id, isAlone]);
  };
  assert.deepEqual(outcome(request("m2", ["t2", "git push", "Push it now"])), [["m2", true]]);
  assert.deepEqual(outcome(request("m2", ["t2", "git push"], ["t3", "ls"])), [["m2", false]]);
  assert.deepEqual(outcome(request("m2", ["t2", "git push --dry-run"])), [[undefined, false]]);
  assert.deepEqual(outcome(prompt("go on"), request("m2", ["t2", "git push"])), [[undefined, false]], "a new request of the person");
});

test("calls held together and sent again together cost one request", async () => {
  const held = heldNote(await given("a"), false);
  const { holds, extra } = told([request("m1", ["t1", "git push"], ["t2", "git tag x"]), refused("t1", held), refused("t2", held), request("m2", ["t3", "git push"], ["t4", "git tag x"])]);
  assert.deepEqual([holds.length, extra.length], [2, 1]);
});

const tool = fileURLToPath(new URL("memory-cost.mjs", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [tool, ...args], { encoding: "utf8" });

test("the command reads a folder, subagents included, and prints facts and the cost of sending again", async () => {
  const folder = mkdtempSync(join(tmpdir(), "empstack-memory-cost-"));
  const agent = join(folder, "S1", "subagents", "agent-a1.jsonl");
  mkdirSync(dirname(agent), { recursive: true });
  writeFileSync(join(folder, "S1.jsonl"), [request("m1", ["t1", "git push"]), refused("t1", heldNote(await given("push"), false)), request("m2", ["t2", "git push"]), request("m3")].join("\n"));
  writeFileSync(agent, [context(touchedNote(await given("push"), true)), request("m4")].join("\n"));
  const { status, stdout, stderr } = run(folder);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^2 of 2 transcripts/);
  assert.match(stdout, /^push\s+2\s+0\s+0\s+0\s+1\s+1\s+\d+\s+\d+$/m);
  assert.match(stdout, /^1 call held: 1 sent again as it was \(8 tokens written again\), 0 not/m);
  // 10 fresh, 100 written and 1,000 read at $4, $5 and $0.20 a million, 20 out at $20.
  assert.match(stdout, /1 request only to send again: 10 fresh, 100 cache write, 1,000 cache read, 20 output tokens, \$0\.0011/);
});

test("the facts with the most tokens are listed, and how many more there are", async () => {
  const folder = mkdtempSync(join(tmpdir(), "empstack-memory-cost-"));
  const notes = [await given("a", "b", "c"), await given("b", "c"), await given("c")].map((text) => context(touchedNote(text, false)));
  writeFileSync(join(folder, "S1.jsonl"), notes.join("\n"));
  const top = run(folder, "--top", "1").stdout;
  assert.match(top, /^c +3 /m);
  assert.doesNotMatch(top, /^[ab] /m);
  assert.match(top, /^2 more facts: --top 3$/m);
  const all = run(folder).stdout;
  assert.match(all, /^a +1 /m);
  assert.doesNotMatch(all, /more fact/);
  assert.equal(run(folder, "--top", "0").status, 2);
});

test("a transcript without a note is counted and adds nothing", () => {
  const folder = mkdtempSync(join(tmpdir(), "empstack-memory-cost-"));
  writeFileSync(join(folder, "S1.jsonl"), request("m1", ["t1", "git push"]));
  assert.equal(run(folder).stdout, "0 of 1 transcript with notes of the memory; tokens est (chars/4)\n");
});

test("without a folder that exists the command says what it takes", () => {
  for (const args of [[], [join(tmpdir(), "empstack-not-there")]]) {
    const { status, stderr } = run(...args);
    assert.equal(status, 2);
    assert.match(stderr, /memory-cost\.mjs <folder>/);
  }
});
