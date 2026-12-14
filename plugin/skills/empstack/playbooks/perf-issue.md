### Perf issue

Briefs for delegated fixes carry `Switch: perf-issue`.

1. Capture a baseline trace by driving the real thing (`../references/build.md`). Vet it, and each later number, with `../../benchmark-checklist/SKILL.md`.
2. Claim no perf ceiling you have not run. Try the performance mantras in order, cheapest first, and stop at the first that meets the target:
   1. Don't do it. Stop work whose result nothing uses rather than cheapening it.
   2. Do it, but don't do it again.
   3. Do it less.
   4. Do it later.
   5. Do it when they're not looking.
   6. Do it concurrently.
   7. Do it cheaper.
3. Measure each attempt before trying the next, then compare a post-fix trace with the baseline on the same interface.

Sustained improvement against a metric, not a one-off fix → `hillclimb.md`.

**Next:** the **Opening a PR** playbook.
