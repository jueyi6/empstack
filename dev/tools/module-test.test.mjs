import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import "../tests/temp.mjs";
import { moduleTest, parts } from "./module-test.mjs";

// A claude that answers --version and then takes far longer than the timeout to answer `plugin test`.
function hungClaude(dir) {
  mkdirSync(dir, { recursive: true });
  if (process.platform === "win32") writeFileSync(join(dir, "claude.cmd"), '@echo off\r\nif "%~1"=="--version" exit /b 0\r\nnode -e "setTimeout(() => {}, 20000)"\r\n');
  else writeFileSync(join(dir, "claude"), '#!/bin/sh\n[ "$1" = --version ] && exit 0\nexec sleep 20\n', { mode: 0o755 });
  return dir;
}

test("a claude plugin test that never finishes fails the module test at its timeout", async () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-hung-"));
  try {
    const env = { ...process.env, PATH: `${hungClaude(dir)}${delimiter}${process.env.PATH}` };
    const started = Date.now();
    const result = await moduleTest({ env, timeout: 3000, logDir: dir });
    assert.match(result.failed ?? "", /^claude plugin test did not finish in 3 s$/);
    assert.ok(Date.now() - started < 30_000, `returned after ${Date.now() - started} ms`);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("the module test's parts register every test once between them", () => {
  const source = readFileSync(new URL("../tests/hooks/module.test.tsx", import.meta.url), "utf8");
  const wrapper = /^const PART = .*\n[\s\S]*?^const test = .*\n[\s\S]*?^}\n/m;
  const names = Array.from({ length: 10 }, (_, i) => `t${i}`);
  const ran = parts(source).map((part) => {
    const js = part.match(wrapper)[0].replace("(name: string, body: TestBody, timeoutMs = 30_000)", "(name, body, timeoutMs)").replace(" as never", "");
    const seen = [];
    new Function("kitTest", "settled", "names", `${js}\nfor (const name of names) test(name);`)((name) => seen.push(name), () => {}, names);
    return seen;
  });
  assert.ok(ran.length > 1 && ran.every((seen) => seen.length));
  assert.deepEqual(ran.flat().sort(), names);
  assert.throws(() => parts("no such line"), /PART/);
});

test("a stopped module test ends the claude it started, and each run has a log of its own", { skip: process.platform === "win32" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-stopped-"));
  try {
    const pids = join(dir, "pids");
    writeFileSync(join(hungClaude(dir), "claude"), `#!/bin/sh\n[ "$1" = --version ] && exit 0\necho $$ >> "${pids}"\nexec sleep 20\n`, { mode: 0o755 });
    const env = { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}` };
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 1500);
    const started = Date.now();
    const runs = await Promise.all([1, 2].map(() => moduleTest({ env, signal: stop.signal })));
    assert.ok(Date.now() - started < 15_000, `the stopped runs went on for ${Math.round((Date.now() - started) / 1000)} s`);
    for (const pid of readFileSync(pids, "utf8").trim().split("\n")) assert.throws(() => process.kill(Number(pid), 0), { code: "ESRCH" });
    assert.notEqual(...runs.map((run) => /whole log: (.*)$/.exec(run.verdict)[1]));
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
