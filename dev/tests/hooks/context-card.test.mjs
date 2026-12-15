import { test } from "node:test";
import assert from "node:assert/strict";
import { barOf, contextGroups, hiddenTools, levelOf, sizeText } from "../../../plugin/hooks/lib/context-card.mjs";

// Trimmed from $.session.usage({ breakdown: "summary" }) on Claude Code 2.1.346.
const cat = (id, tokens, kind = "used") => ({ id, name: id, tokens, color: "", isDeferred: kind === "deferred", kind });
const BREAKDOWN = {
  categories: [
    cat("system_prompt", 3730),
    cat("system_tools", 8380),
    cat("mcp_tools", 367),
    cat("mcp_instructions", 1378),
    cat("mcp_tools_deferred", 22798, "deferred"),
    cat("system_tools_deferred", 50077, "deferred"),
    cat("custom_agents", 99),
    cat("memory_files", 1425),
    cat("skills", 3711),
    cat("messages", 5469),
    cat("autocompact_buffer", 33000, "buffer"),
    cat("free_space", 142441, "free"),
  ],
  skills: {
    totalSkills: 3,
    includedSkills: 3,
    tokens: 3711,
    skillFrontmatter: [
      { name: "procedural-visuals", source: "userSettings", tokens: 350 },
      { name: "pixelfx:pixelfx", source: "plugin", pluginName: "pixelfx", tokens: 269 },
      { name: "empstack:recall", source: "plugin", pluginName: "empstack", tokens: 60 },
      { name: "empstack:help", source: "plugin", pluginName: "empstack", tokens: 40 },
    ],
  },
  mcpTools: [
    { name: "mcp__docs__create", serverName: "docs", tokens: 246, isLoaded: false },
    { name: "mcp__docs__batch", serverName: "docs", tokens: 158, isLoaded: false },
    { name: "mcp__empstack__adaptive-autocompact", serverName: "empstack", tokens: 367, isLoaded: true },
  ],
  agents: [
    { agentType: "empstack:lean", source: "plugin", tokens: 39 },
    { agentType: "empstack:comment-sicko", source: "plugin", tokens: 60 },
  ],
  memoryFiles: [
    { path: "C:\\Users\\a\\.claude\\CLAUDE.md", type: "User", tokens: 248 },
    { path: "/home/a/.claude/rules/pixelfx.md", type: "User", tokens: 1177 },
  ],
};

test("the breakdown comes as groups in the traffic light's colors, each with its items heaviest first", () => {
  const groups = contextGroups(BREAKDOWN);
  const by = Object.fromEntries(groups.map(({ group, ...rest }) => [group, rest]));
  assert.deepEqual(groups.map((g) => g.group), ["messages", "systemPrompt", "tools", "mcp", "skills", "plugins", "agents", "memory"]);
  assert.deepEqual(by.messages, { tokens: { plain: 5469 }, items: [] });
  assert.deepEqual(by.systemPrompt, { tokens: { plain: 3730 }, items: [] });
  // A deferred row is outside the context until a tool is fetched; the engine keeps it out of the total.
  assert.deepEqual(by.tools, { tokens: { loaded: 8380, deferred: 50077 }, items: [] });
  assert.deepEqual(by.mcp, {
    tokens: { loaded: 367, deferred: 22798, plain: 1378 },
    items: [
      { name: "docs", tokens: { deferred: 404 }, count: 2 },
      { name: "empstack", tokens: { loaded: 367 }, count: 1 },
    ],
  });
  assert.deepEqual(by.skills, { tokens: { listed: 350 }, items: [{ name: "procedural-visuals", tokens: { listed: 350 } }] });
  assert.deepEqual(by.plugins, {
    tokens: { listed: 369 },
    items: [
      { name: "pixelfx", tokens: { listed: 269 }, count: 1 },
      { name: "empstack", tokens: { listed: 100 }, count: 2 },
    ],
  });
  assert.deepEqual(by.agents, {
    tokens: { listed: 99 },
    items: [
      { name: "empstack:comment-sicko", tokens: { listed: 60 } },
      { name: "empstack:lean", tokens: { listed: 39 } },
    ],
  });
  assert.deepEqual(by.memory, {
    tokens: { loaded: 1425 },
    items: [
      { name: "pixelfx.md", tokens: { loaded: 1177 } },
      { name: "CLAUDE.md", tokens: { loaded: 248 } },
    ],
  });
});

test("a group the session has nothing in is left out, and a breakdown with no lists still gives its categories", () => {
  const groups = contextGroups({ categories: [cat("messages", 10), cat("skills", 0), cat("system_tools", 0), cat("system_tools_deferred", 5, "deferred")], mcpTools: [], agents: [], memoryFiles: [] });
  assert.deepEqual(groups, [
    { group: "messages", tokens: { plain: 10 }, items: [] },
    { group: "tools", tokens: { deferred: 5 }, items: [] },
  ]);
  assert.deepEqual(contextGroups(undefined), []);
});

test("tools denied by name are hidden, by server; a rule with a pattern hides no whole tool", () => {
  assert.deepEqual(hiddenTools(["mcp__probe__ping", "mcp__probe__echo", "WebFetch", "Bash(rm:*)", "mcp__github", "mcp__probe__ping", 7]), {
    count: 4,
    items: [
      { name: "probe", count: 2 },
      { name: "github", count: 0 },
      { name: "WebFetch", count: 1 },
    ],
  });
  assert.deepEqual(hiddenTools(undefined), { count: 0, items: [] });
});

test("sizes read like the size line, and the bar fills toward the autocompact point", () => {
  assert.deepEqual([367, 5469, 55_300, 287_000, 1_000_000, 1_250_000].map(sizeText), ["367", "5.5k", "55.3k", "287k", "1M", "1.25M"]);
  assert.equal(barOf(55_300, 287_000), "▰▰▱▱▱▱▱▱▱▱");
  assert.equal(barOf(0, 287_000), "▱▱▱▱▱▱▱▱▱▱");
  assert.equal(barOf(400_000, 287_000), "▰▰▰▰▰▰▰▰▰▰");
  // Green until half, when a checkpoint is due; yellow until the size line nears the point; red past it.
  assert.deepEqual([100_000, 150_000, 220_000, undefined].map((tokens) => levelOf(tokens, 287_000)), ["low", "half", "near", "low"]);
});
