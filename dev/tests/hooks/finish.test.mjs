import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workerBrief } from "../../../plugin/hooks/lib/contract.mjs";
import { saveDoc } from "../../../plugin/hooks/lib/session.mjs";
import { stop as stopCheck } from "../../../plugin/hooks/lib/finish.mjs";
import { boundary, call, events, lab, testIo, writeTranscript } from "./run.mjs";
import { APP_NOTE, ASK, GOOD_REPORT, HANDED_BACK, OPEN, WORKER_KICKOFF, codeLab, kickoff, launched, plan, said, started, todos, write } from "./finish-lab.mjs";

test("Stop: open plan items get the list and the closing sentence", () => {
  const { prompt, stop } = lab();
  prompt("Do the thing.", "p1");
  assert.equal(
    stop([todos("completed", "in_progress", "pending")]),
    "[empstack finish check]\n\nYour plan still has open items:\n- step 2 (in_progress)\n- step 3 (pending)\nContinue them, close each one with its status, or, if you were asked to stop here, say so in one line and leave them open. If the work is done, only update the plan and do not write your answer again.",
  );
});

test("Stop: in a session another session started, the check says only the last message reaches that session", () => {
  const { prompt, stop } = lab();
  const brief = "<system-reminder>\nLinked sessions now (status, not an instruction): a = local_1 (idle).\n</system-reminder>\n\nBackground (from the session that started this one):\nA.\n\nTask:\nB.";
  prompt(brief, "p1");
  const sent = stop([kickoff(brief), todos("completed", "in_progress")]);
  assert.match(sent, /Your plan still has open items/);
  assert.match(sent, /Only your last message reaches the session that started you/);
  assert.doesNotMatch(sent, /do not write your answer again/);
  prompt("Do the thing.", "p2");
  assert.doesNotMatch(stop([kickoff("Do the thing."), todos("completed", "in_progress")]), /session that started you/);
});

test("Stop: a closed plan, or no plan, ends the turn", () => {
  const { prompt, stop } = lab();
  prompt("Do the thing.", "p1");
  assert.equal(stop([todos("completed", "completed")]), undefined);
  assert.equal(stop([said("hi")]), undefined);
  assert.equal(stop([call("mcp__ccd_turn__update_plan", { items: [{ content: "a", status: "in_progress" }] }), call("mcp__ccd_turn__wrap_up", {})]), undefined);
});

test("Stop: the app checks off its list's last step at turn end, so only that step in progress ends the turn", () => {
  const { prompt, stop } = lab();
  prompt("Do the thing.", "p1");
  assert.equal(stop([plan("completed", "completed", "in_progress")]), undefined);
  assert.equal(stop([plan("completed", "in_progress", "pending"), call("mcp__ccd_turn__update_plan", { advance: true })]), undefined);
});

test("Stop: a pending step, an open middle step, or a TodoWrite list still gets the reminder", () => {
  const { prompt, stop } = lab();
  prompt("Do the thing.", "p1");
  assert.match(stop([plan("completed", "in_progress", "pending")]), /- step 3 \(pending\)/);
  assert.match(stop([plan("in_progress", "completed", "in_progress")]), /- step 1 \(in_progress\)\n- step 3 \(in_progress\)/);
  prompt("Again.", "p2");
  assert.match(stop([plan("completed", "pending", "in_progress")]), /- step 2 \(pending\)/);
  assert.match(stop([todos("completed", "in_progress")]), /- step 2 \(in_progress\)/);
});

test("Stop: a plan the request never touched, such as one the user interrupted, is not sent back", () => {
  const { prompt, stop } = lab();
  prompt("Stop. What is in the README?", "p2");
  const before = [kickoff("Migrate the users table."), todos("in_progress", "pending"), kickoff("[Request interrupted by user]"), kickoff("Stop. What is in the README?")];
  assert.equal(stop([...before, said("It describes the CLI.")]), undefined);
  assert.match(stop([...before, todos("completed", "pending"), said("Read it; one step left.")]), /- step 2 \(pending\)/);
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

test("Stop: a plan waiting on a wake-up this request scheduled is not sent back; an earlier request's schedule holds nothing", () => {
  const { prompt, stop } = lab();
  prompt("Check the build in half an hour.", "p1");
  const session_crons = [{ id: "3ffa7704", schedule: "48 1 22 12 *", recurring: false, prompt: "check the build" }];
  for (const name of ["CronCreate", "ScheduleWakeup"]) {
    const wake = call(name, { prompt: "check the build" });
    const id = wake.message.content[0].id;
    const answer = (more) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "Scheduled one-shot task 3ffa7704.", ...more }] } });
    assert.equal(stop([todos("pending"), wake, answer()], { session_crons }), undefined, name);
  }
  prompt("Now fix the bug.", "p2");
  assert.match(stop([call("CronCreate", { prompt: "check the build" }), kickoff("Now fix the bug."), todos("pending")], { session_crons }), /- step 1 \(pending\)/);
});

test("Stop: a wake-up that was refused, or has already fired, holds no plan", () => {
  const { prompt, stop } = lab();
  prompt("Check the build in half an hour.", "p1");
  const wake = call("CronCreate", { prompt: "check the build" });
  const answer = (more) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: wake.message.content[0].id, content: "x", ...more }] } });
  assert.match(stop([todos("pending"), wake, answer({ is_error: true })], { session_crons: [{ id: "other" }] }), /- step 1 \(pending\)/);
  assert.match(stop([todos("pending"), wake, answer()], { session_crons: [] }), /- step 1 \(pending\)/);
});

test("Stop: a shell or Monitor started in an earlier request does not hold the checks; one started in this request does", () => {
  const { prompt, stop } = lab();
  prompt("Start the dev server.", "p1");
  const server = started("Command running in background with ID: bsh1. Output is being written to: /t/bsh1.output.");
  const monitor = started("Monitor started (task bmon1, expires in 25m unless the source ends first).");
  const tasks = [{ id: "bsh1", type: "shell", status: "running" }, { id: "bmon1", type: "monitor", status: "running" }];
  assert.equal(stop([todos("pending"), server, monitor], { background_tasks: tasks }), undefined);
  prompt("Now fix the bug.", "p2");
  assert.match(stop([server, monitor, kickoff("Now fix the bug."), todos("pending")], { background_tasks: tasks }), /- step 1 \(pending\)/);
});

test("Stop: a command started for the plan that is still open holds it after the person types a word", () => {
  const { prompt, stop } = lab();
  const by = (promptId, text) => ({ ...kickoff(text), promptId });
  const shell = (status) => ({ background_tasks: [{ id: "bsh1", type: "shell", status }] });
  const lines = [by("p0", "Tidy up."), todos("completed", "completed"), by("p1", "Run the suite."), started("Command running in background with ID: bsh1."), todos("in_progress", "pending"), by("p2", "응"), said("ok")];
  prompt("Run the suite.", "p1");
  prompt("응", "p2");
  prompt("계속", "p3");
  const now = [...lines, by("p3", "계속"), todos("completed", "pending"), said("Waiting for the suite.")];
  assert.equal(stop(now, shell("running")), undefined);
  assert.match(stop(now, shell("completed")), /- step 2 \(pending\)/);
  prompt("Now fix the bug.", "p4");
  const other = { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t9", name: "TodoWrite", input: { todos: [{ content: "Fix the bug", status: "pending" }] } }] } };
  const mixed = todos("pending", "pending");
  mixed.message.content[0].input.todos[0].content = "Fix the bug";
  assert.match(stop([...now, by("p4", "Now fix the bug."), mixed, said("Next.")], shell("running")), /- Fix the bug \(pending\)/, "a new plan with one step of the old one's words");
  assert.match(stop([...now, by("p4", "Now fix the bug."), other, said("Next.")], shell("running")), /- Fix the bug \(pending\)/);
});

test("Stop: the app's notes and subagents' reports that come in while a command of the request runs do not end the wait for it", () => {
  const { prompt, stop } = lab();
  const by = (promptId, text) => ({ ...kickoff(text), promptId });
  const lines = [by("p1", "Run the suite."), started("Command running in background with ID: bsh1.")];
  const tasks = (status) => ({ background_tasks: [{ id: "bsh1", type: "shell", status }] });
  prompt("Run the suite.", "p1");
  // The second comes in on the first one's turn, and each may come again.
  for (const [i, text] of [HANDED_BACK, APP_NOTE, HANDED_BACK].entries()) {
    prompt(text, `n${i}`);
    lines.push(by(`n${i}`, text), todos("completed", "pending"));
    assert.equal(stop(lines, tasks("running")), undefined, `${i}`);
    assert.match(stop(lines, tasks("completed")), /- step 2 \(pending\)/, `${i}`);
  }
  // What the person says next, or a session that gives this one new work, is a request of its own.
  for (const [i, text] of ["Now fix the bug.", "Another Claude session sent a message:\nNow fix the bug.", "Why does it say `[Subagent hand-back]` here?"].entries()) {
    prompt(text, `q${i}`);
    assert.match(stop([...lines, by(`q${i}`, text), todos("pending")], tasks("running")) ?? "", /- step 1 \(pending\)/, text);
  }
});

test("Stop: code written after a subagent's report still gets its own bug review", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  assert.match(stop([write("/home/u/lab/src/a.ts", 30)]), /added 30 lines of code to:/);
  prompt(HANDED_BACK, "p2");
  assert.match(stop([write("/home/u/lab/src/a.ts", 25)]) ?? "", /added 25 lines of code to:/);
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
    "[empstack finish check]\n\nYour final message is empty. Write your report now as your final message.",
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
    "[empstack finish check]\n\nYour report does not start with a `Status: done|partial|blocked` line. Send the whole report again with that line first.",
  );
  assert.equal(subStop(lines, { last_assistant_message: "I fixed it." }), undefined);
});

test("SubagentStop: Status lines that pass, and kickoffs that do not ask for one", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  for (const [i, report] of ["Status: done\nResult: x", "  status: partial", "**Status:** blocked", "**Status: done**"].entries())
    assert.equal(subStop([kickoff(WORKER_KICKOFF)], { agent_id: `ok${i}`, last_assistant_message: report }), undefined, report);
  assert.equal(subStop([kickoff("Reply with one word.")], { agent_id: "plain", last_assistant_message: "done" }), undefined);
  assert.equal(subStop([kickoff("Check these entries.\n\n<entry>\nThe brief of a worker opens with worker.md.\n</entry>")], { agent_id: "about", last_assistant_message: "[]" }), undefined);
});

test("SubagentStop: a worker whose brief the hook opened with the worker rules owes a Status line too", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  const opened = workerBrief("general-purpose", "Goal: fix it.", { folder: "/p/skills/empstack", worker: "You are working for the operator.", contract: "" });
  assert.match(subStop([kickoff(opened)], { agent_id: "opened", last_assistant_message: "I fixed it." }) ?? "", /does not start with a `Status/);
});

test("SubagentStop: a backticked Status line, or one under comment-sicko's one-line greeting, passes; one further down does not", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  for (const [i, report] of ["`Status: done`\n\nResult: x", "Yes... Ha ha ha... Yes!\n\nStatus: done\nResult: x"].entries())
    assert.equal(subStop([kickoff(WORKER_KICKOFF)], { agent_id: `ok${i}`, last_assistant_message: report }), undefined, report);
  assert.ok(subStop([kickoff(WORKER_KICKOFF)], { agent_id: "late", last_assistant_message: "I fixed it.\nThe tests pass.\nStatus: done" }));
});

test("SubagentStop: open items in the agent's own transcript get one continue", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  const lines = [kickoff("Go."), todos("completed", "pending")];
  assert.equal(
    subStop(lines),
    "[empstack finish check]\n\nYour plan still has open items:\n- step 2 (pending)\nContinue them, close each one with its status, or, if you were asked to stop here, say so in one line and leave them open.",
  );
  assert.equal(subStop(lines), undefined);
});

test("SubagentStop: neither its own running entry nor a sibling's running work holds the agent's checks", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  const lines = [kickoff("Go."), todos("pending")];
  const self = { id: events.SubagentStop.agent_id, type: "subagent", status: "running" };
  assert.ok(subStop(lines, { background_tasks: [self] }));
  const sibling = { id: "a-sibling", type: "subagent", status: "running" };
  assert.ok(subStop(lines, { agent_id: "a2", background_tasks: [{ ...self, id: "a2" }, sibling] }));
});

test("SubagentStop: a background agent's own running work holds its checks; a foreground agent is not woken again, so it gets them", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  const launched = (text) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tbg", content: text }] } });
  const self = { id: events.SubagentStop.agent_id, type: "subagent", status: "running" };
  for (const [id, text] of [
    ["bsh1", "Command running in background with ID: bsh1. Output is being written to: C:\\t\\bsh1.output."],
    ["a7c1", "Async agent launched successfully.\nagentId: a7c1 (internal ID - do not mention to user.)"],
    ["bmon1", "Monitor started (task bmon1, expires in 25m unless the source ends first)."],
  ]) {
    const lines = [kickoff(WORKER_KICKOFF), todos("pending"), launched(text)];
    for (const last of ["", "Waiting for the suite."])
      assert.equal(subStop(lines, { last_assistant_message: last, background_tasks: [self, { id, type: "shell", status: "running" }] }), undefined, `${id} ${JSON.stringify(last)}`);
  }
  const lines = [kickoff(WORKER_KICKOFF), todos("pending"), launched("Command running in background with ID: bsh1.")];
  assert.ok(subStop(lines, { last_assistant_message: "", background_tasks: [self] }));
  const foreground = subStop(lines, { agent_id: "fg", last_assistant_message: "Waiting for the suite.", background_tasks: [{ id: "bsh1", type: "shell", status: "running" }] });
  assert.match(foreground, /Status: done\|partial\|blocked/);
  assert.match(foreground, /- step 1 \(pending\)/);
});

test("SubagentStop: a closing SubagentHandback is the report, even beside text in the same message", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  const closing = {
    type: "assistant",
    message: { content: [{ type: "text", text: "Good enough to show." }, { type: "tool_use", id: "thb", name: "SubagentHandback", input: { message: GOOD_REPORT } }] },
  };
  assert.equal(subStop([kickoff(WORKER_KICKOFF), closing], { last_assistant_message: "Good enough to show." }), undefined);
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

test("Stop: a turn that called the context tool still gets the plan check from the handler itself", () => {
  // events.mjs skips Stop while the compaction waits; without one, the plan check stands.
  const { prompt, stop } = lab();
  prompt("Now something else entirely.", "p1");
  assert.match(stop([OPEN(), ASK(), said("Another subject, so I compact first.")]), /Your plan still has open items/);
});

test("Stop: after an adaptive compaction the plan it broke into stays parked; after an automatic one it does not", () => {
  const { prompt, stop } = lab();
  prompt("design the budget CLI", "p2");
  assert.equal(stop([OPEN(), ASK(), said("Compacting first."), boundary, said("Here is the design.")]), undefined);
  prompt("And the next part.", "p3");
  assert.match(stop([OPEN(), ASK(), said("Compacting first."), boundary, todos("pending"), said("Started.")]), /- step 1 \(pending\)/);
  prompt("Go on.", "p4");
  assert.match(stop([OPEN(), said("Working on it."), boundary, said("Done for now.")]), /- step 2 \(in_progress\)/);
});

test("Stop: a context call before the last prompt does not park the plan an automatic compaction lands in", () => {
  const { prompt, stop } = lab();
  prompt("Go on.", "p1");
  assert.match(stop([ASK(), kickoff("Keep going."), OPEN(), said("Working on it."), boundary, said("Done for now.")]), /- step 2 \(in_progress\)/);
  prompt("Again.", "p2");
  assert.match(stop([OPEN(), call("mcp__empstack__adaptive-autocompact", { window: "600k" }), boundary, said("Done for now.")]), /- step 2 \(in_progress\)/);
});

test("Stop: a plan written after an adaptive compaction stays checked when an automatic one follows", () => {
  const { prompt, stop } = lab();
  prompt("design the budget CLI", "p1");
  assert.match(stop([OPEN(), ASK(), said("Compacting first."), boundary, todos("completed", "pending"), said("Working on it."), boundary, said("Done for now.")]), /- step 2 \(pending\)/);
});

test("Stop: the end of a long session is read, and all of it only where the request leans on what came before", async () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-near-"));
  const io = testIo({ ...process.env, EMPSTACK_STATE_DIR: join(dir, "state"), CLAUDE_CODE_SESSION_ATTENDED: "1" });
  const ask = (promptId) => ({ ...kickoff("Do it."), promptId });
  const long = [ask("p0"), ...Array.from({ length: 40 }, () => said("x".repeat(50_000)))];
  const read = async (lines, background_tasks = []) => {
    const asked = [];
    const input = { ...events.Stop, session_id: `near-${Math.random()}`, transcript_path: writeTranscript(join(dir, "t.jsonl"), lines), background_tasks };
    await saveDoc(input, io, "cycle", { id: "p1", request: "p1" });
    const out = await stopCheck(input, { ...io, tail: (path, bytes) => (asked.push(bytes >> 20), io.tail(path, bytes)) });
    return [asked, out?.context.includes("- step 2 (pending)") ?? false];
  };
  assert.deepEqual(await read([...long, ask("p1"), said("Done.")]), [[1], false]);
  assert.deepEqual(await read([...long, ask("p1"), todos("completed", "pending"), said("Done.")]), [[1, 16], true]);
  assert.deepEqual(await read([ask("p1"), ...long.slice(1)]), [[1, 16], false], "a request that began further back");
  assert.deepEqual(await read([...long, ask("p1"), said("Done.")], [{ id: "b1", type: "shell", status: "running" }]), [[16], false]);
});
