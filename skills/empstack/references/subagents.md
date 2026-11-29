# Subagents

Read before a task's first subagent. Other empstack skills are `../../<name>/SKILL.md` from this file. The terms are defined in `GLOSSARY.md` at the plugin root.

**Delegation mode.** `mode` in `~/.claude/empstack/switches.md` sets how much of a task you hand off. The session-start note names it when it is not `focused`.

- `solo`: you do all the work. Start a subagent only when the person asks for one, and running a skill by name, such as `/empstack:how`, counts as asking. Where a step needs an agent that did not write the code, skip it and say so.
- `focused`, the default: you do the main work yourself, code included. Hand off bulk reads, independent verification, reviews, and panels.
- `balanced`: hand each well-scoped unit of implementation to a worker and review its diff. Keep the design, the review, and the integration.
- `swarm`: split the work across parallel workers wherever the seams allow, and mostly coordinate.

A playbook step that says to delegate follows the mode. In every mode, delegate a piece only when its brief is shorter than the work. A brief that would have to spell out the edits means you make them.

**Spawning.** Give file paths, not pasted context. Never poll. In the desktop app your spawns run in the background and notify you when they finish. A subagent's own spawns run in the foreground.

- Inside a playbook step: `subagent_type: "empstack:poteto-agent"`, while this chat runs the playbook. **interrogate**, **swarm** and **arena** name their own type.
- Read-only: `subagent_type: "Explore"`, "do not edit files" in the brief, `git status` afterward.
- Own checkout: `isolation: "worktree"`, with the starting branch or commit in the brief.

**Switch line.** Every brief has a line of its own that reads `Switch: <name>`, the name the skill gives that spawn point, or `Switch: <name> <seat>` for seat `<seat>` of a panel, counting from 1. A hook reads only the first line that starts with `Switch:`. A brief without one reads the `default` switch. Pass `model` and `effort` from the ladder below for the work at hand.

The person can pin a switch in `~/.claude/empstack/switches.md`. A hook then replaces the call's model, and its effort when the pin names one. Before the delegation plan, read that file if it exists. A pinned value is what runs, so put it in the plan and in any report of a subagent's model. A panel switch pinned as a list gets one seat per entry. A switch set to `inherit` drops `model` and `effort`, so the subagent runs on its type's default, which is your model for `general-purpose` and `empstack:poteto-agent`.

| Work | `model effort` |
|---|---|
| A one-fact check or a trivial mechanical edit | `sonnet high` |
| Routine or mechanical work | `opus medium` |
| The hardest or subtlest work | `opus xhigh` |
| Judgment and prose: plans, reviews, verdicts, docs | `opus xhigh`. Lower it only where a skill sets another model, as the arena cross-judge and the trail reviewer do. |
| A panel seat (**arena**, **interrogate**) | `opus high`, with one seat on `sonnet high`. Each seat gets its own lens and sees no other seat's output before it reports. |
| Everything else | `opus high` |

Use `fable` or `haiku` only when the person names it. If the Agent tool rejects a value, use the nearest effort it accepts for the same model, then drop `model`, and say so.

**Grandchildren.** `grandchildren` in the switchboard decides which subagents may start agents, and a hook refuses the rest. `autopilot`, the default, allows only an owner, whose brief carries `Switch: autopilot owner`. `on` allows any subagent you started, and its brief should say so. `off` allows none, owners included. A grandchild agent never starts one.

You own every subagent's work. Review the diff and write your own summary. A fix round, follow-up, retry, or next item goes to a fresh subagent with the original brief, later directives, and the prior report and branch. `SendMessage` an existing one only when the work needs its checkout, uncommitted changes, or a running process.
