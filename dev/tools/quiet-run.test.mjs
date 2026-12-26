import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "../tests/temp.mjs";
import { quietRun } from "./quiet-run.mjs";

// Without NODE_TEST_CONTEXT, which turns a nested `node --test` into a child that exits 0.
const { NODE_TEST_CONTEXT, ...env } = process.env;

function suite(body) {
  const dir = mkdtempSync(join(tmpdir(), "quiet-run-"));
  const file = join(dir, "x.test.mjs");
  writeFileSync(file, `import { test } from "node:test";\nimport assert from "node:assert/strict";\n${Array.from({ length: 40 }, (_, i) => `test("t${i}", () => {});`).join("\n")}\n${body}\n`);
  return { dir, file };
}

test("a passing run is one line, and the log keeps every test", async () => {
  const { dir, file } = suite("");
  const r = await quietRun("node --test", process.execPath, ["--test", file], { env }, dir);
  assert.equal(r.status, 0);
  assert.equal(r.verdict, "✓ node --test: 40 pass, 0 fail");
  assert.match(readFileSync(r.log, "utf8"), /t39/);
});

test("a failing run names each failure with its cause and the log", async () => {
  const { dir, file } = suite(`test("clamp caps values above hi", () => assert.equal(Math.min(12, 99), 10));`);
  const r = await quietRun("node --test", process.execPath, ["--test", file], { env }, dir);
  assert.equal(r.status, 1);
  const [first] = r.verdict.split("\n");
  assert.equal(first, "✗ node --test: 40 pass, 1 fail");
  assert.match(r.verdict, /clamp caps values above hi/);
  assert.match(r.verdict, /12 !== 10/);
  assert.match(r.verdict, new RegExp(`whole log: ${r.log.replace(/[\\.]/g, "\\$&")}$`));
  assert.doesNotMatch(r.verdict, /✔ t\d/, "passing tests stay in the log");
});

test("a command with no counts falls back to its exit code", async () => {
  const dir = mkdtempSync(join(tmpdir(), "quiet-run-"));
  const r = await quietRun("lint", process.execPath, ["-e", "console.log('a'); process.exit(2)"], { env }, dir);
  assert.equal(r.verdict.split("\n")[0], "✗ lint: exit 2");
});

test("every failure is named even when the causes overflow the block", async () => {
  const many = Array.from({ length: 12 }, (_, i) => `test("bad ${i}", () => assert.deepEqual({ a: ${i}, b: "${"x".repeat(200)}" }, { a: -1 }));`).join("\n");
  const { dir, file } = suite(many);
  const r = await quietRun("node --test", process.execPath, ["--test", file], { env }, dir);
  for (let i = 0; i < 12; i++) assert.match(r.verdict, new RegExp(`bad ${i}\\b`));
});

test("a command that cannot start says why", async () => {
  const dir = mkdtempSync(join(tmpdir(), "quiet-run-"));
  const r = await quietRun("missing", join(dir, "no-such-program"), [], { env }, dir);
  assert.match(r.verdict, /^✗ missing: .*ENOENT/);
});

test("two runs keep separate logs", async () => {
  const { dir, file } = suite("");
  const a = await quietRun("node --test", process.execPath, ["--test", file], { env });
  const b = await quietRun("node --test", process.execPath, ["--test", file], { env });
  assert.notEqual(a.log, b.log);
});

test("the counts are the run's closing summary, not a line a test printed", async () => {
  const { dir, file } = suite(`test("talks", () => console.log("ℹ fail 3"));`);
  const r = await quietRun("node --test", process.execPath, ["--test", file], { env }, dir);
  assert.equal(r.verdict, "✓ node --test: 41 pass, 0 fail");
});
