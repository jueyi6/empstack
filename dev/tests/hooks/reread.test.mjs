import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NOTE, postToolUse } from "../../../plugin/hooks/lib/posttool.mjs";
import { boundary, call, events, runGuard, runGuardAsync, testIo, writeTranscript } from "./run.mjs";

const FILE = "/home/u/lab/src/big.js";
const RANGED = { file_path: FILE, offset: 1, limit: 100 };
const textOf = (lines) => Array.from({ length: lines }, (_, i) => `const line${i} = "${"x".repeat(40)}";`).join("\n");
const BIG = textOf(100);

const whole = (content = BIG) => {
  const n = content.split("\n").length;
  return { filePath: FILE, content, numLines: n, startLine: 1, totalLines: n };
};

// A conversation as Claude Code records it: each line points at the one before
// it through parentUuid, and a PostToolUse hook runs after the call's tool_use
// line is written and before its result is.
function conversation({ agent } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-reread-"));
  const env = { EMPSTACK_STATE_DIR: join(dir, "state") };
  const transcript_path = join(dir, "t.jsonl");
  const own = agent ? join(dir, "t", "subagents", `agent-${agent}.jsonl`) : transcript_path;
  if (agent) mkdirSync(join(dir, "t", "subagents"), { recursive: true });
  const lines = [];
  const payload = (id, input, file) => ({
    ...events.PostToolUse,
    transcript_path,
    ...(agent && { agent_id: agent, agent_type: "general-purpose" }),
    tool_name: "Read",
    tool_input: input,
    tool_response: { type: "text", file },
    tool_use_id: id,
  });
  const c = {
    env,
    append(line, parent = lines.at(-1)?.uuid ?? null) {
      const uuid = `u${lines.length}`;
      lines.push({ uuid, parentUuid: parent, ...line });
      writeTranscript(own, lines);
      return uuid;
    },
    use(input = { file_path: FILE }, parent) {
      const line = call("Read", input);
      c.append(line, parent);
      return line.message.content[0].id;
    },
    result(id, text) {
      c.append({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] } });
    },
    hook: (id, input, file) => runGuard(payload(id, input, file), env).stdout,
    // How many bytes of the transcript a Read's answer took, and whether it was the note.
    async took(id) {
      const io = testIo({ ...process.env, ...env, TE_DISABLE: "1" });
      const asked = [];
      const tail = (path, bytes) => (path === own && asked.push(bytes), io.tail(path, bytes));
      const out = await postToolUse(payload(id, { file_path: FILE }, whole()), { ...io, tail });
      return { most: Math.max(...asked), isNote: JSON.stringify(out ?? {}).includes(NOTE.slice(0, 40)) };
    },
    hookAsync: (id, input, file) => runGuardAsync(payload(id, input, file), env),
    read({ input = { file_path: FILE }, content = BIG, file = whole(content), parent } = {}) {
      const id = c.use(input, parent);
      const out = c.hook(id, input, file);
      const seen = out ? JSON.parse(out).hookSpecificOutput.updatedToolOutput.file.content : file.content;
      c.result(id, seen);
      return seen;
    },
  };
  return c;
}

test("a repeat Read of the same text is answered with the note, and the rest of the result is kept", () => {
  const c = conversation();
  assert.equal(c.read(), BIG);
  const id = c.use();
  const out = JSON.parse(c.hook(id, { file_path: FILE }, whole()));
  assert.deepEqual(out, {
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      updatedToolOutput: { type: "text", file: { ...whole(), content: NOTE, numLines: 1 } },
    },
  });
  c.result(id, NOTE);
  assert.equal(c.read(), NOTE, "a third Read points to the same first one");
});

test("changed text, another range or another file is sent in full", () => {
  const c = conversation();
  c.read();
  const edited = BIG.replace("line5 ", "lineZ ");
  assert.equal(c.read({ content: edited }), edited);
  assert.equal(c.read({ content: edited }), NOTE);
  assert.equal(c.read({ input: RANGED, content: edited }), edited);
  assert.equal(c.read({ input: { file_path: "/home/u/lab/src/other.js" }, content: edited }), edited);
});

test("after a compaction the next Read is sent in full, and later Reads point to it", () => {
  // Claude Code writes the boundary with no parentUuid. One chained to the line before stops the walk too.
  for (const chained of [false, true]) {
    const c = conversation();
    c.read();
    c.append(chained ? boundary : { ...boundary, parentUuid: null });
    c.append({ type: "user", isCompactSummary: true, message: { content: "summary" } });
    assert.equal(c.read(), BIG, `chained: ${chained}`);
    assert.equal(c.read(), NOTE, `chained: ${chained}`);
  }
});

test("a result on a branch the conversation left, as after a rewind, is not pointed to", () => {
  const c = conversation();
  const fork = c.append({ type: "user", message: { content: "read the file" } });
  c.read();
  assert.equal(c.read({ parent: fork }), BIG);
});

test("an earlier result that reached the model shorter than the text is not pointed to", () => {
  const c = conversation();
  const id = c.use();
  c.hook(id, { file_path: FILE }, whole());
  c.result(id, "[another hook] redacted");
  assert.equal(c.read(), BIG);
});

test("a Read cut off before the end of its range is never pointed to", () => {
  const c = conversation();
  const cut = { ...whole(), totalLines: 3000 };
  assert.equal(c.read({ file: cut }), BIG);
  assert.equal(c.read({ file: cut }), BIG);
  assert.equal(c.read({ input: RANGED, file: cut }), BIG, "a range that came back whole counts");
  assert.equal(c.read({ input: RANGED, file: cut }), NOTE);
});

test("the lead and each subagent count apart", () => {
  const lead = conversation();
  lead.read();
  const sub = conversation({ agent: "a0000000000000001" });
  sub.env.EMPSTACK_STATE_DIR = lead.env.EMPSTACK_STATE_DIR;
  assert.equal(sub.read(), BIG, "the lead's Read is not in the subagent's context");
  assert.equal(sub.read(), NOTE, "the subagent's own transcript holds its first Read");
  assert.equal(lead.read(), NOTE);
});

test("parallel Reads of one file in one reply both get the text, even with their hooks run at once", async () => {
  const c = conversation();
  const ids = [c.use(), c.use()];
  const runs = await Promise.all(ids.map((id) => c.hookAsync(id, { file_path: FILE }, whole())));
  assert.deepEqual(runs.map((r) => [r.code, r.stdout]), [[0, ""], [0, ""]]);
  for (const id of ids) c.result(id, BIG);
  assert.equal(c.read(), NOTE);
});

test("small files and results that are not text are left alone", () => {
  const c = conversation();
  const small = textOf(10);
  c.read({ content: small });
  assert.equal(c.read({ content: small }), small);
  const image = { ...events.PostToolUse, tool_name: "Read", tool_input: { file_path: "/a.png" }, tool_response: { type: "image", file: { base64: BIG } }, tool_use_id: "toolu_img" };
  assert.equal(runGuard(image, c.env).stdout, "");
});

test("a repeat Read looks at the last megabyte of the conversation first, and further back only where the earlier result is not in it", async () => {
  const MB = 1024 * 1024;
  const near = conversation();
  near.append({ type: "user", message: { content: "x".repeat(2 * MB) } });
  near.read();
  assert.deepEqual(await near.took(near.use()), { most: MB, isNote: true });
  const far = conversation();
  far.read();
  far.append({ type: "user", message: { content: "x".repeat(2 * MB) } });
  const { most, isNote } = await far.took(far.use());
  assert.deepEqual([most > 2 * MB, isNote], [true, true]);
});
