// lib/te/config.mjs against TokenEconomizer's config.py on made-up config files and environments.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isSet } from "../../../plugin/hooks/lib/paths.mjs";
import { config } from "../../../plugin/hooks/lib/te/config.mjs";
import { inPython, needsPython } from "./python.mjs";

const KEYS = ["loopguard_single_pass", "claude_paid_effort", "enabled", "shadow", "mode", "microskills", "inject", "toolprune", "untool", "loopguard", "spiral", "loopguard_aggr", "spiral_aggr", "loopguard_nudges", "spiral_nudges", "repomap", "local_model", "local_roles", "tool_roles", "loopguard.min_turns", "spiral.min_turns", "spiral.stagnation", "loopguard.nonsense", "loopguard_thresholds", "spiral_thresholds", "paid", "unknown"];
const VALUES = [
  true, false, 0, 1, 2, 2.5, -1, "on", "OFF", " yes ", "1", "3", "", "x", null, [], "nudge", "stop", "Guard", "propose", "auto", "start", "envfacts", "envfacts+distiller", "aggressive", "conservative", "headless", "fm", "high", "judge, nudge", ["proposer"], ["judge", "x"],
  "mcp__a__*=edit, Run=SHELL", ["b=read"], "c=write", "=edit", { min_turns: 7, stagnation: "0.4", envelope_pct: 120, judge_confidence: true }, { backstop_mult: "1e1", edit_churn: 3.5, bad: 1 }, "0.5",
];
const SHOWN = ["loopguard_single_pass", "paid_model", "claude_paid_model", "claude_paid_effort", "enabled", "shadow", "mode", "microskills", "toolprune", "loopguard", "loopguard_aggr", "loopguard_nudges", "repomap", "local_model", "local_roles", "loopguard_thresholds"];

const cases = [[{ paid_model: " sonnet ", claude_paid_effort: "low" }, { claude_paid_model: "opus", claude_paid_effort: "" }, {}], [{ paid_model: "sonnet" }, {}, { TE_PAID_MODEL: "opus", TE_CLAUDE_PAID_MODEL: "fable", TE_CLAUDE_PAID_EFFORT: "max", TE_LOOPGUARD_SINGLE_PASS: "1" }]];
for (const key of KEYS) for (const value of VALUES) cases.push([{ [key]: value }, {}, {}]);
for (let i = 0; i < 400; i++) {
  const source = (n) => Object.fromEntries(Array.from({ length: n }, (_, k) => [KEYS[(i * 7 + k * 11 + n) % KEYS.length], VALUES[(i * 13 + k * 5 + n) % VALUES.length]]));
  const env = { TE_LOOPGUARD: ["", "guard", "off"][i % 3], TE_SPIRAL: ["on", "nonsense"][i % 2], TE_TOOL_ROLES: ["", "z=edit"][i % 2], TE_LOOPGUARD_THRESHOLDS: ["", "{", '{"min_turns": 9}'][i % 3], TE_SPIRAL_THRESHOLDS: '{"min_turns": 4}' };
  cases.push([source(3), source(4), i % 4 ? env : {}]);
}

test("the settings come out of the files and the environment as TokenEconomizer's Python reads them", needsPython, () => {
  const found = inPython(
    `import json, os, sys, tempfile
from tokeneconomizer.plugin.config import load_config
from tokeneconomizer.trace.calls import TOOL_ROLES, parse_tool_role
out = []
with tempfile.TemporaryDirectory() as d:
    repo = os.path.join(d, "repo")
    os.mkdir(repo)
    for first, second, env in json.load(sys.stdin):
        for path, doc in ((d, first), (repo, second)):
            with open(os.path.join(path, "config.json"), "w") as fh: json.dump(doc, fh)
        c = load_config(d, repo, env)
        roles = [[p, TOOL_ROLES[r]] for p, r in map(parse_tool_role, c.tool_roles)]
        out.append({**{k: getattr(c, k) for k in ${JSON.stringify(SHOWN)}}, "tool_roles": roles})
print(json.dumps(out))`,
    cases,
  );
  cases.forEach((c, i) => assert.deepEqual(config(...c), found[i], JSON.stringify(c)));
});

test("TE_DISABLE turns TokenEconomizer off for exactly the values its Python reads as set", needsPython, () => {
  const values = ["1", "true", "TRUE", "Yes", "on", " on ", "\ttrue\n", "\v1\f", "", "0", "no", "off", "false", "1 1", "truee", "y", "onn"];
  const off = inPython(
    `import json, sys, tempfile
from tokeneconomizer.plugin.config import load_config
with tempfile.TemporaryDirectory() as d:
    print(json.dumps([not load_config(d, d, {"TE_DISABLE": v}).enabled for v in json.load(sys.stdin)]))`,
    values,
  );
  assert.deepEqual(values.map(isSet), off);
});
