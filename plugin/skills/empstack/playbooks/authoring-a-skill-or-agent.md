### Authoring or modifying a skill or agent

- Creating a skill, or changing its sections, files or frontmatter → the `skill-creator` skill, if the session has one.
- A change to what a skill or agent does → test cases. A rewording that keeps behavior needs none.
- Prose → when in doubt, delete: keep only prose that changes a decision, and give a reason only where the rule is confusing without one. Sort each sentence per "Prose agents read" in `../../technical-writing/SKILL.md`.
- Steps → each branch on its own line as `If X → target`. Point at another document by its path and heading, never by a step number. State each rule once and link to it, except a rule every run needs, which stays where it is used.
- Each changed file → check that its frontmatter has `name` and `description`, its referenced files exist, and its cross-skill links resolve.
- A new subagent type →
  1. Write `<type>.md` in `~/.claude/agents/` (`agents/` under `CLAUDE_CONFIG_DIR` when set) for every project, or in `<repo>/.claude/agents/` for one. Frontmatter: `name` (letters, digits, `-`, `_`), `description` (when to delegate to it), and Claude Code's optional fields as needed.
  2. Set its model in `~/.claude/empstack/switches.md`: `<name>: <model> <effort>`, or `inherit` for the file's `model`. Whatever starts it names `subagent_type: "<type>"` and puts `Switch: <name>` in the brief. A brief without one reads `default`.
  3. For an autocompact size, add `<type> autocompact: <size>` (100k or more) or set its row under the sidebar's `by subagent type` (`서브에이전트 종류별`). A file with `mcpServers`, `hooks` or a field empstack cannot read gets no sized copy, and its row names the field in red.
  4. Reload with the next session or `/reload-plugins`, spawn it once on a small task, and confirm it reported, as `empstack:<type>-<size>` on its sidebar line when it has a size.

**Next:** none for a file outside a repo, else the **Opening a PR** playbook.
