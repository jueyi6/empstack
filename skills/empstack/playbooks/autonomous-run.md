### Autonomous run

**You own the exit condition. Define done, then drive to it without stopping.**

1. State the exit condition as a checkable predicate before the first iteration (tests green, repro fixed, all N PRs merged, pixel-diff zero).
2. Pick the wake mechanism. An event to watch (CI, a merge, a ref advancing) gets a background command that exits when the event fires, or the Monitor tool, so the wait costs no model tokens. Where Claude Code already watches it, as the desktop app's PR Auto-fix does, rely on that. Start a watcher subagent (`Switch: watcher`) only when telling whether the event fired takes judgment. Keep a long time-based heartbeat as fallback with Claude Code's `/loop` command (a built-in, not an empstack skill). No event gets a fixed-interval `/loop` heartbeat sized to when the result is worth re-checking.
3. Each iteration makes the smallest change the evidence justifies, verifies it against the predicate, commits if it advanced, discards changes that didn't help. Belt-and-suspenders that "might help" gets reverted, not left to ride.
   Sequence the work via the **sequence-verifiable-units** principle skill, verifying each unit before the next instead of batching checks at the end.
4. `side fixes` in `~/.claude/empstack/switches.md` scopes what you fix of what you find mid-run, unless the person set the scope for this run.
   - `goal`, the default: fix only what blocks or slows the predicate. List every other discovery in the report as a follow-up.
   - `all`, which the session-start note names: every discovery that supports the goal is yours. Address broken skills, related bugs, flaky verifiers, review noise, tooling failures, orphaned follow-ups, and fixable drift yourself via empstack. Put out-of-band fixes in their own PR.

   Either way, do not park reversible work for the human or use `AskUserQuestion`. Raise only irreversible actions, genuine product or preference calls no experiment can settle, or a real dead end. Keep the predicate as the main drive, and return to it after each side fix.
5. Checkpoint every iteration via the **show-me-your-work** skill, a row for what changed and whether the predicate moved.
6. Stop when the predicate is met. A plateau is not a stop, so keep going and pivot your approach to push past it. Report a genuine dead end rather than spinning, and never relax the predicate to declare victory.

**Reply:** the exit condition, iterations run, what landed, what was discarded, final predicate state, and the follow-ups left.
