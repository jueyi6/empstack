import { test } from "node:test";
import assert from "node:assert/strict";
import { ARCHIVE_PROMPT, archiveNote, materialized } from "../../../plugin/hooks/lib/archive-fork.mjs";

const jsonl = (...rows) => rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
const row = (uuid, parentUuid, more = {}) => ({ type: "user", uuid, parentUuid, sessionId: "S1", isSidechain: false, message: { role: "user", content: uuid }, ...more });
const REF = { type: "fork-context-ref", agentId: "a1", parentSessionId: "S1", parentLastUuid: "u3", contextLength: 3 };
// The parent's chain u1 → u2 → u3, a side branch x2, and lines past the fork point.
const PARENT = jsonl(row("u1", null), row("u2", "u1"), row("x2", "u1"), row("u3", "u2"), row("u4", "u3"), { type: "summary", summary: "no uuid" });
const OWN_FIRST = JSON.stringify({ type: "user", uuid: "f1", parentUuid: null, isSidechain: true, agentId: "a1", message: { role: "user", content: ARCHIVE_PROMPT } });
const OWN_NEXT = '{"type":"assistant","uuid":"f2","parentUuid":"f1","isSidechain":true,"agentId":"a1","message":{"content":"READY"}}';
const FORK = `${JSON.stringify(REF)}\n${OWN_FIRST}\n${OWN_NEXT}\n`;

test("a fork's reference line becomes copies of the parent chain, oldest first, marked as its own sidechain", () => {
  const out = materialized(FORK, PARENT, "a1");
  const rows = out.text.trimEnd().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(rows.map((r) => r.uuid), ["u1", "u2", "u3", "f1", "f2"]);
  for (const copy of rows.slice(0, 3)) assert.deepEqual([copy.isSidechain, copy.agentId, copy.sessionId], [true, "a1", "S1"]);
  assert.deepEqual(rows.slice(0, 3).map((r) => r.parentUuid), [null, "u1", "u2"]);
  assert.equal(rows[3].parentUuid, "u3", "the fork's first own line hangs under the fork point");
  assert.ok(out.text.endsWith(`${OWN_NEXT}\n`), "the fork's later lines go through as written");
});

// Claude Code hangs each result of parallel tool calls under its own tool_use line, so the first result sits off
// the chain the last line walks back; loading the parent puts it back, and a copy without it differs from what the
// fork sent from that message on (live: its first question missed the cache and lost a tool result).
test("the results of parallel tool calls, off the chain, are copied in file order and linked into it", () => {
  const use = (uuid, parentUuid, id) => ({ type: "assistant", uuid, parentUuid, message: { role: "assistant", content: [{ type: "tool_use", id, name: "Bash", input: {} }] } });
  const result = (uuid, parentUuid, id) => row(uuid, parentUuid, { message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: id }] } });
  const parent = jsonl(row("u1", null), use("ta", "u1", "A"), use("tb", "ta", "B"), result("ra", "ta", "A"), result("rb", "tb", "B"), row("rewound", "rb"), row("u3", "rb"));
  const rows = materialized(FORK, parent, "a1").text.trimEnd().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(rows.map((r) => r.uuid), ["u1", "ta", "tb", "ra", "rb", "u3", "f1", "f2"]);
  assert.deepEqual(rows.slice(0, 7).map((r) => r.parentUuid), [null, "u1", "ta", "tb", "ra", "rb", "u3"]);
});

test("a fork whose first line is no reference is left alone", () => {
  assert.deepEqual(materialized(`${OWN_FIRST}\n${OWN_NEXT}\n`, PARENT, "a1"), { reason: "its first line is not a fork-context-ref" });
  assert.deepEqual(materialized("", PARENT, "a1"), { reason: "its first line is not a fork-context-ref" });
  assert.deepEqual(materialized("not json\n", PARENT, "a1"), { reason: "its first line is not a fork-context-ref" });
});

test("a chain with a missing link or a loop is left alone", () => {
  const gap = jsonl(row("u2", "u1"), row("u3", "u2"));
  assert.deepEqual(materialized(FORK, gap, "a1"), { reason: "the parent chain breaks at u1" });
  assert.deepEqual(materialized(FORK, jsonl(row("u1", "u3"), row("u2", "u1"), row("u3", "u2")), "a1"), { reason: "the parent chain loops at u3" });
  assert.deepEqual(materialized(FORK, "", "a1"), { reason: "the parent chain breaks at u3" });
});

test("a chain that starts at an earlier compaction's boundary stops there", () => {
  const compacted = jsonl(row("old", null), { type: "system", subtype: "compact_boundary", uuid: "b", parentUuid: null, logicalParentUuid: "old" }, row("u2", "b"), row("u3", "u2"));
  const out = materialized(FORK, compacted, "a1");
  assert.deepEqual(out.text.trimEnd().split("\n").map((line) => JSON.parse(line).uuid), ["b", "u2", "u3", "f1", "f2"]);
});

test("a fork with no own line of its own (parentUuid null) is left alone", () => {
  assert.deepEqual(materialized(`${JSON.stringify(REF)}\n${OWN_NEXT}\n`, PARENT, "a1"), { reason: "it has no first line of its own" });
});

test("the note names the archive and how to reach it", () => {
  assert.equal(archiveNote("a1"), "Your pre-compaction self is archive fork a1: SendMessage it for anything the summary lacks.");
});
