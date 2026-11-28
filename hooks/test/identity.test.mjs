import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { agentKey, callSignature } from "../lib/identity.mjs";

const cwd = resolve("/work/repo");

test("agentKey: a subagent's id, or main for the main thread", () => {
  assert.equal(agentKey({ agent_id: "a123" }), "a123");
  assert.equal(agentKey({ session_id: "s" }), "main");
});

test("callSignature ignores description", () => {
  assert.equal(
    callSignature("Bash", { command: "ls /x", description: "attempt 1" }, cwd),
    callSignature("Bash", { command: "ls /x", description: "attempt 2" }, cwd),
  );
});

test("callSignature ignores key order at every depth", () => {
  assert.equal(
    callSignature("T", { a: 1, b: { x: 1, y: [{ p: 1, q: 2 }] } }, cwd),
    callSignature("T", { b: { y: [{ q: 2, p: 1 }], x: 1 }, a: 1 }, cwd),
  );
});

test("callSignature resolves relative paths against cwd", () => {
  assert.equal(
    callSignature("Read", { file_path: "src/a.js" }, cwd),
    callSignature("Read", { file_path: resolve(cwd, "src/a.js") }, cwd),
  );
  assert.notEqual(callSignature("Read", { file_path: "src/a.js" }, cwd), callSignature("Read", { file_path: "src/a.js" }, resolve("/other")));
});

test("callSignature strips the MCP server prefix", () => {
  assert.equal(callSignature("mcp__one__query", { q: 1 }, cwd), callSignature("mcp__two__query", { q: 1 }, cwd));
});

test("callSignature differs when the call differs", () => {
  assert.notEqual(callSignature("Bash", { command: "ls /x" }, cwd), callSignature("Bash", { command: "ls /y" }, cwd));
  assert.notEqual(callSignature("Bash", { command: "ls" }, cwd), callSignature("Grep", { command: "ls" }, cwd));
});
