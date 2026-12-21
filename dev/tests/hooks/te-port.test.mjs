// Fixes in the JavaScript port of TokenEconomizer (plugin/hooks/lib/te/), each against the Python it ports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { toolCall } from "../../../plugin/hooks/lib/te/call.mjs";
import { config } from "../../../plugin/hooks/lib/te/config.mjs";
import { limits } from "../../../plugin/hooks/lib/te/envelope.mjs";
import { matchesGlob } from "../../../plugin/hooks/lib/te/py.mjs";
import { fold, openTurn } from "../../../plugin/hooks/lib/te/turn.mjs";
import { inPython, needsPython } from "./python.mjs";

// A judge job is two model calls in a row, the verdict and then the redirect, each up to sidecall.TIMEOUT_S = 180.
test("a judge job inside its two 180 s calls is waited for, since asking again pays for the same verdict twice", () => {
  for (const [age, asks] of [[350, 0], [450, 1]]) {
    const g = openTurn("k");
    g.st.turns = 30;
    g.st.repeated_fail_sigs = 4;
    g.st.error_outputs = 6;
    g.judge_pending = { id: "J", since: 1000, segment: 0 };
    let asked = 0;
    const judge = { poll: () => undefined, start: () => (asked++, "J2") };
    fold(g, toolCall({ tool_name: "Bash", tool_input: { command: "npm test" }, error: "Exit code 1\nFAIL" }, []), { limits: limits({}, "default", {}), judge, now: 1000 + age });
    assert.equal(asked, asks, `a verdict ${age} s old`);
  }
});

// Python's float() and int() read more than a digit run: a sign, `_` between digits, any script's digits, an exponent, inf and nan.
const NUMBERS = [
  "2", "2.0", "2.", ".5", "+3", "-3", " 4 ", "\t4\n", "1e1", "1E1", "1e+1", "1e-1", "1_0", "1__0", "_1", "1_", "1_0.5", "1.5_5", "1e1_0", "0x10", "0b1", "1,5", "1 0", "",
  "\u0661\u0660", "\u0663", "\uff11\uff10", "\u0967\u0968.\u0969", "\u00b2", "\u2155", "nan", "inf", "-inf", "Infinity", "1e999", "1e-999", "007", "0.0", "1.0e0", "1e", ".e1", "5\u00a0", "\u20035",
  2, 2.5, 0, 1e21, true, false, null, [3], { a: 1 },
];

test("a setting's number is read as TokenEconomizer's Python reads it", needsPython, () => {
  const cases = NUMBERS.flatMap((v) => [{ loopguard_nudges: v }, { loopguard_thresholds: { min_turns: v, stagnation: v, envelope_margin: v, judge_confidence: v } }, { "loopguard.edit_churn": v, "spiral.backstop_mult": v }]);
  const found = inPython(
    `import json, sys, tempfile, os
from tokeneconomizer.plugin.config import load_config
out = []
with tempfile.TemporaryDirectory() as d:
    for doc in json.load(sys.stdin):
        with open(os.path.join(d, "config.json"), "w") as fh: json.dump(doc, fh)
        c = load_config(d, d, {})
        out.append({"loopguard_nudges": c.loopguard_nudges, "loopguard_thresholds": c.loopguard_thresholds})
print(json.dumps(out))`,
    cases,
  );
  cases.forEach((c, i) => {
    const { loopguard_nudges, loopguard_thresholds } = config(c, undefined, {});
    assert.deepEqual({ loopguard_nudges, loopguard_thresholds }, found[i], JSON.stringify(c));
  });
});

test("a glob of many stars that cannot match answers at once, as Python's fnmatch does", () => {
  const start = performance.now();
  assert.equal(matchesGlob("a".repeat(30), "*a".repeat(10) + "*b"), false);
  assert.equal(matchesGlob("a".repeat(30) + "b", "*a".repeat(10) + "*b"), true);
  assert.equal(matchesGlob("ab".repeat(20), "*a*a*a*a*a*a*a*a*a*a*a*a*c"), false);
  const took = performance.now() - start;
  assert.ok(took < 500, `${Math.round(took)} ms`);
});

test("a cache read counts at the model's own share of input", needsPython, () => {
  const models = ["claude-opus-5-6", "claude-sonnet-5-6", "anthropic/claude-sonnet-5.6", "claude-opus-5-5", "claude-fable-5-2", "claude-opus-5"];
  const found = inPython(`import json, sys
from tokeneconomizer.pricing import weights_for
print(json.dumps([weights_for({"model": m})["cache_read"] for m in json.load(sys.stdin)]))`, models);
  assert.deepEqual(found, [0.05, 0.05, 0.05, 0.05, 0.025, 0.1]);
});
