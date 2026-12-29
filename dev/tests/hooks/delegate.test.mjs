import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { workerBrief } from "../../../plugin/hooks/lib/contract.mjs";
import { startedBySession } from "../../../plugin/hooks/lib/lines.mjs";
import { answerStart, markRaise, markStart, takeStart } from "../../../plugin/hooks/lib/pending-start.mjs";
import { isEmpstackSession } from "../../../plugin/hooks/lib/pretool.mjs";
import { boundary, call, events, runPreToolUse, testIo, writeTranscript } from "./run.mjs";

const entry = () => call("Skill", { skill: "empstack:empstack" });
const reference = () => call("Read", { file_path: "C:\\plugins\\empstack\\skills\\empstack\\references\\subagents.md" });
const prompt = (text, promptId) => ({ type: "user", promptId, message: { role: "user", content: text } });
const notification = { ...prompt("<task-notification>done</task-notification>"), origin: { kind: "task-notification" } };
const summary = { ...prompt("This session is being continued..."), isCompactSummary: true };
// The reference as it rides on a spawn: the file's text under one marker line.
const REF = /\[empstack subagents reference\] The spawn rules from .+?subagents\.md[\s\S]*\*\*Approval\.\*\* Before a task's first spawn/;
const handed = { type: "attachment", attachment: { type: "hook_additional_context", content: ["[empstack subagents reference] The spawn rules from /p/subagents.md"] } };
const refused = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t0", is_error: true, content: "[empstack] This Agent call names no `model`.\n\n[empstack subagents reference] The spawn rules from /p/subagents.md" }] } };

const agents = (n) => Array.from({ length: n }, () => call("Agent", { prompt: "x" }));

async function spawn(lines, { board, caller, extra = {}, ask, language } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-delegate-"));
  const env = {};
  if (board !== undefined) writeFileSync((env.EMPSTACK_SWITCHES_FILE = join(dir, "switches.md")), board);
  if (language !== undefined) writeFileSync((env.EMPSTACK_LANGUAGE_FILE = join(dir, "language.json")), JSON.stringify({ language }));
  const transcript_path = writeTranscript(join(dir, "t.jsonl"), lines);
  if (caller) {
    const sub = join(dir, "t", "subagents");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, "agent-a1.meta.json"), JSON.stringify({ agentType: "general-purpose", spawnDepth: caller.depth }));
    writeTranscript(join(sub, "agent-a1.jsonl"), [prompt(caller.brief), { type: "attachment" }]);
  }
  const r = await runPreToolUse({ ...events.PreToolUse, tool_name: "Agent", tool_input: { prompt: "x", model: "sonnet", effort: "medium" }, transcript_path, ...extra }, env, ask);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : undefined;
}
const reason = async (lines, opts) => (await spawn(lines, opts))?.permissionDecisionReason;
const note = async (lines, opts) => (await spawn(lines, opts))?.additionalContext;

const ON = { board: "subagent approval: on\n" };
const session = [prompt("fix it"), entry(), reference()];
const fromSubagent = (caller, board) => reason(session, { board, caller, extra: { agent_id: "a1" } });
const OWNER = "Read /x/worker.md before anything else.\n\nGoal: land PR 2.\nSwitch: autopilot owner\n";

test("approval on: the first spawn waits for the person's yes, with the reference in its reason", async () => {
  const first = await reason([prompt("fix it"), entry()], ON);
  assert.match(first ?? "", /show the delegation plan .* Spawn after the user's yes/);
  assert.match(first, REF);
  assert.match(await reason(session, ON), /show the delegation plan .* Spawn after the user's yes/);
  assert.equal(await spawn([...session, prompt("Yes, go ahead.")], ON), undefined);
  assert.equal(await spawn([prompt("fix it"), entry(), refused, prompt("Yes, go ahead.")], ON), undefined);
  assert.equal(await spawn([...session, { ...prompt("Yes, go ahead."), origin: { kind: "human" } }], ON), undefined);
});

// Every reason a spawn is refused comes back at once, so one retry can fix them all. A refused call shows only its reason, so the reference rides there.
test("a spawn refused for two reasons names both, and carries the reference", async () => {
  const why = await reason([prompt("fix it"), entry()], { ...ON, extra: { tool_input: { prompt: "x" } } });
  assert.match(why ?? "", /Spawn after the user's yes/);
  assert.match(why, /names no `model`/);
  assert.match(why, REF);
  assert.match(await reason([prompt("fix it"), entry()], { extra: { tool_input: { prompt: "x" } } }), REF);
});

test("spawns sent together carry one copy of the reference, and a later prompt's spawn carries it again while the transcript shows none", async () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-delegate-"));
  const transcript_path = writeTranscript(join(dir, "t.jsonl"), [prompt("fix it", "p1"), entry()]);
  const env = { EMPSTACK_STATE_DIR: join(dir, "state") };
  const go = async () => (await runPreToolUse({ ...events.PreToolUse, tool_name: "Agent", tool_input: { prompt: "x", model: "sonnet", effort: "medium" }, transcript_path }, env)).stdout;
  assert.deepEqual((await Promise.all([go(), go(), go()])).map((out) => REF.test(out)).sort(), [false, false, true]);
  writeTranscript(transcript_path, [prompt("fix it", "p1"), entry(), prompt("next", "p2")]);
  assert.match(await go(), REF);
});

test("approval on: the denial names the file that says what the plan holds", async () => {
  const named = /plan that \*\*Approval\*\* in (.+?) asks for/.exec(await reason(session, ON))?.[1];
  assert.ok(named, await reason(session, ON));
  assert.match(readFileSync(named, "utf8"), /\*\*Approval\.\*\* Before a task's first spawn, state a delegation plan/);
});

// What Claude Code records after a compaction for a skill it carried over.
const carried = { type: "attachment", attachment: { type: "invoked_skills", skills: [{ name: "empstack:empstack" }] } };

test("approval on: a task notification or a compaction summary is not a yes", async () => {
  assert.match(await reason([entry(), reference(), notification], ON), /Spawn after the user's yes/);
  assert.match(await reason([entry(), reference(), boundary, carried, summary, reference()], ON), /Spawn after the user's yes/);
});

test("after a compaction the reference rides again, and an earlier yes still holds", async () => {
  const approved = [entry(), reference(), prompt("yes")];
  const after = await spawn([...approved, boundary, carried, summary], ON);
  assert.equal(after.permissionDecision, undefined);
  assert.match(after.additionalContext, REF);
  assert.equal(await spawn([...approved, boundary, carried, summary, reference()], ON), undefined);
  assert.equal(await spawn([...approved, boundary, carried, summary, handed], ON), undefined);
  assert.match(await note([entry(), handed, boundary, carried, summary]), REF);
});

test("a shell command that reads the reference counts as reading it", async () => {
  const cat = call("Bash", { command: 'cat "C:/plugins/empstack/skills/empstack/references/subagents.md" | head -120' });
  const getContent = call("PowerShell", { command: "Get-Content C:\\plugins\\empstack\\skills\\empstack\\references\\subagents.md" });
  const other = call("Bash", { command: "cat C:/plugins/empstack/skills/empstack/references/tickets.md" });
  assert.equal(await spawn([prompt("fix it"), entry(), cat]), undefined);
  assert.equal(await spawn([prompt("fix it"), entry(), getContent]), undefined);
  assert.match(await note([prompt("fix it"), entry(), other]), REF);
});

// SKILL.md names the file as references/subagents.md, so a read from the skill's folder spells it that way.
test("a shell command that reads the reference by its path from the skill's folder counts too", async () => {
  const fromFolder = call("Bash", { command: 'cd "C:/plugins/empstack/skills/empstack" && cat references/subagents.md; cat ~/.claude/empstack/switches.md' });
  const cwdThere = call("PowerShell", { command: "Get-Content references\\subagents.md" });
  const elsewhere = call("Bash", { command: "cat notes/subagents.md" });
  assert.equal(await spawn([prompt("fix it"), entry(), fromFolder]), undefined);
  assert.equal(await spawn([prompt("fix it"), entry(), cwdThere]), undefined);
  assert.match(await note([prompt("fix it"), entry(), elsewhere]), REF);
});

let dialogs = 0;
// A dialog that answers `pick` and records each question; `pick` may throw to stand for no answer.
function dialog(pick) {
  const asked = [];
  const ask = async (question, header, options) => (asked.push({ question, header, options }), pick(options));
  return { asked, opts: (more = {}) => ({ ...ON, ask, ...more, extra: { session_id: `dialog-${++dialogs}`, ...more.extra } }) };
}
const p1 = [prompt("fix it", "p1"), entry(), reference()];

test("approval on with a dialog: the first spawn of a prompt asks, and spawns sent together share the answer", async () => {
  const { asked, opts } = dialog((options) => options[0]);
  const o = opts();
  assert.deepEqual(await Promise.all([spawn(p1, o), spawn(p1, o)]), [undefined, undefined]);
  assert.equal(asked.length, 1);
  assert.match(asked[0].question, /^Start subagents for this request\?\nFirst: general-purpose \(sonnet medium\)$/);
  assert.deepEqual(asked[0].options, ["As planned", "All on Sonnet", "All on Haiku", "No subagents"]);
  assert.equal(await spawn([...p1, prompt("next", "p2")], o), undefined);
  assert.equal(asked.length, 2);
});

test("approval on with a dialog: a prompt line with no promptId still asks", async () => {
  const { asked, opts } = dialog((options) => options[0]);
  assert.equal(await spawn(session, opts()), undefined);
  assert.equal(asked.length, 1);
});

test("approval on with a dialog: a second prompt with no promptId asks again, and its answer is its own", async () => {
  let n = 0;
  const { asked, opts } = dialog((options) => options[n++ === 0 ? 3 : 2]);
  const o = opts();
  const first = [{ ...prompt("fix it"), uuid: "u1" }, entry(), reference()];
  assert.match(await reason(first, o), /chose no subagents/);
  assert.equal((await spawn([...first, { ...prompt("now this"), uuid: "u2" }], o)).updatedInput.model, "haiku");
  assert.equal(asked.length, 2);
  const bare = [prompt("one"), entry(), reference()];
  const o2 = opts();
  n = 0;
  assert.match(await reason(bare, o2), /chose no subagents/);
  assert.equal((await spawn([...bare, prompt("two")], o2)).updatedInput.model, "haiku");
});

test("approval on with a dialog: a picked model goes on every spawn of that prompt", async () => {
  const { asked, opts } = dialog((options) => options[2]);
  const o = opts();
  for (let i = 0; i < 2; i++) assert.equal((await spawn(p1, o)).updatedInput.model, "haiku");
  assert.equal(asked.length, 1);
});

test("approval on with a dialog: no subagents refuses; the person's own words refuse and the next spawn asks again", async () => {
  const none = dialog((options) => options[3]);
  assert.match(await reason(p1, none.opts()), /chose no subagents for this request\. Do the work yourself\./);
  const own = dialog(() => "use opus");
  const o = own.opts();
  assert.match(await reason(p1, o), /in their own words: "use opus"/);
  await spawn(p1, o);
  assert.equal(own.asked.length, 2);
});

test("approval on with a dialog that gets no answer: the spawn waits for a typed yes, and the next prompt is that yes", async () => {
  const { asked, opts } = dialog(() => {
    throw new Error("no answer");
  });
  const o = opts();
  assert.match(await reason(p1, o), /Spawn after the user's yes/);
  assert.match(await reason(p1, o), /Spawn after the user's yes/);
  assert.equal(asked.length, 1);
  assert.equal(await spawn([...p1, prompt("yes", "p2")], o), undefined);
  assert.equal(asked.length, 1);
});

test("approval on with a dialog: the words follow the language setting", async () => {
  const { asked, opts } = dialog((options) => options[0]);
  assert.equal(await spawn(p1, opts({ language: "Korean" })), undefined);
  assert.equal(asked[0].header, "서브에이전트");
  assert.match(asked[0].question, /^이번 요청에 서브에이전트를 쓸까요\?\n첫 스폰: /);
});

test("approval off, the default: the first spawn goes ahead with the reference, and the lead spawns any number without a yes", async () => {
  const first = await spawn([prompt("fix it"), entry()]);
  assert.equal(first.permissionDecision, undefined);
  assert.match(first.additionalContext, REF);
  assert.equal(await spawn([prompt("fix it"), entry(), handed]), undefined);
  assert.equal(await spawn([prompt("fix it"), entry(), refused]), undefined);
  assert.equal(await spawn(session), undefined);
  assert.equal(await spawn([...session, ...agents(20)]), undefined);
});

test("by default a subagent may start agents only as an autopilot owner", async () => {
  const worker = await fromSubagent({ depth: 1, brief: "Goal: fix it." });
  assert.match(worker, /Only an autopilot owner may start agents \("nested subagents: autopilot" in .*\), and your brief has no "Switch: autopilot owner" line\./);
  assert.match(worker, /Do the work yourself, or report what is left to your lead\.$/);
  assert.equal(await fromSubagent({ depth: 1, brief: OWNER }), undefined);
});

test("a brief the hook opened with the worker rules is still read for its own Switch line", async () => {
  const skill = join(resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "plugin"), "skills", "empstack");
  const files = { folder: "/p/skills/empstack", worker: readFileSync(join(skill, "worker.md"), "utf8"), contract: readFileSync(join(skill, "references", "worker-contract.md"), "utf8") };
  for (const type of ["empstack:worker", "Explore"]) {
    assert.equal(await fromSubagent({ depth: 1, brief: workerBrief(type, "Goal: land PR 2.\nSwitch: autopilot owner\n", files) }), undefined, type);
    assert.match(await fromSubagent({ depth: 1, brief: workerBrief(type, "Goal: fix it.\nSwitch: verifier\n", files) }), /Only an autopilot owner/, type);
  }
});

test("nested subagents on lets any subagent start agents, and off lets none", async () => {
  assert.equal(await fromSubagent({ depth: 1, brief: "Goal: fix it." }, "nested subagents: on\n"), undefined);
  assert.match(await fromSubagent({ depth: 1, brief: OWNER }, "nested subagents: off\n"), /Subagents may not start agents: "nested subagents: off"/);
});

test("a nested subagent starts no agents in any mode", async () => {
  for (const board of ["nested subagents: on\n", "nested subagents: autopilot\n", "nested subagents: off\n"]) {
    assert.match(await fromSubagent({ depth: 2, brief: OWNER }, board), /A nested subagent may not start agents\./, board);
  }
});

test("a typed /empstack:empstack starts empstack like the Skill call", async () => {
  const typed = prompt("<command-message>empstack:empstack</command-message>\n<command-name>/empstack:empstack</command-name>\n<command-args>fix it</command-args>");
  assert.match(await reason([typed], ON), REF);
  assert.match(await reason([typed, reference()], ON), /Spawn after the user's yes/);
  assert.match(await reason([typed, reference()], { ...ON, caller: { depth: 1, brief: "Goal: fix it." }, extra: { agent_id: "a1" } }), /Only an autopilot owner/);
  assert.equal(await reason([prompt("<command-name>/empstack:help</command-name>")]), undefined);
});

test("a lead outside empstack spawns freely, and a subagent with no meta file is left alone", async () => {
  assert.equal(await reason([prompt("hi"), call("Read", { file_path: "/repo/README.md" })]), undefined);
  assert.equal(await spawn([prompt("hi")], { caller: { depth: 2, brief: "x" }, extra: { agent_id: "a1" } }), undefined);
  assert.equal(await spawn(session, { extra: { agent_id: "a1" } }), undefined);
});

test("a session the lead starts reaches the app as sent, and a record under its brief's hash asks its first prompt to carry the line on choosing alone (a missing model: session-model.test.mjs)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-delegate-"));
  const env = { EMPSTACK_STATE_DIR: join(dir, "state") };
  const start = async (lines, tool_input) => {
    const transcript_path = writeTranscript(join(dir, "t.jsonl"), lines);
    const r = await runPreToolUse({ ...events.PreToolUse, tool_name: "mcp__ccd_session__start_session", tool_input, transcript_path }, env);
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : undefined;
  };
  const records = () => readdirSync(join(dir, "state", "pending-starts"), { withFileTypes: true }).map((e) => JSON.parse(readFileSync(join(e.parentPath ?? e.path, e.name), "utf8")));
  const lead = [prompt("fix it"), entry()];
  const bare = { title: "Check paths", initiation: "own_initiative", prompt: "Goal: check every path.", model: "claude-haiku-5-5" };
  assert.equal((await start(lead, bare))?.updatedInput, undefined);
  assert.deepEqual(records().map(({ at, ...fact }) => [typeof at, fact]), [["number", { unwatched: true }]]);
  assert.equal(await start(lead, { title: "Check paths", initiation: "offer" }), undefined);
  assert.equal(await start(lead, { proposal_id: "task-1" }), undefined);
  assert.equal(await start([prompt("fix it")], { ...bare, prompt: "Goal: another." }), undefined);
  assert.equal(records().length, 1);
});

test("a raise its starter never finished holds up no later session of the same brief, and a fresh one is waited for", async () => {
  const files = new Map();
  const io = {
    stateRoot: async () => "/s",
    list: async (dir) => [...files.keys()].map((path) => ({ name: path.slice(dir.length + 1) })),
    read: async (path) => files.get(path),
    write: async (path, text) => void files.set(path, text),
    remove: async (path) => void files.delete(path),
  };
  const waited = [];
  const take = (now) => takeStart(io, "Goal: x.", async (file) => (waited.push(file), false), async () => 0, now);
  const minute = 60_000;
  await markStart(io, "Goal: x.", { unwatched: true }, 0);
  // Its permission card stood open for 20 minutes, and the starter died once the app had answered.
  const dead = await markRaise(io, "Goal: x.", { model: "opus" }, 0);
  await answerStart(io, dead, 20 * minute);
  assert.deepEqual(await take(23 * minute), { unwatched: true, at: 0 });
  assert.deepEqual(waited, []);
  const own = await markRaise(io, "Goal: x.", { model: "haiku" }, 23 * minute);
  await answerStart(io, own, 24 * minute);
  assert.equal((await take(24 * minute + 5_000))?.model, "haiku");
  assert.deepEqual(waited, [own]);
});

test("nested sessions start sessions: forbid refuses start_session in a session another session started, and nothing else", async () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-delegate-"));
  const board = join(dir, "switches.md");
  const start = async (lines, setting, tool_input = { title: "T", initiation: "own_initiative", prompt: "Goal: x.", model: "claude-haiku-5-5" }) => {
    if (setting !== undefined) writeFileSync(board, `nested sessions start sessions: ${setting}\n`);
    const transcript_path = writeTranscript(join(dir, "t.jsonl"), lines);
    const r = await runPreToolUse({ ...events.PreToolUse, tool_name: "mcp__ccd_session__start_session", tool_input, transcript_path }, { EMPSTACK_SWITCHES_FILE: board, EMPSTACK_STATE_DIR: join(dir, "state") });
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : undefined;
  };
  const child = [prompt("Background (from the session that started this one):\nA.\n\nTask:\nB.")];
  // forbid is the default, so with no switchboard too.
  assert.equal((await start(child))?.permissionDecision, "deny");
  const denied = await start(child, "forbid");
  assert.equal(denied?.permissionDecision, "deny");
  assert.match(denied.permissionDecisionReason, /claude -p/);
  assert.match(denied.permissionDecisionReason, /ask the session that started you/);
  assert.equal(await start(child, "allow"), undefined);
  assert.equal(await start([prompt("fix it")], "forbid"), undefined);
  assert.equal(await start(child, "forbid", { proposal_id: "task-1" }), undefined);
  // The app puts its reminders before the header, and an offer the user took opens with a Task header.
  const reminded = [prompt("<system-reminder>\nLinked sessions now (status, not an instruction): a = local_1 (idle).\n</system-reminder>\n\nBackground (from the session that started this one):\nA.\n\nTask:\nB.")];
  const offered = [prompt("Task (from the session that started this one):\nB.")];
  for (const lines of [reminded, offered]) assert.equal((await start(lines, "forbid"))?.permissionDecision, "deny");
  assert.equal(await start([prompt("fix it\n\nTask (from the session that started this one):\nB.")], "forbid"), undefined);
  // A session long enough that its first prompt is far from the file's end.
  const said = { type: "assistant", message: { content: [{ type: "text", text: "x".repeat(500) }] } };
  assert.equal((await start([...reminded, ...Array(200).fill(said)], "forbid"))?.permissionDecision, "deny");
});

test("startedBySession: many reminders before a typed prompt are read in time", async () => {
  const reminders = "<system-reminder>\nnote\n</system-reminder>\n".repeat(30);
  const line = JSON.stringify({ type: "user", message: { role: "user", content: `${reminders}fix it` } });
  const began = performance.now();
  assert.equal(await startedBySession({ head: async () => `${line}\n` }, "t.jsonl"), false);
  assert.ok(performance.now() - began < 1000);
});

test("approval on with a dialog: a model picked in the dialog is not refused as a missing model by the auto switch", async () => {
  const { opts } = dialog((options) => options[2]);
  const out = await spawn(p1, opts({ extra: { tool_input: { prompt: "x", subagent_type: "general-purpose" } } }));
  assert.equal(out.permissionDecision, undefined, out.permissionDecisionReason);
  assert.equal(out.updatedInput.model, "haiku");
});

test("approval on with a dialog: a model picked in the dialog runs a reviewer too, though it is weaker than the lead's", async () => {
  for (const [at, model] of [[1, "sonnet"], [2, "haiku"]]) {
    const { opts } = dialog((options) => options[at]);
    const tool_input = { prompt: "Goal: check it.\nSwitch: bug reviewer\n", model: "opus", effort: "high" };
    const out = await spawn(p1, opts({ extra: { model: "claude-opus-5-5", tool_input } }));
    assert.equal(out.permissionDecision, undefined, out.permissionDecisionReason);
    assert.equal(out.updatedInput.model, model);
  }
});

test("approval on with a dialog: a model picked in the dialog holds over the one a switch pins", async () => {
  for (const pin of ["sonnet low", "inherit", "gpt"]) {
    const { opts } = dialog((options) => options[2]);
    const out = await spawn(p1, opts({ board: `${ON.board}default: ${pin}\n`, extra: { tool_input: { prompt: "x", model: "opus", effort: "high" } } }));
    assert.deepEqual([out.updatedInput, out.additionalContext], [{ prompt: "x", model: "haiku", effort: "high" }, undefined], pin);
  }
});

test("approval on with a dialog: it names the model and effort the switchboard gives the spawn", async () => {
  const first = async (pin, tool_input = {}, cwd) => {
    const { asked, opts } = dialog((options) => options[0]);
    await spawn(p1, opts({ board: `${ON.board}${pin}\n`, extra: { ...(cwd && { cwd }), tool_input: { prompt: "x", model: "opus", effort: "high", ...tool_input } } }));
    return /\nFirst: (.*)$/.exec(asked[0].question)[1];
  };
  assert.equal(await first("default: sonnet low"), "general-purpose (sonnet low)");
  assert.equal(await first("default: sonnet"), "general-purpose (sonnet high)");
  assert.equal(await first("default: inherit"), "general-purpose (your model)");
  assert.equal(await first("default: gpt medium"), "general-purpose (gpt medium)");
  assert.equal(await first("verifier: sonnet low"), "general-purpose (opus high)");
  assert.equal(await first("verifier: sonnet low", { prompt: "Goal: check.\nSwitch: verifier\n" }), "general-purpose (sonnet low)");
  assert.equal(await first("default: sonnet low", { subagent_type: "fork" }), "fork (your model)");
  assert.equal(await first("default: inherit", { subagent_type: "empstack:gpt" }), "empstack:gpt (gpt high)");
  const cwd = mkdtempSync(join(tmpdir(), "empstack-agents-"));
  mkdirSync(join(cwd, ".claude", "agents"), { recursive: true });
  writeFileSync(join(cwd, ".claude", "agents", "doc.md"), "---\nname: doc-writer\nmodel: haiku\neffort: low\n---\nWrite docs.\n");
  assert.equal(await first("default: inherit", { subagent_type: "doc-writer" }, cwd), "doc-writer (haiku low)", "the type's own");
  assert.equal(await first("default: auto", { subagent_type: "doc-writer", model: undefined, effort: undefined }, cwd), "doc-writer (haiku low)");
  assert.equal(await first("default: auto", { subagent_type: "doc-writer", model: "opus" }, cwd), "doc-writer (opus high)");
});

test("approval on with a dialog that answers nothing: the spawn waits for a typed yes, and keeps its model", async () => {
  for (const nothing of [undefined, null, ""]) {
    const { opts } = dialog(() => nothing);
    const out = await spawn(p1, opts());
    assert.match(out?.permissionDecisionReason ?? "", /Spawn after the user's yes/, String(nothing));
  }
});

test("spawns of a session read its transcript once, then only what was added", async () => {
  const path = writeTranscript(join(mkdtempSync(join(tmpdir(), "empstack-scan-")), "t.jsonl"), session);
  const io = testIo(process.env);
  const from = [];
  let isDown = true;
  const watched = { ...io, readFrom: async (file, start, max) => (from.push(start), isDown ? undefined : io.readFrom(file, start, max)) };
  assert.equal(await isEmpstackSession(path, watched), false);
  isDown = false;
  assert.deepEqual(await Promise.all(Array.from({ length: 5 }, () => isEmpstackSession(path, watched))), [true, true, true, true, true]);
  const { length } = readFileSync(path);
  assert.deepEqual(from, [0, 0], "a read that failed is not kept, and five at once share one");
  appendFileSync(path, `${JSON.stringify(boundary)}\n{"type":"user","isMeta"`);
  assert.equal(await isEmpstackSession(path, watched), false);
  appendFileSync(path, `:false}\n${JSON.stringify(entry())}\n`);
  assert.equal(await isEmpstackSession(path, watched), true);
  assert.deepEqual(from.slice(2), [length, length + JSON.stringify(boundary).length + 1]);
  writeTranscript(path, [prompt("hi")]);
  assert.equal(await isEmpstackSession(path, watched), false, "a shorter file is another one");
});
