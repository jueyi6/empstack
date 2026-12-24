// Small TLA+ models twice over: the text TLC reads, and the same steps in code. fake-tlc.ts answers
// from the code, so the TLA+ half runs without Java. With TLA2TOOLS set, tlc.test.ts uses the text and the real TLC.
import type { CheckResult, Graph, Rule, Verdict } from "../ir.ts";

export type S = { [name: string]: string | number };
export type Model = {
  tla?: string;
  init: S[];
  next: { [action: string]: (s: S) => S | false };
  rules?: { [name: string]: (s: S) => boolean };
};

export const MODELS: { [name: string]: Model } = {
  // Its first value reads like a view's mistake.
  Unset: {
    tla: `---- MODULE Unset ----
VARIABLE phase
Init == phase = "undefined"
Set == phase = "undefined" /\\ phase' = "ready"
Next == Set
====
`,
    init: [{ phase: "undefined" }],
    next: { Set: (s) => s.phase === "undefined" && { phase: "ready" } },
  },
  // Playing needs a loaded file and a network.
  Player: {
    tla: `---- MODULE Player ----
VARIABLES phase, net
Init == phase = "idle" /\\ net = "off"
Load == phase = "idle" /\\ phase' = "loaded" /\\ UNCHANGED net
Play == phase = "loaded" /\\ net = "on" /\\ phase' = "playing" /\\ UNCHANGED net
Stop == phase = "playing" /\\ phase' = "idle" /\\ UNCHANGED net
Connect == net = "off" /\\ net' = "on" /\\ UNCHANGED phase
Drop == net = "on" /\\ net' = "off" /\\ UNCHANGED phase
Next == Load \\/ Play \\/ Stop \\/ Connect \\/ Drop
KnownPhase == phase \\in {"idle", "loaded", "playing"}
Quiet == phase # "playing"
====
`,
    init: [{ phase: "idle", net: "off" }],
    next: {
      Load: (s) => s.phase === "idle" && { ...s, phase: "loaded" },
      Play: (s) => s.phase === "loaded" && s.net === "on" && { ...s, phase: "playing" },
      Stop: (s) => s.phase === "playing" && { ...s, phase: "idle" },
      Connect: (s) => s.net === "off" && { ...s, net: "on" },
      Drop: (s) => s.net === "on" && { ...s, net: "off" },
    },
    rules: {
      KnownPhase: (s) => ["idle", "loaded", "playing"].includes(String(s.phase)),
      Quiet: (s) => s.phase !== "playing",
    },
  },
  // Nothing can happen after a refund.
  Order: {
    tla: `---- MODULE Order ----
VARIABLE phase
Init == phase = "cart"
Pay == phase = "cart" /\\ phase' = "paid"
Refund == phase = "paid" /\\ phase' = "refunded"
Next == Pay \\/ Refund
====
`,
    init: [{ phase: "cart" }],
    next: {
      Pay: (s) => s.phase === "cart" && { phase: "paid" },
      Refund: (s) => s.phase === "paid" && { phase: "refunded" },
    },
  },
  Korean: {
    init: [{ phase: "대기" }],
    next: {
      Pay: (s) => s.phase === "대기" && { phase: "결제" },
      Fail: (s) => s.phase === "대기" && { phase: "실패" },
    },
  },
};

type Node = { id: string; vars: S; start: boolean; depth: number; via?: { from: Node; action: string } };

// Every state in the order TLC's breadth-first search finds it, and every step.
export function explore({ init, next }: Model) {
  const nodes = new Map<string, Node>();
  const steps: { from: string; to: string; action: string }[] = [];
  const add = (vars: S, start: boolean, via?: Node["via"]) => {
    const text = JSON.stringify(vars);
    let node = nodes.get(text);
    if (!node) nodes.set(text, (node = { id: String(nodes.size + 1), vars, start, depth: via ? via.from.depth + 1 : 0, via }));
    return node.id;
  };
  for (const s of init) add(s, true);
  for (const from of nodes.values())
    for (const [action, take] of Object.entries(next)) {
      const to = take(from.vars);
      if (to) steps.push({ from: from.id, to: add(to, false, { from, action }), action });
    }
  return { nodes: [...nodes.values()], steps };
}

// What check() hands to compile() once TLC has run, for the invariants in the model's rules.
export function checked(model: Model): CheckResult {
  const { nodes, steps } = explore(model);
  const rules: Verdict[] = [];
  const states: Graph["states"] = new Map();
  for (const { id, vars, start } of nodes) states.set(id, { vars, start, breaks: [] });
  for (const [name, holds] of Object.entries(model.rules ?? {})) {
    const rule: Rule = { kind: "invariant", name };
    let outcome: Verdict["outcome"] = "holds";
    for (const s of nodes)
      if (!holds(s.vars)) {
        states.get(s.id)!.breaks.push(rule);
        outcome = "broken";
      }
    rules.push({ rule, outcome, messages: [] });
  }
  return {
    spec: {
      module: "M",
      variables: Object.keys(model.init[0]),
      invariants: rules.map((v) => v.rule.name),
      properties: [],
      deadlock: false,
      written: [],
      folder: ".",
    },
    graph: { states, steps },
    paths: undefined,
    rules,
    properties: [],
    exit: rules.some((v) => v.outcome === "broken") ? 1 : 0,
    stop: undefined,
    drawing: undefined,
    states: { distinct: nodes.length, initial: model.init.length, complete: true, cut: false },
    messages: [],
  };
}
