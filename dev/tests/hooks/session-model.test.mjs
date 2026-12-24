import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { preToolUse } from "../../../plugin/hooks/lib/pretool.mjs";
import { userPromptSubmit } from "../../../plugin/hooks/lib/prompt.mjs";
import { testIo } from "./run.mjs";

function world() {
  const dir = mkdtempSync(join(tmpdir(), "session-model-"));
  const vars = { EMPSTACK_STATE_DIR: join(dir, "state"), EMPSTACK_SWITCHES_FILE: join(dir, "switches.md"), TOKENECONOMIZER_HOME: join(dir, "te") };
  const transcript_path = join(dir, "t.jsonl");
  writeFileSync(transcript_path, "");
  const io = testIo(vars);
  let n = 0;
  const call = (tool_input, tool_name = "mcp__ccd_session__start_session") =>
    preToolUse({ hook_event_name: "PreToolUse", session_id: "s-1", cwd: dir, transcript_path, tool_name, tool_input, tool_use_id: `t${n++}` }, io);
  const says = (prompt_id) => userPromptSubmit({ hook_event_name: "UserPromptSubmit", session_id: "s-1", cwd: dir, transcript_path, prompt: "Go on.", prompt_id }, io);
  return Object.assign(call, { says });
}

const BRIEF = { initiation: "user_asked", title: "Capture a request", context: "fresh", prompt: "Reply ok.", background: "x".repeat(80) };

test("a session started with no model is refused once per request; sent again, also in other words, it starts on the inherited model", async () => {
  const call = world();
  await call.says("p1");
  const first = await call(BRIEF);
  assert.match(first.deny ?? "", /no `model`/);
  assert.equal((await call(BRIEF)).deny, undefined);
  assert.equal((await call({ ...BRIEF, prompt: "Reply OK." })).deny, undefined, "a brief reworded");
  await call.says("p2");
  assert.match((await call(BRIEF)).deny ?? "", /no `model`/, "the next request is asked again");
});

test("a session that names its model, an offer, a proposal started, a fork, a cloud session, or another tool is not stopped", async () => {
  const call = world();
  for (const input of [{ ...BRIEF, model: "claude-haiku-5-5" }, { initiation: "offer", title: "Do X" }, { proposal_id: "task_1" }, { ...BRIEF, context: "fork" }, { ...BRIEF, target: "cloud" }])
    assert.equal((await call(input)).deny, undefined, JSON.stringify(input));
  assert.equal((await call(BRIEF, "mcp__ccd_session__hand_off_to_session")).deny, undefined);
});
