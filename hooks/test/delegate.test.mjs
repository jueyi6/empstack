import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boundary, call, events, runGuard, writeTranscript } from "./run.mjs";

const entry = () => call("Skill", { skill: "empstack:empstack" });
const reference = () => call("Read", { file_path: "C:\\plugins\\empstack\\skills\\empstack\\references\\subagents.md" });
const prompt = (text) => ({ type: "user", message: { role: "user", content: text } });
const notification = { ...prompt("<task-notification>done</task-notification>"), origin: { kind: "task-notification" } };
const summary = { ...prompt("This session is being continued..."), isCompactSummary: true };

function spawn(lines, extra = {}) {
  const transcript_path = join(mkdtempSync(join(tmpdir(), "empstack-delegate-")), "t.jsonl");
  writeTranscript(transcript_path, lines);
  const r = runGuard({ ...events.PreToolUse, tool_name: "Agent", tool_input: { prompt: "x" }, transcript_path, ...extra });
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : undefined;
}
const reason = (lines) => spawn(lines)?.permissionDecisionReason;

test("an empstack session's first spawn waits for the reference, then for the person's yes", () => {
  assert.match(reason([prompt("fix it"), entry()]), /references[\\/]subagents\.md before this session's first subagent/);
  assert.match(reason([prompt("fix it"), entry(), reference()]), /show the delegation plan .* Spawn after the user's yes/);
  assert.equal(spawn([prompt("fix it"), entry(), reference(), prompt("Yes, go ahead.")]), undefined);
});

test("a typed prompt that the transcript marks as human is a yes", () => {
  const typed = { ...prompt("Yes, go ahead."), origin: { kind: "human" } };
  assert.equal(spawn([prompt("fix it"), entry(), reference(), typed]), undefined);
});

test("a task notification or a compaction summary is not a yes", () => {
  assert.match(reason([entry(), reference(), notification]), /Spawn after the user's yes/);
  assert.match(reason([entry(), reference(), boundary, summary, reference()]), /Spawn after the user's yes/);
});

test("after a compaction the reference is read again, and the earlier yes still holds", () => {
  const approved = [entry(), reference(), prompt("yes")];
  assert.match(reason([...approved, boundary, summary]), /before this session's first subagent/);
  assert.equal(spawn([...approved, boundary, summary, reference()]), undefined);
});

test("sessions outside empstack and subagents' own spawns are left alone", () => {
  assert.equal(spawn([prompt("hi"), call("Read", { file_path: "/repo/README.md" })]), undefined);
  assert.equal(spawn([entry()], { agent_id: "a1" }), undefined);
});
