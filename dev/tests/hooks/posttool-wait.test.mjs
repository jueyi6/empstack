// What a tool call waits for after it ends: the engine answers each file read or write in some 5 to 20 ms, so the answer takes
// as long as its longest chain of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { postToolUse } from "../../../plugin/hooks/lib/posttool.mjs";
import { events, testIo, writeTranscript } from "./run.mjs";

const SLOW = ["read", "exists", "list", "head", "tail", "readFrom", "write", "replace", "remove", "claim", "create", "mtime"];

// io whose every file call takes one round; a round ends once nothing else can run. `later` work runs only when `settle` is called.
function rounds(io) {
  let due = [];
  const left = [];
  const slow = Object.fromEntries(SLOW.map((name) => [name, (...args) => new Promise((done) => due.push(() => done(io[name](...args))))]));
  const drain = () => new Promise((done) => setImmediate(done));
  return {
    io: { ...io, ...slow, later: async (work) => void left.push(work) },
    async count(work) {
      let isDone = false;
      const result = work.finally(() => (isDone = true));
      let n = 0;
      for (await drain(); !isDone; await drain()) {
        const now = due;
        assert.ok(now.length, "the answer waits for something other than a file");
        due = [];
        now.forEach((go) => go());
        n++;
      }
      return { n, result: await result };
    },
    async settle() {
      for (const work of left.splice(0)) await this.count(work());
    },
  };
}

const said = (text, tool) => ({ type: "assistant", message: { id: `m-${tool}`, content: [{ type: "text", text }, { type: "tool_use", id: tool, name: "Bash", input: { command: "echo a" } }] } });

function lab() {
  const dir = mkdtempSync(join(tmpdir(), "empstack-wait-"));
  const cwd = join(dir, "repo");
  mkdirSync(join(cwd, ".git"), { recursive: true });
  const language = join(dir, "language.json");
  writeFileSync(language, '{"language":"Korean"}');
  const transcript_path = join(dir, "t.jsonl");
  const lines = [];
  const real = testIo({ ...process.env, EMPSTACK_STATE_DIR: join(dir, "state"), EMPSTACK_LANGUAGE_FILE: language, EMPSTACK_SWITCHES_FILE: join(dir, "switches.md"), TE_DISABLE: "1" });
  const slow = rounds(real);
  let id = 0;
  const call = (text = "코드를 확인하고 있습니다.", command = "echo a") => {
    const tool_use_id = `toolu_${++id}`;
    const line = said(text, tool_use_id);
    line.message.content[1].input.command = command;
    lines.push(line);
    writeTranscript(transcript_path, lines);
    return slow.count(postToolUse({ ...events.PostToolUse, cwd, transcript_path, tool_use_id, tool_name: "Bash", tool_input: { command }, tool_response: { stdout: "a", stderr: "" } }, slow.io));
  };
  return { cwd, dir, slow, call };
}

test("with a reply language set, a tool call waits for one round of file calls", async () => {
  const { call, slow } = lab();
  await call(undefined, "make a");
  await slow.settle();
  assert.equal((await call(undefined, "make b")).n, 1);
});

test("the third read in a row, whose answer carries the note, waits for three rounds", async () => {
  const { call, slow } = lab();
  for (let i = 0; i < 2; i++) {
    await call();
    await slow.settle();
  }
  const third = await call();
  assert.match(third.result.context, /Your last 3 messages each made only read-only calls/);
  assert.equal(third.n, 3);
});

test("what a tool call leaves for after its answer still lands", async () => {
  const { call, cwd, dir, slow } = lab();
  mkdirSync(join(cwd, ".empstack"));
  await call();
  const notes = join(dir, "state", "sessions", events.PostToolUse.session_id, "language-notes.json");
  assert.equal(existsSync(notes), false);
  await slow.settle();
  assert.equal(readFileSync(join(cwd, ".empstack", ".gitignore"), "utf8"), "*\n");
  assert.ok(JSON.parse(readFileSync(notes, "utf8")).offset > 0);
});

test("a call that ends before the last one's notes are saved goes on from them", async () => {
  const { call } = lab();
  const english = "I am reading the hook now to see where the time goes, and then I will change it and run the tests again to be sure. ".repeat(3);
  assert.match((await call(english)).result.context, /Your last notes to the user were/);
  assert.equal((await call("Next one.")).result.context, undefined);
});
