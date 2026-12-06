---
name: arena
description: Run competing candidates on one task, then graft the best parts of each into one result.
disable-model-invocation: true
---

# Arena

## Frame

1. State the deliverable each runner produces.
   - The work is improving one measurable number against a target → the **Hillclimb** playbook instead.
2. Write 3-6 gradeable criteria for success on this task, each with the bar that counts as passing. Runners see only the task.

## Seat

1. Seat the runners as a panel per `../empstack/references/panels.md`, more than two for several design directions. Without a git worktree, a runner's output goes to `.empstack/arena/<slug>/candidate-<n>/`.
2. Seat n's brief carries `Switch: arena runners <n>`.

## Spawn

1. Spawn all runners in one message as `general-purpose`. Each brief has the task, its own output path, and what to return: the deliverable and a short rationale naming the alternatives it rejected.
   - A runner returns nothing → go on without it and note the dropout.

## Judge

1. Prefer a model family other than yours and the runners' (`fable`, `opus`, `sonnet` or `haiku`).
2. Give the judge a lens no runner had. It scores each candidate, by path label, on each criterion and recommends a base.
3. Once every runner has reported, spawn it without waiting, and go straight to Synthesize. Its brief says not to edit files and carries `Switch: arena cross-judge`.
   - The judge fails → go on without it.

## Synthesize

1. Read every candidate end to end. Score each against the criteria, one criterion at a time.
2. Open the judge's scores once it reports, and compare. If it is still running, wait for its notification, never poll. On disagreement, read both rationales before deciding.
3. Pick the base to build on: the candidate a future maintainer can extend most easily without breaking invariants. When two feel tied, take the cleaner boundary or smaller API (**laziness-protocol**). The base only sets where you start.
4. Go through every candidate, the base included, and mark what is worth keeping and what in the base should be replaced. A shape several runners reached on their own is the strongest keep.
5. Graft the kept pieces into the base by hand (**redesign-from-first-principles**) so one mental model holds.
   - The pieces will not fit one model → graft the set that does, and list the rest in the Report as options.

## Verify

1. Verify the result like any other output (**prove-it-works**).
   - A problem the arena missed → a candidate caught it and you missed it: go back to Synthesize and mark what to keep again. No candidate did: add it as a criterion and go on to Decide.

## Decide

1. Score the result on the criteria, side by side with the last round's scores if there was one. New criteria may be added, never swapped out.
2. Every criterion passes → go to Report.
3. A criterion regressed → revert to the previous result and count the round as no improvement.
4. Some improved and none regressed → run another round from Seat. The result is the new base, the failing criteria are the task, one or two runners go, and each brief lists what was tried and failed.
5. Nothing improved, or two extra rounds have run → stop. Report the best result so far, each round's scores and what blocks it, then ask the user.

## Report

One synthesized deliverable and a short note with:
- the base and why
- the judge's verdict, or that no judge ran
- each graft and its source
- what was rejected and why
- each round's scores, when more than one ran
- any convergence or dropouts
- the verification result
