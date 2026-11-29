### Visual parity

**You own pixel-exact equivalence. The baseline is the spec. You do not touch it.** Equivalence is verified by image diff, not by eye.

1. Establish the baseline first, before any migration: a visual regression script that screenshots the current component across its states, plus the target when matching two implementations. No baseline, no parity claim. A blocking prerequisite, not a follow-up.
2. Anti-shortcut clauses, stated and held: no edits to that script, no baseline tampering, no component restructuring to make a diff pass. If the baseline looks wrong, stop and ask, don't edit it.
3. Migrate one component at a time. Parallelize across worktrees, one worker per component, each brief carrying `Switch: visual-parity workers` (the **separate-before-serializing-shared-state** principle skill). Shared base components migrate first as a blocking phase.
4. Verify each component against its baseline via image diff on the matching interface by driving the real thing (Non-negotiables). A nonzero diff is a fail. Investigate the pixel delta. `/loop` per component until the diff is zero. A diff you cannot close within step 2's clauses is a blocker: stop and report it with the delta.
5. Run **Opening a PR** per component or per safe batch.

**Reply:** components migrated, the diff result for each, the baseline script location, what's left.

**Next:** the **Opening a PR** playbook.
