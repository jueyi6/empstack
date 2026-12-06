import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    assert.equal(await attempt(env, n), "", `attempt ${n} runs`);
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
