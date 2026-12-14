### Autonomous run

Define done, then drive to it without stopping.

1. Before the first iteration, state the exit condition as a checkable predicate (tests green, repro fixed, all N PRs merged, pixel-diff zero).
2. Wait without spending model tokens. An event (CI, a merge, a ref advancing) gets a background command that exits when it fires, or the Monitor tool; where Claude Code already watches it (the desktop app's PR Auto-fix), rely on that. Start a watcher subagent (`Switch: watcher`) only when telling whether the event fired takes judgment. Back any of these with a long `/loop` heartbeat. With no event to watch, use a fixed-interval `/loop` sized to when the result is worth re-checking.
3. Each iteration makes the smallest change the evidence justifies and checks it against the predicate. Commit it if the predicate advanced; revert it if not, "might help" extras included. Verify each unit before the next (**principle-sequence-verifiable-units**).
4. `autonomous scope` in `~/.claude/empstack/switches.md` sets what you fix of what you find mid-run, unless the person set it for this run:
   - `goal`, the default: fix only what the predicate cannot be met without, or what makes meeting it much slower.
   - `nearby`: also fix what you find in the code, tests and tools the run works in (related bugs, broken skills, flaky verifiers, tooling failures, drift), each in its own PR.

   List every other discovery as a follow-up, including anything outside the code, tests and tools the run works in. Return to the predicate after each side fix.
5. Log every iteration via the **show-me-your-work** skill: what changed and whether the predicate moved.
6. Stop when the predicate is met. A plateau is not a stop: pivot to push past it. Report a genuine dead end rather than spinning, and never relax the predicate to declare victory.

**Reply:** the exit condition, iterations run, what landed, what was discarded, final predicate state, and the follow-ups left.

**Next:** the **Opening a PR** playbook for work not yet in a PR.
