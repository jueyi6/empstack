import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scriptsTypecheck } from "./scripts-typecheck.mjs";

function pkg(script) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-scripts-types-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", private: true, scripts: { typecheck: "node check.js" } }));
  writeFileSync(join(dir, "check.js"), script);
  return dir;
}

test("npm run typecheck failing fails the check with tsc's report, and passing passes it", () => {
  const dir = pkg("console.log('cli.test.ts(138,48): error TS2769: No overload matches this call.'); process.exit(2);");
  try {
    mkdirSync(join(dir, "node_modules", "typescript"), { recursive: true });
    assert.match(scriptsTypecheck(dir).failed, /cli\.test\.ts\(138,48\): error TS2769/);
    writeFileSync(join(dir, "check.js"), "");
    assert.deepEqual(scriptsTypecheck(dir), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("without typescript installed the check is skipped, not passed", () => {
  const dir = pkg("");
  try {
    assert.match(scriptsTypecheck(dir).skipped, /npm ci/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
