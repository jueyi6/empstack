import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const statechart = path.join(import.meta.dirname, "..", "statechart.ts");

test("a missing spec stops the TLA+ run before it looks for TLC", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-cli-"));
  try {
    fs.writeFileSync(path.join(dir, "X.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv\n");
    const run = spawnSync(process.execPath, [statechart, "X.tla"], { cwd: dir, encoding: "utf8" });
    assert.equal(run.status, 2);
    assert.equal(run.stderr.trim(), "Cannot find the TLA+ spec X.tla.");
    assert.deepEqual(fs.readdirSync(dir), ["X.cfg"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
