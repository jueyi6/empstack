import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { Facts, Trust } from "../lean/ir.ts";
import { contract } from "../lean/passes/contract.ts";
import { analyzeTrust } from "../lean/passes/trust.ts";
import { compileLean } from "../lean/pipeline.ts";
import { type Branch, chain, decl, factsOf, proofOf, randomFacts } from "./lean-facts.ts";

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

// The entries in every array, set and map that trust holds, each shared object
// once. paths is left out: report.md lists every path, so it grows with the report.
const heldBesidesPaths = (trust: Trust): number => {
  const seen = new Set<object>();
  let count = 0;
  const walk = (value: unknown): void => {
    if (typeof value !== "object" || value === null || seen.has(value)) return;
    seen.add(value);
    const collection = value instanceof Map || value instanceof Set || Array.isArray(value);
    const items = value instanceof Map ? [...value.values()] : collection ? [...value] : Object.values(value);
    if (collection) count += items.length;
    for (const item of items) walk(item);
  };
  for (const [field, value] of Object.entries(trust)) if (field !== "paths") walk(value);
  return count;
};

test("the trust pass holds each doubt once, not once per lemma above it", () => {
  const n = 1000;
  const held = heldBesidesPaths(analyzeTrust(contract(chain(n, 1))));
  assert.ok(held < 10 * n, `${held} entries for a ${n}-lemma chain with a sorry in each`);
});

test("a lemma chain 5,000 deep compiles without a stack overflow", () => {
  const { exit, files } = compileLean(chain(5000));
  assert.equal(exit, 1);
  assert.match(files.get("report.md") ?? "", /unproven/);
});

test("a sorry in another module of the package names that module and covers no step of this file", () => {
  // The gap sits at 10:5 of Other's file. Step 0 spans 10:2-10:20 of M.lean, so the
  // shared numbers say nothing about step 0, and the gap's place in this proof stays unknown.
  const helper = decl("Other.helper", ["sorryAx"], {
    kind: "def",
    visible: false,
    isUserDef: true,
    module: "Other",
    sorries: [{ synthetic: false, at: { line: 10, column: 5 } }],
  });
  const { report, files } = compileLean(
    factsOf([decl("T", ["Other.helper", "Lib.gap"]), helper], [[], ["Lib.gap"]]),
  );
  assert.match(report, /^\d+\. unproven gap \(sorry\) in Other\.helper \(module Other, 10:5\): T$/m);
  assert.doesNotMatch(files.get("proof.mmd") ?? "", /Proven/);
});

test("a file error counts against a target that has no source range of its own", () => {
  // Without the target's range, Extract.lean keeps every file message and writes the
  // placeholder span 1:0-1:0.
  const facts = factsOf([decl("T", [])], [], [
    { severity: "error", at: { line: 40, column: 0 }, text: "boom" },
  ]);
  const { exit, report } = compileLean({
    ...facts,
    targetSpan: { line: 1, column: 0, endLine: 1, endColumn: 0 },
  });
  assert.equal(exit, 1);
  assert.match(report, /^Audit findings: failing steps\.$/m);
  assert.match(report, /^- error at 40:0: boom$/m);
});

// n nested case splits, each with one branch that is done at once: 2n + 1 blocks.
const splits = (n: number, end: Branch = { goal: "last", tactic: "exact last" }): Branch =>
  n === 0
    ? end
    : { goal: `g${n}`, tactic: `cases h${n}`, into: [splits(n - 1, end), { goal: `side ${n}`, tactic: `exact s${n}` }] };

const blocksDrawn = (facts: Facts): string =>
  compileLean(facts).report.match(/Proof blocks: \d+ drawn of \d+/)?.[0] ?? "";

test("a proof just over the cap loses just enough blocks to fit it", () => {
  assert.equal(blocksDrawn(proofOf(splits(19))), "Proof blocks: 39 drawn of 39");
  assert.equal(blocksDrawn(proofOf(splits(20))), "Proof blocks: 39 drawn of 41");
  assert.equal(blocksDrawn(proofOf(splits(30))), "Proof blocks: 39 drawn of 61");
});

test("letters of any script stay readable in the chart's text", () => {
  const { files } = compileLean(proofOf({ goal: "∀ 수 : ℕ, 수 ≤ 수 + 1 ∧ 0 < ℝ", tactic: "exact 증명" }), {
    tactics: true,
  });
  const chart = files.get("proof.mmd") ?? "";
  assert.ok(chart.includes('"⊢ ∀ 수 : ℕ, 수 ≤ 수 + 1 ∧ 0 #60; ℝ<br/>────────<br/>exact 증명"'), chart);
});
