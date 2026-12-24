// Lean facts built in code, so the Lean passes run without Lean.
import type {
  Decl,
  Event,
  Facts,
  Goal,
  LemmaGraph,
  Message,
  Outside,
  SorryUse,
  Step,
} from "../lean/ir.ts";
import { contract } from "../lean/passes/contract.ts";

const OUTSIDE: Outside[] = [
  { name: "sorryAx", kind: "axiom", home: "Init.Prelude", axioms: ["sorryAx"] },
  { name: "Lib.thm", kind: "theorem", home: "Lib", axioms: ["propext"] },
  { name: "Lib.gap", kind: "theorem", home: "Lib", axioms: ["sorryAx"] },
  { name: "Lib.custom", kind: "axiom", home: "Lib", axioms: ["Lib.custom"] },
  { name: "Lean.ofReduceBool", kind: "axiom", home: "Init", axioms: ["Lean.ofReduceBool"] },
];

const span = { line: 1, column: 0, endLine: 1000, endColumn: 0 };

export const decl = (name: string, uses: string[], more: Partial<Decl> = {}): Decl => ({
  name,
  userName: name,
  kind: "theorem",
  visible: true,
  isUserDef: false,
  module: "M",
  line: 1,
  doc: undefined,
  statement: `${name} holds`,
  group: [name],
  uses,
  sorries: [],
  ...more,
});

// facts.axioms must match what the lemma graph reaches, or checkAxioms stops the run.
const withAxioms = (facts: Facts): Facts => {
  let graph: LemmaGraph;
  try {
    graph = contract(facts);
  } catch {
    return facts;
  }
  const axioms = new Set<string>();
  for (const lemma of graph.lemmas.values()) {
    if (lemma.decl.kind === "axiom") axioms.add(lemma.decl.name);
    for (const ax of lemma.axioms) axioms.add(ax);
  }
  return { ...facts, axioms: [...axioms] };
};

export const factsOf = (decls: Decl[], steps: string[][] = [], messages: Message[] = []): Facts => {
  const goals = steps.map((_, i) => ({
    id: i,
    tag: undefined,
    hyps: [],
    target: `goal ${i}`,
    final: "assigned" as const,
    closedBy: "proof" as const,
  }));
  const scriptSteps: Step[] = steps.map((names, i) => ({
    id: i,
    kind: "tactic",
    text: `exact step${i}`,
    span: { line: 10 + i, column: 2, endLine: 10 + i, endColumn: 20 },
    names,
  }));
  const facts: Facts = {
    format: 1,
    lean: "v4.34.1",
    file: "M.lean",
    module: "M",
    package: undefined,
    target: decls[0].name,
    targetSpan: span,
    axioms: [],
    decls,
    outside: OUTSIDE,
    script: steps.length
      ? {
          bodyText: "by",
          roots: steps.map((_, i) => ({ goal: i, where: "body" as const })),
          goals,
          hyps: [],
          steps: scriptSteps,
          events: steps.map((_, i) => ({
            step: i,
            before: [i],
            after: [],
            assigned: [i],
            declared: [],
            reach: [],
            children: [],
          })),
        }
      : undefined,
    messages,
  };
  return withAxioms(facts);
};

// target -> L1 -> L2 -> ... -> Ln, each lemma also using the one after next.
// Every `every`th lemma leaves a sorry.
export const chain = (n: number, every = 50): Facts => {
  const name = (i: number) => (i ? `L${i}` : "Target");
  const decls: Decl[] = [];
  for (let i = 0; i <= n; i++) {
    const uses = [i + 1, i + 2].filter((j) => j <= n).map(name);
    const sorries: SorryUse[] = i && i % every === 0 ? [{ synthetic: false, at: undefined }] : [];
    if (sorries.length) uses.push("sorryAx");
    decls.push(decl(name(i), uses, { sorries }));
  }
  return factsOf(decls, [[name(1)], [name(n)]]);
};

// A seeded pseudo-random number generator, so a failing seed reruns the same graph.
export const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// A small graph of visible and hidden decls, edges mostly forward with a few back
// edges, sorries, errors, custom axioms, and a proof script that names some decls.
export const randomFacts = (seed: number): Facts => {
  const r = random(seed);
  const n = 3 + Math.floor(r() * 10);
  const names = Array.from({ length: n }, (_, i) => (i ? `D${i}` : "Target"));
  const pick = <T>(items: readonly T[]) => items[Math.floor(r() * items.length)];
  const decls = names.map((name, i) => {
    const uses = new Set<string>();
    for (let j = i + 1; j < n; j++) if (r() < 0.35) uses.add(names[j]);
    if (i > 1 && r() < 0.15) uses.add(names[1 + Math.floor(r() * (i - 1))]);
    if (r() < 0.2) uses.add(pick(OUTSIDE).name);
    const sorries: SorryUse[] = [];
    if (i && r() < 0.25) {
      sorries.push({ synthetic: r() < 0.3, at: r() < 0.5 ? { line: i, column: 4 } : undefined });
      if (r() < 0.8) uses.add("sorryAx");
    }
    return decl(name, [...uses], {
      kind: i && r() < 0.1 ? "axiom" : i && r() < 0.3 ? "def" : "theorem",
      visible: i === 0 || r() < 0.6,
      isUserDef: r() < 0.3,
      sorries,
    });
  });
  const steps = Array.from({ length: 1 + Math.floor(r() * 3) }, () =>
    [...names, ...OUTSIDE.map((o) => o.name)].filter(() => r() < 0.3),
  );
  const messages: Message[] =
    r() < 0.2 ? [{ severity: "error", at: { line: 10, column: 5 }, text: "type mismatch" }] : [];
  return factsOf(decls, steps, messages);
};

// A branch of a proof: its one tactic, then the branches that tactic splits into. An open
// branch has no tactic: its goal stays open.
export type Branch = { goal: string; tactic?: string; into?: Branch[] };

export const proofOf = (root: Branch): Facts => {
  const goals: Goal[] = [];
  const steps: Step[] = [];
  const events: Event[] = [];
  const add = (branch: Branch): number => {
    const open = branch.tactic === undefined;
    const id =
      goals.push({
        id: goals.length,
        tag: undefined,
        hyps: [],
        target: branch.goal,
        final: open ? "open" : "assigned",
        closedBy: open ? undefined : "proof",
      }) - 1;
    if (branch.tactic === undefined) return id;
    const line = 10 + steps.length;
    const step =
      steps.push({
        id: steps.length,
        kind: "tactic",
        text: branch.tactic,
        span: { line, column: 2, endLine: line, endColumn: 20 },
        names: [],
      }) - 1;
    const event: Event = { step, before: [id], after: [], assigned: [id], declared: [], reach: [], children: [] };
    events.push(event);
    event.after = event.declared = (branch.into ?? []).map(add);
    return id;
  };
  const goal = add(root);
  return {
    ...factsOf([decl("T", [])]),
    script: { bodyText: "by", roots: [{ goal, where: "body" }], goals, hyps: [], steps, events },
  };
};
