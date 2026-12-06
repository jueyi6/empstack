import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { agentKey, callSignature } from "../../../plugin/hooks/lib/identity.mjs";

const cwd = resolve("/work/repo");

test("agentKey: a subagent's id, or main for the main thread", async () => {
  assert.equal(agentKey({ agent_id: "a123" }), "a123");
  assert.equal(agentKey({ session_id: "s" }), "main");
});

test("callSignature ignores description", async () => {
  assert.equal(
    await callSignature("Bash", { command: "ls /x", description: "attempt 1" }, cwd),
    await callSignature("Bash", { command: "ls /x", description: "attempt 2" }, cwd),
  );
});

test("callSignature ignores key order at every depth", async () => {
  assert.equal(
    await callSignature("T", { a: 1, b: { x: 1, y: [{ p: 1, q: 2 }] } }, cwd),
    await callSignature("T", { b: { y: [{ q: 2, p: 1 }], x: 1 }, a: 1 }, cwd),
  );
});

test("callSignature resolves relative paths against cwd", async () => {
  assert.equal(
    await callSignature("Read", { file_path: "src/a.js" }, cwd),
    await callSignature("Read", { file_path: resolve(cwd, "src/a.js") }, cwd),
  );
  assert.notEqual(await callSignature("Read", { file_path: "src/a.js" }, cwd), await callSignature("Read", { file_path: "src/a.js" }, resolve("/other")));
});

test("callSignature strips the MCP server prefix", async () => {
  assert.equal(await callSignature("mcp__one__query", { q: 1 }, cwd), await callSignature("mcp__two__query", { q: 1 }, cwd));
});

test("callSignature differs when the call differs", async () => {
  assert.notEqual(await callSignature("Bash", { command: "ls /x" }, cwd), await callSignature("Bash", { command: "ls /y" }, cwd));
  assert.notEqual(await callSignature("Bash", { command: "ls" }, cwd), await callSignature("Grep", { command: "ls" }, cwd));
});
