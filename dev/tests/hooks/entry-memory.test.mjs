import { test } from "node:test";
import assert from "node:assert/strict";
import { entry, leanMemory } from "../../../plugin/hooks/lib/entry.mjs";

const io = (memoryOn) => ({
  read: async () => "",
  switchesFile: async () => "switches.md",
  stateRoot: async () => { throw new Error("no state in this test"); },
  report: () => {},
  memoryOn: async () => memoryOn,
});

test("with auto memory on under empstack:lean, the session note names the memory folder next to the transcript and how to save", async () => {
  const { context } = await entry({ session_id: "s", transcript_path: "C:\\Users\\a\\.claude\\projects\\p\\s.jsonl" }, io(true));
  assert.match(context, /Persistent memory: `C:\\Users\\a\\.claude\\projects\\p\\memory`\./);
  assert.match(context, /MEMORY\.md/);
  const posix = await entry({ session_id: "s", transcript_path: "/home/a/.claude/projects/p/s.jsonl" }, io(true));
  assert.match(posix.context, /Persistent memory: `\/home\/a\/\.claude\/projects\/p\/memory`\./);
});

test("with auto memory off, or no transcript, the note says nothing about memory", async () => {
  for (const [input, on] of [[{ session_id: "s", transcript_path: "/p/s.jsonl" }, false], [{ session_id: "s" }, true]]) {
    const { context } = await entry(input, io(on));
    assert.doesNotMatch(context, /memory/i);
  }
});

test("the memory note is owed only when the main session runs empstack:lean and auto memory is on", () => {
  assert.equal(leanMemory({}), true);
  assert.equal(leanMemory({ agent: "empstack:lean", autoMemoryEnabled: true }), true);
  assert.equal(leanMemory({ agent: "" }), false, "the person's own agent setting brings Claude Code's prompt back, memory section included");
  assert.equal(leanMemory({ agent: "other:agent" }), false);
  assert.equal(leanMemory({ autoMemoryEnabled: false }), false);
  for (const value of ["1", "true", "TRUE"]) assert.equal(leanMemory({ disableAutoMemory: value }), false);
  assert.equal(leanMemory({ disableAutoMemory: "0" }), true);
});
