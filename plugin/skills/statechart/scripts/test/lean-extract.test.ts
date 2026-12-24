import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parseFacts } from "../lean/frontends/facts.ts";
import { extractFactsBatch } from "../lean/run.ts";

// These run Extract.lean, which only a real Lean can do.
const skip = process.env.LEAN_SYSROOT ? false : "set LEAN_SYSROOT to a Lean of the supported version";

test("a file whose import fails is reported by that import", { skip }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lean-extract-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "Imp.lean");
  fs.writeFileSync(file, "import NoSuchModule\n\ntheorem foo (n : Nat) : n = n := by\n  rfl\n");
  await assert.rejects(extractFactsBatch({ file, theorems: ["foo"] }), (error: Error) => {
    assert.match(error.message, /NoSuchModule/);
    assert.doesNotMatch(error.message, /not found\. Candidates/);
    return true;
  });
});

test("the recorded facts are what Extract.lean writes for cases/Cases.lean", { skip }, async () => {
  const dir = path.join(import.meta.dirname, "cases");
  const theorems = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => path.basename(f, ".json"));
  const facts = await extractFactsBatch({ file: path.join(dir, "Cases.lean"), theorems });
  for (const [i, theorem] of theorems.entries()) {
    assert.deepEqual(facts[i], parseFacts(fs.readFileSync(path.join(dir, `${theorem}.json`), "utf8")));
  }
});
