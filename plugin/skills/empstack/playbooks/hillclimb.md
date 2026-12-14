### Hillclimb

For sustained improvement of one measurable thing against a target; a one-off fix is Bug fix or Perf issue.

One change, one measurement, keep or revert. Never stack untested changes, and never claim a win from reading code.

1. Pick a case that reproduces the user's complaint under realistic workload dimensions (data size, history, state, concurrency). No case reproduces it → fix the repro before climbing. Fix one metric, the direction that counts as better, and a stop predicate that pairs a target with a floor on attempts, so a lucky early win cannot end the run (e.g. at least 50% better than baseline and at least 10 iterations). Use the user's numbers, else agree them.
2. Build the benchmark and prove, before freezing it, that it separates the target case from easier ones (the **build-the-lever** principle). Vet it with **benchmark-checklist**, and have it print its error count and how much work it did. Frozen, one repeatable command emits the metric as a median of N runs. Record the baseline and a green run of the regression gate before any change.
3. Open the decision log with **show-me-your-work**: one row per attempt with before, after, delta, the gate's run, and kept or reverted.
4. Each hypothesis names a mechanism ("defer X off the boot path because it blocks first paint"), not "try memoizing something". For a perf metric, order them by the performance mantras in `perf-issue.md`, without its stop rule.
5. Loop, one hypothesis per iteration:
   - Briefs carry `Switch: hillclimb` (`../references/subagents.md`). Independent hypotheses may be built in parallel, each in its own worktree, but measure a time or resource metric one attempt at a time.
   - Accept only when the metric moves past noise and the gate stays green. Otherwise revert in full.
   - One commit per accepted fix, staging only its files (`git add <files>`, never `-A`). Log the row either way.
   - Unattended → borrow only how `autonomous-run.md` waits between checks, not its stop rule.
6. On a plateau or several rejects in a row, pivot category, combine near-misses, re-read the source, or try something more radical. Correctness and simplicity outrank the number: revert a win that breaks behavior, keep a simplification that holds the number.
7. Stop when the predicate is met or the remaining ideas are marginal. Never relax the predicate, and never stop while cheap untried hypotheses remain. Stuck → say so.
8. Run **Opening a PR** with the accepted commits stacked in the order they landed.

**Reply:** metric and target, baseline to final with the percent delta, iterations (kept vs reverted), each accepted fix on one line, the log's path, and the next idea worth trying.

**Next:** the **Opening a PR** playbook.
