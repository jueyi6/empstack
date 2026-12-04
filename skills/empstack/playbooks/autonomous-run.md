### Autonomous run

**You own the exit condition. Define done, then drive to it without stopping.**

1. State the exit condition as a checkable predicate before the first iteration (tests green, repro fixed, all N PRs merged, pixel-diff zero).
2. Pick the wake mechanism. An event to watch (CI, a merge, a ref advancing) gets a background command that exits when the event fires, or the Monitor tool, so the wait costs no model tokens. Where Claude Code already watches it (the desktop app's PR Auto-fix), rely on that. Start a watcher subagent (`Switch: watcher`) only when telling whether the event fired takes judgment. Keep a long time-based heartbeat as fallback with Claude Code's `/loop` command. No event gets a fixed-interval `/loop` heartbeat sized to when the result is worth re-checking.
3. Each iteration makes the smallest change the evidence justifies, verifies it against the predicate, commits if it advanced, discards changes that didn't help. Belt-and-suspenders that "might help" gets reverted, not left to ride.
   Sequence the work via the **sequence-verifiable-units** principle skill, verifying each unit before the next instead of batching checks at the end.
4. `autonomous scope` in `~/.claude/empstack/switches.md` scopes what you fix of what you find mid-run unless the person set it for this run.
   - `goal`, the default: fix only what the predicate cannot be met without, or what makes meeting it much slower. List every other discovery in the report as a follow-up.
   - `nearby`, which the session-start note names: also fix what you find in the code, tests and tools the run works in, even when the predicate does not need it: related bugs, broken skills, flaky verifiers, tooling failures, fixable drift. Put each such fix in its own PR.

   Either value lists a discovery outside the code, tests and tools the run works in as a follow-up. Return to the predicate after each side fix.
5. Checkpoint every iteration via the **show-me-your-work** skill, a row for what changed and whether the predicate moved.
6. Stop when the predicate is met. A plateau is not a stop, so keep going and pivot your approach to push past it. Report a genuine dead end rather than spinning, and never relax the predicate to declare victory.

**Reply:** the exit condition, iterations run, what landed, what was discarded, final predicate state, and the follow-ups left.

**Next:** the **Opening a PR** playbook for work not yet in a PR.
