# empstack

The words empstack uses for the agents in a run, the settings that steer them, and the tickets that plan the work.

## Sessions

**Main session**:
The session the user opened and talks to.
_Avoid_: parent chat, root agent

**Linked session**:
A session that another session started, listed under it in the app's sidebar. The user can open it and talk to it.
_Avoid_: nested session, side session, child session

**Session fork**:
A new session that starts as a copy of another session's conversation.
_Avoid_: fork (alone)

## Agents

**Lead**:
The **Main session** or **Linked session** that starts **Subagents** and answers for their work.
_Avoid_: runner, parent, orchestrator

**Subagent**:
An agent a **Lead** starts inside its session. It gets only its brief, unless it is a **Fork subagent**, and hands back one report.
_Avoid_: child agent, delegate

**Owner**:
A **Subagent** that carries one whole unit of work, such as one PR, from build to merge. By default only an owner may start agents.
_Avoid_: PR agent

**Worker**:
A **Subagent** that does one piece of a task: implement, verify, review, or explore. By default a worker starts no agents.
_Avoid_: helper

**Nested subagent**:
A **Subagent** that another **Subagent** starts, as Claude Code's docs call it. It starts no agents.
_Avoid_: grandchild agent, sub-subagent

**Fork subagent**:
A **Subagent** that starts with the **Lead**'s whole conversation instead of a brief.

## Settings

**Switch**:
One named setting that decides the model and effort for the **Subagents** started at one place in empstack.
_Avoid_: role

**Switchboard**:
The one file, `~/.claude/empstack/switches.md`, that holds every **Switch** and the delegation settings. With `CLAUDE_CONFIG_DIR` set, it sits under that folder instead of `~/.claude`.
_Avoid_: models file

**Ladder**:
The table in `skills/empstack/references/subagents.md` that suggests a model and effort for each kind of work. Under a **Switch** set to `auto`, the AI starting the subagent makes the pick, with this table as its starting point.

**Delegation mode**:
How much of a task the **Lead** hands to **Subagents**: solo, focused, balanced, or swarm.
_Avoid_: orchestration level

## Planning

**Map**:
The one tracker item that holds a Wayfinder effort's goal, its decisions so far and its **Unstated questions**. Each **Decision ticket** is a child of it.

**Decision ticket**:
A ticket whose resolution is a decision, not a slice of a build.

**Ready ticket**:
An open ticket with no open blocker that no session has claimed.
_Avoid_: frontier

**Ready question**:
A question in an interview whose prerequisite decisions are settled.
_Avoid_: frontier

**Unstated question**:
A question you can tell is coming but cannot state precisely yet. The **Map** lists them under Not yet specified.
_Avoid_: fog

**Goal**:
What done looks like for a piece of work.
_Avoid_: destination

**User ticket**:
A ticket the user decides. The agent puts it to them and waits.
_Avoid_: HITL

**Agent ticket**:
A ticket the agent resolves without asking.
_Avoid_: AFK

**Decision list**:
Each open decision in an interview and the decisions it waits on.
_Avoid_: design tree
