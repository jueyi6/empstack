import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { inspect } from "node:util";
import { parseFacts } from "../lean/frontends/facts.ts";
import { checkLeanView } from "../lean/frontends/view.ts";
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

// Facts Extract.lean wrote for cases/Cases.lean. lean-extract.test.ts compares them with a real Lean's.
const recorded = (theorem: string): Facts =>
  parseFacts(fs.readFileSync(path.join(import.meta.dirname, "cases", `${theorem}.json`), "utf8"));

// The boxes of proof.mmd, each as its text and classes, and its arrows between those texts.
const proofDrawn = (facts: Facts): { boxes: string[]; arrows: string[] } => {
  const lines = (compileLean(facts).files.get("proof.mmd") ?? "").split("\n").map((line) => line.trim());
  const text = new Map<string, string>();
  const classes = new Map<string, string[]>();
  const arrows: string[] = [];
  for (const line of lines) {
    const box = line.match(/^(b\d+)[([{]+"(.*)"[)\]}]+$/);
    if (box) text.set(box[1], box[2].replaceAll("<br/>", " | "));
    const cls = line.match(/^class (b\d+) (\w+)$/);
    if (cls) classes.set(cls[1], [...(classes.get(cls[1]) ?? []), cls[2]]);
    const arrow = line.match(/^(b\d+) (-->|==>)(?:\|"(.*)"\|)? (b\d+)$/);
    if (arrow) arrows.push(`${arrow[1]} ${arrow[2]} ${arrow[4]}${arrow[3] ? ` ${arrow[3]}` : ""}`);
  }
  return { boxes: [...text].map(([id, t]) => `${id} ${(classes.get(id) ?? []).join(" ")}: ${t}`), arrows };
};

const bar = "────────";
const cases = {
  Clean: {
    says: "Clean. Closed proof resting on no axioms.",
    boxes: [
      "b0 goalRoot: 0 + a = b ∧ b = 0 + a",
      `b1 closed: 0 + a = b | ${bar} | uses addZero | Proven`,
      `b2 closed: b = 0 + a | ${bar} | uses addZero | Proven`,
    ],
    arrows: ["b0 --> b1 left", "b0 --> b2 right"],
  },
  // The one-step proof of `zero` belongs to the box that states it.
  Inline: {
    says: "Clean. Closed proof resting on no axioms.",
    boxes: [
      "b0 goalRoot: 0 + n = n ∧ n = n | + zero : 0 + n = n",
      `b1 closed: 0 + n = n | ${bar} | Proven`,
      `b2 closed: n = n | ${bar} | Proven`,
    ],
    arrows: ["b0 --> b1 left", "b0 --> b2 right"],
  },
  WithSorry: {
    says: "Audit findings: 1 unproven path.",
    boxes: [
      "b0 goalRoot: n #60; n + 1 ∧ 0 + n = n",
      `b1 restsOn: n #60; n + 1 | ${bar} | uses gap | Depends on unproven gap`,
      `b2 closed: 0 + n = n | ${bar} | uses addZero | Proven`,
    ],
    arrows: ["b0 ==> b1 left", "b0 --> b2 right"],
  },
  // Two alike branches fold into one box, but never when they hold a gap.
  TwoGaps: {
    says: "Audit findings: 2 unproven paths.",
    boxes: [
      "b0 goalRoot: p ∧ p",
      `b1 sorry: p | ${bar} | Unproven gap (sorry)`,
      `b2 sorry: p | ${bar} | Unproven gap (sorry)`,
    ],
    arrows: ["b0 ==> b1 left", "b0 ==> b2 right"],
  },
  NativeDecide: {
    says: "Audit findings: 1 unproven path.",
    boxes: [`b0 goalRoot restsOn: 12345 #42; 6789 = 83810205 | ${bar} | Depends on native_decide`],
    arrows: [],
  },
  CustomAxiom: {
    says: "Audit findings: 1 unproven path.",
    boxes: [`b0 goalRoot restsOn: n #42; 0 = 0 | ${bar} | uses oracle | Depends on custom axiom`],
    arrows: [],
  },
  OpenGoal: {
    says: "Audit findings: 1 unproven path, failing steps.",
    boxes: [
      "b0 goalRoot: p ∧ (p ∨ q)",
      "b1 : p",
      `b2 error: p ∨ q | ${bar} | Failing step: unsolved goals`,
    ],
    arrows: ["b0 --> b1 left", "b0 ==> b2 right"],
  },
};

for (const [theorem, { says, boxes, arrows }] of Object.entries(cases)) {
  test(`the verdict and proof chart of the recorded theorem ${theorem}`, () => {
    const { exit, report } = compileLean(recorded(theorem));
    assert.equal(report.split("\n")[2], says);
    assert.equal(exit, says.startsWith("Clean") ? 0 : 1);
    assert.deepEqual(proofDrawn(recorded(theorem)), { boxes, arrows });
  });
}

test("a view cannot hide a lemma that is not proven", () => {
  const hides = (name: string) =>
    checkLeanView({ lemma: (l: { name: string }) => (l.name === name ? { hide: true } : undefined) }, inspect);
  for (const [theorem, name, why] of [
    ["WithSorry", "gap", /has an unproven gap/],
    ["CustomAxiom", "oracle", /custom axiom/],
    ["NativeDecide", "NativeDecide._native.native_decide.ax_1", /unchecked native code/],
  ] as const) {
    assert.throws(() => compileLean(recorded(theorem), { view: hides(name) }), why);
  }
  const { exit, report } = compileLean(recorded("WithSorry"), { view: hides("addZero") });
  assert.equal(exit, 1);
  assert.match(report, /view hides 1 supporting lemma/);
});

test("axioms that differ from those Lean lists stop the run", () => {
  const facts = recorded("CustomAxiom");
  assert.throws(() => compileLean({ ...facts, axioms: [] }), /Axiom check failed .*extra \[oracle\]/);
  assert.throws(
    () => compileLean({ ...facts, axioms: ["oracle", "sorryAx"] }),
    /Axiom check failed .*missing \[sorryAx\]/,
  );
});

test("a proof tree that disagrees with Lean's goals stops the run", () => {
  const facts = recorded("Clean");
  const withGoal = (id: number, more: object): Facts => ({
    ...facts,
    script: { ...facts.script!, goals: facts.script!.goals.map((g) => (g.id === id ? { ...g, ...more } : g)) },
  });
  assert.throws(() => compileLean(withGoal(2, { final: "open" })), /goal 2 is closed by step 5 but remains open/);
  const cut = { ...facts, script: { ...facts.script!, events: facts.script!.events.slice(0, 2) } };
  assert.throws(() => compileLean(cut), /leaf goal 2 is proved .* but has no closing step/);
});

test("an open goal is a finding, and a trimmed chart still shows the way to it", () => {
  const open = proofOf(splits(30, { goal: "last" }));
  const { exit, report } = compileLean(open);
  assert.equal(exit, 1);
  assert.match(report, /^Audit findings: open goals\.$/m);
  const { boxes } = proofDrawn(open);
  assert.ok(boxes.some((box) => box.endsWith(`open: last | ${bar} | Open goal`)), boxes.join("\n"));
});

test("a summary box says all proven only when the whole proof is", () => {
  // Two subtrees too big to draw both; the second one can end in an open goal.
  const two = (end: Branch) =>
    proofDrawn(proofOf({ goal: "top", tactic: "constructor", into: [splits(15), splits(15, end)] })).boxes.filter(
      (box) => box.includes(" stub: "),
    );
  const proven = two({ goal: "other", tactic: "exact other" });
  assert.deepEqual(proven.map((box) => box.replace(/^b\d+ /, "")), ["stub: 25 steps, 13 cases, all proven"]);
  const besideOpen = two({ goal: "last" });
  assert.ok(besideOpen.length > 0);
  for (const box of besideOpen) assert.doesNotMatch(box, /proven/);
});
