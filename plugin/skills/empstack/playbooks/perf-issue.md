### Perf issue

Tie every fix to a measurement.

1. Capture a baseline trace by driving the real thing (`../references/build.md`). Vet it, and each later number, with **benchmark-checklist**. Set the target: the user's number, else the one that ends their complaint.
2. Claim no perf ceiling you have not run. Try the performance mantras in order, cheapest first, and stop at the first that meets the target:
   1. Don't do it. Stop work whose result nothing uses rather than cheapening it.
   2. Do it, but don't do it again.
   3. Do it less.
   4. Do it later.
   5. Do it when they're not looking.
   6. Do it concurrently.
   7. Do it cheaper.
3. Briefs for delegated fixes carry `Switch: perf-issue`. Measure each attempt before trying the next, then capture a post-fix trace.
4. Compare the post-fix trace with the baseline. Inconclusive, or a run on another interface, is not a pass.
5. Run **Opening a PR**, citing the measurement in its `## Verification`.

Sustained improvement against a metric, not a one-off fix → the Hillclimb playbook (`hillclimb.md`).

**Reply:** baseline, post-fix number, delta, trace paths.

**Next:** the **Opening a PR** playbook.
