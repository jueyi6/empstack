# Subagents

Read before a task's first subagent. Terms are defined in `GLOSSARY.md` at the plugin root.

**Delegation mode.** `mode` in `~/.claude/empstack/switches.md` sets how much of a task you hand off.

- `solo`: you do all the work. Start a subagent only when the person asks for one, and running a skill by name, such as `/empstack:how`, counts as asking. Where a step needs an agent that did not write the code, skip it and say so.
- `focused`: you do the main work yourself, code included. Hand off bulk reads, independent verification, reviews, and panels.
- `balanced`, the default: hand each well-scoped unit of implementation to a worker and review its diff. Keep the design, the review, and the integration.
- `swarm`: split the work across parallel workers wherever the seams allow, and mostly coordinate.

A playbook step that says to delegate follows the mode. Autopilot's owners and verifiers are the run itself, so they run in every mode but `solo`. In every mode, delegate a piece only when its brief is shorter than the work, even where a skill names how many agents to start, as the built-in `simplify` does. A brief that would have to spell out the edits means you make them.

**Approval.** Before a task's first spawn, state a delegation plan: each spawning step's switch, `model effort`, count, and whether it edits files. With `subagent approval: off`, the default, say it in one sentence and spawn, and say any later change the same way. With `subagent approval: on`, which the session-start note names, show it and spawn; each request's first spawn opens an approval dialog. End your turn to ask before you raise a model or effort or add a step. No agents, no plan. A new task needs a new plan.

**What each way costs.** Text you read here stays in context and is re-read every turn until compaction, so reading is cheapest for something small or needed again soon. A subagent pays its own start (about 1k tokens of empstack instructions, measured) and its brief, and its summary drops detail you may need later. It pays off for large outputs, long files and repeated reads whose answer is all you need. Count these costs before you plan phases or fan-out.

**Spawning.** Give file paths, not pasted context. Never poll. In the desktop app your spawns run in the background and notify you when they finish; a subagent's own spawns run in the foreground.

- Inside a playbook step: `subagent_type: "empstack:poteto-agent"`, while this chat runs the playbook. **interrogate** and **arena** name their own type.
- Read-only: a search goes to `subagent_type: "Explore"`, which reads excerpts. A review, judgment or audit that must read files whole goes to `subagent_type: "general-purpose"`. Either way, "do not edit files" goes in the brief and `git status` runs afterward.
- Workers that edit at the same time never touch the same file. Give each file one owner, or each worker its own checkout.
- Own checkout: `isolation: "worktree"`, with the starting branch or commit in the brief. A new worktree starts from the last commit, so when the work depends on uncommitted changes, write them, untracked files included, to a patch, and have the brief say to `git apply` it first and confirm with `git status`. Claude Code removes only a worktree left unchanged. Once you have what you need from one (a graft, a verified finding, a merged branch), remove it with `git worktree remove` and delete its branch. Keep one that holds unmerged work you still need.

**Parallel workers.** Workers on slices of one job, or racing on one brief, each get `Switch: swarm workers` in the brief.

- A race declares its selection rule before spawning: `first pass`, `rank all` or `best-of`. A model race names each arm's model and leaves the `Switch:` line out. With `default` pinned, every arm runs on that pin, so say the race cannot compare models.
- A worker that verifies or measures commits gets the exact SHAs. A measurement brief also names the method (sample count, what one sample is, order), and the worker records both. A result missing them counts as no result.
- A worker with no result is a gap, never a pass. Respawn it once, and a second miss stays a gap in the report.

**Switch line.** A brief that belongs to a spawn point a skill names carries a line of its own that reads `Switch: <name>`, or `Switch: <name> <seat>` for seat `<seat>` of a panel, counting from 1. A brief with no such line reads the `default` switch. Under `auto`, you pick `model` and `effort` for each call by your own judgment of the work. A panel seat follows `panels.md`.

The person pins a switch in `~/.claude/empstack/switches.md`, the one place models are set. A hook then replaces the call's model, and its effort when the pin names one. Before the delegation plan, read that file if it exists. With `CLAUDE_CONFIG_DIR` set, it is `empstack/switches.md` under that folder. A pinned value is what runs, so put it in the plan and in any report of a subagent's model. A switch set to `inherit` drops `model` and `effort`, so the subagent runs on its type's default, which is your model for `general-purpose` and `empstack:poteto-agent`.

If the Agent tool rejects a value, use the nearest effort it accepts for the same model, then another model it accepts, and say so. Leaving out `model` is no way out, since a hook refuses that under `auto` and puts a pin back. When a pinned value is rejected, tell the person their pin cannot run. **Arena** replaces the second step: a runner still rejected is dropped, keeping at least two, and a cross-judge still rejected is skipped.

**Model calls in the shell.** A `claude` command you run in Bash or PowerShell names `--model` and `--effort` on the command itself. Start `claude -p` at `--model haiku --effort low`. Go up only when the answer takes judgment, such as code review, design or writing. A call that tests a certain model names that model. A hook refuses a command that leaves either out, or that differs from a pin on the `claude -p` switch. It cannot see inside a script file, so name both in any you write.

**Nested subagents.** `nested subagents` in the switchboard decides which subagents may start subagents of their own, and a hook refuses the rest. `autopilot`, the default, allows only an owner, whose brief carries `Switch: autopilot owner`. `on` allows any subagent you started, and its brief should say so. `off` allows none, owners included. A nested subagent never starts one.

**Briefs.** A hook puts [worker.md](../worker.md) above each worker's kickoff, with the Answer or Review section of [worker-contract.md](worker-contract.md) when its type or switch asks a question or checks a change, and nothing above an `arena runners` seat. The kickoff opens with the goal. The rest says what done looks like and leaves the method to the worker.

- Include why the goal matters (when not obvious), the done-when, the files and folders the worker may change, and what this chat already tried and saw fail.
- Leave out steps, an implementation plan, summaries of code the worker can open itself, and the rules it already gets from [worker.md](../worker.md) or [worker-contract.md](worker-contract.md).
- An investigation brief asks the question and sets its bounds. Keep your own theory out of it. To test one idea, ask the question whose answer would rule it in or out.
- A review brief names the diff, the user's acceptance criteria, and the checks that already passed. It never includes the author's report.
- When the scope changes, send one new brief that replaces the old one, not a series of patches.
- A worker that is still running gets only the change, not the whole brief again.

**Sessions you start.** A hook opens the brief of a **Linked session** you start with one line: nobody may be watching, so it makes each choice it can undo and stops only before one it cannot. It gets no worker.md. Its turn-end note reaches you cut to 400 characters, and a question it leaves in the app's closing box waits until someone opens the session.

- Write its brief per **Briefs**, without a `Switch:` line.
- Hold back no reversible change. To keep a call for yourself, ask for it under Open.
- When its note arrives, read its last message whole with `list_events` before you report. Answer what it left open with `SendMessage`, take the rest yourself, and bring the person only the calls that are theirs.

**Owning the result.** You own every subagent's work. Review the diff and write your own summary. A fix round, follow-up, retry, or next item goes to a fresh subagent with the original brief, later directives, and the prior report and branch. A fix round also gets the findings you accept and what you decided about each. `SendMessage` an existing one only when the work needs its checkout, uncommitted changes, or a running process. Until an agent reports, do not describe its work to the user as done.

**A rejected fix.** A review can reject a worker's change more than once. Send back only the findings that hold up, where real use reaches the case or the damage cannot be reversed. A matter of taste or a hypothetical case is not a finding.

1. After the first rejection, run a fix round with the findings that hold up.
2. After the second rejection, find out why two rounds missed before a third one starts. The **attack-the-premise** principle skill says how. If the worker skipped work, split what is left into smaller briefs. If the problem is hard or its cause is unknown, run the retry at the highest model and effort the Agent tool accepts, with an agent type whose description covers that kind of problem, or do it yourself when none fits.
3. After the third rejection, take the work to the user.

Partial and blocked reports are not rejections. For `partial`, hand the parts listed under Open to an agent that can finish them. For `blocked`, send the work out again only once you have what was missing, such as access, a decision, or a fact.
