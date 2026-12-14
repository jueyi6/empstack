### Authoring or modifying a skill or agent

1. Creating a skill, or changing its sections, files or frontmatter → the `skill-creator` skill, if the session has one. An edit to lines inside a section skips it.
2. Validate: frontmatter has `name` and `description`, referenced files exist, cross-skill links resolve.
3. A change to what an agent does → test cases. A rewording that keeps behavior needs none.
   - Size a live run of Claude to what it proves. A probe of whether something happens (a hook fires, a setting takes, a session compacts) proves the same on Haiku at low effort, its subagents included. A behavior that depends on which model runs needs that model. Pay for a bigger model or effort only when the test is about how a model judges.
4. Run **Opening a PR**.

When in doubt, delete. Keep only prose that changes a decision, and give a reason only where the rule is confusing without one. Point at structural sources (types, READMEs, config) per "Prose agents read" in **technical-writing**.

Write steps by these rules.

1. One step does one action, in running order, and refers to nothing later.
2. Each branch goes on its own line as `If X → target`.
3. The main path comes first and the exceptions after it.
4. Point at another document by its path and heading, never by a step number or letter.
5. State each rule once and link to it from elsewhere. A rule every run needs stays inline where it is used.

**An agent**, a subagent type, takes these steps in place of 1 to 3.

1. Write `<type>.md` in `~/.claude/agents/` for every project (`agents/` under `CLAUDE_CONFIG_DIR` when set), or in `<repo>/.claude/agents/` for one. Frontmatter: `name` (letters, digits, `-`, `_`), `description` (when to delegate to it), and as needed `tools`, `disallowedTools`, `model`, `effort`, `permissionMode`, `maxTurns`, `skills`, `memory`, `mcpServers`, `hooks`.
2. Wire it into the switchboard, `~/.claude/empstack/switches.md`.
   - Model: a switch line `<name>: <model> <effort>`, or `inherit` for the file's `model`. Whatever starts the agent (a skill, a playbook, a `CLAUDE.md` line) names `subagent_type: "<type>"` and puts `Switch: <name>` in the brief. A brief without one reads `default`.
   - Autocompact: `<type> autocompact: <size>`, 100k or more, or the type's row under the sidebar's `by subagent type` (`서브에이전트 종류별`). empstack registers a copy `empstack:<type>-<size>` with that `autoCompactWindow` and sends each spawn of `<type>` to it. The copy keeps the body and `tools`, `disallowedTools`, `model`, `effort`, `permissionMode`, `maxTurns`, `skills`, `initialPrompt`, `memory`, `isolation`, `background` and `omitClaudeMd`. An agent with `mcpServers` or `hooks`, or with one of those fields empstack cannot read, gets no copy, and the type's row names the field in red. Built-in types (general-purpose, Explore, Plan) and other plugins' agents keep their model's size.
3. Verify. A new file gets its `by subagent type` row and its copy from the next session or `/reload-plugins`. Spawn it once on a small task and confirm it reported, as `empstack:<type>-<size>` on its sidebar line when it has a size.

**Reply:** what the skill or agent does, key design decisions, validation notes. For an agent, its switch, its size and the verifying spawn.

**Next:** none for a file outside a repo, else the **Opening a PR** playbook.
