import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { events, runGuard } from "./run.mjs";

let callId = 0;
const call = (name, input) => ({ type: "assistant", message: { content: [{ type: "tool_use", id: `t${++callId}`, name, input }] } });
const said = (text) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });
const kickoff = (text) => ({ type: "user", message: { role: "user", content: text } });
const todos = (...statuses) =>
  call("TodoWrite", { todos: statuses.map((status, i) => ({ content: `step ${i + 1}`, status, activeForm: "x" })) });

const WORKER_KICKOFF = "Read /p/skills/mpstack/worker.md before anything else.\n\nGoal: fix it.";
const GOOD_REPORT = "Status: done\n\nResult: fixed.";

// One lab per test: its own state dir and transcript folder.
function lab() {
  const dir = mkdtempSync(join(tmpdir(), "mpstack-finish-"));
  const env = { MPSTACK_STATE_DIR: join(dir, "state") };
  let n = 0;
  const transcript = (lines) => {
    const file = join(dir, `t${n++}.jsonl`);
    writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    return file;
  };
  const context = (stdin) => {
    const r = runGuard(stdin, env);
    assert.equal(r.code, 0);
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : undefined;
  };
  const prompt = (prompt, prompt_id) => context({ ...events.UserPromptSubmit, prompt, prompt_id });
  const stop = (lines, extra = {}) => context({ ...events.Stop, transcript_path: transcript(lines), ...extra });
  const subStop = (lines, extra = {}) =>
    context({ ...events.SubagentStop, agent_transcript_path: transcript(lines), last_assistant_message: GOOD_REPORT, ...extra });
  return { prompt, stop, subStop, context };
}

test("Stop: open plan items get the list and the closing sentence", () => {
  const { prompt, stop } = lab();
  prompt("Do the thing.", "p1");
  assert.equal(
    stop([todos("completed", "in_progress", "pending")]),
    "[mpstack finish check]\n\nYour plan still has open items:\n- step 2 (in_progress)\n- step 3 (pending)\nContinue them, or close each one with its status.",
  );
});

test("Stop: a closed plan, or no plan, ends the turn", () => {
  const { prompt, stop } = lab();
  prompt("Do the thing.", "p1");
  assert.equal(stop([todos("completed", "completed")]), undefined);
  assert.equal(stop([said("hi")]), undefined);
  assert.equal(stop([call("mcp__ccd_turn__update_plan", { items: [{ content: "a", status: "in_progress" }] }), call("mcp__ccd_turn__wrap_up", {})]), undefined);
});

test("Stop: stop_hook_active ends the turn", () => {
  const { prompt, stop } = lab();
  prompt("Do the thing.", "p1");
  assert.equal(stop([todos("pending")], { stop_hook_active: true }), undefined);
});

test("Stop: a running background task means the turn is not over", () => {
  const { prompt, stop } = lab();
  prompt("Do the thing.", "p1");
  const running = [{ id: "a1", type: "subagent", status: "running" }];
  assert.equal(stop([todos("pending")], { background_tasks: running }), undefined);
  const finished = [{ id: "a1", type: "subagent", status: "completed" }];
  assert.ok(stop([todos("pending")], { background_tasks: finished }));
});

test("Stop: at most 3 plan reminders per cycle, and the text is the same each time", () => {
  const { prompt, stop } = lab();
  prompt("Do the thing.", "p1");
  const first = stop([todos("pending")]);
  assert.ok(first);
  assert.equal(stop([todos("pending")]), first);
  assert.equal(stop([todos("pending")]), first);
  assert.equal(stop([todos("pending")]), undefined);
});

test("a <task-notification> prompt keeps the cycle; a real prompt opens a new one", () => {
  const { prompt, stop } = lab();
  prompt("Do the thing.", "p1");
  for (let i = 0; i < 3; i++) assert.ok(stop([todos("pending")]));
  prompt("<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n</task-notification>", "p2");
  assert.equal(stop([todos("pending")]), undefined);
  prompt("Next request.", "p3");
  assert.ok(stop([todos("pending")]));
});

test("SubagentStop: the compaction summarizer (agent_type \"\") is ignored", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  assert.equal(subStop([kickoff("Summarize."), todos("pending")], { agent_type: "", last_assistant_message: "" }), undefined);
});

test("SubagentStop: an empty final message gets one continue asking for the report", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  const lines = [kickoff(WORKER_KICKOFF), said("")];
  assert.equal(
    subStop(lines, { last_assistant_message: "" }),
    "[mpstack finish check]\n\nYour final message is empty. Write your report now as your final message.",
  );
  assert.equal(subStop(lines, { last_assistant_message: "" }), undefined);
});

test("SubagentStop: a report handed back through SubagentHandback is not empty", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  const lines = [kickoff(WORKER_KICKOFF), call("SubagentHandback", { message: GOOD_REPORT })];
  assert.equal(subStop(lines, { last_assistant_message: "" }), undefined);
});

test("SubagentStop: a worker.md worker without a Status line gets one continue", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  const lines = [kickoff(WORKER_KICKOFF)];
  assert.equal(
    subStop(lines, { last_assistant_message: "I fixed it." }),
    "[mpstack finish check]\n\nYour report does not start with a `Status: done|partial|blocked` line. Send the whole report again with that line first.",
  );
  assert.equal(subStop(lines, { last_assistant_message: "I fixed it." }), undefined);
});

test("SubagentStop: Status lines that pass, and kickoffs that do not ask for one", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  for (const [i, report] of ["Status: done\nResult: x", "  status: partial", "**Status:** blocked", "**Status: done**"].entries())
    assert.equal(subStop([kickoff(WORKER_KICKOFF)], { agent_id: `ok${i}`, last_assistant_message: report }), undefined, report);
  assert.equal(subStop([kickoff("Reply with one word.")], { agent_id: "plain", last_assistant_message: "done" }), undefined);
});

test("SubagentStop: open items in the agent's own transcript get one continue", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  const lines = [kickoff("Go."), todos("completed", "pending")];
  assert.equal(
    subStop(lines),
    "[mpstack finish check]\n\nYour plan still has open items:\n- step 2 (pending)\nContinue them, or close each one with its status.",
  );
  assert.equal(subStop(lines), undefined);
});

test("SubagentStop: the stopping agent's own running entry does not count as other work", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  const lines = [kickoff("Go."), todos("pending")];
  const self = { id: events.SubagentStop.agent_id, type: "subagent", status: "running" };
  assert.ok(subStop(lines, { background_tasks: [self] }));
  const other = { id: "a-other", type: "subagent", status: "running" };
  assert.equal(subStop(lines, { agent_id: "a2", background_tasks: [{ ...self, id: "a2" }, other] }), undefined);
});

test("SubagentStop: several failing checks share one continue", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  const lines = [kickoff(WORKER_KICKOFF), todos("pending")];
  const text = subStop(lines, { last_assistant_message: "done" });
  assert.match(text, /Status: done\|partial\|blocked/);
  assert.match(text, /- step 1 \(pending\)/);
  assert.equal(subStop(lines, { last_assistant_message: "done" }), undefined);
});

test("SubagentStop: stop_hook_active ends the agent", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  assert.equal(subStop([kickoff(WORKER_KICKOFF)], { stop_hook_active: true, last_assistant_message: "" }), undefined);
});

test("8 continuations per cycle across main and subagents, then none", () => {
  const { prompt, stop, subStop } = lab();
  prompt("Do the thing.", "p1");
  for (let i = 0; i < 3; i++) assert.ok(stop([todos("pending")]));
  for (let i = 0; i < 5; i++) assert.ok(subStop([kickoff("Go.")], { agent_id: `w${i}`, last_assistant_message: "" }), `worker ${i}`);
  assert.equal(subStop([kickoff("Go.")], { agent_id: "w5", last_assistant_message: "" }), undefined);
  prompt("Next request.", "p2");
  assert.ok(subStop([kickoff("Go.")], { agent_id: "w5", last_assistant_message: "" }));
});
