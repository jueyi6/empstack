import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { moduleTest } from "./module-test.mjs";

// A claude that answers --version and then takes far longer than the timeout to answer `plugin test`.
function hungClaude(dir) {
  mkdirSync(dir, { recursive: true });
  if (process.platform === "win32") writeFileSync(join(dir, "claude.cmd"), '@echo off\r\nif "%~1"=="--version" exit /b 0\r\nnode -e "setTimeout(() => {}, 20000)"\r\n');
  else writeFileSync(join(dir, "claude"), '#!/bin/sh\n[ "$1" = --version ] && exit 0\nexec sleep 20\n', { mode: 0o755 });
  return dir;
}

test("a claude plugin test that never finishes fails the module test at its timeout", () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-hung-"));
  try {
    const env = { ...process.env, PATH: `${hungClaude(dir)}${delimiter}${process.env.PATH}` };
    const started = Date.now();
    const result = moduleTest({ env, timeout: 3000 });
    assert.match(result.failed ?? "", /^claude plugin test did not finish in 3 s$/);
    assert.ok(Date.now() - started < 30_000, `returned after ${Date.now() - started} ms`);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
