import {
  type Block,
  type Decl,
  type Doubt,
  doubtKey,
  type DoubtKind,
  type Event,
  type Facts,
  type Goal,
  type GoalId,
  hasSubtreeMark,
  isNativeAxiom,
  isStandardAxiom,
  type Outside,
  type ProofTree,
  type RootBlock,
  type Script,
  spanContainsPlace,
  spanSize,
  type Step,
  type StepId,
  type Trust,
} from "../ir.ts";

function innermostStepAt(
  steps: readonly Step[],
  at: { line: number; column: number },
): StepId | undefined {
  let best: Step | undefined;
  let bestSize = Number.MAX_SAFE_INTEGER;
  for (const s of steps) {
    if (!spanContainsPlace(s.span, at)) continue;
    const sz = spanSize(s.span);
    if (sz < bestSize) {
      best = s;
      bestSize = sz;
    }
  }
  return best?.id;
}

function collectEvents(events: readonly Event[], out: Event[]): void {
  for (const ev of events) {
    out.push(ev);
    collectEvents(ev.children, out);
  }
}

type TaintEntry = {
  kinds: Set<DoubtKind>;
  keys: Set<string>;
};

function addTaintEntry(
  map: Map<string, TaintEntry>,
  name: string,
  kinds: Iterable<DoubtKind>,
  keys: Iterable<string>,
): void {
  let entry = map.get(name);
  if (!entry) {
    entry = { kinds: new Set<DoubtKind>(), keys: new Set<string>() };
    map.set(name, entry);
  }
  for (const k of kinds) entry.kinds.add(k);
  for (const key of keys) entry.keys.add(key);
}

function buildAllTaint(
  facts: Facts,
  trust: Trust,
  targetDoubtKinds: ReadonlySet<DoubtKind>,
  targetDoubtKeys: ReadonlySet<string>,
  stepNames: ReadonlySet<string>,
): Map<string, TaintEntry> {
  const declByName = new Map<string, Decl>();
  for (const d of facts.decls) declByName.set(d.name, d);
  const outsideByName = new Map<string, Outside>();
  for (const o of facts.outside) outsideByName.set(o.name, o);
  const targetUserName = declByName.get(facts.target)?.userName ?? facts.target;

  const taint = new Map<string, TaintEntry>();

  // The caller reads taint only at names a step uses, so only they need the lemma graph's doubts.
  for (const name of stepNames) {
    const doubts = trust.below(name);
    if (doubts.length === 0) continue;
    addTaintEntry(
      taint,
      name,
      doubts.map((d) => d.kind),
      doubts.map((d) => doubtKey(d)),
    );
  }

  for (const o of facts.outside) {
    const kinds = new Set<DoubtKind>();
    const keys = new Set<string>();
    for (const ax of o.axioms) {
      if (ax === "sorryAx") {
        kinds.add("sorry");
        if (o.name !== "sorryAx") {
          keys.add(doubtKey({ kind: "sorry", in: `${o.name} (${o.home})`, at: undefined }));
        }
      } else if (isStandardAxiom(ax)) continue;
      else if (isNativeAxiom(ax)) {
        kinds.add("native");
        keys.add(doubtKey({ kind: "native", name: ax }));
      } else {
        kinds.add("axiom");
        keys.add(doubtKey({ kind: "axiom", name: ax }));
      }
    }
    if (kinds.size > 0) addTaintEntry(taint, o.name, kinds, keys);
  }

  const directDeclTaint = (d: Decl): { kinds: Set<DoubtKind>; keys: Set<string> } => {
    const kinds = new Set<DoubtKind>();
    const keys = new Set<string>();
    const ownerFallback = d.visible || d.isUserDef ? d.userName : targetUserName;
    for (const s of d.sorries) {
      const kind: "error" | "sorry" = s.synthetic ? "error" : "sorry";
      kinds.add(kind);
      keys.add(doubtKey({ kind, in: s.in ?? ownerFallback, at: s.at }));
    }
    if (d.kind === "axiom") {
      if (d.name === "sorryAx") {
        kinds.add("sorry");
      } else if (!isStandardAxiom(d.name)) {
        const kind: "native" | "axiom" = isNativeAxiom(d.name) ? "native" : "axiom";
        kinds.add(kind);
        keys.add(doubtKey({ kind, name: d.name }));
      }
    }
    return { kinds, keys };
  };

  // A decl rests on everything it reaches through its uses, stopping at outside decls
  // and at the target. A decl with sorries skips sorryAx: its sorries already say it.
  const usesOf = (d: Decl): { decls: string[]; outside: TaintEntry[] } => {
    const decls: string[] = [];
    const outside: TaintEntry[] = [];
    for (const ref of d.uses) {
      if ((ref === "sorryAx" && d.sorries.length > 0) || ref === facts.target) continue;
      if (outsideByName.has(ref)) {
        const extTaint = taint.get(ref);
        if (extTaint) outside.push(extTaint);
      } else if (declByName.has(ref)) decls.push(ref);
    }
    return { decls, outside };
  };
  const merge = (into: TaintEntry, from: TaintEntry): void => {
    for (const k of from.kinds) into.kinds.add(k);
    for (const key of from.keys) into.keys.add(key);
  };
  // d's own taint, with that of each outside decl it uses and each decl it uses that
  // has its taint in below.
  const below = new Map<string, TaintEntry>();
  const taintOf = (d: Decl, uses: ReturnType<typeof usesOf>): TaintEntry => {
    const acc = directDeclTaint(d);
    for (const ext of uses.outside) merge(acc, ext);
    for (const to of uses.decls) {
      const done = below.get(to);
      if (done) merge(acc, done);
    }
    return acc;
  };

  // Decls can use each other in a cycle, and every decl in one cycle reaches the same
  // decls. Tarjan's algorithm closes each cycle (or lone decl) after every one it
  // reaches, so one pass gives each the taint of everything below it.
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const open: string[] = [];
  const onOpen = new Set<string>();
  const usesByName = new Map<string, ReturnType<typeof usesOf>>();
  for (const start of declByName.keys()) {
    if (index.has(start) || start === facts.target || outsideByName.has(start)) continue;
    const frames: { name: string; next: number }[] = [];
    const enter = (name: string): void => {
      index.set(name, index.size);
      low.set(name, index.get(name)!);
      open.push(name);
      onOpen.add(name);
      usesByName.set(name, usesOf(declByName.get(name)!));
      frames.push({ name, next: 0 });
    };
    enter(start);
    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      const decls = usesByName.get(frame.name)!.decls;
      if (frame.next < decls.length) {
        const to = decls[frame.next++];
        if (!index.has(to)) enter(to);
        else if (onOpen.has(to)) low.set(frame.name, Math.min(low.get(frame.name)!, index.get(to)!));
        continue;
      }
      frames.pop();
      const parent = frames[frames.length - 1];
      if (parent) low.set(parent.name, Math.min(low.get(parent.name)!, low.get(frame.name)!));
      if (low.get(frame.name) !== index.get(frame.name)) continue;
      const cycle: string[] = [];
      let member: string;
      do {
        member = open.pop()!;
        onOpen.delete(member);
        cycle.push(member);
      } while (member !== frame.name);
      const reached: TaintEntry = { kinds: new Set(), keys: new Set() };
      for (const name of cycle)
        merge(reached, taintOf(declByName.get(name)!, usesByName.get(name)!));
      for (const name of cycle) below.set(name, reached);
    }
  }

  for (const d of facts.decls) {
    if (d.name === facts.target) continue;
    const { kinds, keys } = taintOf(d, usesOf(d));
    if (kinds.size > 0) addTaintEntry(taint, d.name, kinds, keys);
  }

  if (targetDoubtKinds.size > 0) {
    const targetDecl = declByName.get(facts.target);
    if (targetDecl) {
      for (const member of targetDecl.group) {
        if (member !== facts.target && declByName.has(member)) continue;
        addTaintEntry(taint, member, targetDoubtKinds, targetDoubtKeys);
      }
    }
  }

  return taint;
}

function findMatchingErrorStep(input: {
  goalId: GoalId;
  allEvents: readonly Event[];
  stepById: ReadonlyMap<StepId, Step>;
  facts: Facts;
}): string | undefined {
  const errorMsgs = input.facts.messages.filter(
    (m) => m.severity === "error" && spanContainsPlace(input.facts.targetSpan, m.at),
  );
  let best: { text: string; size: number } | undefined;

  for (const ev of input.allEvents) {
    if (ev.assigned.length > 0) continue;
    if (!ev.before.includes(input.goalId)) continue;
    const step = input.stepById.get(ev.step);
    if (!step) continue;
    const matchesError = errorMsgs.some((msg) => spanContainsPlace(step.span, msg.at));
    if (!matchesError) continue;
    const sz = spanSize(step.span);
    if (!best || sz <= best.size) {
      best = { text: step.text, size: sz };
    }
  }
  return best?.text;
}

function findFailingStep(input: {
  goalId: GoalId;
  allEvents: readonly Event[];
  stepById: ReadonlyMap<StepId, Step>;
  facts: Facts;
}): string | undefined {
  const matched = findMatchingErrorStep(input);
  if (matched !== undefined) return matched;

  const errorMsgs = input.facts.messages.filter(
    (m) => m.severity === "error" && spanContainsPlace(input.facts.targetSpan, m.at),
  );
  let best: { text: string; size: number } | undefined;
  for (const ev of input.allEvents) {
    if (ev.assigned.length > 0) continue;
    if (ev.before[0] !== input.goalId) continue;
    const step = input.stepById.get(ev.step);
    if (!step) continue;
    const sz = spanSize(step.span);
    if (!best || sz <= best.size) {
      best = { text: step.text, size: sz };
    }
  }
  if (best) return best.text;

  if (errorMsgs.length > 0) {
    const firstLine = errorMsgs[0].text.split(/\r?\n/)[0]?.trim();
    if (firstLine) return firstLine;
  }
  return undefined;
}

export function analyzeProofMarks(input: {
  roots: RootBlock[];
  script: Script;
  tree: ProofTree;
  facts: Facts;
  trust: Trust;
}): { roots: RootBlock[]; unattributedDoubt: boolean } {
  const { roots, script, tree, facts, trust } = input;
  const goalById = new Map<GoalId, Goal>();
  for (const g of script.goals) goalById.set(g.id, g);
  const stepById = new Map<StepId, Step>();
  for (const s of script.steps) stepById.set(s.id, s);

  const targetErrorMsgs = facts.messages.filter(
    (m) => m.severity === "error" && spanContainsPlace(facts.targetSpan, m.at),
  );
  const targetDoubts = trust.below(facts.target);
  const targetOwn = trust.own.get(facts.target) ?? [];
  const targetDoubtKinds = new Set<DoubtKind>();
  const targetDoubtKeys = new Set<string>();
  const requiredDoubts: Doubt[] = [];
  for (const d of targetDoubts) {
    targetDoubtKinds.add(d.kind);
    targetDoubtKeys.add(doubtKey(d));
    requiredDoubts.push(d);
  }
  for (const p of trust.paths) {
    targetDoubtKinds.add(p.doubt.kind);
    targetDoubtKeys.add(doubtKey(p.doubt));
    requiredDoubts.push(p.doubt);
  }
  if (targetErrorMsgs.length > 0) targetDoubtKinds.add("error");

  const stepNames = new Set(script.steps.flatMap((s) => s.names));
  const allTaint = buildAllTaint(facts, trust, targetDoubtKinds, targetDoubtKeys, stepNames);
  const allEvents: Event[] = [];
  collectEvents(script.events, allEvents);

  const sorrySteps = new Set<StepId>();
  const errorSteps = new Set<StepId>();
  const stepOwnDoubtKeys = new Map<StepId, Set<string>>();
  const recordStepOwnKey = (sid: StepId, key: string): void => {
    const prev = stepOwnDoubtKeys.get(sid);
    if (prev) prev.add(key);
    else stepOwnDoubtKeys.set(sid, new Set([key]));
  };
  const targetDecl = facts.decls.find((d) => d.name === facts.target);
  if (targetDecl) {
    for (const s of targetDecl.sorries) {
      if (!s.at) continue;
      const sid = innermostStepAt(script.steps, s.at);
      if (sid === undefined) continue;
      if (s.synthetic) errorSteps.add(sid);
      else sorrySteps.add(sid);
      recordStepOwnKey(
        sid,
        doubtKey({
          kind: s.synthetic ? "error" : "sorry",
          in: s.in ?? targetDecl.userName,
          at: s.at,
        }),
      );
    }
  }
  for (const d of targetOwn) {
    if ((d.kind === "sorry" || d.kind === "error") && d.at) {
      const sid = innermostStepAt(script.steps, d.at);
      if (sid !== undefined) recordStepOwnKey(sid, doubtKey(d));
    }
  }
  for (const msg of targetErrorMsgs) {
    const sid = innermostStepAt(script.steps, msg.at);
    if (sid !== undefined) errorSteps.add(sid);
  }

  const directCoveredKeys = new Set<string>();

  const visit = (block: Block): Block => {
    const marks = new Set(block.marks);
    const restsOnKinds = new Set<DoubtKind>(block.restsOnKinds);
    let errorLabel = block.errorLabel;
    const visitedInto = block.into.map(visit);
    const childHasError = visitedInto.some((c) => c.marks.has("error"));

    for (const sid of block.steps) {
      if (sorrySteps.has(sid)) marks.add("sorry");
      if (errorSteps.has(sid) && !childHasError) {
        marks.add("error");
        if (errorLabel === undefined) {
          const step = stepById.get(sid);
          if (step) errorLabel = step.text;
        }
      }
      const ownKeys = stepOwnDoubtKeys.get(sid);
      if (ownKeys) for (const k of ownKeys) directCoveredKeys.add(k);
    }

    const lastGoal = goalById.get(block.last);
    if (block.into.length === 0 && lastGoal) {
      const closedByStep = tree.closes.has(block.last);
      if (!closedByStep) {
        const matchedError = findMatchingErrorStep({
          goalId: lastGoal.id,
          allEvents,
          stepById,
          facts,
        });
        if (matchedError !== undefined) {
          marks.add("error");
          errorLabel ??= matchedError;
        } else if (lastGoal.closedBy === "error") {
          marks.add("error");
          errorLabel ??= findFailingStep({
            goalId: lastGoal.id,
            allEvents,
            stepById,
            facts,
          });
        } else if (lastGoal.final === "open") {
          marks.add("open");
        } else if (lastGoal.closedBy === "sorry") {
          marks.add("sorry");
        }
      } else {
        if (lastGoal.closedBy === "sorry") marks.add("sorry");
        else if (lastGoal.closedBy === "error") marks.add("error");
      }
    }

    const hasOwnSorryOrError = marks.has("sorry") || marks.has("error");
    for (const sid of block.steps) {
      const step = stepById.get(sid);
      if (!step) continue;
      for (const name of step.names) {
        if (name === "sorryAx" && hasOwnSorryOrError) continue;
        const entry = allTaint.get(name);
        if (entry && entry.kinds.size > 0) {
          marks.add("restsOn");
          for (const k of entry.kinds) restsOnKinds.add(k);
          for (const key of entry.keys) directCoveredKeys.add(key);
        }
      }
    }

    return {
      ...block,
      errorLabel,
      marks,
      restsOnKinds,
      into: visitedInto,
    };
  };

  const directMarked = roots.map(({ root, block }) => ({ root, block: visit(block) }));

  const targetHasDoubt = trust.paths.length > 0 || targetDoubts.length > 0;
  const targetHasError = targetErrorMsgs.length > 0;
  const unattributedErrors = targetErrorMsgs.filter(
    (m) => innermostStepAt(script.steps, m.at) === undefined,
  );
  const anyDirectMark = directMarked.some((r) => hasSubtreeMark(r.block));

  const missingDoubt = requiredDoubts.some((d) => !directCoveredKeys.has(doubtKey(d)));
  const unattributedDoubt =
    unattributedErrors.length > 0 ||
    ((targetHasDoubt || targetHasError) && !anyDirectMark) ||
    ((targetHasDoubt || targetHasError) && script.partial === true) ||
    missingDoubt;

  if ((targetHasDoubt || targetHasError) && !anyDirectMark) {
    const firstError =
      unattributedErrors[0]?.text.split(/\r?\n/)[0]?.trim() ??
      targetErrorMsgs[0]?.text.split(/\r?\n/)[0]?.trim();
    const outRoots = directMarked.map(({ root, block }) => {
      const marks = new Set(block.marks);
      const restsOnKinds = new Set<DoubtKind>(block.restsOnKinds);
      let errorLabel = block.errorLabel;
      if (targetHasError || targetOwn.some((d) => d.kind === "error")) {
        marks.add("error");
        errorLabel ??= firstError;
      } else if (targetOwn.some((d) => d.kind === "sorry")) {
        marks.add("sorry");
      } else {
        marks.add("restsOn");
        for (const d of targetDoubts) restsOnKinds.add(d.kind);
        if (restsOnKinds.size === 0) {
          for (const p of trust.paths) restsOnKinds.add(p.doubt.kind);
        }
      }
      return {
        root,
        block: {
          ...block,
          marks,
          restsOnKinds,
          errorLabel,
        },
      };
    });
    return { roots: outRoots, unattributedDoubt };
  }

  return { roots: directMarked, unattributedDoubt };
}
