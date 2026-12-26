import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findRunTranscript, startedBy, lastRequestTokens, projectFolder, runTranscript, transcriptTokens } from "../../../plugin/hooks/lib/run-tokens.mjs";
import { nodeIo } from "./node-io.mjs";

const ID = "0b5f3c2e-1234-4abc-8def-0123456789ab";
const assistant = (usage, extra = {}) => JSON.stringify({ type: "assistant", message: { model: "claude-haiku-4-5", usage }, ...extra });
const USAGE = { input_tokens: 3, cache_read_input_tokens: 10000, cache_creation_input_tokens: 2000, output_tokens: 400 };

test("a finished run counts its last request's input, cache reads and writes, and output", () => {
  const text = [
    JSON.stringify({ type: "user", message: { content: "hi" } }),
    assistant({ input_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 9000, output_tokens: 50 }),
    assistant(USAGE),
    assistant({ input_tokens: 0, output_tokens: 0 }, { message: { model: "<synthetic>", usage: { input_tokens: 0, output_tokens: 0 } } }),
    assistant({ input_tokens: 1, output_tokens: 1 }, { isSidechain: true }),
    JSON.stringify({ type: "result" }),
  ].join("\n");
  assert.equal(lastRequestTokens(text), 12403);
});

test("a partial file skips a line cut short and one cut at the tail's start", () => {
  const line = assistant(USAGE);
  assert.equal(lastRequestTokens(`${line.slice(20)}\n${line}\n${line.slice(0, 40)}`), 12403);
  assert.equal(lastRequestTokens(`${line.slice(20)}\n`), undefined);
  assert.equal(lastRequestTokens(JSON.stringify({ type: "user", message: { content: "usage" } })), undefined);
});

test("the transcript is found in the session folder's projects folder, else, when asked, in any other", async () => {
  const projects = mkdtempSync(join(tmpdir(), "empstack-run-tokens-")).replaceAll("\\", "/");
  const io = nodeIo();
  const cwd = "C:\\Users\\me\\my repo";
  assert.equal(projectFolder(cwd), "C--Users-me-my-repo");
  assert.equal(await runTranscript(io, projects, cwd, ID, true), undefined);
  assert.equal(await transcriptTokens(io, `${projects}/none/${ID}.jsonl`), undefined);

  mkdirSync(join(projects, "C--elsewhere"));
  writeFileSync(join(projects, "C--elsewhere", `${ID}.jsonl`), `${assistant(USAGE)}\n`);
  assert.equal(await runTranscript(io, projects, cwd, ID, false), undefined);
  const moved = await runTranscript(io, projects, cwd, ID, true);
  assert.equal(moved, `${projects}/C--elsewhere/${ID}.jsonl`);
  assert.equal(await transcriptTokens(io, moved), 12403);

  mkdirSync(join(projects, projectFolder(cwd)));
  writeFileSync(join(projects, projectFolder(cwd), `${ID}.jsonl`), "");
  const own = await runTranscript(io, projects, cwd, ID, false);
  assert.equal(own, `${projects}/${projectFolder(cwd)}/${ID}.jsonl`);
  assert.equal(await transcriptTokens(io, own), undefined);
});

const user = (content, at) => JSON.stringify({ type: "user", timestamp: new Date(at).toISOString(), message: { role: "user", content } });
const hook = JSON.stringify({ type: "attachment", attachment: { type: "hook_additional_context", content: ["x".repeat(4000)] } });

test("a run's transcript is the unclaimed one whose first user line starts with its prompt, written since the run began", async () => {
  const projects = mkdtempSync(join(tmpdir(), "empstack-run-find-")).replaceAll("\\", "/");
  const cwd = "C:\\work";
  const folder = join(projects, projectFolder(cwd));
  mkdirSync(folder);
  const put = (id, ...lines) => writeFileSync(join(folder, `${id}.jsonl`), `${lines.join("\n")}\n`);
  const [A, B, C, D] = ["a", "b", "c", "d"].map((c) => c.repeat(8) + "-1111-4111-8111-111111111111");
  const start = Date.now();
  const run = { prompt: "say ok", start };
  const io = nodeIo();
  const heads = new Map();
  const find = (over = {}, taken = new Set()) => findRunTranscript(io, projects, cwd, { ...run, ...over }, { taken, heads, scan: false });

  assert.equal(await find(), undefined);
  put(A, user("say ok", start - 60_000));
  put(B, user("say something else", start + 100));
  assert.equal(await find(), undefined, "an older session and another prompt are not the run's");
  put(C, hook, user("say ok\nand stdin text", start + 900));
  put(D, hook, user("say ok", start + 500));
  assert.equal(await find(), D, "the earliest of those since the start");
  assert.equal(await find({}, new Set([D])), C, "one another run holds is skipped");
  assert.equal(await find({ prompt: "no such" }), undefined);
  assert.equal(await find({ prompt: undefined }), undefined);
  assert.equal(heads.size, 4, "each file's first line is read once");

  const long = `Review this:\n${'+ "한 줄" \\ '.repeat(20_000)}`;
  const [E, F] = ["e", "f"].map((c) => c.repeat(8) + "-1111-4111-8111-111111111111");
  const queued = (at) => JSON.stringify({ type: "queue-operation", operation: "dequeue", timestamp: new Date(at).toISOString() });
  put(E, queued(start + 300), user(`Judge this:${long}`, start + 300));
  assert.equal(await find({ prompt: long.trim() }), undefined, "a long prompt of another run");
  put(F, queued(start + 400), hook, user(long, start + 400));
  assert.equal(await find({ prompt: long.trim() }), F, "a prompt longer than what is read of the transcript");

  // Cut anywhere, inside an escape too, it is read up to there.
  const paths = `${queued(start)}\n${user("C:\\users\\a \u0001한 ".repeat(40), start)}`;
  for (let end = paths.length - 40; end < paths.length - 3; end++) assert.equal(startedBy(paths.slice(0, end))?.at, start, String(end));
});

test("a run that changed folder is found in another projects folder only when asked", async () => {
  const projects = mkdtempSync(join(tmpdir(), "empstack-run-find-")).replaceAll("\\", "/");
  mkdirSync(join(projects, "C--elsewhere"));
  const start = Date.now();
  writeFileSync(join(projects, "C--elsewhere", `${ID}.jsonl`), `${user("go", start + 10)}\n`);
  const io = nodeIo();
  const ask = (scan) => findRunTranscript(io, projects, "C:\\work", { prompt: "go", start }, { taken: new Set(), heads: new Map(), scan });
  assert.equal(await ask(false), undefined);
  assert.equal(await ask(true), ID);
});
