### Hillclimb

Briefs carry `Switch: hillclimb`.

1. Pick a case that reproduces the user's complaint under a realistic workload. No case reproduces it → fix the repro before climbing. Fix one metric, the direction that counts as better, and a stop predicate that pairs a target with a floor on attempts, so a lucky early win cannot end the run.
2. Build the benchmark and prove, before freezing it, that it separates the target case from easier ones. Vet it with `../../benchmark-checklist/SKILL.md`, and freeze it as one repeatable command that emits the metric. Record the baseline and a green run of the regression gate before any change.
3. Open the decision log with `../../show-me-your-work/SKILL.md`: one row per attempt, kept or reverted.
4. Each hypothesis names a mechanism, not "try memoizing something". For a perf metric, order them by the performance mantras in `perf-issue.md`, without its stop rule.
5. Loop, one hypothesis per iteration:
   - Independent hypotheses may be built in parallel, each in its own worktree, but measure a time or resource metric one attempt at a time.
   - Accept only when the metric moves past noise and the gate stays green. Otherwise revert in full.
   - When committing, one commit per accepted fix, staging only its files (never `git add -A`).
   - Unattended → borrow only how `autonomous-run.md` waits between checks, not its stop rule.
6. On a plateau or several rejects in a row, pivot category, combine near-misses, re-read the source, or try something more radical. Keep a simplification that holds the number.
7. Stop when the predicate is met or the remaining ideas are marginal, and name the next idea worth trying. Never relax the predicate, and never stop while cheap untried hypotheses remain.

**Next:** the **Opening a PR** playbook.
