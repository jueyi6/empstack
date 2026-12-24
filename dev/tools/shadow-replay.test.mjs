import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { fakeClaude } from "../tests/fake-claude.mjs";
import { agreement, buildArms, compareRows, features, isHuman, parseRun, pickPoints, pointsFromLines, shuffle } from "./shadow-replay.mjs";

const line = (type, role, content, extra = {}) => JSON.stringify({ type, entrypoint: "claude-desktop", message: { role, content }, ...extra });
const human = (t) => line("user", "user", t);
const asst = (c) => line("assistant", "assistant", c);

test("isHuman wants own text, not tool results, images or injected tags", () => {
  assert.equal(isHuman({ content: "please fix the build" }), true);
  assert.equal(isHuman({ content: "<system-reminder>long long text</system-reminder>" }), false);
  assert.equal(isHuman({ content: [{ type: "tool_result", content: "x" }, { type: "text", text: "long enough text" }] }), false);
  assert.equal(isHuman({ content: "hi" }), false);
});

test("points: one per human message, thinking dropped, same-role turns merged", () => {
  const lines = [
    human("first question here"),
    asst([{ type: "thinking", thinking: "hm" }, { type: "text", text: "a" }]),
    asst([{ type: "tool_use", id: "t", name: "Read", input: {} }]),
    line("user", "user", [{ type: "tool_result", tool_use_id: "t", content: "ok" }]),
    asst([{ type: "text", text: "done" }]),
    human("second question here"),
    "not json",
  ];
  const ps = pointsFromLines(lines);
  assert.equal(ps.length, 2);
  assert.equal(ps[0].messages.length, 1);
  assert.deepEqual(ps[1].messages[1].content.map((b) => b.type), ["text", "tool_use"]);
  assert.equal(ps[1].messages.at(-1).role, "user");
});

test("points: size cap, images and other entrypoints are skipped, a compact summary resets", () => {
  assert.equal(pointsFromLines([human("a long enough question")], { maxTokens: 2 }).length, 0);
  assert.equal(pointsFromLines([line("user", "user", [{ type: "image", source: {} }, { type: "text", text: "see this picture" }])]).length, 0);
  assert.equal(pointsFromLines([human("a long enough question")], { entrypoint: "cli" }).length, 0);
  const ps = pointsFromLines([human("first question here"), asst([{ type: "text", text: "a" }]), line("user", "user", "summary", { isCompactSummary: true }), human("after compact question")]);
  assert.equal(ps.at(-1).messages.length, 1);
});

test("shuffle and pickPoints are deterministic and respect the caps", () => {
  assert.deepEqual(shuffle([1, 2, 3, 4, 5], 7), shuffle([1, 2, 3, 4, 5], 7));
  const by = [["a", [{ at: 1 }, { at: 2 }, { at: 3 }]], ["b", [{ at: 1 }]]];
  const picked = pickPoints(by, { count: 10, perSession: 2 });
  assert.equal(picked.length, 3);
  assert.equal(picked.filter((p) => p.file === "a").length, 2);
  assert.deepEqual(picked.map((p) => p.id), [0, 1, 2]);
  assert.equal(pickPoints(by, { count: 1 }).length, 1);
});

test("features read first action, tools, language, links, fences and length", () => {
  const f = features({ blocks: [{ type: "tool_use", name: "Read", input: {} }, { type: "text", text: "see [x](http://a) ```js\n1\n```" }] });
  assert.deepEqual(f, { first: "tool:Read", tools: "Read", lang: "en", link: "link", fence: "```js,```", len: "s" });
  assert.equal(features({ blocks: [{ type: "text", text: "안녕하세요 확인했습니다" }] }).lang, "ko");
  assert.equal(features({ blocks: [] }).first, "none");
  assert.equal(features({ blocks: [{ type: "text", text: "x".repeat(300) }] }).len, "m");
});

test("agreement counts only points that have both arms", () => {
  const by = new Map([["1:A", { k: 1 }], ["1:B", { k: 1 }], ["2:A", { k: 1 }], ["2:B", { k: 2 }], ["3:A", { k: 1 }]]);
  assert.equal(agreement(by, [1, 2, 3], "A", "B", "k"), 0.5);
  assert.ok(Number.isNaN(agreement(by, [3], "A", "B", "k")));
});

test("compareRows: within and between arms, and stable diffs", () => {
  const t = (text) => [{ type: "text", text }];
  const rows = [
    { id: 0, arm: "A", blocks: t("hello") }, { id: 0, arm: "A2", blocks: t("hello") },
    { id: 0, arm: "B", blocks: [{ type: "tool_use", name: "Read", input: {} }] }, { id: 0, arm: "B2", blocks: [{ type: "tool_use", name: "Read", input: {} }] },
    { id: 1, arm: "A", blocks: t("hi") }, { id: 1, arm: "A2", blocks: t("hi") }, { id: 1, arm: "B", blocks: t("hi") }, { id: 1, arm: "B2", blocks: t("hi"), error: "boom" },
  ];
  const r = compareRows(rows);
  const first = r.table.find((x) => x.feature === "first");
  assert.equal(first.within, 1);
  assert.equal(first.between, 0.25, "the failed run is in no pair");
  assert.deepEqual(r.points, { within: 2, between: 2 });
  assert.deepEqual(r.stable.filter((s) => s.feature === "first"), [{ id: 0, feature: "first", values: { A: "text", B: "tool:Read" } }]);
  assert.equal(r.errors.length, 1);
});

test("parseRun keeps text and tool_use blocks, drops thinking, reports an error result", () => {
  const out = [
    JSON.stringify({ type: "assistant", message: { content: [{ type: "thinking", thinking: "x" }, { type: "text", text: "a" }, { type: "tool_use", name: "Bash", input: { command: "ls" } }] } }),
    "junk",
    JSON.stringify({ type: "result", is_error: true, result: "bad" }),
  ].join("\n");
  assert.deepEqual(parseRun(out), { blocks: [{ type: "text", text: "a" }, { type: "tool_use", name: "Bash", input: { command: "ls" } }], error: "bad" });
});

test("buildArms leaves A as captured and lays the table over B", async () => {
  const text = "Be very, very verbose.";
  const { createHash } = await import("node:crypto");
  const hash = createHash("sha256").update(text).digest("hex");
  const cap = { system: [{ type: "text", text: `intro\n${text}` }], tools: [] };
  const arms = await buildArms(cap, { patches: [{ at: "system", lines: [hash], to: "Be brief." }] });
  assert.equal(arms.A.system[0].text, `intro\n${text}`);
  assert.equal(arms.B.system[0].text, "intro\nBe brief.");
  assert.equal(arms.applied, 1);
});

test("points: each keeps the tool calls that came after it, up to the next human message", () => {
  const ps = pointsFromLines([
    human("first question here"),
    asst([{ type: "tool_use", id: "a", name: "ToolSearch", input: { query: "select:mcp__ccd_session__start_session" } }]),
    line("user", "user", [{ type: "tool_result", tool_use_id: "a", content: "ok" }]),
    asst([{ type: "tool_use", id: "b", name: "Read", input: { file_path: "x" } }]),
    line("assistant", "assistant", [{ type: "tool_use", id: "c", name: "Bash", input: {} }], { isSidechain: true }),
    human("second question here"),
  ]);
  assert.deepEqual(ps.map((p) => p.next), [['ToolSearch {"query":"select:mcp__ccd_session__start_session"}', 'Read {"file_path":"x"}'], []]);
});

test("a failed run agrees with nothing, and the good one after it takes its place", () => {
  const failed = (id, arm) => ({ id, arm, blocks: [], error: "usage limit reached" });
  const good = (id, arm) => ({ id, arm, blocks: [{ type: "text", text: "hi" }], error: null });
  const none = compareRows([failed(0, "A"), failed(0, "A2"), failed(0, "B"), failed(0, "B2")]);
  assert.ok(none.table.every((t) => Number.isNaN(t.within) && Number.isNaN(t.between)));
  assert.deepEqual([none.points, none.errors.length], [{ within: 0, between: 0 }, 4]);
  const again = compareRows([failed(0, "A"), good(0, "B"), good(0, "A")]);
  assert.deepEqual([again.table[0].between, again.points.between, again.errors], [1, 1, []]);
  const cut = { id: 0, arm: "B", blocks: [{ type: "tool_use", name: "Read", input: {} }], error: "error_max_turns" };
  assert.equal(compareRows([good(0, "A"), cut]).points.between, 1, "a run that stopped at its one turn answered");
});

test("a run that failed is run again by the next `run`, a good one is not", () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-shadow-"));
  try {
    const file = (name, value) => (writeFileSync(join(dir, name), JSON.stringify(value)), join(dir, name));
    const points = file("points.json", [{ id: 0, messages: [{ role: "user", content: [{ type: "text", text: "Hello" }] }] }]);
    const capture = file("capture.json", { system: [{ type: "text", text: "S" }], tools: [] });
    const table = file("table.json", { patches: [] });
    const out = join(dir, "runs.jsonl");
    const signedIn = join(dir, "signed-in");
    const env = fakeClaude(`import { existsSync, readFileSync } from "node:fs";
const { messages } = JSON.parse(readFileSync(".request-replay.json", "utf8"));
const line = (e) => console.log(JSON.stringify(e));
if (!existsSync(${JSON.stringify(signedIn)})) process.exit(console.error("no credentials") ?? 1);
line({ type: "assistant", message: { content: [{ type: "text", text: "to " + messages[0].content[0].text }] } });
line({ type: "result", is_error: false, result: "x" });`);
    const run = () => spawnSync(process.execPath, [fileURLToPath(new URL("shadow-replay.mjs", import.meta.url)), "run", "--points", points, "--out", out, "--capture", capture, "--table", table, "--arms", "A,B"], { env, encoding: "utf8" });
    const rows = () => (existsSync(out) ? readFileSync(out, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
    run();
    assert.deepEqual(rows().map((r) => /no credentials/.test(r.error)), [true, true]);
    writeFileSync(signedIn, "");
    run();
    assert.deepEqual(rows().slice(2).map((r) => [r.blocks[0].text, r.error]), [["to Hello", null], ["to Hello", null]]);
    assert.match(run().stdout, /ran 0/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
