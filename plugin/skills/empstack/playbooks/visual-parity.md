### Visual parity

Briefs for parallel workers carry `Switch: visual-parity workers`.

1. Before any change, build the baseline: a script that screenshots the current component across its states, plus the target when matching two implementations. No baseline, no parity claim.
2. Never edit that script or the baseline, and never restructure a component to make a diff pass. A baseline that looks wrong → ask.
3. Diff each component against its baseline by driving the real thing (`../references/build.md`). Any nonzero diff fails, however close it looks. A diff that only step 2's forbidden moves would close → stop and report it with the delta.

- Several components → finish the shared base components first, then one worker per component, each in its own worktree.

**Next:** the **Opening a PR** playbook.
