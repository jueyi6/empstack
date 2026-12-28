import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { workerBrief } from "../../../plugin/hooks/lib/contract.mjs";
import { stop as stopCheck } from "../../../plugin/hooks/lib/finish.mjs";
import { boundary, call, events, lab, testIo, writeTranscript } from "./run.mjs";

const said = (text) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });
const kickoff = (text) => ({ type: "user", message: { role: "user", content: text } });
const todos = (...statuses) =>
  call("TodoWrite", { todos: statuses.map((status, i) => ({ content: `step ${i + 1}`, status, activeForm: "x" })) });

const WORKER_KICKOFF = "Read /p/skills/empstack/worker.md before anything else.\n\nGoal: fix it.";
const GOOD_REPORT = "Status: done\n\nResult: fixed.";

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

const plan = (...statuses) => call("mcp__ccd_turn__update_plan", { items: statuses.map((status, i) => ({ content: `step ${i + 1}`, status })) });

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

const started = (text) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tbg", content: text }] } });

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

const HANDED_BACK = "Another Claude session sent a message:\n[Subagent hand-back] The text below is the final report of a subagent this session delegated to. The report follows:\n  Status: done";
const APP_NOTE = "<system-reminder>\nLinked sessions now (status, not an instruction): a = local_1 (idle).\n</system-reminder>\n<side-sessions-event>\nstate: idle\n</side-sessions-event>";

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

// Adaptive autocompact: the turn that calls the context tool, and the requests after it.
const ASK = () => call("mcp__empstack__adaptive-autocompact", { compact: "keep the parser work, steps 2 and 3 open", next: "design the budget CLI" });
const OPEN = () => todos("completed", "in_progress", "pending");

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

// simplify: a request that wrote much code, its subagents' included, without running the simplify skill.
const code = (n) => Array.from({ length: n }, (_, i) => `const v${i} = ${i};`).join("\n");
// A tool call and its result line: an error, or for a Write over a file, the text it replaced.
const ran = (use, { error, original } = {}) => [
  use,
  {
    type: "user",
    toolUseResult: error ? `Error: ${error}` : { originalFile: original ?? null },
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: use.message.content[0].id, content: error ?? "ok", ...(error && { is_error: true }) }] },
  },
];
const write = (file, n, outcome) => ran(call("Write", { file_path: file, content: code(n) }), outcome);
const launched = (agentId) => ({ type: "user", toolUseResult: { status: "async_launched", agentId }, message: { content: [{ type: "tool_result", tool_use_id: "x", content: "launched" }] } });
const SIMPLIFY = /^\[empstack finish check\]\n\nThis request added 120 lines of code and never ran the `simplify` skill\. Run it on the diff now with one subagent that covers all its angles, in place of one per angle, its brief carrying `Switch: verifier`; or say in one line why it is not needed\.$/;
const switches = (text) => {
  const file = join(mkdtempSync(join(tmpdir(), "empstack-switches-")), "switches.md");
  writeFileSync(file, text);
  return { EMPSTACK_SWITCHES_FILE: file };
};
// The checks count only code that is still there, and these projects are on no disk.
const PROJECT = String.raw`^(/home/u/lab|C:[\\/]u[\\/]lab)[\\/](src[\\/].*|\.git)$`;
const codeLab = (env = {}) => lab(undefined, { TEST_EXISTS: PROJECT, ...env });
// The simplify tests leave the bug review out; it comes first, as its own tests show.
const noReview = () => codeLab(switches("bug review: off\n"));

// bug review: a request that added 20 or more lines of code, its subagents' included, has a subagent that did not write them hunt for bugs.
test("Stop: 20 or more lines of code get one bug review per cycle, naming the files", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  const lines = [write("/home/u/lab/src/a.ts", 15), ran(call("Edit", { file_path: "/home/u/lab/src/b.mjs", old_string: "x", new_string: code(10) }))];
  const note = stop(lines);
  assert.match(note, /^\[empstack finish check\]\n\nThis request added 25 lines of code to:\n- src\/a\.ts\n- src\/b\.mjs\nBefore you finish, have a subagent that did not write them hunt for bugs in this request's change to these files\./);
  assert.match(note, /`Switch: bug reviewer`/);
  assert.match(note, /gives it this text; if you may start no subagents, hunt with it yourself:\n/);
  assert.match(note, /- every failure of each read, write, spawn or external call: missing, refused, unreadable, partial, timeout, no answer, an answer of an unexpected type;\n/);
  assert.match(note, /Report only bugs you believe are real; no style notes\. Do not edit any file\./);
  assert.match(note, /Fix each bug it reports that holds up, minor ones included, each with a test you see fail first\. Leave one unfixed only when fixing it costs more than the bug, and say why in your reply\.$/);
  assert.equal(stop(lines), undefined);
  prompt("Next.", "p2");
  assert.match(stop([write("/home/u/lab/src/a.ts", 20)]), /added 20 lines of code to:/);
});

test("Stop: code in Python, Rust, Go or a shell script gets the bug review as TypeScript does", () => {
  for (const name of ["a.py", "a.rs", "a.go", "a.sh"]) {
    const { prompt, stop } = codeLab();
    prompt("Build it.", "p1");
    assert.match(stop([write(`/home/u/lab/src/${name}`, 20)]) ?? "", /added 20 lines of code to:/, name);
  }
});

test("Stop: under 20 lines of code, or code only outside the project, gets no bug review", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  assert.equal(stop([write("/home/u/lab/src/a.ts", 19)]), undefined);
  assert.equal(stop([write("/tmp/scratch/probe.mjs", 300), write("/home/u/lab/README.md", 300), write("/home/u/lab/.empstack/prototypes/x/app.ts", 300)]), undefined);
});

// After a send-back the next stop carries stop_hook_active, which ends the turn unchecked, so both go back at once.
test("Stop: the bug review and simplify go back together, the review first", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  const lines = [write("/home/u/lab/src/a.ts", 120)];
  assert.match(stop(lines), /added 120 lines of code to:\n- src\/a\.ts\n[\s\S]*say why in your reply\.\n\nThis request added 120 lines of code and never ran the `simplify` skill\./);
  assert.equal(stop(lines), undefined);
});

test("Stop: one file spelled two ways is named once", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  const lines = [write("C:\\u\\lab\\src\\a.ts", 15), ran(call("Edit", { file_path: "c:/u/lab/src/A.ts", old_string: "x", new_string: code(10) }))];
  assert.match(stop(lines, { cwd: "C:\\u\\lab" }), /added 25 lines of code to:\n- src\\a\.ts\nBefore/);
});

test("Stop: a request whose lead already started a reviewer with the bug brief gets no second one", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  const reviewer = call("Agent", { prompt: "Read /p/worker.md before anything else.\n\nSwitch: verifier\n\nThe tests in a change usually cover the inputs its author thought of. Look for the ones they did not:\n- other forms" });
  assert.equal(stop([write("/home/u/lab/src/a.ts", 30), reviewer]), undefined);
  prompt("Next.", "p2");
  const other = call("Agent", { prompt: "Read /p/worker.md before anything else.\n\nSwitch: verifier\n\nCheck that the diff matches the spec." });
  assert.match(stop([write("/home/u/lab/src/a.ts", 30), other]), /hunt for bugs/);
});

test("Stop: subagents' files are named too, and past 8 files the rest are counted", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  const agents = { w1: [kickoff("Go."), ...Array.from({ length: 9 }, (_, i) => write(`/home/u/lab/src/f${i}.ts`, 3))] };
  const note = stop([write("/home/u/lab/src/a.ts", 3), launched("w1")], {}, agents);
  assert.match(note, /added 30 lines of code to:\n- src\/a\.ts\n- src\/f0\.ts\n(- src\/f\d\.ts\n){5}- src\/f6\.ts\n\.\.\.and 2 more files\.\n/);
});

test("Stop: a project folder given with a trailing slash still names its files from that folder", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  assert.match(stop([write("C:\\u\\lab\\src\\a.ts", 30)], { cwd: "C:\\u\\lab\\" }), /to:\n- src\\a\.ts\n/);
});

test("Stop: solo mode, which starts no subagent unasked, or bug review: off skips the bug review", () => {
  for (const text of ["mode: solo\n", "bug review: off\n"]) {
    const { prompt, stop } = codeLab(switches(text));
    prompt("Build it.", "p1");
    assert.equal(stop([write("/home/u/lab/src/a.ts", 50)]), undefined, text);
  }
});

test("Stop: 100 or more lines of code without simplify get one continue per cycle", () => {
  const { prompt, stop } = noReview();
  prompt("Build it.", "p1");
  const lines = [write("/home/u/lab/src/a.ts", 70), ran(call("Edit", { file_path: "/home/u/lab/src/b.mjs", old_string: "x", new_string: code(50) }))];
  assert.match(stop(lines), SIMPLIFY);
  assert.equal(stop(lines), undefined);
  prompt("Next.", "p2");
  assert.match(stop([write("/home/u/lab/src/a.ts", 120)]), SIMPLIFY);
});

test("Stop: under 100 code lines, docs and config, or files outside the project end the turn", () => {
  const { prompt, stop } = noReview();
  prompt("Build it.", "p1");
  assert.equal(stop([write("/home/u/lab/src/a.ts", 99)]), undefined);
  assert.equal(stop([call("Write", { file_path: "/home/u/lab/src/b.ts", content: `${code(99)}\n` })]), undefined);
  assert.equal(stop([write("/home/u/lab/README.md", 300), write("/home/u/lab/package.json", 300)]), undefined);
  assert.equal(stop([write("/tmp/scratch/probe.mjs", 300)]), undefined);
});

test("Stop: throwaway code under .empstack/, such as a prototype, does not count", () => {
  const { prompt, stop } = noReview();
  prompt("Prototype it.", "p1");
  assert.equal(stop([write("/home/u/lab/.empstack/prototypes/budget/app.ts", 300)]), undefined);
  assert.equal(stop([write("C:\\u\\lab\\.empstack\\prototypes\\budget\\app.ts", 300)], { cwd: "C:\\u\\lab" }), undefined);
});

test("Stop: failed and refused edits, and lines a Write kept from the file it replaced, are not added code", () => {
  const { prompt, stop } = noReview();
  prompt("Build it.", "p1");
  const unread = write("/home/u/lab/src/a.ts", 60, { error: "File has not been read yet. Read it first before writing to it." });
  assert.equal(stop([unread, write("/home/u/lab/src/a.ts", 60)]), undefined);
  const refused = ran(call("Edit", { file_path: "/home/u/lab/src/b.ts", old_string: "x", new_string: code(120) }), { error: "The user doesn't want to proceed with this tool use." });
  assert.equal(stop([refused]), undefined);
  const old = code(150);
  const one = ran(call("Write", { file_path: "/home/u/lab/src/c.ts", content: old.replace("const v7 = 7;", "const v7 = 8;") }), { original: old });
  assert.equal(stop([one]), undefined);
});

test("Stop: a simplify call, a typed /simplify, or a reply that names simplify ends the turn", () => {
  const { prompt, stop } = noReview();
  prompt("Build it.", "p1");
  assert.equal(stop([write("/home/u/lab/src/a.ts", 120), call("Skill", { skill: "simplify" })]), undefined);
  assert.equal(stop([{ ...kickoff("<command-name>/simplify</command-name>"), promptId: "p1" }, write("/home/u/lab/src/a.ts", 120)]), undefined);
  assert.equal(stop([write("/home/u/lab/src/a.ts", 120)], { last_assistant_message: "Skipped simplify: generated code." }), undefined);
});

test("Stop: code the lead's subagents wrote in this request counts toward the lines", () => {
  const { prompt, stop } = noReview();
  prompt("Build it.", "p1");
  assert.match(stop([write("/home/u/lab/src/a.ts", 20), launched("w1")], {}, { w1: [kickoff("Go."), write("/home/u/lab/src/b.ts", 100)] }), SIMPLIFY);
});

test("Stop: lines from several subagents add up", () => {
  const { prompt, stop } = noReview();
  prompt("Build it.", "p1");
  const agents = { w1: [kickoff("Go."), write("/home/u/lab/src/b.ts", 60)], w2: [kickoff("Go."), write("/home/u/lab/src/c.ts", 60)] };
  assert.match(stop([launched("w1"), launched("w2")], {}, agents), /added 120 lines of code/);
});

test("Stop: simplify run by one of the lead's subagents, or a reply that names Simplify capitalized, ends the turn", () => {
  const { prompt, stop } = noReview();
  prompt("Build it.", "p1");
  const agent = { w1: [kickoff("Go."), write("/home/u/lab/src/b.ts", 100), call("Skill", { skill: "simplify" })], w2: [kickoff("Go."), write("/home/u/lab/src/c.ts", 10)] };
  assert.equal(stop([write("/home/u/lab/src/a.ts", 20), launched("w2"), launched("w1")], {}, agent), undefined);
  assert.equal(stop([write("/home/u/lab/src/a.ts", 120)], { last_assistant_message: "Simplify is not needed: the code is generated." }), undefined);
});

test("Stop: a turn that ends on a question, or on a linked session it started or messaged, waits with its plan open", () => {
  const { prompt, stop } = lab();
  prompt("Do the thing.", "p1");
  const open = plan("completed", "in_progress", "pending");
  const ends = (text, ...calls) => stop([open, ...calls, said(text)], { last_assistant_message: text });
  assert.equal(ends("Two designs fit. Which one should I build?"), undefined);
  assert.equal(ends("남은 두 단계를 진행할지?\n"), undefined);
  assert.equal(ends("Started it; I review its commits when it reports.", ran(call("mcp__ccd_session__start_session", { prompt: "Goal: x." }))), undefined);
  assert.equal(ends("Sent.", ran(call("SendMessage", { to: "local_1a2b", message: "Fix the test too." }))), undefined);
  assert.match(ends("It could not start.", ran(call("mcp__ccd_session__start_session", { prompt: "Goal: x." }), { error: "refused" })), /- step 3 \(pending\)/);
  assert.match(ends("Is the first step done? Yes. Step 3 is next."), /- step 3 \(pending\)/);
  assert.match(ends("Sent.", call("SendMessage", { to: "worker-1", message: "go" })), /- step 3 \(pending\)/);
});

test("Stop: work this request started holds the checks, however Claude Code words its start; an id first seen in an earlier request does not", () => {
  const { prompt, stop } = lab();
  prompt("Run the build.", "p1");
  for (const [id, text] of [
    ["bth3yvow3", "Command did not complete within its 120s timeout and was moved to the background (ID: bth3yvow3). Output is being written to: /t/bth3yvow3.output."],
    ["bq2", "Command was manually backgrounded by user with ID: bq2. Output is being written to: /t/bq2.output."],
    ["wf3", "Workflow launched in background. Task ID: wf3\nTranscript dir: /t/x"],
    ["m4", "The call moved to the background as task m4."],
  ])
    assert.equal(stop([todos("pending"), started(text)], { background_tasks: [{ id, type: "shell", status: "running" }] }), undefined, text);
  const server = started("Command did not complete within its 120s timeout and was moved to the background (ID: srv1).");
  const tasks = [{ id: "srv1", type: "shell", status: "running" }];
  prompt("Now fix the bug.", "p2");
  assert.match(stop([server, kickoff("Now fix the bug."), todos("pending"), started("srv1 is still running")], { background_tasks: tasks }), /- step 1 \(pending\)/);
  assert.match(stop([kickoff("Now fix the bug."), todos("pending"), started("asrv12 done")], { background_tasks: tasks }), /- step 1 \(pending\)/);
});

test("SubagentStop: a suite the time limit moved to the background holds a background agent's checks", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  const self = { id: events.SubagentStop.agent_id, type: "subagent", status: "running" };
  const lines = [kickoff(WORKER_KICKOFF), started("Command did not complete within its 120s timeout and was moved to the background (ID: bsh9).")];
  assert.equal(subStop(lines, { last_assistant_message: "Waiting.", background_tasks: [self, { id: "bsh9", type: "shell", status: "running" }] }), undefined);
});

// TaskCreate and TaskUpdate name one task each, so an earlier request's tasks stay in the list.
const task = (id, subject) => {
  const use = call("TaskCreate", { subject });
  return [use, { type: "user", toolUseResult: { task: { id, subject } }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: use.message.content[0].id, content: `Task #${id} created` }] } }];
};
const moved = (taskId, status) => call("TaskUpdate", { taskId, status });

test("Stop: tasks an interrupted request left are not sent back, unless this request took one up", () => {
  const { prompt, stop } = lab();
  prompt("Fix the typo.", "p2");
  const before = [kickoff("Migrate the users table."), task("1", "Write migration"), task("2", "Run it"), moved("1", "in_progress"), kickoff("[Request interrupted by user]"), kickoff("Fix the typo.")];
  assert.equal(stop([...before, task("3", "Fix typo"), moved("3", "completed"), said("Fixed.")]), undefined);
  assert.equal(stop([...before, moved("1", "deleted"), said("Dropped the migration.")]), undefined);
  const own = stop([...before, task("3", "Fix typo"), said("Started.")]);
  assert.match(own, /- Fix typo \(pending\)/);
  assert.doesNotMatch(own, /migration/);
  assert.match(stop([...before, moved("1", "completed"), said("Wrote it.")]), /open items:\n- Run it \(pending\)\n/);
});

test("Stop: a long line without a break takes no time to read for a question", () => {
  const { prompt, stop } = lab();
  for (const [i, word] of ["should `a` ", "please run ", "which one ", "ますか。", "# a\n\n", "\n\n\n"].entries()) {
    prompt("Do the thing.", `p${i}`);
    const text = word.repeat(15000);
    const start = Date.now();
    stop([plan("completed", "in_progress", "pending"), said(text)], { last_assistant_message: text });
    assert.ok(Date.now() - start < 3000, `${word}: ${Date.now() - start} ms`);
  }
});

test("Stop: a turn that ends by asking the person waits with its plan open, wherever the question stands in its closing lines", () => {
  const { prompt, stop } = lab();
  const ends = (text) => stop([plan("completed", "in_progress", "pending"), said(text)], { last_assistant_message: text });
  const waits = [
    "어느 쪽으로 할까요?\n\n1. A안: 빠름\n2. B안: 안전함",
    "정리했어요.\n\n어느 쪽으로 할까요?\n\n- A안: 빠름\n- B안: 안전함\n\n추천은 A안이에요.",
    "진행할까요? 답이 없으면 A안으로 합니다.",
    "배포 키가 없어요. 키를 어디에 두었는지 알려 주세요.",
    "둘 중 하나 골라줘.",
    "Delete the old table? (y/n)",
    "Which one do you want?\n\n| Option | Cost |\n| --- | --- |\n| A | 1 |",
    "Step 2 needs the API key. Let me know once it is in `.env`.",
    "I stopped before step 2: please confirm the table name.",
    "Which one should I build? With no answer I take A.\n\nSources: [Guide](https://a.test/x)",
    "Which one should I build?\n\nI would take A.\n\nSources:\n- [Guide](https://a.test/x)\n- https://b.test/y",
    "Which one should I build? I would take A.\nSources: [Guide v1. Setup](https://a.test/x), https://b.test/y",
    "어느 쪽으로 할까요?\n\n추천은 A안이에요.\n\n**출처:** [문서](https://a.test/x)",
    "어느 쪽으로 할까요?\n\n추천은 A안이에요.\n\n## 출처\n\n1. https://a.test/x\n2. https://b.test/y",
    "Sources: https://a.test/x\n- https://b.test/y\n\nWhich one should I build?",
    "どちらにしますか？返答がなければAで進めます。",
    "원하시는 쪽을 알려주시면 이어서 할게요.",
    "어느 쪽으로 갈지 정해 주시면 바로 진행하겠습니다.",
    "A로 갈지 B로 갈지 답 주시면 진행합니다.",
    "A안과 B안 중에 선택 부탁드려요.",
    "어느 쪽이 좋은지 말씀해 주세요. 그동안 2단계는 열어 둘게요.",
    "이 명령을 직접 실행해 주세요.\n\n```\nsudo systemctl restart x\n```",
    "I stopped before step 2. Whether to drop the table is your call.",
    "Tell me which one you want and I will go on.",
    "Should I look into why it failed? I can start now.",
    "Why did you set it to 5? I need to know before step 3.",
    "왜 실패했는지 더 파볼까요? 원하면 로그부터 봐요.",
    "왜 이 값을 5로 두셨나요? 알아야 3단계를 할 수 있어요.",
    "로그인해 주세요. 끝나면 이어서 진행합니다.",
    "`gh auth login`을 실행해 주세요. 로그인이 끝나야 다음 단계를 할 수 있습니다.",
    "아래 명령을 실행해 주세요.\n\n그 뒤 3단계를 이어서 하겠습니다.",
    "비밀번호를 입력해 주세요. 입력 후 엔터를 누르면 됩니다.",
    "키를 .env에 넣어 주시면 이어서 진행해요.",
    "어느 쪽으로 할지 알려줘요.",
    "진행해도 되는지 확인 바랍니다.",
    "That is your decision to make.",
    "Log in and tell me when it is done.",
    "I need your approval before I delete the table.",
    "Reply with A or B.",
    "Please run `gh auth login`, then I can go on.",
    "Waiting for your answer.",
    "It's up to you.",
    "What was the last version that worked? I need it to go on.",
    "Which should I use:\n- A\n- B",
    "결정해 주셔야 다음으로 가요.",
    "답을 기다리는 중이에요.",
    "진행할까요?~",
    "请选择 A 或 B。",
    "진행할까요?😊",
    "Which one do you want:\n\n- A\n- B",
    "Which database do you want me to use:\n- Postgres\n- SQLite\n\nI would take SQLite.",
    "Should I:\n\n1. drop the table\n2. keep it",
    "어느 쪽으로 할까요:\n\n- A\n- B",
    "어느 쪽으로 할까요?\n\n**A안** 빠르지만 위험해요. 되돌리기 어려워요.\n\n**B안** 느리지만 안전해요.\n\n추천은 B안이에요.",
    "어느 쪽으로 할까요?\n\n### A안\n빠름. 위험.\n\n### B안\n느림. 안전.",
    "Which way should I go?\n\n## Keep the queue\n\nIt works today. It is slow.\n\n## Drop the queue\n\nIt is fast. It needs a week.\n\nI would keep it.",
    "이 명령을 직접 실행해 주세요.\n\n```\nsudo systemctl restart x\n```\n\n끝나면 이어서 할게요.\n\n그동안 2단계는 열어 둘게요.",
    "Please run this:\n\n```\nsudo systemctl restart x\n```\n\nI'll continue once it is done.\n\nStep 2 stays open until then.",
    "Should I run this for you?\n\n```\nrm -r build\n```\n\nIt takes the old files away.\n\nThey come back with the next build.",
    "どちらにしますか。\n\n1. A\n2. B",
    "どちらにしますか。\n\n- A\n- B\n\nおすすめはAです。",
    "このまま進めてもよろしいでしょうか。",
    "どちらか選んでください。",
    "決まりましたらお知らせください。",
    "このコマンドを実行してください。",
    "Should I use `foo?`",
    "Two names fit. Do you want `foo` or **`bar?`**",
    "Is the cache on in your setup? Let me check the rest meanwhile.",
    "Is it fine to push to main? I will check CI after that.",
    "OK to drop the table? I'll verify the backup first.",
    "OK to drop the table? Let me check the backup now.",
    "Any preference between A and B? I'll look at the tests in the meantime.",
    "Which one is better? Let me test the rest while the build runs.",
    "What name do they use for the package? I'll look at the rest now.",
    "이 폴더를 지워도 되나요? 지우기 전에 백업은 확인하겠습니다.",
    "이 폴더를 지워도 되나요? 이제 백업을 확인해 볼게요.",
    "배포는 언제가 좋은가요? 그동안 로그를 확인하겠습니다.",
    "このまま進めていいですか？今からログを確認します。",
    "どちらにしますか？ログを確認してみます。",
    "어느 걸로 할까요?\n\n**A안**: 빨라요.\n\n**B안**: 안전해요.\n\n**C안**: 싸요.",
  ];
  const goesOn = [
    "앱을 다시 시작해 주세요. 남은 3단계는 이어서 할게요.",
    "README에 \"설치해 주세요\"라는 문구를 넣었어요. 다음은 2단계예요.",
    "에러 문구를 '키를 알려 주세요'로 바꿨어요. 이제 3단계를 할게요.",
    "버튼 글을 “하나를 골라 주세요.”로 고쳤습니다.",
    "3단계는 아직 안 했어요. 참고해 주세요.",
    "3단계를 이어서 할게요. 잠시만 기다려 주세요.",
    "이제 화면이 실패한 이유를 알려 줘요. 다음은 3단계예요.",
    "I made step 1 your choice of color. Next is step 3.",
    "It is your call that opens the port. Step 3 is next.",
    'The dialog now says "please confirm". Step 3 is next.',
    "Why did it fail? The path was wrong.",
    "왜 실패했을까요? 경로가 틀렸기 때문이에요.",
    "앱을 다시 시작해 주세요. 다음 단계는 이어서 할게요.",
    "The logs tell me what went wrong. I fix it now.",
    "The tests tell me when it breaks.",
    "What was the cause? A wrong path.",
    "원인이 뭐였을까요? 경로가 틀렸어요.",
    "Why did it fail? The path was wrong.\n\nFixed it.\n\nStep 3 is next.",
    "Fixed the `what now?` label. Step 3 is next.",
    "Reads https://a.test/x?y=1 now. Step 3 is next.",
    "```\nready?\n```\nStep 3 is next.",
    "1단계를 끝냈어요. 다음은 2단계예요.",
    "Step 3 is next.\n\nSources: https://a.test/what?",
    "Why did it fail? The path was wrong. Step 3 is next.\n\nSources: https://a.test/x",
    "なぜ失敗？パスが違った。直した。次は3です。",
    "なぜ失敗したのでしょうか。パスが違いました。",
    "ボタンを「選んでください」に直しました。次は3です。",
    "3を続けます。少々お待ちください。",
    "Now going to step 3: does the cache evict? Let me check that next.",
    "Is the cache stale? Now I'll look at the keys.",
    "캐시가 비워지나요? 확인해 볼게요.",
    "캐시가 비워지나요? 이제 코드를 확인하겠습니다.",
    "キャッシュは消えるのでしょうか？確認してみます。",
    "What changed?\n\n### Parser\nIt reads tabs.\n\n### CLI\nIt has a flag.",
    "What's next?\n\n**Step 3** The cache.\n\n**Step 4** The docs.",
    "Does it work?\n\n```\nok 1\n```\n\nYes.\n\nStep 3 is next.",
    "앱을 다시 시작해 주세요.\n\n```\nnpm start\n```\n\n남은 3단계는 이어서 할게요.\n\n2단계는 끝났어요.",
    "Renamed the test to `does it work?`",
    "Here is what I do next:\n\n- step 3",
  ];
  // Three plan reminders a request, so each text has a request of its own.
  for (const [i, text] of waits.entries()) {
    prompt("Do the thing.", `w${i}`);
    assert.equal(ends(text), undefined, text);
  }
  for (const [i, text] of goesOn.entries()) {
    prompt("Do the thing.", `g${i}`);
    assert.match(ends(text) ?? "", /- step 3 \(pending\)/, text);
  }
});

test("Stop: the plan reminder lets a turn the person limited end, and plan mode gets none", () => {
  const { prompt, stop } = lab();
  prompt("Plan it, but do only step 1 today.", "p1");
  assert.match(stop([todos("completed", "pending")]), /or, if you were asked to stop here, say so in one line and leave them open\./);
  assert.equal(stop([todos("completed", "pending")], { permission_mode: "plan" }), undefined);
});

test("Stop: code that is gone by the end of the turn is not reviewed", () => {
  const { prompt, stop } = codeLab();
  prompt("Find the bug.", "p1");
  assert.equal(stop([write("/home/u/lab/gone/probe.mjs", 40)]), undefined);
  const edit = (old_string, new_string) => ran(call("Edit", { file_path: "/home/u/lab/src/a.ts", old_string, new_string }));
  assert.equal(stop([edit("run();", `run();\n${code(24)}`), edit(`run();\n${code(24)}`, "run();")]), undefined);
  assert.match(stop([edit("run();", `run();\n${code(24)}`), edit(code(2), "")]), /added 22 lines of code to:\n- src\/a\.ts\n/);
});

test("Stop: code a subagent wrote in a worktree that was merged and removed counts for the project's file", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  assert.match(stop([write("/home/u/lab/.claude/worktrees/w1/src/a.ts", 25)]), /added 25 lines of code to:\n- src\/a\.ts\n/);
});

// `claude -p` prints only the last message.
const HEADLESS = { CLAUDE_CODE_SESSION_ATTENDED: "0", CLAUDE_CODE_ENTRYPOINT: "sdk-cli" };

test("Stop: `claude -p` gets no bug review or simplify, and its plan reminder asks for the whole answer again", () => {
  const { prompt, stop } = codeLab(HEADLESS);
  prompt("Write it and print only JSON.", "p1");
  assert.equal(stop([write("/home/u/lab/src/a.ts", 150)]), undefined);
  const note = stop([write("/home/u/lab/src/a.ts", 150), todos("completed", "pending")]);
  assert.match(note, /- step 2 \(pending\)/);
  assert.doesNotMatch(note, /lines of code|do not write your answer again/);
  assert.match(note, /Only your last message is printed\. End with your whole answer in it again, in the form that was asked for\.$/);
});

test("SubagentStop: an agent whose answer is a StructuredOutput call has reported", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  const answer = call("StructuredOutput", { verdict: "pass" });
  const result = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: answer.message.content[0].id, content: "Structured output provided successfully" }] } };
  for (const brief of ["Judge it.", WORKER_KICKOFF]) assert.equal(subStop([kickoff(brief), said("Checking."), answer, result], { last_assistant_message: "" }), undefined, brief);
});

const bash = (command, cwd, outcome) => {
  const [use, result] = ran(call("Bash", { command }), outcome);
  return [{ ...use, cwd }, result];
};

test("Stop: code a shell heredoc wrote counts, whichever way its path is given", () => {
  const { prompt, stop } = codeLab();
  for (const [i, [head, cwd]] of [
    ["cat > src/a.ts <<'EOF'", "/home/u/lab"],
    ["cat <<EOF > \"/home/u/lab/src/a.ts\"", "/home/u"],
    ["cd /home/u/lab/src && cat >> a.ts << \"EOF\"", "/home/u/lab"],
    ["mkdir -p src\ntee src/a.ts > /dev/null <<-EOF", "/home/u/lab"],
    ["cat > src/a.ts <<\\EOF", "/home/u/lab"],
    ["cat >| src/a.ts <<EOF", "/home/u/lab"],
    ["/bin/cat > src/a.ts <<EOF", "/home/u/lab"],
    ["command cat > src/a.ts <<EOF", "/home/u/lab"],
    ["cat > \"$PWD/src/a.ts\" <<EOF", "/home/u/lab"],
    ["cd /home/u/lab/src; cat > ${PWD}/a.ts <<EOF", "/home/u"],
    ["cd $PWD/src && tee a.ts <<EOF", "/home/u/lab"],
    ["D=src; cat > $D/a.ts <<EOF", "/home/u/lab"],
    ["export ROOT=/home/u/lab D='src'\nF=\"$ROOT/$D/a.ts\"\ncat > \"$F\" <<EOF", "/home/u"],
    ["ROOT=/home/u/lab; cat > \"$ROOT\"/src/a.ts <<EOF", "/home/u"],
    ["cat > \"src/it's/../a.ts\" <<EOF", "/home/u/lab"],
    ["D=gone; D=src\ncd \"$D\"\ncat > a.ts <<EOF", "/home/u/lab"],
    ["cat > run.sh <<'X'\ncd /elsewhere\nD=other\nX\nD=src/\ncat > ${D}a.ts <<EOF", "/home/u/lab"],
  ].entries()) {
    prompt("Build it.", `p${i}`);
    assert.match(stop([bash(`${head}\n${code(30)}\nEOF\nnode --test`, cwd)]) ?? "", /added 30 lines of code to:\n- src\/a\.ts\n/, head);
  }
  prompt("Look.", "q0");
  // A part the command does not tell, and quotes that keep the `$`.
  for (const head of ["cat > $OTHER/src/a.ts <<EOF", "D=$(mktemp -d); cat > $D/src/a.ts <<EOF", "D=src; cat > '$D/a.ts' <<EOF", "D=src; cat > ${D:-x}/a.ts <<EOF", "P=src; P=$P/$P; cat > $P/a.ts <<EOF"])
    assert.doesNotMatch(stop([bash(`${head}\n${code(30)}\nEOF`, "/home/u/lab")]) ?? "", /- src\/a\.ts/, head);
  prompt("Look.", "q1");
  assert.equal(stop([bash(`cat > src/a.ts <<'EOF'\n${code(30)}\nEOF`, "/home/u/lab", { error: "Permission denied" })]), undefined);
  assert.equal(stop([bash(`cat > /tmp/probe.mjs <<'EOF'\n${code(30)}\nEOF`, "/home/u/lab")]), undefined);
  assert.equal(stop([bash(`node --input-type=module <<'EOF'\n${code(30)}\nEOF`, "/home/u/lab")]), undefined);
  assert.equal(stop([bash(`cat > src/a.ts <<'EOF'\n${code(15)}\nEOF`, "/home/u/lab"), bash(`cat > src/a.ts <<'EOF'\n${code(15)}\nEOF`, "/home/u/lab")]), undefined);
});

test("Stop: a heredoc full of C++'s `<<` takes no time to read, whatever its end word", () => {
  const { prompt, stop } = codeLab();
  const cpp = Array.from({ length: 2400 }, (_, i) => `  std::cout << name${i} << value${i} << std::endl;`).join("\n");
  for (const [i, [open, close]] of [["'END-CPP'", "END-CPP"], ["EOF", "EO"]].entries()) {
    prompt("Build it.", `p${i}`);
    const start = Date.now();
    const note = stop([bash(`cat > src/a.cpp <<${open}\n${cpp}\n${close}`, "/home/u/lab")]);
    assert.ok(Date.now() - start < 1500, `${Date.now() - start} ms`);
    if (!i) assert.match(note ?? "", /src\/a\.cpp/);
  }
});

test("Stop: a heredoc of data whose lines are alike takes no time to read", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  const start = Date.now();
  assert.match(stop([bash(`cat > zeros.csv <<'EOF'\n${"0\n".repeat(20000)}EOF\n${HEREDOC(30)}`, "/home/u/lab")]) ?? "", /added 30 lines of code/);
  assert.ok(Date.now() - start < 3000, `${Date.now() - start} ms`);
});

test("Stop: a file written, deleted and written again counts once", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  const file = "/home/u/lab/src/a.ts";
  assert.equal(stop([write(file, 15), bash(`rm ${file}`, "/home/u/lab"), write(file, 15)]), undefined);
  assert.match(stop([write(file, 15), write(file, 30, { original: code(15) })]) ?? "", /added 30 lines of code/);
});

// A checkout on disk, whose files are `files`, and what its calls leave there.
const HEREDOC = (n, file = "src/a.ts") => `cat > ${file} <<'EOF'\n${code(n)}\nEOF`;
function checkout(files = { "src/a.ts": "run();\n" }) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-checkout-")).replaceAll("\\", "/");
  const put = (name, text) => {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  };
  let env = { GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z" };
  const git = (...args) => assert.equal(spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { env: { ...process.env, ...env } }).status, 0, args.join(" "));
  for (const [name, text] of Object.entries(files)) put(name, text);
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "start");
  env = {};
  const edit = (old_string, new_string, name = "src/a.ts") => {
    put(name, readFileSync(join(dir, name), "utf8").replace(old_string, () => new_string));
    return ran(call("Edit", { file_path: `${dir}/${name}`, old_string, new_string }));
  };
  return { dir, put, git, edit, sh: (command, outcome) => bash(command, dir, outcome) };
}
const reviewed = (lines, dir) => {
  const { prompt, stop } = lab();
  prompt("Build it.", "p1");
  return /added (\d+) lines of code/.exec(stop(lines, { cwd: dir }) ?? "")?.[1];
};

test("Stop: lines that were taken back, by whatever means, are not reviewed", () => {
  for (const command of ["git checkout -- src/a.ts", "git stash", "sed -i '/const v/d' src/a.ts", "node undo.mjs"]) {
    const { dir, put, edit, sh } = checkout();
    const lines = [edit("run();", `run();\n${code(60)}`)];
    assert.equal(reviewed(lines, dir), "60");
    put("src/a.ts", "run();\n");
    assert.equal(reviewed([...lines, sh(command)], dir), undefined, command);
  }
  const { dir, put, edit } = checkout();
  const lines = [edit("run();", `run();\n${code(60)}`)];
  put("src/a.ts", `run();\n${code(25)}\n`);
  assert.equal(reviewed(lines, dir), "25");
  // Looking lines up in a file of several MB takes seconds, so there all of them count.
  put("src/a.ts", "run();\n".repeat(200_000));
  assert.equal(reviewed(lines, dir), "60");
});

test("Stop: lines that a formatter wrote anew, or that went to a commit on another branch, are reviewed", () => {
  const { dir, put, edit, sh } = checkout();
  const calls = Array.from({ length: 30 }, (_, i) => `  const { a${i}, b${i} } = await load('file${i}', { deep: true })`).join("\n");
  const lines = [edit("run();", `async function all() {\n${calls}\n}\nrun();`)];
  put("src/a.ts", readFileSync(join(dir, "src/a.ts"), "utf8").replaceAll("'", '"').replace(/await load\((.*), \{ deep: true \}\)/g, "await load(\n    $1,\n    { deep: true },\n  );").replaceAll("\n", "\r\n"));
  assert.equal(reviewed(lines, dir), "32");
  put("src/a.ts", "run();\n");
  assert.equal(reviewed([...lines, sh("git switch -c feat && git commit -qam feat && gh pr create --fill && git switch main")], dir), "32");
  assert.equal(reviewed([...lines, sh("git commit -qam feat"), sh("git checkout main")], dir), "32");
  assert.equal(reviewed([...lines, sh("git checkout -- src/a.ts; git commit -qam docs")], dir), undefined);
  for (const command of ["git commit -qam 'Fix checkout flow'", "git commit -qam 'Add a switch for x'", "git commit -qam docs; git checkout src/a.ts", "git commit -qam docs; git checkout .", "git commit -qam docs; git checkout HEAD~1 -- src"])
    assert.equal(reviewed([...lines, sh(command)], dir), undefined, command);
  for (const command of ["git commit -qam x; git checkout -b feat/a.b", "git -C . -c user.name=t commit -qam x && git -C \"$PWD\" switch -", "git --no-pager commit -qam x\ngit checkout main"])
    assert.equal(reviewed([...lines, sh(command)], dir), "32", command);
});

test("Stop: a heredoc whose call then failed counts by what it left in the file", () => {
  const { dir, put, sh } = checkout();
  const lines = [sh(`${HEREDOC(30)}\nnode --test`, { error: "Exit code 1\nnot ok 1 - adds" })];
  assert.equal(reviewed(lines, dir), undefined, "the shell never came to the write");
  put("src/a.ts", `${code(30)}\n`);
  assert.equal(reviewed(lines, dir), "30");
  assert.equal(reviewed([sh(HEREDOC(30), { error: "Permission to use Bash has been denied." })], dir), undefined);
});

test("Stop: a heredoc over a file that was there counts the lines it changed", () => {
  const { dir, put, git, sh } = checkout({ "src/a.ts": `${code(300)}\n` });
  const at = (lines) => [{ ...kickoff("Build it."), promptId: "p1", timestamp: "2026-02-01T00:00:00.000Z" }, ...lines];
  const write = (text) => {
    put("src/a.ts", `${text}\n`);
    return at([sh(`cat > src/a.ts <<'EOF'\n${text}\nEOF`)]);
  };
  assert.equal(reviewed(write(code(300).replace("v7 = 7", "v7 = 8")), dir), undefined);
  const more = write(`${code(300)}\n${code(25).replaceAll("v", "z")}`);
  assert.equal(reviewed(more, dir), "25");
  git("commit", "-qam", "more");
  assert.equal(reviewed(more, dir), "25", "committed in the request");
  assert.equal(reviewed([...more, sh("git commit -qam more && git switch -c feat")], dir), "25", "with a branch after it");
});

test("Stop: lines that a heredoc appended all count, though the file held the same ones", () => {
  for (const head of ["cat >> src/a.ts", "tee -a src/a.ts"]) {
    const { dir, put, sh } = checkout({ "src/a.ts": `${code(30)}\n` });
    put("src/a.ts", `${code(30)}\n${code(30)}\n`);
    assert.equal(reviewed([sh(`${head} <<'EOF'\n${code(30)}\nEOF`)], dir), "30", head);
  }
});

test("Stop: a heredoc in a request that made the first commit, or checked another branch out, counts by the commit from before the request", async () => {
  const at = (timestamp, ...lines) => [{ ...kickoff("Build it."), promptId: "p1", timestamp }, ...lines];
  const fresh = checkout();
  rmSync(join(fresh.dir, ".git"), { recursive: true, force: true });
  fresh.put("src/a.ts", `${code(30)}\n`);
  fresh.git("init", "-q");
  fresh.git("add", "-A");
  fresh.git("commit", "-qm", "first");
  assert.equal(reviewed(at("2026-02-01T00:00:00.000Z", fresh.sh(HEREDOC(30))), fresh.dir), "30", "the first commit is the request's own");

  const { dir, put, git, sh } = checkout();
  git("checkout", "-qb", "other");
  put("src/a.ts", `${code(30)}\n`);
  git("commit", "-qam", "other");
  git("checkout", "-q", "-");
  const began = new Date().toISOString();
  // git keeps times in whole seconds.
  await new Promise((done) => setTimeout(done, 1100));
  git("checkout", "-q", "other");
  assert.equal(reviewed(at(began, sh("git checkout other"), sh(HEREDOC(30))), dir), undefined, "the file was so on that branch");
});

test("Stop: heredocs over many files take a few git calls, and count in full when git does not answer", async () => {
  const names = ["src/한글 이름.ts", "src/a[1].ts", ...Array.from({ length: 118 }, (_, i) => `src/f${i}.ts`)];
  const { dir, put, sh } = checkout(Object.fromEntries(names.map((name) => [name, `${code(30)}\n`])));
  put(names[0], `${code(30)}\n${code(25).replaceAll("v", "z")}\n`);
  const lines = [{ ...kickoff("Build it."), promptId: "p1", timestamp: "2026-02-01T00:00:00.000Z" }, ...names.map((name, i) => sh(`cat > '${name}' <<'EOF'\n${code(30)}\n${i ? "" : `${code(25).replaceAll("v", "z")}\n`}EOF`)).flat()];
  const ask = async (git) => {
    const state = mkdtempSync(join(tmpdir(), "empstack-state-"));
    const io = testIo({ ...process.env, EMPSTACK_STATE_DIR: state, EMPSTACK_SWITCHES_FILE: join(state, "none.md"), CLAUDE_CODE_SESSION_ATTENDED: "1" });
    const waits = [];
    const transcript_path = writeTranscript(join(state, "t.jsonl"), lines);
    const sent = await stopCheck({ session_id: "s", cwd: dir, transcript_path }, { ...io, git: (args, ms) => (waits.push(ms), git(args, ms, io)) });
    return { n: /added (\d+) lines of code/.exec(sent?.context ?? "")?.[1], waits };
  };
  const answered = await ask((args, ms, io) => io.git(args, ms));
  assert.equal(answered.n, "25");
  assert.ok(answered.waits.length < 10, `${answered.waits.length} git calls`);
  const silent = await ask((args, ms) => new Promise((done) => setTimeout(done, Math.min(ms, 50))));
  assert.equal(silent.n, String(30 * names.length + 25));
  assert.ok(silent.waits.reduce((sum, ms) => sum + ms, 0) < 10_000, `${silent.waits}`);
});

test("Stop: a request whose shell ended outside the checkout still has its code reviewed", () => {
  const { prompt, stop } = codeLab();
  const began = { ...kickoff("Build it."), promptId: "p1", cwd: "/home/u/lab" };
  const review = (file, extra) => stop([began, write(file, 30)], extra);
  prompt("Build it.", "p1");
  assert.match(review("/home/u/lab/src/a.ts", { cwd: "/tmp/probe" }) ?? "", /added 30 lines of code to:\n- src\/a\.ts\n/);
  prompt("Build it.", "p2");
  assert.equal(review("/home/u/other/src/a.ts", { cwd: "/tmp/probe" }), undefined);
  // A session that began in the home folder does not make all of it the project.
  assert.equal(stop([{ ...began, cwd: "/home/u" }, write("/home/u/tools/src/a.ts", 30)], { cwd: "/home/u/lab" }), undefined);
});

test("Stop: code in another worktree of the checkout is reviewed, and that of another repository is not", () => {
  const { dir, git } = checkout();
  const tree = `${dir}-wt`;
  git("worktree", "add", "-q", tree);
  const other = checkout().dir;
  const added = (into, cwd) => {
    writeFileSync(join(into, "src/b.ts"), `${code(30)}\n`);
    const { prompt, stop } = lab();
    prompt("Build it.", "p1");
    return stop([write(`${into}/src/b.ts`, 30)], { cwd }) ?? "";
  };
  assert.ok(added(tree, dir).includes(`added 30 lines of code to:\n- ${tree}/src/b.ts\n`));
  assert.ok(added(dir, tree).includes(`added 30 lines of code to:\n- ${dir}/src/b.ts\n`));
  assert.match(added(tree, join(tree, "src")), /added 30 lines of code to:\n- src\/b\.ts\n/);
  assert.equal(added(other, dir), "");
  // git writes real paths; the session may stand in the checkout through a link, or in Windows' short names.
  const link = `${dir}-link`;
  symlinkSync(dir, link, "junction");
  assert.ok(added(tree, link).includes(`added 30 lines of code to:\n- ${tree}/src/b.ts\n`), "through a link");
});

test("Stop: a prompt typed over the end of a turn is a request of its own, with checks of its own", () => {
  const { prompt, stop, context } = codeLab();
  const starts = (text, prompt_id) => context({ ...events.UserPromptSubmit, hook_event_name: "TurnStart", prompt: text, prompt_id });
  const wrote = (id) => [{ ...kickoff("Build it."), promptId: id }, write("/home/u/lab/src/a.ts", 30)];
  prompt("Build it.", "p1");
  starts("Build it.", "p1");
  assert.match(stop(wrote("p1")) ?? "", /added 30 lines of code/);
  // Claude Code gives the prompt the running turn's id as it is typed, and an id of its own as its turn starts.
  prompt("Now the other one.", "p1");
  assert.equal(stop(wrote("p1")), undefined);
  starts("Now the other one.", "p2");
  assert.match(stop([...wrote("p1"), ...wrote("p2")]) ?? "", /added 30 lines of code/);
  // A task's notice goes on with the request that started the task, and so does a turn with no prompt.
  starts("<task-notification>done</task-notification>", "p3");
  starts("", "p4");
  assert.equal(stop([...wrote("p1"), ...wrote("p2")]), undefined);
});

test("Stop: edits elsewhere in the checkout count when the shell moved into a subfolder", () => {
  const { prompt, stop } = codeLab({ TEST_EXISTS: "^/home/u/lab(/src/.*|/.git)$" });
  prompt("Build it.", "p1");
  assert.match(stop([write("/home/u/lab/src/a.ts", 30)], { cwd: "/home/u/lab/plugin/hooks" }), /added 30 lines of code to:\n- src\/a\.ts\n/);
});

test("Stop: code in a file that a shell command then moved counts where it is now", () => {
  const { prompt, stop } = codeLab({ TEST_EXISTS: PROJECT.replace("(src[\\\\/]", "(src[\\\\/](?!moved/gone|.*\\.(ts|bak)/)") });
  const gone = "/home/u/lab/gone/a.ts";
  for (const [i, [command, now, cwd = "/home/u/lab"]] of [
    ["mv gone/a.ts src/b.ts", "src/b.ts"],
    ["git mv -f gone/a.ts src/lib/", "src/lib/a.ts"],
    ["git -C /home/u/lab mv gone/a.ts src/b.ts", "src/b.ts", "/home/u"],
    ["cd gone && mv 'a.ts' \"../src/b.ts\" && cd ..", "src/b.ts"],
    ["mkdir -p src/lib; mv gone/*.ts gone/x.md src/lib", "src/lib/a.ts"],
    ["mv gone src/moved", "src/moved/a.ts"],
    ["mv gone/a.ts tmp.ts\nmv tmp.ts src/b.ts", "src/b.ts"],
    ["mv gone/a.ts src/b.ts 2>/dev/null", "src/b.ts"],
    ["git mv gone/a.ts src/b.ts 2>&1 | tail -1", "src/b.ts"],
    ["mv gone/a.ts src/lib/ > log # as agreed", "src/lib/a.ts"],
    ["if true; then mv gone/a.ts \\\n  src/b.ts; fi", "src/b.ts"],
    ["pushd gone && mv a.ts ../src/b.ts", "src/b.ts"],
    ["mv -t src/lib gone/a.ts", "src/lib/a.ts"],
    ["mv gone/{a,x}.ts src/lib", "src/lib/a.ts"],
    ["D=\"$PWD/gone\"; mv \"$D\"/a.ts 'src'/b.ts", "src/b.ts"],
    ["mv gone/ src/moved/", "src/moved/a.ts"],
    ["mv gone/a.ts src/v1.2", "src/v1.2/a.ts"],
  ].entries()) {
    prompt("Build it.", `p${i}`);
    assert.match(stop([write(gone, 30), bash(command, cwd)]) ?? "", new RegExp(`added 30 lines of code to:\n- ${now}\n`), command);
  }
  prompt("Build it.", "q1");
  const failing = bash("mv gone/a.ts src/b.ts && npm test", "/home/u/lab", { error: "Exit code 1\n2 failing" });
  assert.match(stop([write(gone, 30), failing]) ?? "", /added 30 lines of code to:\n- src\/b\.ts\n/);
  prompt("Build it.", "q2");
  const powershell = (command) => ran(call("PowerShell", { command })).map((l, i) => (i ? l : { ...l, cwd: "C:\\u\\lab" }));
  for (const [i, command] of ["Move-Item -Path .\\gone\\a.ts -Destination .\\src\\b.ts -Force", "Move-Item gone\\a.ts src\\b.ts -ErrorAction Stop", "Move-Item -Destination src\\b.ts -Path gone\\a.ts", "Set-Location gone; Move-Item a.ts ..\\src\\b.ts"].entries()) {
    prompt("Build it.", `w${i}`);
    assert.match(stop([write("C:\\u\\lab\\gone\\a.ts", 30), powershell(command)], { cwd: "C:\\u\\lab" }) ?? "", /added 30 lines of code to:\n- src\/b\.ts\n/, command);
  }
  prompt("Build it.", "q4");
  // The move did not go through, or was taken back.
  assert.match(stop([write("/home/u/lab/src/a.ts", 30), bash("mv src/a.ts gone/b.ts || true", "/home/u/lab")]) ?? "", /added 30 lines of code to:\n- src\/a\.ts\n/);
  prompt("Look.", "q3");
  assert.equal(stop([write(gone, 30), bash("mv gone/a.ts /tmp/a.ts", "/home/u/lab")]), undefined);
  assert.equal(stop([write("/home/u/lab/src/a.ts", 30), bash("mv src/a.ts src/a.ts.bak", "/home/u/lab")]), undefined);
});

test("Stop: the lead's and its subagents' changes to one file count in the order they were made", () => {
  const { prompt, stop } = codeLab();
  const file = "/home/u/lab/src/a.ts";
  const at = (minute, lines) => lines.map((l) => ({ ...l, timestamp: `2026-12-26T00:${minute}:00.000Z` }));
  const edit = (old_string, new_string) => ran(call("Edit", { file_path: file, old_string, new_string }));
  const more = Array.from({ length: 40 }, (_, i) => `const z${i} = ${i};`).join("\n");
  prompt("Build it.", "p1");
  assert.match(stop([launched("w1"), at("20", edit("const v0 = 0;", `const v0 = 0;\n${more}`))], {}, { w1: [kickoff("Go."), at("10", write(file, 15))] }) ?? "", /added 55 lines of code/);
  prompt("Build it.", "p2");
  assert.equal(stop([launched("w1"), at("20", edit(code(50), ""))], {}, { w1: [kickoff("Go."), at("10", write(file, 60))] }), undefined);
});

// A request whose workers' reports come in as messages of their own, each line with the time it was written.
const reportLab = (env) => {
  const { prompt, stop } = codeLab(env);
  const lines = [];
  const agents = {};
  let minute = 0;
  const timed = (more) => more.flat().map((l) => ({ ...l, timestamp: new Date(Date.UTC(2026, 11, 26, 0, minute++)).toISOString() }));
  return {
    adds: (...more) => lines.push(...timed(more)),
    says(text, id, more) {
      prompt(text, id);
      lines.push(...timed([{ ...kickoff(text), promptId: id, ...more }]));
    },
    works: (id, ...more) => (agents[id] = [...(agents[id] ?? []), ...timed(more)]),
    ends(...running) {
      const last_assistant_message = lines.at(-1).message.content[0].text ?? "Done.";
      return stop(lines, { last_assistant_message, background_tasks: running.map((id) => ({ id, type: "subagent", status: "running" })) }, agents);
    },
  };
};
const from = (id) => ({ isMeta: true, origin: { kind: "peer", from: id, senderTaskId: id } });

test("Stop: code and an open plan from before the subagents reported back get their checks", () => {
  const { adds, says, works, ends } = reportLab();
  says("Build it.", "p1");
  adds(plan("completed", "in_progress", "pending"), write("/home/u/lab/src/a.ts", 10), launched("w1"), launched("w2"));
  works("w1", write("/home/u/lab/src/b.ts", 60));
  works("w2", write("/home/u/lab/src/c.ts", 50));
  assert.equal(ends("w1", "w2"), undefined);
  says(HANDED_BACK, "n1", from("w1"));
  assert.equal(ends("w2"), undefined);
  says(HANDED_BACK, "n2", from("w2"));
  const note = ends();
  assert.match(note, /- step 3 \(pending\)/);
  assert.match(note, /added 120 lines of code to:\n- src\/a\.ts\n- src\/b\.ts\n- src\/c\.ts\n/);
  assert.match(note, /never ran the `simplify` skill/);
});

test("Stop: what a send-back of the same request already covered is not asked for again when a note comes in", () => {
  const { adds, says, works, ends } = reportLab();
  says("Build it.", "p1");
  adds(plan("in_progress", "pending"), write("/home/u/lab/src/a.ts", 150));
  assert.match(ends(), /step 2[\s\S]*added 150 lines/);
  adds(launched("rev"));
  says(HANDED_BACK, "n1", from("rev"));
  assert.equal(ends(), undefined);
  says(APP_NOTE, "n2");
  adds(write("/home/u/lab/src/b.ts", 25));
  assert.match(ends(), /added 25 lines of code to:\n- src\/b\.ts\n(?![\s\S]*(?:simplify|step 2))/);
  // The plan went on after its reminder.
  adds(plan("completed", "in_progress", "pending"));
  says(APP_NOTE, "n3");
  assert.match(ends(), /- step 3 \(pending\)/);
});

test("Stop: a reviewer the lead started itself, and a reply that names simplify, cover the request's code once their reports come in", () => {
  const { adds, says, ends } = reportLab();
  says("Build it.", "p1");
  adds(write("/home/u/lab/src/a.ts", 150), call("Agent", { prompt: "Switch: bug reviewer\n\nThe tests in a change usually cover the inputs its author thought of. Look for the ones they did not:" }), launched("rev"), said("No simplify needed; the reviewer runs."));
  assert.equal(ends("rev"), undefined);
  says(HANDED_BACK, "n1", from("rev"));
  adds(said("It found nothing."));
  assert.equal(ends(), undefined);
});

test("Stop: code a worker wrote while the reviewer ran is reviewed too, and that of a worker started to fix its finds is not", () => {
  const { adds, says, works, ends } = reportLab(switches("mode: standard\n"));
  const review = () => adds(call("Agent", { prompt: "Switch: bug reviewer\n\nThe tests in a change usually cover the inputs its author thought of. Look for the ones they did not:" }), launched("rev"));
  says("Build it.", "p1");
  adds(launched("w1"), launched("w2"));
  works("w1", write("/home/u/lab/src/b.ts", 60));
  works("w2", write("/home/u/lab/src/a.ts", 5));
  says(HANDED_BACK, "n1", from("w1"));
  review();
  works("w2", write("/home/u/lab/src/c.ts", 70));
  adds(launched("fix"));
  works("fix", write("/home/u/lab/src/d.ts", 40));
  assert.equal(ends("w2", "rev", "fix"), undefined);
  says(HANDED_BACK, "n2", from("w2"));
  assert.equal(ends("rev"), undefined);
  says(HANDED_BACK, "n3", from("rev"));
  assert.match(ends() ?? "", /added 70 lines of code to:\n- src\/c\.ts\n(?!- )/);
});

test("Stop: the code of a subagent from an earlier request counts once, in the request its report comes into", () => {
  const { adds, says, works, ends } = reportLab(switches("mode: standard\n"));
  says("Build it.", "p1");
  adds(launched("w1"));
  works("w1", write("/home/u/lab/src/b.ts", 30));
  assert.equal(ends("w1"), undefined);
  says("ok", "p2");
  assert.equal(ends("w1"), undefined);
  says(HANDED_BACK, "n1", from("w1"));
  assert.match(ends() ?? "", /added 30 lines of code to:\n- src\/b\.ts\n/);
  // It is asked something more, in a later request.
  says("Ask it why.", "p3");
  works("w1", write("/home/u/lab/src/c.ts", 5));
  says(HANDED_BACK, "n2", from("w1"));
  assert.equal(ends(), undefined);
});

test("Stop: a plan waits for a nested session through a subagent's report, until the app says the session ended its turn", () => {
  const { adds, says, ends } = reportLab();
  says("Build it.", "p1");
  const start = ran(call("mcp__ccd_session__start_session", { title: "x" }));
  adds(plan("in_progress", "pending"), start);
  assert.equal(ends(), undefined);
  // A pull request's note says nothing about the session.
  for (const [i, text] of [HANDED_BACK, "<ci-monitor-event>\nchecks: passed\n</ci-monitor-event>"].entries()) {
    says(text, `n${i}`, from("w1"));
    assert.equal(ends(), undefined);
  }
  says(APP_NOTE, "n2");
  assert.match(ends() ?? "", /- step 2 \(pending\)/);
});

test("Stop: a question the person has not answered yet holds the plan when a report comes in after it", () => {
  const { adds, says, ends } = reportLab();
  says("Build it.", "p1");
  adds(plan("in_progress", "pending"), said("Which one should I build?"));
  assert.equal(ends(), undefined);
  says(HANDED_BACK, "n1", from("w1"));
  adds(said("The report changes nothing."));
  assert.equal(ends(), undefined);
  // Work went on without the answer.
  adds(plan("completed", "in_progress", "pending"), said("Step 1 is done."));
  assert.match(ends() ?? "", /- step 3 \(pending\)/);
});
