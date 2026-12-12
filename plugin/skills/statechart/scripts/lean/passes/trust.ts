import {
  byText,
  type Doubt,
  doubtKey,
  type DoubtKind,
  isNativeAxiom,
  isStandardAxiom,
  type Lemma,
  type LemmaGraph,
  must,
  postorder,
  type Trust,
} from "../ir.ts";

function dedupeDoubts(items: Iterable<Doubt>): Doubt[] {
  const seen = new Map<string, Doubt>();
  for (const item of items) {
    const key = doubtKey(item);
    if (!seen.has(key)) seen.set(key, item);
  }
  return [...seen.entries()].sort(([a], [b]) => byText(a, b)).map(([, d]) => d);
}

function ownDoubtsOf(lemma: Lemma): Doubt[] {
  const out: Doubt[] = [];
  for (const s of lemma.sorries) {
    out.push({
      kind: s.synthetic ? "error" : "sorry",
      in: s.in,
      at: s.at,
      ...(s.module !== undefined ? { module: s.module } : {}),
    });
  }
  for (const ax of lemma.axioms) {
    if (ax === "sorryAx") {
      if (lemma.sorries.length === 0)
        out.push({ kind: "sorry", in: lemma.decl.userName, at: undefined });
      continue;
    }
    if (isStandardAxiom(ax)) continue;
    if (isNativeAxiom(ax)) out.push({ kind: "native", name: ax });
    else out.push({ kind: "axiom", name: ax });
  }
  return dedupeDoubts(out);
}

export function analyzeTrust(graph: LemmaGraph): Trust {
  const own = new Map<string, Doubt[]>();
  for (const [name, lemma] of graph.lemmas) own.set(name, ownDoubtsOf(lemma));

  const belowKinds = new Map<string, Set<DoubtKind>>();
  postorder(graph.lemmas, graph.lemmas.keys(), (name) => {
    const kinds = new Set<DoubtKind>();
    for (const d of own.get(name) ?? []) kinds.add(d.kind);
    for (const edge of graph.lemmas.get(name)?.to ?? []) {
      for (const kind of must(belowKinds, edge.name)) kinds.add(kind);
    }
    belowKinds.set(name, kinds);
  });

  const below = (name: string): Doubt[] => {
    const doubts: Doubt[] = [];
    const seen = new Set<string>([name]);
    const stack = [name];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      for (const d of own.get(cur) ?? []) doubts.push(d);
      for (const edge of graph.lemmas.get(cur)?.to ?? []) {
        if (seen.has(edge.name)) continue;
        seen.add(edge.name);
        stack.push(edge.name);
      }
    }
    return dedupeDoubts(doubts);
  };

  const parent = new Map<string, string | undefined>([[graph.target, undefined]]);
  const order: string[] = [graph.target];
  let idx = 0;
  while (idx < order.length) {
    const cur = order[idx++];
    const lemma = graph.lemmas.get(cur);
    if (!lemma) continue;
    const nextNames = lemma.to.map((e) => e.name).sort(byText);
    for (const next of nextNames) {
      if (parent.has(next)) continue;
      parent.set(next, cur);
      order.push(next);
    }
  }

  const pathTo = (node: string): string[] => {
    const rev: string[] = [];
    let cur: string | undefined = node;
    while (cur !== undefined) {
      rev.push(cur);
      cur = parent.get(cur);
    }
    return rev.reverse();
  };

  const seenPath = new Set<string>();
  const paths: { doubt: Doubt; path: string[] }[] = [];
  for (const node of order) {
    const doubts = own.get(node) ?? [];
    if (doubts.length === 0) continue;
    const path = pathTo(node);
    for (const doubt of doubts) {
      const key = doubtKey(doubt);
      if (seenPath.has(key)) continue;
      seenPath.add(key);
      paths.push({ doubt, path });
    }
  }

  paths.sort(
    (a, b) => a.path.length - b.path.length || byText(doubtKey(a.doubt), doubtKey(b.doubt)),
  );
  return { own, belowKinds, below, paths };
}
