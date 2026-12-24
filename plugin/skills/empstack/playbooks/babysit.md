### Babysit

- Declare the mode in your first line, before any poll: `drive` loops to merge-ready, `threads-only` touches only review threads, `check` is one status pass and a report. Asked how the PR stands → `check`; asked to get it green or merged → `drive`.
- Poll with `../scripts/watch-pr/watch-pr`, with `--status-only` in `check` mode. Where Origin's CLI resolves the repository, use `origin pr view <pr> --checks` and `origin pr checks <pr> --watch` instead. Where Claude Code already watches the PR (the desktop app's Auto-fix), run no watcher.
- Never rebase, retarget, or force-push. Order: conflicts, threads, CI. Report a conflict or a stale base and stop: name the branch that needs the rebase, and the places on trunk that now call code the PR deletes or moves.
- A flake earns one fresh build. Only the diff's own failures get a commit.
- Review bot comments → `../references/review-bot-triage.md`. Reply to a thread with `gh api --method POST "repos/<owner>/<repo>/pulls/<pr>/comments/<comment-id>/replies" --input <payload.json>` or `origin pr thread reply <thread-id> <pr> --body-file <reply-file>`, never with shell built from comment text.
- A human reviewer's approval is a wait.

**Next:** the **Shipping** playbook once the PR is green and the person asks to land it.
