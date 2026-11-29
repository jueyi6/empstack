# Changelog

## 2026-11-29: one switchboard for every subagent

- `~/.claude/empstack/switches.md` replaces the models file in `~/.claude/rules/`, which is no longer read. No session loads the new file. The hooks read it at every spawn, and the next prompt names any line that changed. `/empstack:setup` writes it with every switch at `auto` and offers to delete the old file.
- Every place empstack starts a subagent has a switch, 23 of them plus `default`, and every brief names its switch on a `Switch:` line. `auto` lets empstack pick from the ladder in `skills/empstack/references/subagents.md`. A pin such as `bug-fix: sonnet high` replaces whatever model and effort the call asked for. `inherit` runs the subagent on its agent type's default, as the old `auto` did.
- `approval: off` is the new default. The lead states its delegation plan in one sentence and spawns. `approval: on` brings back the wait for the person's yes before the first subagent. Either way the lead must have read `references/subagents.md` since the last compaction.
- `mode` sets how much the lead delegates. It is `solo`, `focused` (the default, where the lead writes the code), `balanced`, or `swarm`. The session-start note names the mode when it is not `focused`, and `approval: on` when set.
- `grandchildren` decides which subagents may start agents. The default, `autopilot`, allows only an autopilot PR owner, whose brief carries `Switch: autopilot owner`. A grandchild never starts one. A refused subagent is told to do the work itself.
- `poteto-agent` reads `worker.md` and the Principles index, not the whole entry skill. `GLOSSARY.md` names the sessions, agents and settings.
- `tools/check.mjs` fails when a spawn point lacks its `Switch:` line, a skill names an unknown switch, setup's switchboard lists other switches, or a skill names the old models file.

## 2026-11-29: typed prompts count again

- Claude Code now marks a typed prompt with `origin: {kind: "human"}`. The hooks took any prompt with an `origin` for a notification, so the first-subagent hold never saw the person's yes and refused every spawn, and the language check could not tell one reply from the next. A prompt whose origin is human counts again. Task notifications and messages from other sessions still do not.

## 2026-11-29: reply-language check

- `/empstack:language <language>` turns on a hook that corrects replies in the wrong language. Its setting is `~/.claude/empstack/language.json`, outside `~/.claude/rules/`, so no session loads it. `/empstack:language off` removes it. The command is hidden from the model's skill listing.
- empstack does not tell the model which language to answer in: that is a line in the user's own memory. When their memory has none, the command suggests one and adds it to `~/.claude/CLAUDE.md` only on their yes.
- Supported are languages with their own script: Korean, Japanese, Chinese, Russian, Ukrainian, Bulgarian, Serbian, Greek, Arabic, Persian, Urdu, Hebrew, Thai, Hindi, Marathi and Nepali. Languages written in Latin letters are not, because their letters cannot be told from English.
- A Stop hook checks the main thread's reply. When less than 25% of its letters are in the language, not counting code, URLs and paths, the reply is sent back once per prompt to be written again in it.
- With no language set, a prompt written in a supported language after an English reply makes Claude answer in that language and offer, once per session, to set it up.

## 2026-11-29: a lighter entry skill

- The entry skill's subagent rules (agent types, models and effort, owning the result) moved to `skills/empstack/references/subagents.md`, read before a task's first subagent. The entry skill is 10,608 → 8,872 characters, and its budget is 9,500.
- A hook holds an empstack session's first subagent until that file was read since the last compaction and the person answered after it, so the delegation plan is always shown and approved first.

## 2026-11-29: mpstack is now empstack

The plugin, the repository (`jueyi6/empstack`), the command prefix (`/empstack:`), the entry skill, `update-empstack`, the models file (`~/.claude/rules/empstack-models.md`) and the `EMPSTACK_*` variables are renamed. There is no alias for the old names. To move over: uninstall `mpstack`, install `empstack`, and rename `~/.claude/rules/mpstack-models.md` if you have one.

## 2026-11-29: Matt Pocock's skills @ bbadaa63

Upstream: Matt Pocock's skills 1.3.2 → `mattpocock/skills` @ bbadaa63 (no release).

- `to-tickets`: a ticket's Parent section names the parent issue's title, then its reference.

## 2026-11-29: TokenEconomizer bundled

Upstream: TokenEconomizer 0.1.0 (`microsoft/TokenEconomizer` @ 747b8016, MIT), copied unmodified into `vendor/tokeneconomizer/`.

- Tool pruning, micro-skills and TokenEconomizer's loop guard run with no separate install. Python 3.10+ is needed for them; `/empstack:setup` checks it and offers to install it.
- A tool pruned from a repository comes back on its own: when a ToolSearch misses it, a hook restores it and the model searches again, in the same session.
- empstack sets TokenEconomizer's defaults once, and never a setting you already have: the tools its workflow needs join the protect list, micro-skills run as `envfacts` (facts from failures that repeat across sessions, no model calls), and `history_import` is on (a repository's earlier Claude Code sessions are read once, no model calls).
- Its commands are `/empstack:te-status`, `te-config`, `te-toolprune`, `te-microskills` and `te-repos`, hidden from the model's skill listing. The old aliases `facts` and `untool` are gone.
- The two loop guards are one feature: stage 1 refuses an identical call after 3 failures at once, stage 2 (TokenEconomizer) redirects a larger loop after about 18 tool calls.
- Always-loaded text is smaller and budgeted: the entry skill's listing line 287 → 113 characters, the session-start note 551 → 451, `poteto-agent`'s description 486 → 185.

## 2026-11-29: hook checks

empstack's hooks used to do one thing: print the entry text at session start. They now run checks on more events, all through one dispatcher (`hooks/guard.mjs`). Each check runs on its own, so one failing check cannot silence the others.

- Repeat failures: a tool call that already failed 3 times with the same input is denied on its 4th try, with a note to change the approach. The count is kept per agent. Any successful call by that agent resets it.
- Finish checks: a turn that ends with open plan items gets sent back to continue them or close them. The plan can be TodoWrite, the desktop app's plan, or the CLI's task tools. A subagent that ends with an empty report, open plan items, or no `Status:` line (for `worker.md` kickoffs) gets the same. The limits are 3 rounds for the main thread's plan and 8 rounds per user prompt in total.
- Worker contract: `empstack:poteto-agent`, `general-purpose` and `Explore` subagents are told at start to follow the new `skills/empstack/references/worker-contract.md`. It covers the report shape, the `Status:` first line, what to do after the same failure twice, and review severities.
- Compaction: the summary request asks for a seven-section handoff. After compaction, the model is told which empstack skills to read again and where the full transcript is. It is also told that tool results outrank claims in the summary. Each summary is kept in a per-session digest file, and `recall` reads the digests first (`skills/recall/references/reading-history.md`).
- Model routing: a brief with a `Role: <role>` line gets any unset `model` and `effort` filled from `~/.claude/rules/empstack-models.md`. Values you set yourself are never changed.
- Long transcripts: hooks read only the last 16 MB of a transcript, so every hook finishes in about 0.1 s, even on a 763 MB transcript.
- State lives in `${CLAUDE_PLUGIN_DATA}`. Set `MPSTACK_STATE_DIR` to put it somewhere else.
- `tools/check.mjs` now runs the hook tests (`node --test`). CI runs them on Ubuntu and Windows.

## 2026-11-26: shorter entry skill

The entry skill is reworded from 11,764 to 10,699 characters (about 270 tokens less per task). No rule was removed. The route section is unchanged, and the three route smoke prompts pass 3/3 each.

## 2026-11-26: pstack 0.15.48

Upstreams: pstack 0.15.46 → 0.15.48 (`cursor/plugins` @ b1fbf4b6), Matt Pocock's skills 1.3.2 (`mattpocock/skills` @ 6f7f7831, no release).

- New skill `reframe` from pstack: teaches the expert words for what you are building, borrows terms from neighboring fields, checks every cited link, and rewrites your description. Run it with `/mpstack:reframe`. Listed in `help`.
- `domain-modeling`: glossary definitions bold the other glossary terms they mention and say how the two relate.
- Left out: pstack's guide page and README changes (mpstack carries no guide pages; the `help` row covers it). Matt's `chief-of-staff` changes (an unreleased `in-progress` skill).

## 2026-11-22: wayfinder, fused with pstack

`wayfinder` (Matt Pocock's skills 1.3.2) is now part of mpstack. The first release left it out as overlapping pstack's large-work skills. That was wrong: it plans by resolving decisions, which pstack has no skill for.

- The map, decision tickets, fog and frontier are kept as upstream wrote them.
- Tickets are resolved with pstack's tools: `research` tickets use `research`, `how` or `why`. `prototype` tickets run the Prototype playbook. One-way-door shapes go through `architect`. Every answer carries its evidence label.
- HITL tickets are the user's call. AFK tickets proceed without asking. Research fan-out goes through the delegation plan.
- Arrival hands the route to `to-spec` and `to-tickets`, `figure-it-out`, or the Multi-phase plan playbook, with the map's decisions as settled input.
- pstack's side points back: `figure-it-out`, Multi-phase plan and Session pickup read an existing map and send unsettled large work to `wayfinder`.
- The tracker templates regain their "Wayfinding operations" sections.

## 2026-11-22: first merged release

Upstreams: pstack 0.15.46 (`cursor/plugins` @ 792440e8, tree `harness/pstack/claude-code`), Matt Pocock's skills 1.3.2 (`mattpocock/skills` @ abeeaf95).

mpstack is now self-contained. The earlier design, a thin plugin that routed between two separately installed plugins, is gone.

From pstack, ported to Claude Code:

- Every skill except `make-bot-ui` (it targets a Grok bot). `poteto-mode` became `mpstack`, `poteto-help` became `help`, `setup-pstack` became `setup`.
- Agents `poteto-agent` and `comment-sicko`.
- Dropped: the harness adapter and the guide pages (their content is now in the skills), guide images, the statechart test corpus.
- Rewritten by hand: `mpstack` (entry), `help`, `setup`. Edited by hand: `arena`, `swarm`, `how`, `recall`, `shipping`, `autopilot-full`, `worktree-cleanup`, `automate-me`, `authoring-a-skill`, `eval`, `session-pickup`, `show-me-your-work`, the review-bot triage reference.

From Matt Pocock's skills:

- `grilling` and `grill-with-docs` → `grill`. Facts are looked up directly. `domain-modeling` loads only when a term or decision is written down.
- `domain-modeling`, `to-spec`, `to-tickets`, `research`, `setup-matt-pocock-skills` → `setup-tracker`.
- Triage labels and the wayfinder sections are removed. Tickets gain a Proof line that the build's verify step must show.
- Not taken, because pstack owns the job: `tdd`, `diagnosing-bugs`, `prototype`, `codebase-design`, `code-review`, `pr`, `writing-for-agents`, and the rest.

New in mpstack: the route step (Interview or Build) ahead of everything else, the delegation plan, `tools/check.mjs`, `tools/upstream.mjs`, the `update-mpstack` runbook.
