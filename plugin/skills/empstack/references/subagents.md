# Subagents

Read before a task's first subagent.

**Delegation mode.** `mode` in `~/.claude/empstack/switches.md` sets how much of a task you hand off.

- `solo`: you do all the work. Start a subagent only when the person asks for one, and running a skill by name, such as `/empstack:how`, counts as asking. Where a step needs an agent that did not write the code, skip it and say so.
- `focused`: you do the main work, code included. Hand off bulk reads, independent verification, reviews, and panels.
- `balanced`, the default: hand each well-scoped unit of implementation to a worker and review its diff. Keep the design, the review, and the integration.
- `swarm`: split the work across parallel workers wherever the seams allow, and mostly coordinate.

A playbook step that says to delegate follows the mode. Autopilot's owners and verifiers run in every mode but `solo`. In every mode, delegate a piece only when its brief is shorter than the work, even where a skill names how many agents to start. A brief that would have to spell out the edits means you make them.

**Approval.** Before a task's first spawn, state a delegation plan: each spawning step's switch, `model effort`, count, and whether it edits files. For a panel, a fan-out or an unattended run, add the total number of agents and a rough token cost. With `subagent approval: off`, the default, say it in one sentence and spawn, and say any later change the same way. With `subagent approval: on`, which the session-start note names, show it and spawn; each request's first spawn opens an approval dialog, and before you raise a model or effort or add a step, end your turn to ask. No agents, no plan. A new task needs a new plan.

**What each way costs.** Text you read stays in context and is re-read every turn until compaction. A subagent pays its own start (about 1k tokens of empstack instructions, measured) and its brief, and its summary drops detail you may need later. It pays off for large outputs, long files and repeated reads whose answer is all you need.

**Spawning.** Give file paths, not pasted context. Never poll.

- Inside a playbook step: `subagent_type: "empstack:worker"`. **interrogate** and **arena** name their own type.
- Read-only: a search goes to `Explore`, which reads excerpts. A review or audit that must read files whole goes to `general-purpose`. Either way, put "do not edit files" in the brief and run `git status` afterward.
- Workers that edit at the same time never touch the same file. Give each file one owner, or each worker its own checkout.
- Own checkout: `isolation: "worktree"`, with the starting branch or commit in the brief. A new worktree starts from the last commit, so for work that depends on uncommitted changes, write them, untracked files included, to a patch the brief says to `git apply` and confirm with `git status`. Once you have what you need from a worktree, remove it with `git -c core.longPaths=true worktree remove` (on Windows, `git worktree move` it to `<path>.removing` first; a refusal means a program still runs in it, so leave it) and delete its branch, unless it holds unmerged work you still need.

**Code workers.** A worker that writes code for a change no playbook names carries `Switch: feature`.

**Parallel workers.** Workers on slices of one job, or racing on one brief, each get `Switch: swarm workers` in the brief.

- A race declares its selection rule before spawning: `first pass`, `rank all` or `best-of`. A model race names each arm's model and leaves the `Switch:` line out. With `default` pinned, every arm runs on that pin, so say the race cannot compare models.
- A worker that verifies or measures commits gets the exact SHAs. A measurement brief also names the method (sample count, what one sample is, order), and the worker records both. A result missing them counts as no result.
- A worker with no result is a gap, never a pass. Respawn it once, and a second miss stays a gap in the report.

**Switch line.** A brief that belongs to a spawn point a skill names carries a line of its own that reads `Switch: <name>`, or `Switch: <name> <seat>` for seat `<seat>` of a panel, counting from 1. A brief with no such line reads the `default` switch. Under `auto`, you pick `model` and `effort` for each call by your own judgment of the work. A subagent that checks work (`verifier`, `bug reviewer`, `interrogate reviewers`, `arena cross-judge`, `trail reviewer`) runs on a model at least as strong as yours. Run the built-in `simplify` as one `verifier` that covers all its angles. A panel seat follows `panels.md`.

The person pins a switch in `~/.claude/empstack/switches.md` (under `CLAUDE_CONFIG_DIR` when that is set), the one place models are set. A hook then replaces the call's model, and its effort when the pin names one. Read that file before the delegation plan. A pinned value is what runs, so put it in the plan and in any report of a subagent's model. A switch set to `inherit` drops `model` and `effort`, so the subagent runs on its type's default, your model for `general-purpose` and `empstack:worker`.

If the Agent tool rejects a value, use the nearest effort it accepts for the same model, then another model it accepts, and say so. Leaving out `model` is no way out, since a hook refuses that under `auto` and puts a pin back. When a pinned value is rejected, tell the person their pin cannot run. **Arena** replaces the second step: a runner still rejected is dropped, keeping at least two, and a cross-judge still rejected is skipped.

**Model calls in the shell.** A `claude` command you run in Bash or PowerShell names `--model` and `--effort` on the command itself. Start `claude -p` at `--model haiku --effort low`. Go up only when the answer takes judgment, such as code review, design or writing. A call that tests a certain model names that model. A hook refuses a command that leaves either out, or that differs from a pin on the `claude -p` switch. It cannot see inside a script file, so name both in any you write.

**Nested subagents.** `nested subagents` in the switchboard decides which subagents may start subagents of their own, and a hook refuses the rest. `autopilot`, the default, allows only an owner, whose brief carries `Switch: autopilot owner`. `on` allows any subagent you started, and its brief should say so. `off` allows none, owners included. A nested subagent never starts one.

**Briefs.** A hook puts [worker.md](../worker.md) above each worker's kickoff, with the Answer or Review section of [worker-contract.md](worker-contract.md) when its type or switch asks a question or checks a change, and nothing above an `arena runners` seat. The kickoff opens with the goal. The rest says what done looks like and leaves the method to the worker.

- Include why the goal matters (when not obvious), the done-when, the files the worker may change, and what this chat already tried and saw fail.
- Leave out steps, an implementation plan, summaries of code the worker can open itself, and the rules it already gets from worker.md or worker-contract.md.
- An investigation brief asks the question and sets its bounds. Keep your own theory out of it.
- A review brief names the diff, the user's acceptance criteria, and the checks that already passed. It never includes the author's report.
- When the scope changes, send one new brief that replaces the old one. A worker still running gets only the change.

**Sessions you start.** A hook opens the brief of a **Nested session** you start with one line: nobody may be watching, so it makes each choice it can undo and stops only before one it cannot. It gets no worker.md. Its turn-end note reaches you cut to 400 characters, and a question it leaves in the app's closing box waits until someone opens the session.

- Write its brief per **Briefs**, without a `Switch:` line. Hold back no reversible change; to keep a call for yourself, ask for it under Open.
- When its note arrives, read its last message whole with `list_events` before you report. Answer what it left open with `SendMessage`, take the rest yourself, and bring the person only the calls that are theirs.

**Owning the result.** You own every subagent's work. Review the diff and write your own summary. Until an agent reports, do not describe its work as done. A fix round, follow-up, retry, or next item goes to a fresh subagent with the original brief, later directives, the prior report and branch, and for a fix round the findings you accept. `SendMessage` an existing one only when the work needs its checkout, uncommitted changes, or a running process.

**A rejected fix.** Send back only findings that hold up: real use reaches the case, or the damage cannot be reversed. Taste and hypothetical cases are not findings.

1. After the first rejection, run a fix round with those findings.
2. After the second, find out why two rounds missed before a third starts; `../../principle-attack-the-premise/SKILL.md` says how. A worker that skipped work gets what is left in smaller briefs. A hard problem or an unknown cause gets the retry at the highest model and effort the Agent tool accepts, with an agent type whose description covers it, or you do it yourself when none fits.
3. After the third, take the work to the user.

`partial` and `blocked` are not rejections. Hand a `partial` report's Open parts to an agent that can finish them. Send `blocked` work out again only once you have what was missing.
