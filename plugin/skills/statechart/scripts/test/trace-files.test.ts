import assert from "node:assert/strict";
import { test } from "node:test";
import type { CheckResult, CheckedView, Rule, Verdict } from "../ir.ts";
import { compile } from "../pipeline.ts";

const broken = (rule: Rule): Verdict => ({
  rule,
  outcome: "broken",
  messages: [`${rule.name} trace\n`],
});

const resultOf = (rules: Verdict[]): CheckResult => ({
  spec: {
    module: "M",
    variables: [],
    invariants: rules.map((v) => v.rule.name),
    properties: [],
    deadlock: false,
    written: [],
    folder: ".",
  },
  graph: { states: new Map(), steps: [] },
  paths: [],
  rules,
  properties: [],
  exit: 1,
  stop: undefined,
  drawing: undefined,
  states: { distinct: 0, initial: 0, complete: false, cut: false },
  messages: [],
});

const text = (parts: Iterable<string | Uint8Array>) => {
  let s = "";
  for (const p of parts) s += typeof p === "string" ? p : Buffer.from(p).toString();
  return s;
};

test("rules whose names differ only in case get trace files that differ on any disk", () => {
  const rules = [broken({ kind: "invariant", name: "Inv" }), broken({ kind: "invariant", name: "INV" })];
  const { report, files } = compile(resultOf(rules), {} as CheckedView);
  const names = [...files.keys()];
  assert.equal(new Set(names.map((n) => n.toLowerCase())).size, names.length, names.join(", "));
  const named = [...report.matchAll(/tlc-\S+\.out/g)].map((m) => m[0]);
  assert.equal(named.length, 2);
  for (const [i, name] of named.entries()) {
    const file = files.get(name);
    assert.ok(file, `the report names ${name}, which the command does not write`);
    assert.match(text(file), new RegExp(`^${rules[i].rule.name} trace`));
  }
});
