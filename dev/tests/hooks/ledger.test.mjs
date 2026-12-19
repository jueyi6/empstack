// The usage ledger a session leaves in the state folder, through the module's own events.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { note, prune } from "../../../plugin/hooks/lib/entry.mjs";
import { ledger } from "../../../plugin/hooks/lib/ledger.mjs";
import { events, runGuard, testIo } from "./run.mjs";

const lines = (...rows) => rows.map((row) => `${JSON.stringify(row)}\n`).join("");
const shown = { type: "attachment", entrypoint: "cli", cwd: "/work", attachment: { type: "hook_additional_context", content: [note("/p")] } };
const typed = { type: "user", message: { content: "Fix the bug" } };
const called = { type: "assistant", message: { id: "m1", model: "claude-x", content: [{ type: "tool_use", id: "t1", name: "Skill", input: { skill: "empstack:empstack" } }] } };

function lab() {
  const dir = mkdtempSync(join(tmpdir(), "empstack-ledger-"));
  const transcript_path = join(dir, "S1.jsonl");
  const env = { EMPSTACK_STATE_DIR: join(dir, "state") };
  const file = join(dir, "state", "ledger", "S1.jsonl");
  mkdirSync(join(dir, "state", "ledger"), { recursive: true });
  return {
    dir, transcript_path, file,
    fire: (event) => assert.equal(runGuard({ ...events[event], session_id: "S1", transcript_path, hook_event_name: event }, env).code, 0),
    rows: () => readFileSync(file, "utf8").trim().split("\n").map((row) => JSON.parse(row)),
  };
}

test("a finished turn leaves what was shown and what was followed", () => {
  const l = lab();
  writeFileSync(l.transcript_path, lines(shown, typed, called));
  l.fire("Stop");
  const [head, ...rows] = l.rows();
  assert.deepEqual({ ...head, v: typeof head.v }, { k: "session", v: "string", entry: "cli", model: "claude-x", cwd: "/work" });
  assert.deepEqual(rows.map(({ k, cue, n }) => [k, cue, n]), [["shown", "session-note", 0], ["used", "session-note", 0], ["calls", undefined, undefined]]);
});

test("without the ledger folder nothing is written", () => {
  const l = lab();
  rmSync(join(l.dir, "state", "ledger"), { recursive: true });
  writeFileSync(l.transcript_path, lines(shown, typed, called));
  l.fire("Stop");
  assert.equal(existsSync(l.file), false);
});

test("a later process adds the next turn and counts none twice", () => {
  const l = lab();
  writeFileSync(l.transcript_path, lines(shown, typed));
  l.fire("Stop");
  appendFileSync(l.transcript_path, lines(called));
  l.fire("SessionEnd");
  assert.deepEqual(l.rows().map(({ k }) => k), ["session", "shown", "used", "calls"]);
});

test("a subagent's transcript counts under its id", () => {
  const l = lab();
  writeFileSync(l.transcript_path, lines(shown, typed));
  const agents = join(l.dir, "S1", "subagents");
  mkdirSync(agents, { recursive: true });
  const contract = { type: "attachment", attachment: { type: "hook_additional_context", content: ["[empstack worker contract] Start your final report with a `Status: done|partial|blocked` line."] } };
  writeFileSync(join(agents, "agent-a1.jsonl"), lines(contract, { type: "assistant", message: { id: "m2", content: [{ type: "text", text: "Status: done\n\nFixed." }] } }));
  l.fire("Stop");
  assert.deepEqual(l.rows().filter(({ who }) => who === "a1").map(({ k, cue }) => [k, cue]), [["shown", "worker-contract"], ["used", "worker-contract"], ["calls", undefined]]);
});

test("a session shown nothing of empstack's leaves no ledger", () => {
  const l = lab();
  writeFileSync(l.transcript_path, lines(typed));
  l.fire("Stop");
  assert.equal(existsSync(l.file), false);
});

test("the daily clean-up keeps half a year of ledgers", async () => {
  const root = mkdtempSync(join(tmpdir(), "empstack-ledger-"));
  const env = { EMPSTACK_STATE_DIR: root };
  mkdirSync(join(root, "ledger"));
  for (const [name, days] of [["old", 190], ["kept", 170]]) {
    const file = join(root, "ledger", `${name}.jsonl`);
    writeFileSync(file, "{}\n");
    const then = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    utimesSync(file, then, then);
  }
  await prune("S1", testIo(env));
  assert.deepEqual(readdirSync(join(root, "ledger")), ["kept.jsonl"]);
});

test("a session end counts the last turn though the engine no longer lists tools", async () => {
  const l = lab();
  writeFileSync(l.transcript_path, lines(shown, typed, called));
  const io = { ...testIo({ EMPSTACK_STATE_DIR: join(l.dir, "state") }), toolNames: async () => { throw new Error("no session is bound in this process"); } };
  await ledger({ session_id: "S1", transcript_path: l.transcript_path, hook_event_name: "SessionEnd" }, io);
  assert.deepEqual(l.rows().map(({ k }) => k), ["session", "shown", "used", "calls"]);
});

test("a process that joins later, or only to close, writes the same rows", async () => {
  const l = lab();
  const result = (id) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "long" }] } });
  writeFileSync(l.transcript_path, lines(shown, typed, called, { type: "system", subtype: "compact_boundary" }, result("t1")));
  mkdirSync(join(l.dir, "S1", "tool-results"), { recursive: true });
  writeFileSync(join(l.dir, "S1", "tool-results", "empstack-fold-t1.txt"), "long");
  const base = testIo({ EMPSTACK_STATE_DIR: join(l.dir, "state") });
  const tools = { ...base, toolNames: async () => ["mcp__empstack__adaptive-autocompact"] };
  const closing = { ...base, toolNames: async () => { throw new Error("no session is bound in this process"); } };
  const fire = (hook_event_name, io) => ledger({ session_id: "S1", transcript_path: l.transcript_path, hook_event_name }, io);
  await fire("Stop", tools);
  await fire("SessionEnd", closing);
  const live = l.rows();
  assert.deepEqual(live.filter(({ k }) => k === "shown").map(({ cue }) => cue), ["context-tool", "session-note", "fold-stub"]);
  await fire("SessionEnd", closing);
  assert.deepEqual(l.rows(), live);
});

test("a subagent transcript that could not be read is read at the next turn", async () => {
  const l = lab();
  writeFileSync(l.transcript_path, lines(shown, typed));
  mkdirSync(join(l.dir, "S1", "subagents"), { recursive: true });
  writeFileSync(join(l.dir, "S1", "subagents", "agent-a1.jsonl"), lines(shown));
  const io = testIo({ EMPSTACK_STATE_DIR: join(l.dir, "state") });
  const fire = (over) => ledger({ session_id: "S1", transcript_path: l.transcript_path, hook_event_name: "Stop" }, { ...io, ...over });
  await fire({ readFrom: async (path, ...rest) => (path.includes("agent-a1") ? undefined : io.readFrom(path, ...rest)) });
  await fire({});
  assert.deepEqual(l.rows().filter(({ k }) => k === "shown").map(({ who }) => who), ["main", "a1"]);
});
