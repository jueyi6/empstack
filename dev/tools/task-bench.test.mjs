import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "../tests/no-git-env.mjs";
import { eligible, exactModel, fixLines, grade, judge, pick, pluginHash, pool, probeAll, probeScore, ranAs, rowOf, runnable, snapshot, warmedUp } from "./task-bench.mjs";
import { parseStream } from "./live-check.mjs";

const row = (task, arm, pass, cost, more = {}) => ({ task, arm, result: true, pass, cost, turns: 10, tokens: { input: 1, cacheWrite: 1, cacheRead: 1, output: 1 }, ...more });
const tasks = (n, f) => Array.from({ length: n }, (_, i) => f(`t${String(i + 1).padStart(2, "0")}`, i));

test("a pass difference is called only at six or more one-sided pairs", () => {
  const six = tasks(10, (t, i) => [row(t, "on", true, 1), row(t, "off", i >= 6, 1)]).flat();
  assert.equal(judge(six).pass.call, "on");
  const five = tasks(10, (t, i) => [row(t, "on", true, 1), row(t, "off", i >= 5, 1)]).flat();
  assert.equal(judge(five).pass.call, "none");
  const mixed = tasks(10, (t, i) => [row(t, "on", i !== 9, 1), row(t, "off", i >= 6 && i !== 8, 1)]).flat();
  assert.deepEqual([judge(mixed).pass.onOnly, judge(mixed).pass.offOnly, judge(mixed).pass.call], [7, 1, "none"]);
});

test("a cost difference is called at 8 of 10 tasks, and only then may the README claim it", () => {
  const eight = tasks(10, (t, i) => [row(t, "on", true, i < 8 ? 1 : 3), row(t, "off", true, 2)]).flat();
  assert.deepEqual([judge(eight).cost.call, judge(eight).readme], ["on lower", true]);
  const seven = tasks(10, (t, i) => [row(t, "on", true, i < 7 ? 1 : 3), row(t, "off", true, 2)]).flat();
  assert.deepEqual([judge(seven).cost.call, judge(seven).readme], ["none", false]);
});

test("a cheaper side that loses on passes gets no README claim", () => {
  const rows = tasks(10, (t, i) => [row(t, "on", i >= 6, 1), row(t, "off", true, 2)]).flat();
  assert.deepEqual([judge(rows).pass.call, judge(rows).cost.call, judge(rows).readme], ["off", "on lower", false]);
});

test("a run with no result is named for a rerun, and a rerun replaces it", () => {
  const rows = tasks(10, (t) => [row(t, "on", true, 1), row(t, "off", true, 2)]).flat();
  rows[3] = { ...rows[3], result: false, pass: false };
  assert.deepEqual([judge(rows).missing, judge(rows).n, judge(rows).readme], [["t02 off"], 9, false]);
  assert.deepEqual([judge([...rows, row("t02", "off", true, 2)]).missing, judge([...rows, row("t02", "off", true, 2)]).readme], [[], true]);
});

test("fewer than ten tasks never reach the README", () => {
  const rows = tasks(9, (t) => [row(t, "on", true, 1), row(t, "off", true, 2)]).flat();
  assert.deepEqual([judge(rows).cost.call, judge(rows).readme], ["not yet", false]);
});

test("no side is called before ten complete pairs of one setup, though the counts show", () => {
  const cheap = (n) => tasks(n, (t) => [row(t, "on", true, 1), row(t, "off", false, 2)]).flat();
  const one = judge(cheap(1));
  assert.deepEqual([one.cost, one.pass.onOnly, one.pass.call], [{ onLower: 1, onHigher: 0, call: "not yet" }, 1, "not yet"]);
  assert.deepEqual([judge(cheap(7)).pass.call, judge([...cheap(10), row("t11", "on", true, 1)]).cost.call], ["not yet", "not yet"]);
  assert.equal(judge(cheap(10).map((r) => ({ ...r, model: r.task === "t01" ? "claude-opus-5-5" : "claude-opus-5-6" }))).cost.call, "not yet", "two models");
  assert.deepEqual([judge(cheap(10)).cost.call, judge(cheap(10)).pass.call], ["on lower", "on"]);
});

test("a task is a fix commit that edits one to three source files and changes a test", () => {
  const files = (list) => list.map(([status, file]) => ({ status, file }));
  assert.deepEqual(eligible(files([["M", "classes/range.js"], ["M", "test/classes/range.js"], ["M", "README.md"]])), { tests: ["test/classes/range.js"], sources: ["classes/range.js"] });
  assert.equal(eligible(files([["M", "test/fixtures/range-include.js"]])), undefined, "tests alone fix no code");
  assert.equal(eligible(files([["M", "classes/range.js"]])), undefined, "no test to grade with");
  assert.equal(eligible(files([["M", "a.js"], ["M", "b.js"], ["M", "c.js"], ["M", "d.js"], ["A", "test/a.js"]])), undefined, "more than three source files");
  assert.equal(eligible(files([["A", "functions/new.js"], ["A", "test/functions/new.js"]])), undefined, "a new source file names an API the report cannot");
  assert.equal(eligible(files([["M", "package.json"], ["M", ".github/workflows/ci.yml"], ["M", "test/a.js"]])), undefined, "dependencies and CI are not source");
});

test("lockfiles are not source", () => {
  for (const lock of ["yarn.lock", "pnpm-lock.yaml", "npm-shrinkwrap.json"])
    assert.equal(eligible([{ status: "M", file: lock }, { status: "M", file: "test/a.js" }]), undefined, lock);
});

test("rows from different plugin commits, models or efforts are not judged together", () => {
  const rows = tasks(10, (t, i) => [row(t, "on", true, 1, { plugin: i ? "b" : "a", model: "opus", effort: "medium" }), row(t, "off", true, 2, { plugin: "b", model: "opus", effort: "medium" })]).flat();
  assert.deepEqual([judge(rows).mixed.length > 1, judge(rows).readme], [true, false]);
});

test("rows with and without the personal instructions are not judged together", () => {
  const rows = (off) => tasks(10, (t) => [row(t, "on", true, 1, { instructions: "personal" }), row(t, "off", true, 2, { instructions: off })]).flat();
  assert.deepEqual([judge(rows("personal")).mixed.length, judge(rows("none")).mixed.length], [0, 2]);
});

test("a session that ended on an error, such as a usage limit, is no result", () => {
  const s = { sessionId: "s", code: 0, seconds: 3, err: "", result: { is_error: true, result: "usage limit reached", total_cost_usd: 0.01, num_turns: 1 } };
  const r = rowOf({ id: "t01", sha: "abc" }, "on", s, { pass: false }, {});
  assert.deepEqual([r.result, r.err], [false, "usage limit reached"]);
  assert.equal(rowOf({ id: "t01", sha: "abc" }, "on", { ...s, result: { ...s.result, is_error: false } }, { pass: true }, {}).result, true);
});

test("a job that throws becomes an error row, and the jobs after it still run", async () => {
  const done = [];
  const failed = [];
  await pool([1, 2, 3, 4], 2, async (j) => {
    if (j === 2) throw new Error("registry timeout");
    done.push(j);
  }, async (j, e) => failed.push(`${j} ${e.message}`));
  assert.deepEqual([done.sort(), failed], [[1, 3, 4], ["2 registry timeout"]]);
});

// A two-commit project: the fix deletes a stale test and adds one with a non-ASCII name, and a
// dependency ships the fixed release under the project's own name, as node-semver's do.
function project() {
  const base = mkdtempSync(join(tmpdir(), "task-bench-"));
  const repo = join(base, "repo");
  const put = (file, text) => (mkdirSync(join(repo, file, ".."), { recursive: true }), writeFileSync(join(repo, file), text));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@e", ...args], { cwd: repo, encoding: "utf8" });
  mkdirSync(repo);
  git("init", "-q", "-b", "main");
  put("package.json", '{"name":"fake"}\n');
  put(".gitignore", "node_modules\n");
  put("setup.js", 'const fs = require("fs"); fs.mkdirSync("node_modules/fake", { recursive: true }); fs.writeFileSync("node_modules/fake/lib.js", "exports.f = () => 2; // the fixed release\\n");\n');
  put("run.js", 'for (const f of require("fs").readdirSync("test")) require("./test/" + f);\n');
  put("lib.js", "exports.f = () => 1;\n");
  put("test/old.test.js", 'require("assert").equal(require("../lib.js").f(), 1);\n');
  git("add", "-A");
  git("commit", "-qm", "feat: f");
  put("lib.js", "exports.f = () => 2;\n");
  rmSync(join(repo, "test/old.test.js"));
  put("test/덧셈.test.js", 'require("assert").equal(require("../lib.js").f(), 2);\n');
  git("add", "-A");
  git("commit", "-qm", "fix: f returns 2");
  const sha = git("rev-parse", "HEAD").trim();
  return { base, repo, sha, spec: { repo, setup: ["node", "setup.js"], test: ["node", "run.js"] } };
}

test("a starting copy holds the parent's own code under its package name, and grading puts back the fix's tests", () => {
  const { base, sha, spec } = project();
  const task = { id: "t01", sha };
  const work = join(base, "work");
  snapshot(spec, `${sha}^`, work);
  assert.match(readFileSync(join(work, "node_modules", "fake", "lib.js"), "utf8"), /=> 1/);
  assert.equal(grade(spec, task, work).pass, false, "the parent fails the fix's non-ASCII test");
  snapshot(spec, `${sha}^`, work);
  writeFileSync(join(work, "lib.js"), "exports.f = () => 2;\n");
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@e", "commit", "-qam", "fixed"], { cwd: work });
  const g = grade(spec, task, work);
  assert.equal(g.pass, true, `a correct fix passes once the deleted stale test is gone\n${g.tail}`);
  assert.match(g.diff, /=> 2/, "the diff keeps work the session committed");
  rmSync(base, { recursive: true, force: true });
});

test("pick records head and full shas, keeps written prompts, leaves the clone path out and its copies behind", () => {
  const { base, repo, sha, spec } = project();
  const file = join(base, "spec.json");
  const probe = { opus: { hit: 0, of: 1, recalled: false } };
  const written = { source: "fake", setup: spec.setup, test: spec.test, tasks: [{ id: "t01", sha, prompt: "keep me", probe }] };
  writeFileSync(file, JSON.stringify(written));
  pick({ ...written, repo }, file, 10, join(base, "pick"), written);
  const out = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual([out.repo, out.head?.length, out.tasks.map((t) => [t.sha, t.prompt, t.probe])], [undefined, 40, [[sha, "keep me", probe]]]);
  assert.deepEqual(existsSync(join(base, "pick")) ? readdirSync(join(base, "pick")) : [], []);
  rmSync(base, { recursive: true, force: true });
});

test("pick keeps a written task whose setup fails this time", () => {
  const { base, repo, sha, spec } = project();
  const file = join(base, "spec.json");
  const written = { source: "fake", setup: ["node", "missing.js"], test: spec.test, tasks: [{ id: "t07", sha, subject: "fix: f returns 2", prompt: "keep me" }] };
  pick({ ...written, repo }, file, 10, join(base, "pick"), written);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).tasks.map((t) => [t.sha, t.prompt]), [[sha, "keep me"]]);
  pick({ ...written, tasks: [], repo }, file, 10, join(base, "pick"), { ...written, tasks: [] });
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).tasks, [], "a new one is not taken unseen");
  rmSync(base, { recursive: true, force: true });
});

test("grading drops test files the session added, as the fix's test set has none of them", () => {
  const { base, sha, spec } = project();
  const work = join(base, "work");
  snapshot(spec, `${sha}^`, work);
  writeFileSync(join(work, "lib.js"), "exports.f = () => 2;\n");
  writeFileSync(join(work, "test", "regression.test.js"), 'require("assert").equal(require("../lib.js").f(), 3);\n');
  const g = grade(spec, { id: "t01", sha }, work);
  assert.equal(g.pass, true, g.tail);
  assert.match(g.diff, /regression\.test\.js/, "the diff still shows the session's test");
  rmSync(base, { recursive: true, force: true });
});

test("the plugin's identity is its files, not the checkout's commit", () => {
  const base = mkdtempSync(join(tmpdir(), "task-bench-"));
  const make = (name, text) => (mkdirSync(join(base, name, "hooks"), { recursive: true }), writeFileSync(join(base, name, "hooks", "a.mjs"), text), join(base, name));
  const [a, b, c] = [make("a", "x"), make("b", "x"), make("c", "y")];
  assert.equal(pluginHash(a), pluginHash(b));
  assert.notEqual(pluginHash(a), pluginHash(c));
  rmSync(base, { recursive: true, force: true });
});

test("a warm-up that ran out of its one turn still proves the session starts", () => {
  assert.equal(warmedUp({ result: { is_error: true, subtype: "error_max_turns" } }), true);
  assert.equal(warmedUp({ result: { is_error: true, subtype: "success", result: "usage limit reached" } }), false);
  assert.equal(warmedUp({}), false);
});

test("turns are the session's API calls, as num_turns also counts the message a skill call adds", () => {
  const line = (e) => JSON.stringify(e);
  const assistant = (id, block, parent = null) => line({ type: "assistant", parent_tool_use_id: parent, message: { id, content: [block] } });
  const stream = [
    assistant("m1", { type: "text", text: "Fixing." }),
    assistant("m1", { type: "tool_use", id: "u1", name: "Skill", input: {} }),
    assistant("m2", { type: "tool_use", id: "u2", name: "Agent", input: {} }),
    assistant("m9", { type: "text", text: "a subagent's own call" }, "u2"),
    assistant("m3", { type: "text", text: "Done." }),
    line({ type: "result", is_error: false, num_turns: 4, total_cost_usd: 0.1, modelUsage: {} }),
  ].join("\n");
  const s = { ...parseStream(stream), code: 0, seconds: 1, err: "" };
  assert.equal(rowOf({ id: "t01", sha: "abc" }, "on", s, { pass: true }, {}).turns, 3);
});

test("context is the main session's prompt tokens at its last and its fullest API call", () => {
  const line = (e) => JSON.stringify(e);
  const usage = (input, write, read) => ({ input_tokens: input, cache_creation_input_tokens: write, cache_read_input_tokens: read });
  const assistant = (id, u, parent = null) => line({ type: "assistant", parent_tool_use_id: parent, message: { id, usage: u, content: [{ type: "text", text: "x" }] } });
  const stream = [
    assistant("m1", usage(10, 900, 0)),
    assistant("m2", usage(5, 4000, 900)),
    assistant("m2", usage(5, 4000, 900)),
    assistant("m9", usage(1, 0, 99000), "u2"),
    assistant("m3", usage(2, 300, 1500)),
    line({ type: "result", is_error: false, num_turns: 3, total_cost_usd: 0.1, modelUsage: {} }),
  ].join("\n");
  const s = { ...parseStream(stream), code: 0, seconds: 1, err: "" };
  assert.deepEqual(rowOf({ id: "t01", sha: "abc" }, "on", s, { pass: true }, {}).context, { last: 1802, peak: 4905 });
});

test("the probe scores a no-tools answer by the fix's added source lines it holds, whitespace aside", () => {
  const { base, repo, sha } = project();
  const lines = fixLines(repo, sha);
  assert.deepEqual(lines, ["exports.f=()=>2;"], "test files and short lines are left out");
  assert.deepEqual(probeScore(lines, "```diff\n-exports.f = () => 1;\n+exports.f = ()   => 2;\n```"), { hit: 1, of: 1, recalled: true });
  assert.deepEqual(probeScore(lines, "+exports.f = () => 3;"), { hit: 0, of: 1, recalled: false });
  assert.deepEqual(probeScore([], "anything"), { hit: 0, of: 0, recalled: false });
  assert.equal(probeScore(["aaaaaaaaaa", "bbbbbbbbbb"], "aaaaaaaaaa").recalled, true, "half the lines is recalled");
  rmSync(base, { recursive: true, force: true });
});

test("a run takes only tasks probed on its model, and leaves out the recalled ones", () => {
  const probed = (id, recalled) => ({ id, probe: { "claude-opus-5-5": { recalled } } });
  const tasks = Array.from({ length: 11 }, (_, i) => probed(`t${i}`, i === 1));
  assert.deepEqual(runnable(tasks, "claude-opus-5-5", ["t0", "t1"]), { run: [tasks[0]], skipped: ["t1"] });
  assert.throws(() => runnable(tasks, "claude-opus-5-6", ["t0"]), /probe --model claude-opus-5-6 first: t0/, "a probe of another version says nothing");
});

test("a run that cannot reach ten pairs is refused, with the count that would", () => {
  const spec = JSON.parse(readFileSync(new URL("task-bench.node-semver.json", import.meta.url), "utf8"));
  assert.throws(() => runnable(spec.tasks, "claude-opus-5-5", ["t02", "t04"]), /5 of the 10 tasks are left.*--count 15/s);
});

test("a model is named by its exact id, and a row names the one that ran", () => {
  assert.throws(() => exactModel("opus"), /exact id/);
  assert.equal(exactModel("claude-opus-5-5"), "claude-opus-5-5");
  assert.deepEqual(["claude-haiku-5-5", "claude-haiku-5-5-20261001", "claude-haiku-5"].map((ran) => ranAs("claude-haiku-5-5", [ran])), [true, true, false]);
  assert.deepEqual([ranAs("claude-opus-5-5[1m]", ["claude-opus-5-5"]), ranAs("claude-opus-5-5", ["claude-opus-5-5", "claude-opus-5-6"])], [true, false]);
  const says = (id, model, parent = null) => JSON.stringify({ type: "assistant", parent_tool_use_id: parent, message: { id, model, content: [] } });
  const s = { ...parseStream([says("m1", "claude-opus-5-6"), says("m2", "claude-haiku-5-5", "u1"), says("m3", "<synthetic>")].join("\n")), code: 0, seconds: 1, err: "" };
  assert.equal(rowOf({ id: "t01", sha: "abc" }, "on", s, { pass: true }, { model: "claude-opus-5-5" }).model, "claude-opus-5-6");
});

// A repo whose one fix commit turns `before` into `after` in one file, its path long
// enough that a file header read as a line would count.
function fixRepo(before, after) {
  const base = mkdtempSync(join(tmpdir(), "task-bench-fix-"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@e", ...args], { cwd: base, encoding: "utf8" });
  git("init", "-q");
  mkdirSync(join(base, "src"));
  for (const text of [before, after]) {
    writeFileSync(join(base, "src", "library.js"), text);
    git("add", "-A");
    git("commit", "-qm", "c");
  }
  return { base, sha: git("rev-parse", "HEAD").trim() };
}

test("fix lines are what the fix wrote, not code it only re-indented or moved", () => {
  const { base, sha } = fixRepo(
    "function f(x) {\n  return compute(x, options);\n}\nconst moved = helperCall(1, 2);\n",
    "const moved = helperCall(1, 2);\nfunction f(x) {\n  if (x != null) {\n    return compute(x, options);\n  }\n}\n++this.retries.count;\n",
  );
  assert.deepEqual(fixLines(base, sha), ["if(x!=null){", "++this.retries.count;"]);
  rmSync(base, { recursive: true, force: true });
});

test("probe asks each unprobed task once and records its score in the spec", async () => {
  const { base, sha } = fixRepo("exports.f = () => 1;\n", "exports.f = () => 2;\n");
  const specFile = join(base, "spec.json");
  const written = { source: "fake", tasks: [{ id: "t01", sha, prompt: "f is wrong" }, { id: "t02", sha, prompt: "again", probe: { opus: { hit: 0, of: 1, recalled: false } } }] };
  writeFileSync(specFile, JSON.stringify(written));
  const asked = [];
  const ask = async (task, prompt) => (asked.push([task.id, prompt]), "+exports.f = () => 2;");
  await probeAll({ ...written, repo: base }, specFile, written, { model: "opus", effort: "low", out: join(base, "out") }, ask);
  assert.deepEqual(asked.map(([id]) => id), ["t01"]);
  assert.match(asked[0][1], /^f is wrong\n\n.*no tools.*fake/s);
  const saved = JSON.parse(readFileSync(specFile, "utf8"));
  assert.deepEqual(saved.tasks.map((t) => t.probe.opus.recalled), [true, false]);
  rmSync(base, { recursive: true, force: true });
});
