# Subagents

Read before a task's first subagent. Other empstack skills are `../../<name>/SKILL.md` from this file.

**Spawning.** Every subagent is a foreground `Agent` call. Never poll. Give file paths, not pasted context.

- Inside a playbook step: `subagent_type: "empstack:poteto-agent"`, while this chat runs the playbook. **interrogate**, **swarm** and **arena** name their own type.
- Read-only: `subagent_type: "Explore"`, "do not edit files" in the brief, `git status` afterward.
- Own checkout: `isolation: "worktree"`, with the starting branch or commit in the brief.

**Models.** Every brief carries a `Role: <role>` line, and every call passes that role's `<model> <effort>` as `model` and `effort`. A hook fills any you leave unset from `~/.claude/rules/empstack-models.md` (already in context), whose lines override the defaults here and in routed skills. `inherit-parent` or `auto` → omit both and spawn `general-purpose`.

- Code, prose, judgment: `opus xhigh`. Lines `feature, refactoring`, `bug-fix`, `perf-issue`, `hillclimb`, `judgment and prose`.
- Trivial mechanical edits and all verification: `opus high`. Line `swarm workers`.
- Review and design panels: one seat each on `fable high`, `opus high`, `sonnet high`, each with a different lens, none shown another's output before it reports.

Keep the role's model. Raise effort one step (up to `xhigh`) for the hardest work, lower it one step for judgment and two for routine work. Panel seats keep their level. `fable` runs outside a panel only when the user named it or two `opus xhigh` runs of one brief failed. Say which. A rejected value → the role's default, then omit `model`, and say so.

You own every subagent's work. Review the diff and write your own summary. A fix round, follow-up, retry, or next item goes to a fresh subagent with the original brief, later directives, and the prior report and branch. `SendMessage` an existing one only when the work needs its checkout, uncommitted changes, or a running process.
