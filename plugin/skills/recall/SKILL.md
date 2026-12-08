---
name: recall
description: Rebuild the user's context from recent sessions on a topic.
---

# Recall

Other empstack skills live at `../<name>/SKILL.md`. Read one to run it.

Rebuild the user's recent working context on a topic and hand back a tight capsule of where things stand and what to do next. Stay on the topic: read only what its threads need, then stop.

Context lives in two records. Your chat history holds what you did and decided. The shared record (source control, the issue tracker, chat and issue channels, long-form docs, error tracking) holds what happened around the same code under other names: symptoms users keep reporting, fixes that shipped and got reverted, errors still firing in prod. Read both.

## Route

1. Check that recall fits the request.
   - One specific prior chat to resume → `../empstack/playbooks/session-pickup.md` instead.
   - Turning habits into durable rules and a skill → **automate-me** instead.
   - The user already gave a full state capsule (paths, branch, the change) → use it, and skip the history readers.

## Scope

1. Pin the window. "Recent" is a real range, by default the last 7 days. Never quietly turn "all" into "recent N".
2. Pin the topic, when one is named.
3. Pin the workspace: the active one by default. Read another project's transcripts only when asked.
4. State the scope back.

## Search

1. Read [references/reading-history.md](references/reading-history.md). It says where the transcripts are, to grep the compaction digests first, and how to weigh what history shows.
2. Take the newest transcript's absolute path: it is the current session, and every brief below carries it.
3. Spawn parallel history readers with `Switch: history reader`, each on a slice of the corpus. Each brief says to order candidates by real modification time (`ls -t`), never by UUID name; grep the topic first, then read only the matching chats and only their relevant regions; and skip the current chat and obvious noise (subagent, eval and test chats). Each returns one block per chat: topic, the user's goal, decisions, open threads, struggles and corrections, and the PRs, tickets and branches it touched, each citing the chat UUID.
   - One or two chats → search them yourself, with no fan-out.
4. In parallel with the history search, spawn one record investigator per shared-record source, as `general-purpose` so it keeps the session's MCP servers, with `Switch: record investigator`. Ask each what the current state is, what has been tried and did not hold, and what users are still reporting. "My work on X" still gets this sweep.
   - Pure activity recall with no named feature, file, subsystem, area or bug ("what did I do this week") → skip the investigators. Your history and live state are the whole answer.
   - An MCP source is unavailable → skip it and say so.
5. Fold the readers' and investigators' results together, thread by thread. A null result is a finding.

## Verify

1. Check the PRs, branches and tickets the search found against live state with `git` and `gh`.
   - The answer hinges on what an agent actually did (the tools it ran, files it read, errors it hit) → read the full transcript, not a trimmed local copy.

## Brief

Reply with the brief. Group by thread and stay on the named topic. Lead with the capsule, then the threads, then the problems, then the next move.

- **Capsule.** At most 5 bullets. What this work is and where it stands overall.
- **Threads.** One line each, prefixed with exactly one status tag: `[merged #N]`, `[open PR #N]`, `[in flight <branch>]`, `[verified, uncommitted]`, `[reverted #N]`, or `[planned, not started]`. Every thread gets a tag.
- **Problems.** At most 5, the recurring ones. Include the symptoms users keep reporting and any fix that shipped and was reverted, so the next attempt starts where the last one failed.
- **Next move.** The single most useful next action, concrete.

An adjacent feature or ticket stays out unless it blocks this one. When the capsule and thread lines outgrow a screen, cut detail before you cut threads. Write through the **unslop** skill, cite chat findings by UUID and shared-record findings by their source (PR #, ticket ID, chat permalink, error-tracker issue), and sanitize private context before any public output.
