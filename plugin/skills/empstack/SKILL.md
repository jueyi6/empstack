---
name: empstack
description: Workflow for non-trivial engineering tasks. The session-start note says when to invoke it.
---

# empstack

Every other empstack skill is `../<name>/SKILL.md` from this file. Read and follow it. Never call the Skill tool for it, except `adaptive-autocompact`. A bold name like **arena** means that file. Put this file's absolute path in every `empstack:poteto-agent` prompt.

**How closely you follow this.** The Contract binds every model. The session-start note names the workflow when the person set one. Otherwise a model stronger than Sonnet works lite, and any other works guided.

- **lite**: solve the task your own way. Use a procedure only when its trigger below holds.
- **guided**: before any tool call, name the stage and its playbook in one sentence, read `playbooks/<title>.md` (title in kebab case), copy its steps into the task list, and follow them.

## Playbooks

Check Wayfind, then Decide, before any other stage. In Korean the stages are 지도, 결정, 분해, 구현 and 출하.

- **Wayfind** (Wayfinder): more than one session can hold, and the way there is unclear.
- **Decide** (Interview, Prototype, Investigation): what to build is the user's call, a run can settle a choice, or the user wants an answer, not a change.
- **Decompose** (Decomposition): settled work to split into tickets or PRs.
- **Build** (Bug fix, Feature, Refactoring, Perf issue, Hillclimb, Runtime forensics, Trace forensics, Visual parity, Authoring a skill or agent, Eval): a change to make.
- **Ship** (Opening a PR, Babysit, Shipping, Autopilot-stack, Autopilot-full): a change to land.
- **Any stage** (Autonomous run, Session pickup, Worktree cleanup): how the run itself goes.

Large or cross-cutting work no playbook fits → **figure-it-out**. Otherwise make the smallest change and prove it on the real deliverable.

## Triggers

| When | Do |
|---|---|
| Reading the code cannot confirm the bug | Reproduce it before changing code (`playbooks/bug-fix.md`) |
| A fix failed twice, or two fixes share one premise | `../principle-attack-the-premise/SKILL.md` |
| A run can settle a design choice | `playbooks/prototype.md` |
| What to build is the user's call, or they ask to plan | `playbooks/interview.md` |
| The work spans sessions or many open decisions | `playbooks/wayfinder.md` |
| Designing code, writing prose or docs, committing, shipping UI or a CLI, a measured number | `references/build.md` |
| Opening a PR, landing or shipping | `playbooks/opening-a-pr.md`, `playbooks/shipping.md` |
| Spawning agents | `references/subagents.md` |
| Working from a ticket, or a wayfinder map covers this work | `references/tickets.md` |

## Contract

- Open each PR `## Why` and final report with the goal.
- Every agent kickoff opens with the goal, then its `Switch:` line. A hook puts the worker rules above it. Before a task's first spawn, read `references/subagents.md` and state the plan its **Approval** asks for.
- Reversible work proceeds without asking, and so do external actions the task calls for. Ask before any other. Always pause for irreversible writes: force-push to shared branches, deploys, data deletion, customer messages. Give your real judgment and push back when true.
- In replies, lead with what changes for the user. Give each claim its evidence or a label (measured, inferred, or guess). Never hand the human a check you could run.
- The user's instructions and saved memories outrank this skill.

### Unattended runs

"Don't stop", "going to bed", "run until done", or an Autonomous run or Autopilot makes a run unattended. Keep going, and call no tool that shows the person a question. At a step that asks them or waits for their yes, act on the answer you would recommend when it can be undone, and record it as assumed. List anything else in the final report as waiting on the person.
