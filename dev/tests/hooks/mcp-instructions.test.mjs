import { test } from "node:test";
import assert from "node:assert/strict";
import { handBack, heldInstructions, holdBack } from "../../../plugin/hooks/lib/mcp-instructions.mjs";

const HEAD = "# MCP Server Instructions\n\nThe following MCP servers have provided instructions for how to use their tools and resources:";
const delta = (...blocks) => [HEAD, ...blocks].join("\n\n");

// Every call waits a turn, so two hooks at once interleave as they do in the module.
// foldCase: paths as Windows compares them.
const world = ({ deny = [], tools = [], foldCase = false } = {}) => {
  const files = foldCase ? new (class extends Map { get(k) { return super.get(k.toLowerCase()); } set(k, v) { return super.set(k.toLowerCase(), v); } has(k) { return super.has(k.toLowerCase()); } })() : new Map();
  const tick = () => new Promise((done) => setImmediate(done));
  return {
    tools,
    files,
    deniedTools: async () => deny,
    toolNames: async () => tools,
    stateRoot: async () => "/state",
    read: async (path) => (await tick(), files.get(path)),
    write: async (path, text) => (await tick(), void files.set(path, text)),
    exists: async (path) => [...files.keys()].some((f) => f === path || f.startsWith(`${path}/`)),
    list: async (dir) => [...files.keys()].filter((f) => f.startsWith(`${dir}/`) && !f.slice(dir.length + 1).includes("/")).map((f) => ({ name: f.slice(dir.length + 1) })),
    claim: async (path) => (files.has(path) ? false : (files.set(path, ""), true)),
  };
};
const main = { session_id: "s1" };

test("a server whose every tool a deny rule hides keeps one line, and the rest of the delta stays as it was", async () => {
  const io = world({ deny: ["mcp__claude_ai_Docs__read", "mcp__claude_ai_Docs__create", "Workflow"], tools: ["Bash", "mcp__probe__ping"] });
  const text = delta("## claude.ai Docs\nMake a doc only when asked.", "## probe\nCall ping first.");
  const held = await holdBack(text, main, io);
  assert.equal(held, delta("## claude.ai Docs\n(Held while its tools are pruned; it comes back with them.)", "## probe\nCall ping first."));
});

test("a heading inside a held server's instructions is kept, since it may start another server's", async () => {
  const io = world({ deny: ["mcp__github__list_issues"] });
  const text = delta("## github\nUse list tools first.\n\n## Issues\nCheck issue types.", "## probe\nCall ping first.");
  const held = await holdBack(text, main, io);
  assert.equal(held, delta("## github\n(Held while its tools are pruned; it comes back with them.)", "## Issues\nCheck issue types.", "## probe\nCall ping first."));
});

test("nothing is held for a server with a tool still listed, deferred ones included, or with no deny rule, or when the deny rules cannot be read", async () => {
  const text = delta("## probe\nCall ping first.", "## files\nRead resources with ReadMcpResourceTool.");
  assert.equal(await holdBack(text, main, world({ deny: ["mcp__probe__ping"], tools: ["mcp__probe__echo"] })), text);
  assert.equal(await holdBack(text, main, world({ deny: ["mcp__other__x"] })), text);
  assert.equal(await holdBack(text, main, { ...world(), deniedTools: async () => undefined }), text);
});

test("a deny rule for the whole server holds it too", async () => {
  for (const rule of ["mcp__probe", "mcp__probe__*"]) {
    const held = await holdBack(delta("## probe\nCall ping first."), main, world({ deny: [rule] }));
    assert.match(held, /## probe\n\(Held while/);
  }
});

test("once the server's tools are back, its instructions are handed over once in each conversation that asks", async () => {
  const io = world({ deny: ["mcp__probe__ping"] });
  await holdBack(delta("## probe\nCall ping first.\nIt answers pong."), main, io);
  assert.equal(await handBack(main, io), undefined, "its tools are still pruned");
  io.tools.push("mcp__probe__ping");
  const back = await handBack(main, io);
  assert.equal(back, "[empstack] Instructions of the MCP server probe, held while its tools were pruned:\n\nCall ping first.\nIt answers pong.");
  assert.equal(await handBack(main, io), undefined);
  assert.equal(await handBack({ ...main, agent_id: "a1" }, io), back);
});

test("a delta sent again with its held line, as after a plugin reload, keeps the instructions held before", async () => {
  const io = world({ deny: ["mcp__probe__ping"] });
  const held = await holdBack(delta("## probe\nCall ping first."), main, io);
  assert.equal(await holdBack(held, main, io), held);
  io.tools.push("mcp__probe__ping");
  assert.equal(await handBack(main, io), "[empstack] Instructions of the MCP server probe, held while its tools were pruned:\n\nCall ping first.");
});

test("with nothing held, handing back reads no tool list", async () => {
  const io = { ...world(), toolNames: async () => assert.fail("no tool list needed") };
  assert.equal(await handBack(main, io), undefined);
});

test("two hooks at once hand the instructions to a conversation once, and neither loses the other's record", async () => {
  const io = world({ deny: ["mcp__probe__ping"] });
  await holdBack(delta("## probe\nCall ping first."), main, io);
  io.tools.push("mcp__probe__ping");
  const sub = { ...main, agent_id: "a1" };
  const [first, second, other] = await Promise.all([handBack(main, io), handBack(main, io), handBack(sub, io)]);
  assert.equal([first, second].filter(Boolean).length, 1);
  assert.ok(other);
  assert.equal(await handBack(main, io), undefined);
  assert.equal(await handBack(sub, io), undefined);
});

test("holding a second server keeps the first, even when reads fail meanwhile", async () => {
  const io = world({ deny: ["mcp__one__x", "mcp__two__x"] });
  await holdBack(delta("## one\nFirst."), main, io);
  await holdBack(delta("## two\nSecond."), main, { ...io, read: async () => "{not json" });
  io.tools.push("mcp__one__x", "mcp__two__x");
  const back = await handBack(main, io);
  assert.match(back, /MCP server one[^]*First\./);
  assert.match(back, /MCP server two[^]*Second\./);
});

test("a server held again after its tools came back is handed over again, since the conversation saw the stub again", async () => {
  const io = world({ deny: ["mcp__probe__ping"] });
  await holdBack(delta("## probe\nCall ping first."), main, io);
  io.tools.push("mcp__probe__ping");
  assert.ok(await handBack(main, io));
  io.tools.pop();
  await holdBack(delta("## probe\nCall ping first."), main, io);
  io.tools.push("mcp__probe__ping");
  assert.ok(await handBack(main, io));
});

test("names Claude Code spells with a double underscore, or with runs of underscores made one for claude.ai, are held too", async () => {
  for (const [server, rule] of [["Acme Inc. Tools", "mcp__Acme_Inc__Tools__x"], ["claude.ai Foo (Bar)", "mcp__claude_ai_Foo_Bar__x"]]) {
    const held = await holdBack(delta(`## ${server}\nUse it.`), main, world({ deny: [rule] }));
    assert.match(held, /\(Held while/, server);
  }
});

test("held instructions come back with a prompt, a ToolSearch or an MCP call, and not with another tool's call", async () => {
  const io = world({ deny: ["mcp__probe__ping"] });
  await holdBack(delta("## probe\nCall ping first."), main, io);
  io.tools.push("mcp__probe__ping");
  const at = (hook_event_name, tool_name, agent_id) => ({ ...main, hook_event_name, tool_name, agent_id });
  assert.equal(await heldInstructions(at("PostToolUse", "Bash", "a1"), io), undefined);
  assert.ok((await heldInstructions(at("PostToolUse", "ToolSearch", "a1"), io))?.context);
  assert.ok((await heldInstructions(at("PostToolUseFailure", "mcp__probe__ping", "a2"), io))?.context);
  assert.ok((await heldInstructions(at("UserPromptSubmit"), io))?.context);
});

test("a server whose record could not be saved keeps its text, and the others are held", async () => {
  const io = world({ deny: ["mcp__one__x", "mcp__two__x"] });
  const write = io.write;
  const held = await holdBack(delta("## one\nFirst.", "## two\nSecond."), main, { ...io, write: async (path, text) => (/two/.test(path) ? Promise.reject(new Error("EACCES")) : write(path, text)) });
  assert.equal(held, delta("## one\n(Held while its tools are pruned; it comes back with them.)", "## two\nSecond."));
});

test("a server sent whole again, its tools back, is not handed over a second time", async () => {
  const io = world({ deny: ["mcp__probe__ping"] });
  await holdBack(delta("## probe\nCall ping first."), main, io);
  io.tools.push("mcp__probe__ping");
  const text = delta("## probe\nCall ping first.");
  assert.equal(await holdBack(text, main, io), text);
  assert.equal(await handBack(main, io), undefined);
});

test("two servers whose names differ only in case are both kept where paths ignore case", async () => {
  const io = world({ deny: ["mcp__Docs__x", "mcp__docs__x"], foldCase: true });
  await holdBack(delta("## Docs\nUpper.", "## docs\nLower."), main, io);
  io.tools.push("mcp__Docs__x", "mcp__docs__x");
  const back = await handBack(main, io);
  assert.match(back, /Upper\./);
  assert.match(back, /Lower\./);
});
