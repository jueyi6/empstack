import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ARCHIVE_PROMPT } from "../../plugin/hooks/lib/archive-fork.mjs";
import { archiveOf, report, sentTo } from "./archive-questions.mjs";

const jsonl = (...rows) => rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
const user = (content, more = {}) => ({ type: "user", message: { role: "user", content }, ...more });
const reply = (id, read, write, out) => ({ type: "assistant", message: { id, content: [{ type: "text", text: "x" }], usage: { cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: out } } });
const send = (to, message) => ({ type: "assistant", message: { content: [{ type: "tool_use", id: "t", name: "SendMessage", input: { to, message } }] } });

const FORK = jsonl(
  user("the chat it copied"),
  user(ARCHIVE_PROMPT),
  reply("m0", 40_000, 100, 3),
  user("What was the code word?", { isMeta: true }),
  // One reply in two lines carries its usage on both.
  reply("m1", 15_200, 52, 10),
  reply("m1", 15_200, 52, 10),
  { type: "system", subtype: "compact_boundary" },
  user("the summary", { isCompactSummary: true }),
  user("Why option B?"),
  reply("m2", 9_000, 0, 20),
);

test("each question after READY gets its answer's usage, once per reply, and the ones after the archive compacted are marked", () => {
  assert.deepEqual(archiveOf(FORK), {
    isCompacted: true,
    questions: [
      { question: "What was the code word?", cacheRead: 15_200, cacheWrite: 52, output: 10, isAfterCompaction: false },
      { question: "Why option B?", cacheRead: 9_000, cacheWrite: 0, output: 20, isAfterCompaction: true },
    ],
  });
});

test("a reset archive's questions are the turns kept in .answers and those past its snapshot", () => {
  const snapshot = jsonl(user("the chat it copied"), user(ARCHIVE_PROMPT), reply("m0", 40_000, 100, 3));
  const answers = jsonl(user("What was the code word?"), reply("m1", 15_200, 52, 10));
  const fork = snapshot + jsonl(user("Why option B?"), reply("m2", 15_200, 40, 20));
  assert.deepEqual(archiveOf(fork, snapshot, answers).questions.map((q) => [q.question, q.cacheRead, q.cacheWrite]), [
    ["What was the code word?", 15_200, 52],
    ["Why option B?", 15_200, 40],
  ]);
});

test("a subagent that is no archive fork is none", () => {
  assert.equal(archiveOf(jsonl(user("Find it."), reply("m0", 1, 1, 1))), undefined);
});

test("the session's SendMessage calls count by the agent they went to", () => {
  assert.deepEqual(sentTo(jsonl(send("a1", "q"), send("a1", "q2"), send("b2", "q"), user("hi"))), new Map([["a1", 2], ["b2", 1]]));
});

test("a session lists its archive forks with the questions sent to each", () => {
  const dir = mkdtempSync(join(tmpdir(), "archive-questions-"));
  try {
    mkdirSync(join(dir, "S1", "subagents"), { recursive: true });
    writeFileSync(join(dir, "S1.jsonl"), jsonl(send("a1", "What was the code word?"), send("a1", "Why option B?")));
    writeFileSync(join(dir, "S1", "subagents", "agent-a1.jsonl"), FORK);
    writeFileSync(join(dir, "S1", "subagents", "agent-w2.jsonl"), jsonl(user("Find it.")));
    const [archive, ...rest] = report(join(dir, "S1.jsonl"));
    assert.deepEqual([archive.id, archive.sent, archive.questions.length, archive.isCompacted, rest], ["a1", 2, 2, true, []]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
