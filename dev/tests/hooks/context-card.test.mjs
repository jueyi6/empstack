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

test("files that share a name show their folder, and a colon in a skill of the person's own is no plugin", () => {
  const groups = contextGroups({
    categories: [cat("memory_files", 500), cat("skills", 30)],
    memoryFiles: [
      { path: "C:\\Users\\a\\.claude\\CLAUDE.md", type: "User", tokens: 400 },
      { path: "/repo/CLAUDE.md", type: "Project", tokens: 100 },
      { path: "/repo/.claude/rules/style.md", type: "Project", tokens: 0 },
    ],
    skills: { totalSkills: 1, includedSkills: 1, tokens: 30, skillFrontmatter: [{ name: "frontend:build", source: "projectSettings", tokens: 30 }] },
  });
  assert.deepEqual(groups.find((g) => g.group === "memory").items.map((item) => item.name), [".claude/CLAUDE.md", "repo/CLAUDE.md", "style.md"]);
  assert.deepEqual(groups.find((g) => g.group === "skills").items.map((item) => item.name), ["frontend:build"]);
  assert.equal(groups.find((g) => g.group === "plugins"), undefined);
});

test("a breakdown from an engine that sends no row ids is read by the rows' names, and an empty skill list keeps the category", () => {
  const named = (name, tokens, kind = "used") => ({ name, tokens, color: "", isDeferred: kind === "deferred", kind });
  const groups = contextGroups({
    categories: [named("Messages", 10), named("System tools", 20), named("MCP tools (deferred)", 30, "deferred"), named("Skills", 40)],
    skills: { totalSkills: 0, includedSkills: 0, tokens: 40, skillFrontmatter: [] },
  });
  assert.deepEqual(groups.map(({ group, tokens }) => [group, tokens]), [
    ["messages", { plain: 10 }],
    ["tools", { loaded: 20 }],
    ["mcp", { deferred: 30 }],
    ["skills", { listed: 40 }],
  ]);
});

test("a whole server denied stays whole whatever order its tools' rules come in, and mcp__srv__* is that too", () => {
  for (const deny of [["mcp__srv", "mcp__srv__a"], ["mcp__srv__a", "mcp__srv"], ["mcp__srv__*", "mcp__srv__a"]])
    assert.deepEqual(hiddenTools(deny).items, [{ name: "srv", count: 0 }], JSON.stringify(deny));
  assert.deepEqual(hiddenTools(["mcp__", "mcp__srv__"]).items, [{ name: "srv", count: 0 }]);
});

test("a size just under the next unit rounds into it", () => {
  assert.deepEqual([999.6, 99_960, 999_999].map(sizeText), ["1k", "100k", "1M"]);
});
