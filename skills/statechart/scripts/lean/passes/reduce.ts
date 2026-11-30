import {
  edgeKey,
  type Lemma,
  type LemmaGraph,
  must,
  postorder,
  type Through,
  type Trust,
} from "../ir.ts";

export function reduceLemmas(input: { graph: LemmaGraph; trust: Trust }): LemmaGraph {
  const { graph, trust } = input;
  const protectedEdges = new Set<string>();
  for (const entry of trust.paths) {
    for (let i = 0; i + 1 < entry.path.length; i++) {
      protectedEdges.add(edgeKey({ from: entry.path[i], to: entry.path[i + 1] }));
    }
  }

  // A lemma reaches only lemmas lower than itself, where a lemma's height is its
  // longest edge path down. A lemma that just one lemma uses through some kind of
  // edge cannot be reached another way through that kind.
  const height = new Map<string, number>();
  postorder(graph.lemmas, graph.lemmas.keys(), (name) => {
    let h = 0;
    for (const edge of graph.lemmas.get(name)?.to ?? []) h = Math.max(h, must(height, edge.name) + 1);
    height.set(name, h);
  });
  const users = new Map<string, number>();
  for (const lemma of graph.lemmas.values())
    for (const { through, name } of lemma.to) {
      const key = `${through}\0${name}`;
      users.set(key, (users.get(key) ?? 0) + 1);
    }

  // The targets that another of the targets reaches through `through` edges.
  const reachedFromSiblings = (targets: string[], through: Through): Set<string> => {
    let top = 0;
    for (const t of targets) top = Math.max(top, must(height, t));
    const wanted = new Set<string>();
    let floor = top;
    for (const t of targets)
      if (must(height, t) < top && must(users, `${through}\0${t}`) > 1) {
        wanted.add(t);
        floor = Math.min(floor, must(height, t));
      }
    const found = new Set<string>();
    const stepsFrom = (name: string) =>
      (graph.lemmas.get(name)?.to ?? []).filter((e) => e.through === through).map((e) => e.name);
    const stack = wanted.size ? targets.flatMap(stepsFrom) : [];
    const seen = new Set<string>();
    while (stack.length > 0 && found.size < wanted.size) {
      const name = stack.pop()!;
      if (seen.has(name)) continue;
      seen.add(name);
      if (wanted.has(name)) found.add(name);
      if (must(height, name) > floor) stack.push(...stepsFrom(name));
    }
    return found;
  };

  const lemmas = new Map<string, Lemma>();
  let reducedEdges = graph.reducedEdges;

  for (const [name, lemma] of graph.lemmas) {
    const redundant = new Set<string>();
    for (const through of ["proof", "definition"] as const) {
      const targets = lemma.to.filter((e) => e.through === through).map((e) => e.name);
      if (targets.length > 1)
        for (const t of reachedFromSiblings(targets, through)) redundant.add(t);
    }
    const kept: { name: string; through: Through }[] = [];
    for (const edge of lemma.to) {
      if (redundant.has(edge.name) && !protectedEdges.has(edgeKey({ from: name, to: edge.name })))
        reducedEdges++;
      else kept.push(edge);
    }
    lemmas.set(name, { ...lemma, to: kept });
  }

  return { target: graph.target, lemmas, reducedEdges };
}
