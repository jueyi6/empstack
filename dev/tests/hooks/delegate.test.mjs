import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boundary, call, events, runPreToolUse, writeTranscript } from "./run.mjs";

const entry = () => call("Skill", { skill: "empstack:empstack" });
const reference = () => call("Read", { file_path: "C:\\plugins\\empstack\\skills\\empstack\\references\\subagents.md" });
const prompt = (text) => ({ type: "user", message: { role: "user", content: text } });
const notification = { ...prompt("<task-notification>done</task-notification>"), origin: { kind: "task-notification" } };
const summary = { ...prompt("This session is being continued..."), isCompactSummary: true };

const agents = (n) => Array.from({ length: n }, () => call("Agent", { prompt: "x" }));

async function spawn(lines, { board, caller, extra = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-delegate-"));
  const env = {};
  if (board !== undefined) writeFileSync((env.EMPSTACK_SWITCHES_FILE = join(dir, "switches.md")), board);
  const transcript_path = writeTranscript(join(dir, "t.jsonl"), lines);
  if (caller) {
    const sub = join(dir, "t", "subagents");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, "agent-a1.meta.json"), JSON.stringify({ agentType: "general-purpose", spawnDepth: caller.depth }));
    writeTranscript(join(sub, "agent-a1.jsonl"), [prompt(caller.brief), { type: "attachment" }]);
  }
  const r = await runPreToolUse({ ...events.PreToolUse, tool_name: "Agent", tool_input: { prompt: "x", model: "sonnet" }, transcript_path, ...extra }, env);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : undefined;
}
const reason = async (lines, opts) => (await spawn(lines, opts))?.permissionDecisionReason;

const ON = { board: "subagent approval: on\n" };
const session = [prompt("fix it"), entry(), reference()];
const fromSubagent = (caller, board) => reason(session, { board, caller, extra: { agent_id: "a1" } });
const OWNER = "Read /x/worker.md before anything else.\n\nGoal: land PR 2.\nSwitch: autopilot owner\n";

test("approval on: the first spawn waits for the reference, then for the person's yes", async () => {
  assert.match(await reason([prompt("fix it"), entry()], ON), /references[\\/]subagents\.md before this session's first subagent/);
  assert.match(await reason(session, ON), /show the delegation plan .* Spawn after the user's yes/);
  assert.equal(await spawn([...session, prompt("Yes, go ahead.")], ON), undefined);
  assert.equal(await spawn([...session, { ...prompt("Yes, go ahead."), origin: { kind: "human" } }], ON), undefined);
});

test("approval on: the denial names the file that says what the plan holds", async () => {
  const named = /plan that \*\*Approval\*\* in (.+?) asks for/.exec(await reason(session, ON))?.[1];
  assert.ok(named, await reason(session, ON));
  assert.match(readFileSync(named, "utf8"), /\*\*Approval\.\*\* Before a task's first spawn, state a delegation plan/);
});

test("approval on: a task notification or a compaction summary is not a yes", async () => {
  assert.match(await reason([entry(), reference(), notification], ON), /Spawn after the user's yes/);
  assert.match(await reason([entry(), reference(), boundary, summary, reference()], ON), /Spawn after the user's yes/);
});

test("after a compaction the reference is read again, and an earlier yes still holds", async () => {
  const approved = [entry(), reference(), prompt("yes")];
  assert.match(await reason([...approved, boundary, summary], ON), /before this session's first subagent/);
  assert.equal(await spawn([...approved, boundary, summary, reference()], ON), undefined);
});

test("a shell command that reads the reference counts as reading it", async () => {
  const cat = call("Bash", { command: 'cat "C:/plugins/empstack/skills/empstack/references/subagents.md" | head -120' });
  const getContent = call("PowerShell", { command: "Get-Content C:\\plugins\\empstack\\skills\\empstack\\references\\subagents.md" });
  const other = call("Bash", { command: "cat C:/plugins/empstack/skills/empstack/references/tickets.md" });
  assert.equal(await spawn([prompt("fix it"), entry(), cat]), undefined);
  assert.equal(await spawn([prompt("fix it"), entry(), getContent]), undefined);
  assert.match(await reason([prompt("fix it"), entry(), other]), /before this session's first subagent/);
});

test("approval off, the default: after the reference the lead spawns any number without a yes", async () => {
  assert.match(await reason([prompt("fix it"), entry()]), /before this session's first subagent/);
  assert.equal(await spawn(session), undefined);
  assert.equal(await spawn([...session, ...agents(20)]), undefined);
});

test("by default a subagent may start agents only as an autopilot owner", async () => {
  const worker = await fromSubagent({ depth: 1, brief: "Goal: fix it." });
  assert.match(worker, /Only an autopilot owner may start agents \("nested subagents: autopilot" in .*\), and your brief has no "Switch: autopilot owner" line\./);
  assert.match(worker, /Do the work yourself, or report what is left to your lead\.$/);
  assert.equal(await fromSubagent({ depth: 1, brief: OWNER }), undefined);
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
  assert.match(await reason([typed], ON), /before this session's first subagent/);
  assert.match(await reason([typed, reference()], ON), /Spawn after the user's yes/);
  assert.match(await reason([typed, reference()], { ...ON, caller: { depth: 1, brief: "Goal: fix it." }, extra: { agent_id: "a1" } }), /Only an autopilot owner/);
  assert.equal(await spawn([prompt("<command-name>/empstack:help</command-name>")]), undefined);
});

test("sessions outside empstack, and a subagent with no meta file, are left alone", async () => {
  assert.equal(await spawn([prompt("hi"), call("Read", { file_path: "/repo/README.md" })]), undefined);
  assert.equal(await spawn([prompt("hi")], { caller: { depth: 2, brief: "x" }, extra: { agent_id: "a1" } }), undefined);
  assert.equal(await spawn(session, { extra: { agent_id: "a1" } }), undefined);
});

test("a session the lead starts needs the worker kickoff as its brief's first line", async () => {
  const start = (lines, tool_input) => reason(lines, { extra: { tool_name: "mcp__ccd_session__start_session", tool_input } });
  const lead = [prompt("fix it"), entry()];
  const bare = { title: "Check paths", initiation: "own_initiative", prompt: "Goal: check every path." };
  assert.match(await start(lead, bare), /Nobody watches a session you start[\s\S]*worker\.md before anything else/);
  const briefed = { ...bare, prompt: "Read C:/x/skills/empstack/worker.md before anything else.\n\nGoal: check every path." };
  assert.equal(await start(lead, briefed), undefined);
  for (const path of ['"C:/My Docs/skills/empstack/worker.md"', "`C:/My Docs/skills/empstack/worker.md`", "'/home/u/my docs/worker.md'"])
    assert.equal(await start(lead, { ...bare, prompt: `Read ${path} before anything else.\n\nGoal: check every path.` }), undefined, path);
  assert.equal(await start(lead, { title: "Check paths", initiation: "offer" }), undefined);
  assert.equal(await start(lead, { proposal_id: "task-1" }), undefined);
  assert.equal(await start([prompt("fix it")], bare), undefined);
});
