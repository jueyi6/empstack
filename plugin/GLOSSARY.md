# empstack

The words empstack uses for the agents in a run, the settings that steer them, and the tickets that plan the work.

## Sessions

**Top-level session**:
The session the user opened and talks to.
_Avoid_: main session, parent chat, root agent

**Nested session**:
A session that another session started, listed under it in the app's sidebar. The user can open it and talk to it.
_Avoid_: linked session (the app's word for its list of them), side session (a separate app term), child session

**Non-interactive run**:
A `claude -p` (`--print`) call from the shell: Claude Code's non-interactive mode, once called headless mode. It is neither a **Nested session** nor a **Subagent**.
_Avoid_: headless run, subprocess

**Session fork**:
A new session that starts as a copy of another session's conversation.
_Avoid_: fork (alone)

## Agents

**Lead**:
The **Top-level session** or **Nested session** that starts **Subagents** and answers for their work.
_Avoid_: runner, parent, orchestrator

**Subagent**:
An agent a **Lead** starts inside its session. It gets only its brief, unless it is a **Fork subagent**, and hands back one report.
_Avoid_: child agent, delegate

**Owner**:
A **Subagent** that carries one whole unit of work, such as one PR, from build to merge. By default only an owner may start agents.
_Avoid_: PR agent

**Worker**:
A **Subagent** that does one piece of a task: implement, verify, review, or explore. By default a worker starts no agents. `empstack:worker` is empstack's agent type for one.
_Avoid_: helper

**Nested subagent**:
A **Subagent** that another **Subagent** starts, as Claude Code's docs call it. It starts no agents.
_Avoid_: grandchild agent, sub-subagent

**Fork subagent**:
A **Subagent** that starts with the **Lead**'s whole conversation instead of a brief.

## Settings

**Switch**:
One named setting that decides the model and effort for the **Subagents** started at one place in empstack, and, when its value ends with a size such as `150k`, where those that run as `empstack:worker` auto-compact. The `claude -p` switch does it for the `claude` commands agents run in the shell.
_Avoid_: role

**Switchboard**:
The one file, `~/.claude/empstack/switches.md`, that holds every **Switch**, the delegation settings and each model's **Autocompact line**. With `CLAUDE_CONFIG_DIR` set, it sits under that folder instead of `~/.claude`.
_Avoid_: models file

**Autocompact line**:
A **Switchboard** line such as `haiku autocompact: 200k` or `opus autocompact: auto`: where sessions and **Subagents** on that model auto-compact. It is not a **Switch**. It is kept in step both ways with `modelSettings.<model id>.autoCompactWindow` in Claude Code's `settings.json`.
_Avoid_: window line (reads as the model's context window). `<model> window:` is the old form, still read.

**Adaptive autocompact**:
The `adaptive autocompact: on` setting, under which the **Lead** decides when its own chat compacts and at what autocompact size, through the tool `mcp__empstack__adaptive-autocompact`.

**MCP idle proxy**:
`mcp-proxy/proxy.mjs`, which stands between the Claude desktop app and one of its local (stdio) MCP servers: it starts the server on its first tool call and stops it after an idle time. The **Switchboard** line `mcp idle: 60m` (or `off`) makes empstack route the desktop app's servers through it at each session start. It is not a **Switch**.
_Avoid_: MCP wrapper, lazy server

**Delegation mode**:
How much of a task the **Lead** hands to **Subagents**: solo, focused, balanced, or swarm.
_Avoid_: orchestration level

## Planning

**Map**:
The one tracker item that holds a Wayfinder effort's goal, its decisions so far and its **Unstated questions**. Each **Decision ticket** is a sub-issue of it.

**Decision ticket**:
A ticket whose resolution is a decision, not a slice of a build.
_Avoid_: child ticket, child issue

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
