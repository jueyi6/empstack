import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle } from "../../../plugin/hooks/lib/events.mjs";
import { nodeIo } from "./node-io.mjs";
import { events, runGuard, runGuardAsync, runPreToolUse } from "./run.mjs";

const REASON =
  "[empstack repeat-failure guard] This exact call already failed 3 times with no success since. It was not run again. Change its inputs or the thing it acts on, or report the blocker.";
const DENY = JSON.stringify({
  hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: REASON },
});

const freshEnv = () => ({ EMPSTACK_STATE_DIR: mkdtempSync(join(tmpdir(), "empstack-repeat-")) });

let nextId = 0;
const call = (event, extra = {}) => ({ ...events[event], tool_use_id: `toolu_t${++nextId}`, ...extra });
const missing = (n) => ({ tool_input: { command: "ls /definitely-missing-dir", description: `attempt ${n}` } });

function fail(env, n, extra = {}) {
  assert.equal(runGuard(call("PostToolUseFailure", { ...missing(n), ...extra }), env).stdout, "");
}
const attempt = async (env, n, extra = {}) => (await runPreToolUse(call("PreToolUse", { ...missing(n), ...extra }), env)).stdout;

test("the fourth identical failing call is refused with the fixed reason", async () => {
  const env = freshEnv();
  for (let n = 1; n <= 3; n++) {
    assert.equal(runGuard(call("PreToolUse", missing(n)), env).stdout, "", `attempt ${n} runs`);
    fail(env, n);
  }
  assert.equal(await attempt(env, 4), DENY);
  assert.equal(await attempt(env, 5), DENY, "the same bytes every time");
});

test("a call that differs only in description counts as identical", async () => {
  const env = freshEnv();
  for (let n = 1; n <= 3; n++) fail(env, n);
  assert.equal(await attempt(env, 4, { tool_input: { command: "ls /definitely-missing-dir", description: "something else" } }), DENY);
  assert.equal(await attempt(env, 4, { tool_input: { command: "ls /definitely-missing-dir" } }), DENY);
  assert.equal(await attempt(env, 4, { tool_input: { command: "ls /other-dir", description: "attempt 4" } }), "");
});

test("a success by the same agent resets the count", async () => {
  const env = freshEnv();
  for (let n = 1; n <= 3; n++) fail(env, n);
  assert.equal(await attempt(env, 4), DENY);
  assert.equal(runGuard(call("PostToolUse"), env).stdout, "");
  assert.equal(await attempt(env, 4), "");
  fail(env, 4);
  fail(env, 5);
  assert.equal(await attempt(env, 6), "");
  fail(env, 6);
  assert.equal(await attempt(env, 7), DENY);
});

test("the person's next message lets a refused call run again, a report or an app's note does not", async () => {
  const env = freshEnv();
  for (let n = 1; n <= 3; n++) fail(env, n);
  assert.equal(await attempt(env, 4), DENY);
  runGuard(call("UserPromptSubmit", { prompt: "<task-notification>\n<status>completed</status>" }), env);
  assert.equal(await attempt(env, 4), DENY);
  for (const prompt of [
    "[Subagent hand-back]\n  It is fixed.",
    "Another Claude session sent a message:\n<message>\n[Subagent hand-back] done",
    "Another Claude session sent a message from local_1: try it",
    '<github-webhook-event kind="ci">\nfailed\n</github-webhook-event>',
    "<system-reminder>\nx\n</system-reminder>\n<task-notification>\n<status>completed</status>",
  ]) {
    runGuard(call("UserPromptSubmit", { prompt }), env);
    assert.equal(await attempt(env, 4), DENY, prompt);
  }
  runGuard(call("UserPromptSubmit", { prompt: "Docker is up now, try again" }), env);
  assert.equal(await attempt(env, 4), "");
  for (let n = 4; n <= 6; n++) fail(env, n);
  assert.equal(await attempt(env, 7), DENY);
});

test("subagents count apart from the main thread and from each other", async () => {
  const env = freshEnv();
  const sub = { agent_id: "a0000000000000001", agent_type: "general-purpose" };
  for (let n = 1; n <= 3; n++) fail(env, n);
  assert.equal(await attempt(env, 4), DENY);
  assert.equal(await attempt(env, 4, sub), "");
  for (let n = 1; n <= 3; n++) fail(env, n, sub);
  assert.equal(await attempt(env, 4, sub), DENY);
  assert.equal(await attempt(env, 4, { agent_id: "a0000000000000002" }), "");
  assert.equal(runGuard(call("PostToolUse", sub), env).stdout, "");
  assert.equal(await attempt(env, 4, sub), "", "the subagent's success resets the subagent");
  assert.equal(await attempt(env, 4), DENY, "and not the main thread");
});

test("an interrupted call is not a failure", async () => {
  const env = freshEnv();
  for (let n = 1; n <= 3; n++) fail(env, n, { is_interrupt: true });
  assert.equal(await attempt(env, 4), "");
});

test("two concurrent PostToolUseFailure writes both survive", async () => {
  const env = freshEnv();
  const runs = await Promise.all([1, 2].map((n) => runGuardAsync(call("PostToolUseFailure", missing(n)), env)));
  assert.deepEqual(runs.map((r) => r.code), [0, 0]);
  assert.equal(await attempt(env, 3), "", "two failures so far");
  fail(env, 3);
  assert.equal(await attempt(env, 4), DENY);
});

test("a clock that goes back changes neither what a success lifts nor what a failure counts", async (t) => {
  const env = freshEnv();
  const io = nodeIo({ EMPSTACK_STATE_DIR: env.EMPSTACK_STATE_DIR });
  const HOUR = 60 * 60 * 1000;
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const send = (event, extra) => handle(call(event, extra), io);
  for (let n = 1; n <= 3; n++) await send("PostToolUseFailure", missing(n));
  assert.equal(await attempt(env, 4), DENY);
  t.mock.timers.setTime(Date.now() - 2 * HOUR);
  await send("PostToolUse");
  assert.equal(await attempt(env, 4), "", "a success lifts the failures, though it is dated before them");
  for (let n = 4; n <= 6; n++) await send("PostToolUseFailure", missing(n));
  assert.equal(await attempt(env, 7), DENY, "failures after the success count, though they are dated before it");
  t.mock.timers.setTime(Date.now() - 2 * HOUR);
  await send("PostToolUse");
  assert.equal(await attempt(env, 7), "");
});
