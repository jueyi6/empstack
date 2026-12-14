import { test } from "node:test";
import assert from "node:assert/strict";
import { eligible, judge } from "./task-bench.mjs";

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
  assert.deepEqual([judge(rows).cost.call, judge(rows).readme], ["on lower", false]);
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
