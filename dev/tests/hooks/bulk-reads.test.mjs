import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runGuard, testIo } from "./run.mjs";
import { postToolUse } from "../../../plugin/hooks/lib/posttool.mjs";

const NOTE = /\[empstack\] Reads in this request have returned ~(\d+)k characters, which stay in context until compaction\. Hand the reads still ahead to an Explore or general-purpose agent that returns only its answer\./;

const text = (chars) => "x".repeat(chars);
const read = (chars) => ["Read", { file_path: "/repo/a.ts" }, { type: "text", file: { filePath: "/repo/a.ts", content: text(chars) } }];
const cat = (chars) => ["Bash", { command: "cat /repo/b.ts", description: "Show b" }, { stdout: text(chars), stderr: "" }];
const image = (chars) => ["Read", { file_path: "/repo/shot.png" }, { type: "image", file: { base64: text(chars), type: "image/png" } }];
const npmTest = (chars) => ["Bash", { command: "npm test", description: "Run tests" }, { stdout: text(chars), stderr: "" }];

function lab(switches) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-bulk-"));
  const vars = {
    EMPSTACK_STATE_DIR: join(dir, "state"),
    EMPSTACK_SWITCHES_FILE: join(dir, "switches.md"),
    EMPSTACK_LANGUAGE_FILE: join(dir, "language.json"),
    TOKENECONOMIZER_HOME: join(dir, "te"),
  };
  if (switches !== undefined) writeFileSync(vars.EMPSTACK_SWITCHES_FILE, switches);
  const transcript_path = join(dir, "t.jsonl");
  writeFileSync(transcript_path, "");
  const io = testIo(vars);
  let n = 0;
  let promptId = "p0";
  const prompt = (id) => (promptId = id);
  const base = (agent_id) => ({ session_id: "s-1", cwd: dir, transcript_path, prompt_id: promptId, ...(agent_id && { agent_id }) });
  const call = async ([tool_name, tool_input, tool_response], agent_id) => {
    const { context = "" } = await postToolUse({ ...base(agent_id), hook_event_name: "PostToolUse", tool_name, tool_input, tool_use_id: `toolu_${n++}`, tool_response }, io);
    return NOTE.exec(context)?.[0];
  };
  const run = async (calls, agent_id) => {
    const out = [];
    for (const c of calls) out.push((await call(c, agent_id)) !== undefined);
    return out;
  };
  const compact = (agent_id) => assert.equal(runGuard({ ...base(agent_id), hook_event_name: "PreCompact", trigger: "auto" }, vars).code, 0);
  return { call, run, prompt, compact };
}

test("the read that takes a request's read output past 100k characters gets the note, with the total", async () => {
  const { call } = lab();
  assert.equal(await call(read(40_000)), undefined);
  assert.equal(await call(cat(40_000)), undefined);
  const note = await call(read(30_000));
  assert.match(note, NOTE);
  assert.equal(NOTE.exec(note)[1], "110");
});

test("only read-only calls count: a test run's output does not", async () => {
  const { run } = lab();
  assert.deepEqual(await run([npmTest(90_000), read(20_000), npmTest(90_000)]), [false, false, false]);
});

test("an image read does not count: its base64 is not what it costs in tokens", async () => {
  const { run } = lab();
  assert.deepEqual(await run([image(300_000), read(60_000), image(300_000)]), [false, false, false]);
});

test("a new prompt starts the count over", async () => {
  const { run, prompt } = lab();
  prompt("p1");
  assert.deepEqual(await run([read(60_000)]), [false]);
  prompt("p2");
  assert.deepEqual(await run([read(60_000)]), [false], "60k in this request");
  assert.deepEqual(await run([read(60_000)]), [true]);
});

test("a subagent never gets it: reading is what it was started for", async () => {
  const { run } = lab();
  assert.deepEqual(await run([read(80_000), read(80_000), read(80_000)], "agent-1"), [false, false, false]);
});

test("once per context: later requests stay quiet until a compaction rearms it", async () => {
  const { run, prompt, compact } = lab();
  assert.deepEqual(await run([read(120_000)]), [true]);
  prompt("p1");
  assert.deepEqual(await run([read(120_000)]), [false]);
  compact();
  prompt("p2");
  assert.deepEqual(await run([read(120_000)]), [true]);
});

test("bulk reads: off, or mode: solo, where no agent may start unasked, turns it off; on, or no line, leaves it on", async () => {
  assert.deepEqual(await lab("bulk reads: off\n").run([read(120_000)]), [false]);
  assert.deepEqual(await lab("mode: solo\n").run([read(120_000)]), [false]);
  assert.deepEqual(await lab("bulk reads: on\n").run([read(120_000)]), [true]);
  assert.deepEqual(await lab("mode: focused\n").run([read(120_000)]), [true]);
});
