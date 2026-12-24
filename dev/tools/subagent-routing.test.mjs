import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { aggregate, collect, findings, normPath, render, shortModel, switchOf } from "./subagent-routing.mjs";

const at = (s) => `2026-12-01T10:00:${String(s).padStart(2, "0")}.000Z`;
const lines = (...rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
const usage = (input, write, read, output, hour = 0) => ({
  input_tokens: input, cache_creation_input_tokens: write, cache_read_input_tokens: read, output_tokens: output,
  cache_creation: { ephemeral_1h_input_tokens: hour, ephemeral_5m_input_tokens: write - hour },
});
const said = (s, model, id, u, ...content) => ({ type: "assistant", timestamp: at(s), message: { id, model, role: "assistant", usage: u, content } });
const use = (id, name, input) => ({ type: "tool_use", id, name, input });
const human = (s, text) => ({ type: "user", timestamp: at(s), origin: { kind: "human" }, cwd: "C:\\work\\app\\.claude\\worktrees\\x", message: { role: "user", content: text } });
const result = (s, id, toolUseResult) => ({ type: "user", timestamp: at(s), toolUseResult, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });
const brief = (s) => ({ type: "user", timestamp: at(s), message: { role: "user", content: "brief" } });
const handback = (id, message) => use(id, "SubagentHandback", { message });

// One lead (opus) asks a haiku worker to fix a parser, edits its file after it ends,
// spawns a sonnet worker on the same task, then a verifier that finds two bugs.
function fixture() {
  const home = mkdtempSync(join(tmpdir(), "empstack-routing-"));
  const project = join(home, "projects", "C--work-app");
  const subs = join(project, "S1", "subagents");
  mkdirSync(subs, { recursive: true });
  const opus = "claude-opus-5-5";
  writeFileSync(join(project, "S1.jsonl"), lines(
    human(0, "fix the parser"),
    said(1, opus, "m1", usage(3, 100, 0, 10), use("tu1", "Agent", { description: "Fix parser", subagent_type: "empstack:worker", model: "haiku", effort: "low", prompt: "Fix the parser.\nSwitch: bug-fix\n" })),
    result(1, "tu1", { status: "async_launched", agentId: "a1" }),
    { type: "queue-operation", timestamp: at(5), content: "<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>tu1</tool-use-id>\n<status>completed</status>\n</task-notification>" },
    said(6, opus, "m2", usage(3, 0, 100, 10), use("e0", "Edit", { file_path: "C:\\work\\app\\src\\parse.js" })),
    said(7, opus, "m3", usage(3, 0, 100, 10), use("tu2", "Agent", { description: "Fix parser", subagent_type: "empstack:worker", model: "sonnet", prompt: "Fix the parser again.\nSwitch: bug-fix\n" })),
    result(9, "tu2", { status: "completed", agentId: "a2" }),
    said(10, opus, "m4", usage(3, 0, 100, 10), use("tu3", "Agent", { description: "Review fix", subagent_type: "general-purpose", prompt: "Review parse.js.\nSwitch: verifier\n" })),
    result(12, "tu3", { status: "completed", agentId: "a3" }),
    human(13, "now the docs"),
    said(14, opus, "m5", usage(3, 0, 100, 10), use("e9", "Edit", { file_path: "C:\\work\\app\\README.md" })),
  ));
  const haiku = "claude-haiku-5-5";
  const editA1 = said(2, haiku, "h1", usage(10, 1000, 0, 50, 1000), use("e1", "Edit", { file_path: "C:/work/app/src/parse.js" }));
  writeFileSync(join(subs, "agent-a1.jsonl"), lines(
    brief(1),
    { ...editA1, effort: "low" },
    editA1, // a second line of the same API call
    result(3, "e1"),
    said(4, haiku, "h2", usage(5, 0, 1000, 20), handback("hb1", "Status: partial\nResult: half done")),
  ));
  writeFileSync(join(subs, "agent-a1.meta.json"), JSON.stringify({ agentType: "empstack:worker", toolUseId: "tu1", description: "Fix parser", spawnDepth: 1 }));
  writeFileSync(join(subs, "agent-a2.jsonl"), lines(
    brief(7),
    said(8, "claude-sonnet-5-5", "s1", usage(10, 2000, 0, 100), use("e2", "Edit", { file_path: "/c/work/app/src/parse.js" })),
    said(9, "claude-sonnet-5-5", "s2", usage(5, 0, 2000, 30), handback("hb2", "Status: done")),
  ));
  writeFileSync(join(subs, "agent-a2.meta.json"), JSON.stringify({ toolUseId: "tu2" }));
  writeFileSync(join(subs, "agent-a3.jsonl"), lines(
    brief(10),
    said(11, opus, "o1", usage(10, 3000, 0, 100), use("r1", "Read", { file_path: "src/parse.js" })),
    said(12, opus, "o2", usage(5, 0, 3000, 40), handback("hb3", "Status: done\nResult: two bugs\n- src/parse.js:12 empty input throws\n- src/parse.js:30 CRLF splits a token")),
  ));
  writeFileSync(join(subs, "agent-a3.meta.json"), JSON.stringify({ toolUseId: "tu3" }));
  return home;
}

test("each subagent gets its spawn, totals, status and redone signals", () => {
  const home = fixture();
  try {
    const [session, ...rest] = collect(join(home, "projects"));
    assert.equal(rest.length, 0);
    assert.equal(session.project, "app");
    const by = Object.fromEntries(session.agents.map((a) => [a.agentId, a]));
    const a1 = by.a1;
    assert.deepEqual(
      [a1.switch, a1.subagentType, a1.askedModel, a1.askedEffort, a1.leadModel, a1.model, a1.effort],
      ["bug-fix", "empstack:worker", "haiku", "low", "claude-opus-5-5", "claude-haiku-5-5", "low"],
    );
    assert.deepEqual([a1.firstInput, a1.input, a1.cacheWrite, a1.cacheRead, a1.output, a1.apiCalls], [1010, 15, 1000, 1000, 70, 2]);
    assert.deepEqual(a1.tools, { Edit: 1, SubagentHandback: 1 });
    assert.equal(a1.wallMs, 3000);
    assert.equal(a1.status, "completed");
    assert.equal(a1.reported, "partial");
    assert.deepEqual(a1.edited, ["c:/work/app/src/parse.js"]);
    // haiku 5.5: input 0.10, 1 h cache write 2x input, cache read 0.01, output 0.50 per million
    assert.ok(Math.abs(a1.cost - (10 * 0.1 + 1000 * 0.2 + 50 * 0.5 + 5 * 0.1 + 1000 * 0.01 + 20 * 0.5) / 1e6) < 1e-12);
    assert.deepEqual(a1.redone, { leadEdit: true, respawn: true, escalated: true, verifier: true });
    // The lead's only later edit of parse.js came before a2 ended, and its README edit is in the next request.
    assert.deepEqual(by.a2.redone, { leadEdit: false, respawn: false, escalated: false, verifier: true });
    assert.equal(by.a3.switch, "verifier");
    assert.equal(by.a3.findings, 2);
    assert.deepEqual(by.a3.redone, { leadEdit: null, respawn: false, escalated: false, verifier: null });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("aggregates by switch, model and effort, and renders Markdown", () => {
  const home = fixture();
  try {
    const sessions = collect(join(home, "projects"));
    const agents = sessions.flatMap((s) => s.agents);
    const groups = aggregate(agents);
    assert.equal(groups.length, 3);
    assert.ok(Math.abs(groups.reduce((n, g) => n + g.share, 0) - 1) < 1e-9);
    const haiku = groups.find((g) => g.key[1] === "haiku 5.5");
    assert.deepEqual(haiku.key, ["bug-fix", "haiku 5.5", "low"]);
    assert.deepEqual([haiku.leadEdit, haiku.verifier], [{ hits: 1, of: 1 }, { hits: 1, of: 1 }]);
    // An agent that edited nothing and was not spawned again is clean, not unknown.
    assert.deepEqual(aggregate(agents, (a) => [shortModel(a.model)]).find((g) => g.key[0] === "opus 5.5").anyRedone, { hits: 0, of: 1 });
    const md = render(sessions);
    assert.match(md, /\| bug-fix \| haiku 5\.5 \| low \| 1 \|/);
    assert.match(md, /\| opus 5\.5 \| sonnet 5\.5 \| 1 \|/);
    assert.match(md, /1 sessions, 3 subagents/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the CLI reads CLAUDE_CONFIG_DIR, filters by project and prints no brief text", () => {
  const home = fixture();
  try {
    const tool = fileURLToPath(new URL("./subagent-routing.mjs", import.meta.url));
    const run = (...args) => spawnSync(process.execPath, [tool, ...args], { encoding: "utf8", env: { ...process.env, CLAUDE_CONFIG_DIR: home } });
    const json = run("--json");
    assert.equal(json.status, 0, json.stderr);
    const rows = JSON.parse(json.stdout);
    assert.equal(rows.length, 3);
    assert.doesNotMatch(json.stdout, /Fix the parser|two bugs/);
    assert.equal(JSON.parse(run("--json", "--exclude", "app").stdout).length, 0);
    assert.equal(JSON.parse(run("--json", "--project", "C--work").stdout).length, 3);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("malformed lines and files are skipped, not fatal", () => {
  const home = mkdtempSync(join(tmpdir(), "empstack-routing-"));
  try {
    const project = join(home, "projects", "C--work-app");
    mkdirSync(join(project, "S2", "subagents"), { recursive: true });
    writeFileSync(join(project, "S2.jsonl"), "\uFEFF" + lines(human(0, "go")) + "null\n123\n\"x\"\n{broken\n");
    writeFileSync(join(project, "S2", "subagents", "agent-b1.jsonl"), "null\n" + lines(brief(1), said(2, "claude-sonnet-5-5", "s1", usage(1, 0, 0, 1))));
    writeFileSync(join(project, "S2", "subagents", "agent-b1.meta.json"), "null");
    const [session] = collect(join(home, "projects"));
    assert.equal(session.project, "app");
    assert.deepEqual(session.agents.map((a) => [a.agentId, a.linked, a.apiCalls]), [["b1", false, 1]]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// Writes <project>/<session>.jsonl and its subagents' transcripts, by their path under subagents/.
function write(home, session, lead, agents = {}) {
  const project = join(home, "projects", "C--work-app");
  mkdirSync(join(project, session, "subagents"), { recursive: true });
  writeFileSync(join(project, `${session}.jsonl`), lines(human(0, "go"), ...lead));
  for (const [path, rows] of Object.entries(agents)) {
    const file = join(project, session, "subagents", path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, lines(brief(1), ...rows));
  }
}
const M = 1_000_000;

test("costs are those of the Totals tab, and an agent with no price is no cheap agent", () => {
  const home = mkdtempSync(join(tmpdir(), "empstack-routing-"));
  try {
    write(home, "S1", [], {
      "agent-opus.jsonl": [said(2, "claude-opus-5-6", "a1", usage(0, 0, M, 0))],
      "agent-gpt1.jsonl": [said(2, "gpt-test", "a2", usage(M, 0, 0, 0))],
      "agent-gpt2.jsonl": [said(2, "gpt-test", "a3", usage(M, 0, 0, 0))],
    });
    const sessions = collect(join(home, "projects"));
    const cost = Object.fromEntries(sessions[0].agents.map((a) => [a.agentId, a.cost && a.cost.toFixed(4)]));
    assert.deepEqual(cost, { opus: "0.2000", gpt1: null, gpt2: null });
    const [all] = aggregate(sessions[0].agents, () => ["all"]);
    assert.deepEqual([all.n, all.median.toFixed(4), all.p90.toFixed(4)], [3, "0.2000", "0.2000"]);
    assert.match(render(sessions), /\| \(none\) \| gpt-test \| - \| 2 \| no price \| no price \| no price \|/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a workflow's agents count as subagents", () => {
  const home = mkdtempSync(join(tmpdir(), "empstack-routing-"));
  try {
    const opus = "claude-opus-5-5";
    write(home, "S1", [said(1, opus, "l1", usage(M, 0, 0, 0))], {
      "agent-a.jsonl": [said(2, opus, "a1", usage(M, 0, 0, 0))],
      "workflows/run1/agent-w.jsonl": [said(3, opus, "w1", usage(2 * M, 0, 0, 0))],
    });
    assert.match(render(collect(join(home, "projects"))), /1 sessions, 2 subagents[^]*Subagents \$12\.00, the leads of these sessions \$4\.00: subagents are 75%/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("what a forked session copied counts once", () => {
  const home = mkdtempSync(join(tmpdir(), "empstack-routing-"));
  try {
    const opus = "claude-opus-5-5";
    const lead = said(1, opus, "l1", usage(M, 0, 0, 0));
    const agents = { "agent-a.jsonl": [said(2, opus, "a1", usage(M, 0, 0, 0))] };
    write(home, "S1", [lead], agents);
    write(home, "S2", [lead, said(5, opus, "l2", usage(M, 0, 0, 0))], agents);
    assert.match(render(collect(join(home, "projects"))), /2 sessions, 1 subagents[^]*Subagents \$4\.00, the leads of these sessions \$8\.00/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("count options take whole numbers of 1 or more", () => {
  const tool = fileURLToPath(new URL("./subagent-routing.mjs", import.meta.url));
  const env = { ...process.env, CLAUDE_CONFIG_DIR: join(tmpdir(), "empstack-routing-none") };
  for (const args of [["--days", "abc"], ["--top=-5"]]) assert.equal(spawnSync(process.execPath, [tool, ...args], { encoding: "utf8", env }).status, 2, args.join(" "));
});

test("paths, switch lines, findings and model names", () => {
  for (const p of ["C:\\Work\\A.js", "/c/Work/A.js", "/mnt/c/Work/A.js", "\\\\?\\C:\\Work\\A.js", "c:/work/a.js"]) assert.equal(normPath(p), "c:/work/a.js", p);
  // What the switchboard hook reads: a line that starts with Switch:, nothing mid-sentence.
  assert.equal(switchOf("Do it.\nSwitch: arena runners 2\nmore"), "arena runners 2");
  assert.equal(switchOf("Switch: **verifier**."), "verifier");
  assert.equal(switchOf("Its brief carries `Switch: verifier`."), null);
  assert.equal(switchOf("Switch: <name> <n>"), null);
  assert.equal(switchOf("no switch here"), null);
  assert.equal(findings("Status: done\nResult: PASS. a.js:3 reads fine"), 0);
  assert.equal(findings("Status: done\nNo bugs found.\n- a.js:3 checked"), 0);
  assert.equal(findings("Status: done\n- a.js:3 throws on empty input"), 1);
  assert.equal(findings("Status: done\nResult: the password check\n- src/login.js:12 skips it"), 1);
  assert.equal(shortModel("claude-haiku-4-5-20251001"), "haiku 4.5");
  assert.equal(shortModel("claude-sonnet-5-5[1m]"), "sonnet 5.5");
  assert.equal(shortModel("claude-opus-4-8"), "opus 4.8");
});
