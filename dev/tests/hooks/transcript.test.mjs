import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeIo } from "./node-io.mjs";
import { subagent } from "../../../plugin/hooks/lib/pretool.mjs";
import { json, linesAbove, parseJsonl, readLines } from "../../../plugin/hooks/lib/lines.mjs";
import { boundaryIndexes, planState, skillLine, skillsUsed } from "../../../plugin/hooks/lib/transcript.mjs";
import { boundary, call } from "./run.mjs";

const io = nodeIo();
const user = { type: "user", message: { content: "hi" } };
const plan = (input) => call("mcp__ccd_turn__update_plan", input);
const open = (lines) => planState(lines).map((t) => `${t.content}:${t.status}`);

test("readLines skips blank and broken lines, and a missing file is empty", async () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-tx-"));
  const file = join(dir, "t.jsonl");
  writeFileSync(file, `${JSON.stringify(user)}\n\n{broken\r\n${JSON.stringify(boundary)}\r\n`);
  assert.deepEqual(await readLines(file, io), [user, boundary]);
  assert.deepEqual(await readLines(join(dir, "missing.jsonl"), io), []);
});

test("subagent reads the depth from the meta file and the brief from the first line", async () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-tx-"));
  const sub = join(dir, "s", "subagents");
  mkdirSync(sub, { recursive: true });
  const transcript = join(dir, "s.jsonl");
  const brief = { type: "user", message: { content: [{ type: "text", text: "Goal: x." }, { type: "text", text: "Switch: autopilot owner" }] } };
  writeFileSync(join(sub, "agent-a1.meta.json"), JSON.stringify({ spawnDepth: 1 }));
  writeFileSync(join(sub, "agent-a1.jsonl"), `${JSON.stringify(brief)}\n${JSON.stringify(user)}\n`);
  assert.deepEqual(await subagent(transcript, "a1", nodeIo()), { depth: 1, brief: "Goal: x.\nSwitch: autopilot owner" });
  writeFileSync(join(sub, "agent-a2.meta.json"), JSON.stringify({ agentType: "Explore" }));
  assert.equal(await subagent(transcript, "a2", nodeIo()), undefined, "no depth");
  assert.equal(await subagent(transcript, "a3", nodeIo()), undefined, "no meta file");
});

test("boundaryIndexes finds every compaction boundary", () => {
  assert.deepEqual(boundaryIndexes([user, boundary, user, boundary, user]), [1, 3]);
  assert.deepEqual(boundaryIndexes([user]), []);
});

test("linesAbove walks parentUuid up from the call to the last compaction", () => {
  const read = call("Read", { file_path: "/a" });
  const id = read.message.content[0].id;
  const lines = [
    { uuid: "a", parentUuid: null, ...user },
    { uuid: "b", parentUuid: "a", ...boundary },
    { uuid: "c", parentUuid: "b", ...user },
    { uuid: "d", parentUuid: "c", ...user },
    { uuid: "e", parentUuid: "c", ...read },
    { uuid: "f", parentUuid: "e", ...user },
  ];
  assert.deepEqual([...linesAbove(lines, id)].map((l) => l.uuid), ["c"], "d sits on a branch the call does not descend from");
  assert.deepEqual([...linesAbove(lines, "toolu_missing")], []);
});

test("skillsUsed lists Skill calls and SKILL.md reads after the boundary", () => {
  const lines = [
    call("Skill", { skill: "empstack:empstack" }),
    boundary,
    call("Skill", { skill: "empstack:empstack" }),
    call("Read", { file_path: "C:\\p\\skills\\grill\\SKILL.md" }),
    call("Read", { file_path: "/p/src/index.js" }),
    call("Skill", { skill: "empstack:empstack" }),
  ];
  assert.deepEqual(skillsUsed(lines), ["empstack:empstack", "C:/p/skills/grill/SKILL.md"]);
  assert.deepEqual(skillsUsed([call("Skill", { skill: "a" }), boundary, call("Skill", { skill: "b" })], 1), ["b"]);
});

test("planState: the latest TodoWrite list's open items", () => {
  const todos = (...s) => call("TodoWrite", { todos: s.map((status, i) => ({ content: `t${i + 1}`, status, activeForm: "x" })) });
  assert.deepEqual(open([todos("completed", "in_progress", "pending")]), ["t2:in_progress", "t3:pending"]);
  assert.deepEqual(open([todos("pending"), todos("completed")]), []);
});

test("planState replays update_plan items, advance, done and start", () => {
  const items = plan({ items: ["a", "b", "c", "d"].map((content, i) => ({ content, status: i ? "pending" : "in_progress" })) });
  assert.deepEqual(open([items]), ["a:in_progress", "b:pending", "c:pending", "d:pending"]);
  assert.deepEqual(open([items, plan({ advance: true })]), ["b:in_progress", "c:pending", "d:pending"]);
  assert.deepEqual(open([items, plan({ done: [1, 2], start: 4 })]), ["c:pending", "d:in_progress"]);
});

test("planState: wrap_up closes every item", () => {
  const items = plan({ items: [{ content: "a", status: "in_progress" }] });
  assert.deepEqual(open([items, call("mcp__ccd_turn__wrap_up", { recap: "done" })]), []);
});

test("planState: an update after a wrap_up reopens the list as the app kept it", () => {
  const items = plan({ items: ["a", "b", "c"].map((content, i) => ({ content, status: i ? "pending" : "in_progress" })) });
  const wrap = call("mcp__ccd_turn__wrap_up", { recap: "paused" });
  assert.deepEqual(open([items, wrap, plan({ advance: true })]), ["b:in_progress", "c:pending"]);
});

test("a tail window drops the line it cuts, and readLines filters raw lines", async () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-tail-"));
  const file = join(dir, "t.jsonl");
  const first = JSON.stringify({ type: "user", message: { content: "x".repeat(200) } });
  writeFileSync(file, [first, JSON.stringify(user), JSON.stringify(boundary)].join("\n") + "\n");
  const tail = JSON.stringify(user).length + JSON.stringify(boundary).length + 10;
  assert.deepEqual(parseJsonl(await io.tail(file, tail)), [user, boundary]);
  assert.deepEqual(await readLines(file, io, (raw) => raw.includes("compact_boundary")), [boundary]);
});

const NOTE_BYTES = 1024 * 1024;
test("readFrom: the 1 MiB past the offset reads every new line, a byte more drops the cut one", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "empstack-from-")), "t.jsonl");
  const seen = "already read\n";
  const last = "last line\n";
  const lines = (bytes) => {
    const first = "x".repeat(bytes - last.length - 1);
    writeFileSync(file, `${seen}${first}\n${last}`);
    return first;
  };
  const size = seen.length + NOTE_BYTES;
  const first = lines(NOTE_BYTES);
  assert.deepEqual(await io.readFrom(file, seen.length, NOTE_BYTES), { lines: [first, "last line"], end: size });
  lines(NOTE_BYTES + 1);
  assert.deepEqual(await io.readFrom(file, seen.length, NOTE_BYTES), { lines: ["last line"], end: size + 1 });
  writeFileSync(file, `${seen}${first}\nhalf`);
  assert.deepEqual(await io.readFrom(file, seen.length, NOTE_BYTES), { lines: [first], end: seen.length + first.length + 1 });
});

const created = (useId, taskId) => ({
  type: "user",
  message: { content: [{ type: "tool_result", tool_use_id: useId, content: `Task #${taskId} created successfully` }] },
  toolUseResult: { task: { id: taskId } },
});
const task = (useId, name, input) => ({ type: "assistant", message: { content: [{ type: "tool_use", id: useId, name, input }] } });

test("planState tracks CLI tasks by the id each TaskCreate result assigned", () => {
  const lines = [
    task("u1", "TaskCreate", { subject: "alpha" }),
    created("u1", "1"),
    task("u2", "TaskCreate", { subject: "beta" }),
    created("u2", "2"),
    task("u3", "TaskUpdate", { taskId: "1", status: "in_progress" }),
  ];
  assert.deepEqual(open(lines), ["alpha:in_progress", "beta:pending"]);
  assert.deepEqual(open([...lines, task("u4", "TaskUpdate", { taskId: "1", status: "completed" }), task("u5", "TaskUpdate", { taskId: "2", status: "deleted" })]), []);
  assert.deepEqual(open([task("u9", "TaskCreate", { subject: "no result yet" })]), []);
});

test("planState counts a repeated tool_use line once", () => {
  const items = plan({ items: [{ content: "a", status: "in_progress" }, { content: "b", status: "pending" }, { content: "c", status: "pending" }] });
  const advance = { type: "assistant", message: { content: [{ type: "tool_use", id: "adv", name: "mcp__ccd_turn__update_plan", input: { advance: true } }] } };
  assert.deepEqual(open([items, advance, advance]), ["b:in_progress", "c:pending"]);
});

test("skillsUsed lists a SKILL.md or playbook the shell printed", () => {
  const lines = [
    call("Bash", { command: "cat /p/skills/grill/SKILL.md | head -60" }),
    call("PowerShell", { command: "Get-Content 'C:\\p\\skills\\empstack\\playbooks\\bug-fix.md'" }),
    call("Bash", { command: "grep -n x /p/skills/unslop/SKILL.md; cat /p/README.md" }),
  ];
  assert.deepEqual(skillsUsed(lines), ["/p/skills/grill/SKILL.md", "C:/p/skills/empstack/playbooks/bug-fix.md"]);
});

test("skillLine keeps every line skillsUsed reads", async () => {
  const lines = [
    user,
    plan({ items: [{ content: "a", status: "in_progress" }, { content: "b", status: "pending" }] }),
    call("TodoWrite", { todos: [{ content: "t", status: "pending", activeForm: "x" }] }),
    task("f1", "TaskCreate", { subject: "alpha" }),
    created("f1", "7"),
    task("f2", "TaskUpdate", { taskId: "7", status: "in_progress" }),
    call("Skill", { skill: "empstack:grill" }),
    boundary,
    call("Read", { file_path: "/p/skills/research/SKILL.md" }),
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "x", content: "big output" }] } },
  ];
  const file = join(mkdtempSync(join(tmpdir(), "empstack-match-")), "t.jsonl");
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const skills = await readLines(file, io, skillLine);
  assert.deepEqual(skillsUsed(skills, boundaryIndexes(skills)[0]), skillsUsed(lines, boundaryIndexes(lines)[0]));
  assert.ok(skillsUsed(lines).length);
});

test("json reads a file that starts with a byte order mark, as an editor on Windows may save it", () => {
  assert.deepEqual(json("\uFEFF{\"permissions\":{\"deny\":[\"mcp__a__x\"]}}"), { permissions: { deny: ["mcp__a__x"] } });
  assert.equal(json(undefined), undefined);
});
