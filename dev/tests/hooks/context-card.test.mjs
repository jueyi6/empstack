import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_OPEN, EVERY_KEY, announce, fillOf, hiddenTools, levelOf, linesOf, readingOf, sizeText, startOf, systemNames } from "../../../plugin/hooks/lib/context-card.mjs";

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
const lights = (loaded, listed, waiting) => ({ loaded, listed, waiting });

test("a reading parts the breakdown as the traffic light does: categories outside the lights, heaviest first, and rows by group and light", () => {
  const { cuts, rows } = readingOf(BREAKDOWN);
  assert.deepEqual(cuts, [
    { key: "messages", name: "messages", tokens: 5469, kind: "used" },
    { key: "system_prompt", name: "system_prompt", tokens: 3730, kind: "used" },
    { key: "mcp_instructions", name: "mcp_instructions", tokens: 1378, kind: "used" },
  ]);
  assert.deepEqual(rows, [
    { group: "skills", label: "procedural-visuals", tokens: lights(0, 350, 0) },
    { group: "plugins", label: "pixelfx", tokens: lights(0, 269, 0), kids: [{ label: "pixelfx", tokens: 269, isLoaded: true }] },
    { group: "plugins", label: "empstack", tokens: lights(0, 100, 0), kids: [{ label: "recall", tokens: 60, isLoaded: true }, { label: "help", tokens: 40, isLoaded: true }] },
    { group: "mcp", label: "docs", tokens: lights(0, 0, 404), kids: [{ label: "create", tokens: 246, isLoaded: false }, { label: "batch", tokens: 158, isLoaded: false }] },
    { group: "mcp", label: "empstack", tokens: lights(367, 0, 0), kids: [{ label: "adaptive-autocompact", tokens: 367, isLoaded: true }] },
    { group: "agents", label: "empstack:lean", tokens: lights(0, 39, 0) },
    { group: "agents", label: "empstack:comment-sicko", tokens: lights(0, 60, 0) },
    { group: "memory", label: "CLAUDE.md", tokens: lights(248, 0, 0) },
    { group: "memory", label: "pixelfx.md", tokens: lights(1177, 0, 0) },
    // The engine gives built-in tools only as totals: one row each, named by a label key.
    { group: "system", label: "systemTools", labelKey: "systemTools", tokens: lights(8380, 0, 0) },
    { group: "system", label: "systemToolsDeferred", labelKey: "systemToolsDeferred", tokens: lights(0, 0, 50077) },
  ]);
  assert.deepEqual(readingOf(undefined), { cuts: [], rows: [] });
});

test("built-in tool names come from the breakdown when it lists them, else from the tool list split by the transcript's deferred announcements", () => {
  const listed = readingOf({ ...BREAKDOWN, systemTools: [{ name: "Bash", tokens: 900 }], deferredBuiltinTools: [{ name: "WebFetch", tokens: 300, isLoaded: false }, { name: "Cron", tokens: 200, isLoaded: true }] });
  assert.deepEqual(listed.rows.filter((r) => r.group === "system").map((r) => r.kids), [
    [{ label: "Bash", tokens: 900, isLoaded: true }, { label: "Cron", tokens: 200, isLoaded: true }],
    [{ label: "WebFetch", tokens: 300, isLoaded: false }],
  ]);
  const state = { carry: "", names: new Set(), hidden: new Set() };
  const delta = (a) => JSON.stringify({ type: "attachment", attachment: { type: "deferred_tools_delta", ...a } });
  const text = [delta({ addedNames: ["WebFetch", "Cron", "Monitor"] }), '{"type":"user","message":"deferred_tools_delta in prose"}', delta({ removedNames: ["Monitor"], wireHiddenNames: ["Secret"] })].join("\n");
  // A line cut at a chunk's edge is read whole once the next chunk comes.
  announce(state, text.slice(0, 40));
  announce(state, `${text.slice(40)}\n`);
  assert.deepEqual([[...state.names], [...state.hidden], state.carry], [["WebFetch", "Cron"], ["Secret"], ""]);
  const tools = [{ name: "Read", mcp: false }, { name: "WebFetch", mcp: false }, { name: "Secret", mcp: false }, { name: "mcp__docs__create", mcp: true }, { name: "Cron", mcp: false }];
  const names = systemNames(tools, state);
  assert.deepEqual(names, { loaded: ["Read"], waiting: ["Cron", "WebFetch"] });
  assert.deepEqual(readingOf(BREAKDOWN, names).rows.filter((r) => r.group === "system").map((r) => r.kids), [
    [{ label: "Read", tokens: 0, isLoaded: true, bare: true }],
    [{ label: "Cron", tokens: 0, isLoaded: false, bare: true }, { label: "WebFetch", tokens: 0, isLoaded: false, bare: true }],
  ]);
});

const show = (line) => {
  switch (line.kind) {
    case "cut":
      return `cut ${line.key} ${line.was !== undefined ? `${line.was} -> ` : ""}${line.tokens}${line.isDeferred ? " struck" : ""}${line.tail ? ` ${line.tail}` : ""}`;
    case "light":
      return `${line.isOpen ? "v" : ">"} ${line.light} ${line.count} ${line.tokens}`;
    case "group":
      return `  ${line.isOpen ? "v" : ">"} ${line.group} ${line.count} ${line.tokens}`;
    case "item":
      return `    ${line.label} ${line.was !== undefined ? `${line.was} -> ` : ""}${line.tokens}`;
    case "kid":
      return `      ${line.label}${line.bare ? "" : ` ${line.tokens}`}${line.isLoaded ? "" : " struck"}`;
    case "more":
      return `${line.under === "kids" ? "      " : "    "}… +${line.count}`;
    case "hidden":
      return `${line.isOpen ? "v" : ">"} hidden ${line.count}`;
    case "hiddenItem":
      return `    ${line.name} ${line.count}`;
  }
};

test("by default the loaded light and its groups are open; lights and groups carry counts and totals, and every light shows", () => {
  const reading = readingOf(BREAKDOWN);
  const lines = linesOf({ reading, opened: new Set(DEFAULT_OPEN), detail: false, point: 100_000 });
  assert.deepEqual(lines.map(show), [
    "cut messages 5469 5.5%",
    "cut system_prompt 3730 3.7%",
    "cut mcp_instructions 1378 1.4%",
    "v loaded 4 10172",
    "  v mcp 1 367",
    "    empstack 367",
    "  v system 1 8380",
    "    systemTools 8380",
    "  v memory 2 1425",
    "    CLAUDE.md 248",
    "    pixelfx.md 1177",
    "> listed 5 818",
    "> waiting 2 50481",
  ]);
});

test("everything open with detail shows each item's kids, deferred ones struck, and the hidden tools after the lights", () => {
  const names = { loaded: ["Read"], waiting: ["WebFetch"] };
  const reading = readingOf({ ...BREAKDOWN, categories: [...BREAKDOWN.categories, cat("extra_deferred", 70, "deferred")] }, names);
  const hidden = hiddenTools(["mcp__probe__ping", "WebFetch"]);
  const lines = linesOf({ reading, hidden, opened: new Set(EVERY_KEY), detail: true, point: 100_000 }).map(show);
  assert.deepEqual(lines.slice(3, 4), ["cut extra_deferred 70 struck"]);
  assert.deepEqual(lines.slice(lines.indexOf("v listed 5 818")), [
    "v listed 5 818",
    "  v skills 1 350",
    "    procedural-visuals 350",
    "  v plugins 2 369",
    "    pixelfx 269",
    "      pixelfx 269",
    "    empstack 100",
    "      recall 60",
    "      help 40",
    "  v agents 2 99",
    "    empstack:lean 39",
    "    empstack:comment-sicko 60",
    "v waiting 2 50481",
    "  v mcp 1 404",
    "    docs 404",
    "      create 246 struck",
    "      batch 158 struck",
    "  v system 1 50077",
    "    systemToolsDeferred 50077",
    "      WebFetch struck",
    "v hidden 2",
    "    probe 1",
    "    WebFetch 1",
  ]);
});

test("a number that moved since the first reading shows where it started, and only when it reads differently", () => {
  const first = readingOf(BREAKDOWN);
  const start = startOf(first);
  const grown = readingOf({
    ...BREAKDOWN,
    categories: BREAKDOWN.categories.map((c) => (c.id === "messages" ? { ...c, tokens: 9000 } : c.id === "system_prompt" ? { ...c, tokens: 3740 } : c)),
    mcpTools: BREAKDOWN.mcpTools.map((t) => (t.name === "mcp__docs__create" ? { ...t, isLoaded: true } : t)),
  });
  const lines = linesOf({ reading: grown, start, opened: new Set(EVERY_KEY), detail: false, point: 100_000 }).map(show);
  // 3730 and 3740 both read 3.7k: no arrow. A server in two lights is compared light by light.
  assert.deepEqual(lines.slice(0, 2), ["cut messages 5469 -> 9000 9.0%", "cut system_prompt 3740 3.7%"]);
  assert.deepEqual(lines.filter((l) => l.includes("docs")), ["    docs 246", "    docs 404 -> 158"]);
  assert.equal(startOf({ cuts: [], rows: [] }), undefined);
});

test("item rows stop at 150 across the breakdown and kids at 50, each cut saying how many it left out", () => {
  const many = (n, prefix) => Array.from({ length: n }, (_, i) => ({ name: `${prefix}${i}`, source: "userSettings", tokens: 1 }));
  const tools = Array.from({ length: 60 }, (_, i) => ({ name: `mcp__big__t${i}`, serverName: "big", tokens: 1, isLoaded: true }));
  const reading = readingOf({ categories: [], skills: { skillFrontmatter: many(160, "s") }, mcpTools: tools, agents: [], memoryFiles: [] });
  const lines = linesOf({ reading, hidden: hiddenTools(["WebFetch"]), opened: new Set(EVERY_KEY), detail: true, point: 100_000 });
  assert.equal(lines.filter((l) => l.kind === "item").length, 150);
  assert.equal(lines.filter((l) => l.kind === "kid").length, 50);
  // The hidden list draws from the same budget.
  assert.deepEqual(lines.filter((l) => l.kind === "more" || l.kind.startsWith("hidden")).map(show), ["      … +10", "    … +11", "v hidden 1", "    … +1"]);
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
  assert.deepEqual([55_300, 0, undefined, 400_000].map((tokens) => fillOf(tokens, 287_000)), ["19%", "0%", "0%", "100%"]);
  // Green until half, when a checkpoint is due; yellow until the size line nears the point; red past it.
  assert.deepEqual([100_000, 150_000, 220_000, undefined].map((tokens) => levelOf(tokens, 287_000)), ["low", "half", "near", "low"]);
});

test("files that share a name show their folder, and a colon in a skill of the person's own is no plugin", () => {
  const { rows } = readingOf({
    categories: [cat("memory_files", 500), cat("skills", 30)],
    memoryFiles: [
      { path: "C:\\Users\\a\\.claude\\CLAUDE.md", type: "User", tokens: 400 },
      { path: "/repo/CLAUDE.md", type: "Project", tokens: 100 },
      { path: "/repo/.claude/rules/style.md", type: "Project", tokens: 0 },
    ],
    skills: { totalSkills: 1, includedSkills: 1, tokens: 30, skillFrontmatter: [{ name: "frontend:build", source: "projectSettings", tokens: 30 }] },
  });
  assert.deepEqual(rows.map((r) => `${r.group} ${r.label}`), ["skills frontend:build", "memory .claude/CLAUDE.md", "memory repo/CLAUDE.md", "memory style.md"]);
});

test("a breakdown from an engine that sends no row ids is read by the rows' names", () => {
  const named = (name, tokens, kind = "used") => ({ name, tokens, color: "", isDeferred: kind === "deferred", kind });
  const reading = readingOf({ categories: [named("Messages", 10), named("System tools", 20), named("MCP tools (deferred)", 30, "deferred"), named("Skills", 40), named("Something new", 5)] });
  assert.deepEqual(reading.cuts, [
    { key: "messages", name: "Messages", tokens: 10, kind: "used" },
    { key: "Something new", name: "Something new", tokens: 5, kind: "used" },
  ]);
  assert.deepEqual(reading.rows, [{ group: "system", label: "systemTools", labelKey: "systemTools", tokens: lights(20, 0, 0) }]);
});

test("a whole server denied stays whole whatever order its tools' rules come in, and mcp__srv__* is that too", () => {
  for (const deny of [["mcp__srv", "mcp__srv__a"], ["mcp__srv__a", "mcp__srv"], ["mcp__srv__*", "mcp__srv__a"]])
    assert.deepEqual(hiddenTools(deny).items, [{ name: "srv", count: 0 }], JSON.stringify(deny));
  assert.deepEqual(hiddenTools(["mcp__", "mcp__srv__"]).items, [{ name: "srv", count: 0 }]);
});

test("a size just under the next unit rounds into it", () => {
  assert.deepEqual([999.6, 99_960, 999_999].map(sizeText), ["1k", "100k", "1M"]);
});
