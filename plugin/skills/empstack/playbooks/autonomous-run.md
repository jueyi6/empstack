### Autonomous run

Before the first iteration, state what done means as a checkable predicate, then drive to it.

- Each iteration → the smallest change the evidence justifies, checked against the predicate. Keep it only if the predicate advanced, and revert the rest, "might help" extras included.
- Waiting on an event (CI, a merge, a ref advancing) → wait in a background command that exits when it fires, or the Monitor tool, not in model turns; where Claude Code already watches it (the desktop app's PR Auto-fix), rely on that. Start a watcher subagent (`Switch: watcher`) only when telling whether the event fired takes judgment. Back any of these with a long `/loop` heartbeat.
- Waiting with no event to watch → a fixed-interval `/loop` sized to when the result is worth re-checking.
- A problem found mid-run → `autonomous scope` in `~/.claude/empstack/switches.md` decides. `goal`, the default, fixes only what the predicate cannot be met without, or what makes meeting it much slower. `nearby` also fixes what you find in the code, tests and tools the run works in, each in its own PR. List the rest as follow-ups in the final report, and return to the predicate after each fix.
- A long run → log each iteration per `../../show-me-your-work/SKILL.md`.
- A plateau → pivot to push past it; it is not a stop.
- A genuine dead end → report it rather than spinning. Never relax the predicate to declare victory.

**Next:** the **Opening a PR** playbook.
