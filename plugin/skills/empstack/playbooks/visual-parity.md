### Visual parity

The goal is pixel-exact equivalence, proved by image diff, not by eye. The baseline is the spec.

1. Before any migration, build the baseline: a visual regression script that screenshots the current component across its states, plus the target when matching two implementations. No baseline, no parity claim.
2. Never edit that script or the baseline, and never restructure a component to make a diff pass. A baseline that looks wrong → stop and ask.
3. Migrate one component at a time, shared base components first as a blocking phase. Parallel workers each get their own worktree, one component each, and a brief carrying `Switch: visual-parity workers`.
4. Diff each component against its baseline by driving the real thing (`../references/build.md`). Any nonzero diff fails; iterate until it is zero. A diff you cannot close within step 2 is a blocker: stop and report it with the delta.
5. Run **Opening a PR** per component or per safe batch.

**Reply:** components migrated, each one's diff result, the baseline script location, what's left.

**Next:** the **Opening a PR** playbook.
