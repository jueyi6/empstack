# empstack

The words empstack uses for the agents in a run and the settings that steer them.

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

**Grandchild agent**:
An agent a **Subagent** starts. It starts no agents.
_Avoid_: nested subagent, sub-subagent

**Fork subagent**:
A **Subagent** that starts with the **Lead**'s whole conversation instead of a brief.

## Settings

**Switch**:
One named setting that decides the model and effort for the **Subagents** started at one place in empstack.
_Avoid_: role

**Switchboard**:
The one file, `~/.claude/empstack/switches.md`, that holds every **Switch** and the delegation settings.
_Avoid_: models file

**Ladder**:
The table in `skills/empstack/references/subagents.md` that gives the model and effort for each kind of work. A **Switch** set to `auto` follows it.

**Delegation mode**:
How much of a task the **Lead** hands to **Subagents**: solo, focused, balanced, or swarm.
_Avoid_: orchestration level
