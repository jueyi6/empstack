---
name: no-prose
description: Audit the docs, rules and skills agents read, turn enforceable rules into checks, and keep other prose only if a blind test shows it helps.
disable-model-invocation: true
---

# No prose

Scope: the directories and files the caller names, else the repository root.

## Inventory

1. List every unstructured agent-facing file in scope: `CLAUDE.md`, `AGENTS.md`, `.claude/rules/**`, `.claude/skills/**`, `.claude/agents/**`, and architecture or spec docs.
2. For a multi-file audit, record each file's byte size and the total.
3. Classify each claim, not just each file: it restates code or types, it is mechanically enforceable, or it is an irreducible judgment call.

## Enforce

Encode before you ablate (**encode-lessons-in-structure**).

1. Delete claims that restate code, types, package scripts, or rules an existing linter or compiler check already enforces.
2. Turn each remaining mechanically enforceable claim in scope into a type, a typed API, a lint whose error message names the replacement, or a test.
3. Confirm each new check fails on a real violation, then delete the prose it replaces completely, leaving no copy beside the check.
4. Keep operational, runtime, security, risk and policy guardrails until real enforcing code exists and passes verification. A speculative sketch of code you did not inspect or edit is no reason to delete one.
5. Shrink always-on root files such as `CLAUDE.md` and `AGENTS.md` to concise survivors no check can catch. Keep task-specific judgment calls in on-demand skills or path-scoped rules, out of the root files.
   - No prose survives, or a single short file keeps only concise guardrails no check can encode → stop and reply in a few lines, with no ablation and no byte counts.
   - The caller asked only for an audit and you pruned several docs → stop, and close with one line pointing to Ablate for the surviving prose, not a plan for it.

## Ablate

Surviving prose has to earn its place. Run the eval per the [Eval playbook](../empstack/playbooks/eval.md), which covers blinding, the judge and the transcript checks.

1. Pick one or two representative real tasks from the repository, each with an objective rubric and automated stress or probe tests.
2. Pre-register the prune rule before running any arm. For example: drop the larger text set unless its median beats the smaller one by at least 2 points with no probe regressions.
3. Run 3 fresh isolated replicates per condition, on clean commits that differ only in the text under test:
   - A: the full current instructions and skills.
   - B: domain-only instructions.
   - C: minimal root instructions only, with no skills and no extra docs.
4. Audit every run's raw transcript for the files it actually opened, as distinct from files that only sat in its system prompt, and for leaks across conditions.
5. Grade blinded diffs and built outputs only, probe tests first and then the playbook's judge, with branch names, commit SHAs and agent notes stripped.

## Prune

1. Report the scorecard across conditions A, B and C: medians, replicate spreads, probe pass rates, and byte sizes before and after.
2. List every doc and skill no run opened, every leak or blinding defect found, and every case where extra text helped or hurt.
3. Delete every doc, rule or skill that fails the pre-registered prune rule, however good the case for keeping it sounds.
4. Turn each failure mode that recurs across replicates into a test, type or lint, not new prose.
