# Issue tracker: GitLab

Issues and specs for this repo live as GitLab issues. Use the [`glab`](https://gitlab.com/gitlab-org/cli) CLI.

## Conventions

- **Create an issue**: `glab issue create --title "..." --description "..."`.
- **Read an issue**: `glab issue view <number> --comments`. Use `-F json` for machine-readable output.
- **List issues**: `glab issue list -O json`, with `--label` filters.
- **Make an issue a sub-issue of a parent**: put `Part of #<parent>` at the top of its description and link it to the parent (`glab issue create --linked-issues <parent> --link-type relates_to`).
- **Blocking**: GitLab's native blocking link, added with the `/blocked_by #<n>` quick action posted as a note (`glab issue note <n> --message "/blocked_by #<blocker>"`). Native blocking links are Premium/Ultimate; on the free tier, or where unavailable, put a `Blocked by: #<n>, #<n>` line at the top of the description. A ticket is unblocked when every blocker is closed.
- **Comment on an issue**: `glab issue note <number> --message "..."`. GitLab calls comments "notes".
- **Apply / remove labels**: `glab issue update <number> --label "..."` / `--unlabel "..."`.
- **Close**: `glab issue close <number>`. It takes no closing comment, so post the explanation first with `glab issue note <number> --message "..."`, then close.
- **Merge requests**: GitLab calls PRs "merge requests": `glab mr create`, `glab mr view`, `glab mr note create`, the same shape as `gh pr ...` with `mr` for `pr` and `note create --message` for `comment --body`.

## When a skill says "publish to the issue tracker"

Create a GitLab issue.

## When a skill says "fetch the relevant ticket"

Run `glab issue view <number> --comments`.

## When a build works a ticket

End the merge request's `## Why` with `Closes #<n>`, so merging it closes the ticket.

## Wayfinding operations

The **map** is a single issue with **sub-issues** as tickets, each linked to it.

- **Map**: a single issue labelled `wayfinder:map`, holding the Goal / Notes / Decisions-so-far / Not-yet-specified body. `glab issue create --label wayfinder:map`. (On GitLab tiers with native epics, an epic may hold the map instead; a labelled issue works everywhere.)
- **Open maps**: **List issues** with `--label wayfinder:map`.
- **Close the map**: **Close** it.
- **Reopen the map**: `glab issue reopen <map>`.
- **Sub-issue**: made with the map as parent (see **Make an issue a sub-issue of a parent**), with labels `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: see **Blocking** under Conventions.
- **Ready query**: list the map's sub-issues with `glab api projects/:id/issues/<map>/links`, keeping open issues that carry a `wayfinder:<type>` label; drop any with an assignee or an open blocker: a native `blocked_by` link to an open issue (`glab api projects/:id/issues/<sub-issue-iid>/links`), or an open issue in the `Blocked by` line. First in map order wins.
- **Claim**: `glab issue update <n> --assignee @me`, the session's first write.
- **Resolve**: `glab issue note <n> --message "<answer>"`, then `glab issue close <n>`, then add a context pointer (gist + link) under the map's `## Decisions so far` heading.
