import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { compileLean } from "../lean/pipeline.ts";
import { chain, randomFacts } from "./lean-facts.ts";

const outputOf = (seed: number) => {
  try {
    const { exit, files } = compileLean(randomFacts(seed));
    return { exit, files: Object.fromEntries(files) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
};

// The digest of compileLean's files, exit codes, and errors on 500 small random
// graphs, taken before the lemma passes stopped recursing and stopped keeping every
// reach set. A pass that changes any output changes it.
test("the Lean pipeline's output on small graphs stays as pinned", () => {
  const hash = createHash("sha256");
  for (let seed = 1; seed <= 500; seed++) hash.update(`${JSON.stringify(outputOf(seed))}\n`);
  assert.equal(hash.digest("hex"), "f58f27614efd409225554b5de8cc23c1e0cef25adb528c7ab811c8f4bd2a8dd9");
});

test("a lemma chain 5,000 deep compiles without a stack overflow", () => {
  const { exit, files } = compileLean(chain(5000));
  assert.equal(exit, 1);
  assert.match(files.get("report.md") ?? "", /unproven/);
});
