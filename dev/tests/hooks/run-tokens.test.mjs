import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lastRequestTokens, projectFolder, runTranscript, transcriptTokens } from "../../../plugin/hooks/lib/run-tokens.mjs";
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
