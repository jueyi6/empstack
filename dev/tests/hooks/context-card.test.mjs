import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_OPEN, EVERY_KEY, MAX_KIDS, MAX_ROWS, announce, fillOf, hiddenTools, levelOf, linesOf, overlaidBreakdown, readingOf, sizeText, startOf, systemNames } from "../../../plugin/hooks/lib/context-card.mjs";

// Trimmed from $.session.usage({ breakdown: "summary" }) on Claude Code 2.1.346.
const cat = (id, tokens, kind = "used") => ({ id, name: id, tokens, color: "", isDeferred: kind === "deferred", kind });
const BREAKDOWN = {
  categories: [
    cat("system_prompt", 3730),
    cat("system_tools", 8380),
    cat("mcp_tools", 367),
    cat("mcp_instructions", 1378),
    cat("mcp_tools_deferred", 404, "deferred"),
    cat("system_tools_deferred", 50077, "deferred"),
    cat("custom_agents", 99),
    cat("memory_files", 1425),
    cat("skills", 719),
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
    { agentType: "empstack:slim", source: "plugin", tokens: 39 },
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
    { group: "agents", label: "empstack:slim", tokens: lights(0, 39, 0) },
    { group: "agents", label: "empstack:comment-sicko", tokens: lights(0, 60, 0) },
    { group: "memory", label: "CLAUDE.md", id: "C:\\Users\\a\\.claude\\CLAUDE.md", tokens: lights(248, 0, 0) },
    { group: "memory", label: "pixelfx.md", id: "/home/a/.claude/rules/pixelfx.md", tokens: lights(1177, 0, 0) },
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
    "    empstack:slim 39",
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

test("items, kids and the notes that say how many were left out share one row budget, kids a smaller one", () => {
  const many = (n, prefix) => Array.from({ length: n }, (_, i) => ({ name: `${prefix}${i}`, source: "userSettings", tokens: 1 }));
  const tools = Array.from({ length: 60 }, (_, i) => ({ name: `mcp__big__t${i}`, serverName: "big", tokens: 1, isLoaded: true }));
  const reading = readingOf({ categories: [], skills: { skillFrontmatter: many(160, "s") }, mcpTools: tools, agents: [], memoryFiles: [] });
  const lines = linesOf({ reading, hidden: hiddenTools(["WebFetch"]), opened: new Set(EVERY_KEY), detail: true, point: 100_000 });
  const budgeted = lines.filter((l) => ["item", "kid", "more", "hiddenItem"].includes(l.kind));
  assert.equal(budgeted.length, MAX_ROWS);
  assert.equal(lines.filter((l) => l.kind === "kid").length, MAX_KIDS);
  assert.deepEqual(lines.filter((l) => l.kind === "more").map(show), [`      … +${60 - MAX_KIDS}`, `    … +${160 - (MAX_ROWS - 1 - MAX_KIDS - 2)}`]);
  // Past the budget a section shows its header alone; the header's count says what is there.
  assert.deepEqual(lines.slice(-1).map(show), ["v hidden 1"]);
});

test("the worst case stays within the row budget whatever the lists hold", () => {
  const skills = Array.from({ length: 300 }, (_, i) => ({ name: `p${i % 40}:s${i}`, source: "plugin", pluginName: `p${i % 40}`, tokens: 1 }));
  const mcpTools = Array.from({ length: 600 }, (_, i) => ({ name: `mcp__m${i % 30}__t${i}`, serverName: `m${i % 30}`, tokens: 1, isLoaded: i % 2 === 0 }));
  const agents = Array.from({ length: 100 }, (_, i) => ({ agentType: `a${i}`, tokens: 1 }));
  const memoryFiles = Array.from({ length: 50 }, (_, i) => ({ path: `/r/${i}/CLAUDE.md`, tokens: 1 }));
  const reading = readingOf({ categories: [cat("system_tools", 9), cat("system_tools_deferred", 9, "deferred")], skills: { skillFrontmatter: skills }, mcpTools, agents, memoryFiles }, { loaded: ["A", "B"], waiting: ["C"] });
  const deny = Array.from({ length: 100 }, (_, i) => `Tool${i}`);
  const lines = linesOf({ reading, hidden: hiddenTools(deny), opened: new Set(EVERY_KEY), detail: true, point: 100_000 });
  assert.ok(lines.filter((l) => ["item", "kid", "more", "hiddenItem"].includes(l.kind)).length <= MAX_ROWS);
  assert.ok(lines.length <= MAX_ROWS + 3 + 3 * 6 + 1);
});

test("a server split between lights shows under each light only the tools that light holds", () => {
  const reading = readingOf({ categories: [], mcpTools: [
    { name: "mcp__s__a", serverName: "s", tokens: 100, isLoaded: true },
    { name: "mcp__s__b", serverName: "s", tokens: 200, isLoaded: false },
  ] });
  const lines = linesOf({ reading, opened: new Set(EVERY_KEY), detail: true, point: 100_000 }).map(show);
  assert.deepEqual(lines.filter((l) => l.startsWith("    ")), ["    s 100", "      a 100", "    s 200", "      b 200 struck"]);
});

test("tokens a light's category holds beyond its listed rows show as a row of their own", () => {
  const reading = readingOf({
    categories: [cat("skills", 777), cat("custom_agents", 444), cat("memory_files", 30), cat("mcp_tools", 50), cat("mcp_tools_deferred", 70, "deferred")],
    skills: { skillFrontmatter: [] },
    agents: [],
    memoryFiles: [{ path: "/a/CLAUDE.md", tokens: 10 }],
    mcpTools: [{ name: "mcp__s__a", serverName: "s", tokens: 50, isLoaded: true }],
  });
  assert.deepEqual(reading.rows.filter((r) => r.labelKey === "other").map((r) => [r.group, r.tokens]), [
    ["skills", lights(0, 777, 0)],
    ["mcp", lights(0, 0, 70)],
    ["agents", lights(0, 444, 0)],
    ["memory", lights(20, 0, 0)],
  ]);
});

test("rows that share a label keep start values of their own", () => {
  const b = (t1, t2) => ({ categories: [], agents: [{ agentType: "x", source: "user", tokens: t1 }, { agentType: "x", source: "project", tokens: t2 }], memoryFiles: [{ path: "/a/b/c/CLAUDE.md", tokens: t1 }, { path: "/z/b/c/CLAUDE.md", tokens: t2 }] });
  const start = startOf(readingOf(b(100, 5000)));
  const lines = linesOf({ reading: readingOf(b(100, 5000)), start, opened: new Set(EVERY_KEY), detail: false, point: 100_000 }).map(show);
  assert.deepEqual(lines.filter((l) => l.includes("->")), []);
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
  assert.deepEqual(reading.rows, [
    { group: "skills", label: "other", labelKey: "other", tokens: lights(0, 40, 0) },
    { group: "mcp", label: "other", labelKey: "other", tokens: lights(0, 0, 30) },
    { group: "system", label: "systemTools", labelKey: "systemTools", tokens: lights(20, 0, 0) },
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

const used = (b) => b.categories.filter((c) => c.kind === "used").reduce((n, c) => n + c.tokens, 0);
const tokensOf = (b, id) => b.categories.find((c) => c.id === id).tokens;

test("with the overlay on, the system prompt and loaded tools count as sent, and messages get back what the engine left there", () => {
  // The engine counts the system prompt and tools from its own copy and leaves the overlay's cut in messages.
  const shrink = { system: [1000, 800], tools: { Bash: [1000, 500], Read: [1000, 1000], "mcp__empstack__adaptive-autocompact": [100, 50] } };
  const { breakdown, overlay } = overlaidBreakdown(BREAKDOWN, shrink);
  assert.equal(tokensOf(breakdown, "system_prompt"), 2984);
  // No per-tool list (2.1.346): built-ins take the ratio of all built-ins the request held.
  assert.equal(tokensOf(breakdown, "system_tools"), 6285);
  assert.equal(breakdown.mcpTools.find((t) => t.serverName === "empstack").tokens, 184);
  assert.equal(tokensOf(breakdown, "mcp_tools"), 184);
  assert.equal(breakdown.mcpTools.find((t) => t.name === "mcp__docs__create").tokens, 246);
  assert.equal(tokensOf(breakdown, "messages"), 5469 + 746 + 2095 + 183);
  assert.equal(used(breakdown), used(BREAKDOWN));
  assert.deepEqual([...overlay], [["cat:system_prompt", -746], ["loaded/system:systemTools", -2095], ["loaded/mcp:empstack", -183]]);
  assert.equal(tokensOf(BREAKDOWN, "system_prompt"), 3730);
});

test("a per-tool list scales each built-in by its own ratio, and a tool that gained moved text grows", () => {
  const listed = { ...BREAKDOWN, systemTools: [{ name: "Bash", tokens: 1000 }, { name: "ExitPlanMode", tokens: 200 }, { name: "Glob", tokens: 300 }] };
  const shrink = { system: [1000, 1000], tools: { Bash: [4000, 3000], ExitPlanMode: [800, 1600] } };
  const { breakdown, overlay } = overlaidBreakdown(listed, shrink);
  assert.deepEqual(breakdown.systemTools.map((t) => t.tokens), [750, 400, 300]);
  assert.equal(tokensOf(breakdown, "system_tools"), 8380 - 50);
  assert.equal(tokensOf(breakdown, "messages"), 5469 + 50);
  assert.deepEqual([...overlay], [["loaded/system:systemTools", -50]]);
});

test("without the overlay's numbers the breakdown stays as the engine gave it", () => {
  assert.deepEqual(overlaidBreakdown(BREAKDOWN, undefined), { breakdown: BREAKDOWN, overlay: new Map() });
  assert.deepEqual(overlaidBreakdown(undefined, { system: [1, 1], tools: {} }), { breakdown: undefined, overlay: new Map() });
});

test("rows the overlay changed carry its change; messages carry none", () => {
  const { breakdown, overlay } = overlaidBreakdown(BREAKDOWN, { system: [1000, 800], tools: { Bash: [1000, 500] } });
  const lines = linesOf({ reading: readingOf(breakdown), overlay, opened: new Set(DEFAULT_OPEN), detail: false, point: 100_000 });
  assert.equal(lines.find((l) => l.key === "system_prompt").overlay, -746);
  assert.equal(lines.find((l) => l.kind === "item" && l.label === "systemTools").overlay, -4190);
  assert.equal(lines.find((l) => l.key === "messages").overlay, undefined);
});
