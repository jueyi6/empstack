import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pluginRoot } from "./measure.mjs";
import { breakFile, EVALS, evaluate, loadCases, readResult, seenToFail, verdict } from "./plugin-eval.mjs";

const run = (passed, error = null) => ({ error, graders: [{ name: "g", passed }] });
const result = (withRuns, without) => ({ arms: { with: withRuns, ...(without && { without }) } });
const MAX_TURNS = "exit 1: Reached maximum number of turns (2)";

test("every case has a grader, and a broken variant that still applies to this tree", () => {
  const cases = loadCases();
  assert.ok(cases.length > 0);
  for (const c of cases) {
    const yaml = readFileSync(join(EVALS, c.name, "case.yaml"), "utf8").replaceAll("\r\n", "\n");
    assert.match(yaml, new RegExp(`^name: ${c.name}$`, "m"));
    assert.match(yaml, /^graders:\n {2}- name: \S+\n {4}type: \S+/m, `${c.name}: no grader`);
    assert.ok(c.broken.length > 0, `${c.name}: no broken variant`);
    for (const b of c.broken) {
      const text = readFileSync(join(pluginRoot, b.file), "utf8").replaceAll("\r\n", "\n");
      assert.equal(text.split(b.find).length, 2, `${c.name}: "${b.why}" must match ${b.file} exactly once`);
      assert.notEqual(b.find, b.replace);
    }
  }
});

test("a broken variant edits its one file, and throws when its text is gone", () => {
  const dir = mkdtempSync(join(tmpdir(), "plugin-eval-test-"));
  try {
    writeFileSync(join(dir, "a.md"), "one\r\ntwo\r\n");
    breakFile(dir, { file: "a.md", find: "one\n", replace: "" });
    assert.equal(readFileSync(join(dir, "a.md"), "utf8"), "two\n");
    assert.throws(() => breakFile(dir, { file: "a.md", find: "one\n", replace: "" }), /a\.md/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a gated case needs every run, a rate case one, and the turn limit is no error", () => {
  assert.equal(verdict({}, result([run(true), run(true, MAX_TURNS)])).ok, true);
  assert.equal(verdict({}, result([run(true), run(false)])).ok, false);
  assert.equal(verdict({ rate: true }, result([run(true), run(false)])).ok, true);
  assert.equal(verdict({ rate: true }, result([run(false), run(false)])).ok, false);
  assert.equal(verdict({ rate: true }, result([run(true), run(false), run(false)])).passed, 1);
});

test("a run that failed to run passes nothing, though a never-called grader would", () => {
  assert.equal(verdict({}, result([run(true, "exit 1: API error")])).ok, false);
  assert.equal(verdict({}, result([])).ok, false);
  assert.equal(verdict({}, undefined).ok, false);
});

test("the arm without empstack passing a case that needs it is a failure", () => {
  assert.equal(verdict({ needsPlugin: true }, result([run(true)], [run(false)])).ok, true);
  assert.equal(verdict({ needsPlugin: true }, result([run(true)], [run(true)])).ok, false);
  assert.equal(verdict({ needsPlugin: true }, result([run(true)], [run(false, "exit 1: API error")])).ok, false);
  assert.equal(verdict({}, result([run(true)], [run(true)])).ok, true);
});

test("only a grader's no on a run that ran counts as seen to fail", () => {
  assert.equal(seenToFail(result([run(false)])), true);
  assert.equal(seenToFail(result([run(false), run(false, MAX_TURNS)])), true);
  assert.equal(seenToFail(result([run(false), run(true)])), false);
  assert.equal(seenToFail(result([run(false, "exit 1: API error")])), false);
  assert.equal(seenToFail(undefined), false);
});

async function inScratch(work) {
  const dir = mkdtempSync(join(tmpdir(), "plugin-eval-test-"));
  try {
    await work(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a suite that cannot start, or a variant whose edit is gone, is a problem of its own and not a throw", () =>
  inScratch(async (scratch) => {
    const ctx = { scratch, claude: join(scratch, "missing", "claude"), env: process.env };
    const [{ name }] = loadCases();
    assert.match((await evaluate(ctx, "gone", [name], { edit: { file: "skills/recall/SKILL.md", find: "no such text", replace: "" } })).problem, /no such text.* 0 times/);
    assert.match((await evaluate(ctx, "no-claude", [name], {})).problem, /wrote no result.*ENOENT/s);
  }));

test("a missing, cut or partial result, or a case absent from it, is a problem that quotes claude", () =>
  inScratch((dir) => {
    const file = join(dir, "result.json");
    const read = () => readResult(file, ["a", "b"], 1, "invalid case.yaml: graders");
    assert.match(read().problem, /no result.*exit 1.*invalid case\.yaml/s);
    writeFileSync(file, '{"cases": [');
    assert.match(read().problem, /result\.json/);
    const both = [{ name: "a" }, { name: "b" }];
    writeFileSync(file, JSON.stringify({ costUsd: 0.01, cases: both.slice(0, 1) }));
    assert.match(read().problem, /no result for b.*invalid case\.yaml/s);
    writeFileSync(file, JSON.stringify({ costUsd: 0.01, partial: true, partialReason: "cost_ceiling", cases: both }));
    assert.match(read().problem, /cost_ceiling/);
    assert.equal(read().costUsd, 0.01);
    writeFileSync(file, JSON.stringify({ costUsd: 0.01, cases: both }));
    assert.equal(read().problem, undefined);
    assert.equal(read().find("b").name, "b");
  }));
