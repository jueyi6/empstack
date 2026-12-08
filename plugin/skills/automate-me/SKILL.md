---
name: automate-me
description: Learn how the user works from past chats and a few questions, and write or update a short rules file loaded every session and a personal skill (my-mode) for the rest.
disable-model-invocation: true
---

# Automate me

Turn the user's working conventions into two files. The few they want in every session go to a short rules file, `~/.claude/rules/<name>.md`. The rest go to one personal `-mode` skill, such as `my-mode`, which runs when they type `/<name>`.

## Fit

1. The user wants a task-specific skill, or one narrow workflow such as how they write commit messages → this skill does not apply. Use `skill-creator` when the session has one, and stop.

## Existing skill

1. Look for `.claude/skills/**/*-mode/SKILL.md` and `~/.claude/skills/*-mode/SKILL.md` that belong to the user (`my-mode` or `<handle>-mode`), and for its rules file, `~/.claude/rules/<name>.md`.
   - One exists → unless the user already said to update it, ask with `AskUserQuestion`: update it (the default for repeat runs) or start fresh (ask why first).

## Mine

1. Find this workspace's transcript folder as `../recall/references/reading-history.md` says, and read only that folder.
2. Take the last 2-4 weeks and split them into 3 slices.
   - Updating → take the time since the skill was last edited (`git log -1 --format=%cI <path>`).
3. Spawn one subagent per slice in one message. Each brief carries `Switch: history reader`, the folder, its slice and these signals. Each returns a short list of patterns with evidence pointers.
   - Response preferences (length, tone, format, "dumb it down" corrections)
   - Delegation habits (subagents, models, specialized workflows, parallelism)
   - Verification posture (what "done" means, unit tests vs live repro, reviewers)
   - Code and prose discipline (style, principles cited, lint/format tools)
   - Process conventions (worktrees, commits, PRs, review/merge tooling)
   - Meta preferences (fixing skills mid-task, proposing new ones)
4. Keep patterns seen in 2+ slices. Drop lone signals: a preference stated once, or contradicted later, is noise.

## Ask

1. Ask with `AskUserQuestion`, one or two questions per round, 2-4 options each, `multiSelect: true` for category questions. Start broad ("Which areas matter most?"), then follow up on the chosen areas.
   - Updating → ask what changed or is missing, not what to capture from zero.
2. Ask which rules must hold in every session, even when the user never types `/<name>`. Offer the strongest patterns as options, with `multiSelect: true`. Say that the rules file loads in every session and costs its length each time, so it takes a few lines, ten at most. The rest go to the skill.
   - Updating → also ask whether a line should move between the two files.
3. Finish with one plain chat question for anything the options missed.

## Draft

1. Group the signals into sections, only where the user has a specific, non-default rule. Common ones:
   - **Response style**: length, tone, format.
   - **Autonomy**: how much to do without asking, MCP tool use.
   - **Understand first**: which skills to reach for when scoping or investigating a change.
   - **Subagents**: default, parallelism, model-to-task, specialized workflows.
   - **Prose / code discipline**: principles, lint tools, style guides.
   - **Review and verify**: repro posture, verification skills, live-testing tools.
   - **Process**: git worktrees, commits, PRs, review/merge tooling.
   - **Skills**: skill-authoring habits, fix-the-skill-first, proposing new skills.

   Read the **empstack** skill for granularity, not content. The rules the user picked for every session leave these sections for the rules file.
2. Pick the name and path. An existing skill keeps both.
   - Name: `my-mode`. A project skill takes `<handle>-mode`, so teammates' skills do not collide. The handle is the user's first name or a chosen identifier.
   - Path: `~/.claude/skills/<name>/SKILL.md`, so it holds in every project. The project takes it only when the user asks: `.claude/skills/<handle>/<name>/SKILL.md` when the repo has an established personal category for that handle, else `.claude/skills/<name>/SKILL.md`.
   - Rules file: `~/.claude/rules/<name>.md`, which loads in every project, even for a project skill. A rule that holds in one project only stays in the skill.
3. Write the skill with `skill-creator` (when the session has one), and the rules file by hand.
   - Updating → edit each file in place. Keep sections the user has not contradicted, revise those with new evidence, and add a section only for a genuinely new rule.
   - `description`: trigger on the name, `/<name>` and "work in their style", never on generic keywords like "write code". Keep it one YAML scalar, quoted when punctuation requires it.
   - `disable-model-invocation: true`, so it runs only when the user types `/<name>`. Drop it only when the user wants the agent to load the mode on its own.
   - The rules file: a `#` heading, then one line per rule, with no frontmatter, so it loads in every session. The skill repeats none of its lines.
   - Write rules as imperatives about "the user", not the author's first name. Point to other skills and principle docs by path, and paste nothing from them.

## Polish

1. Apply the **unslop** skill and `skill-creator`'s writing guidelines to every line of both files. Keep them operational and short: a mode skill is not a manual, and each line of the rules file costs tokens in every session.
2. Show both drafts, the rules file first, and ask whether they read like the user, what they missed, and whether a line belongs in the other file. Then ship, skipping `skill-creator`'s benchmark loop. Run a description-optimization loop only if trigger accuracy proves a problem.

## Land

The rules file and a skill under `~/.claude/skills/` are done once written, with no commit. Tell the user the rules file applies from their next session. A project skill goes through `../empstack/playbooks/opening-a-pr.md`, which says when to open a PR. Never push to main directly.
