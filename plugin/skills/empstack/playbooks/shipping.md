### Shipping

Use `origin pr` for every PR operation where Origin's CLI resolves the repository, else `gh`. Verifier briefs carry `Switch: verifier`.

1. **Have each PR verified by an agent that did not write it.** One verifier per PR, a subagent in its own worktree, runs the change as a user would (`../references/build.md`), parent against head, and posts `PASS`, `PASS+NOTES` or `FAIL` on that PR. Green CI and an approving bot review are not verdicts.
2. **Trust a verdict only for the patch it saw.** Before merging, compare `git patch-id` at the verdict's SHA with the current head. A different patch needs a fresh verdict.
3. **Merge, then read the PR back.** Merge with `origin pr merge <pr>` or `gh pr merge <pr> --squash`, then read `origin pr view <pr>` or `gh pr view <pr> --json state,mergedAt,baseRefName`: landed means merged with trunk as its base. A merge queue can report success for a PR it only queued, and a requested auto-merge is not a merge. Arm `--auto` only on a PR whose verdict covers its current head.

- A stack → land only the verified run from the bottom: stop below the first PR without `PASS` or `PASS+NOTES`. A verified PR above it waits, unless its branch neither holds nor needs the code below: then it can move onto trunk and land alone after a fresh verdict, since its old one ran with that code beneath it.
- Merging a stack → one PR at a time, naming only the lowest unmerged one: on Origin the plain command also merges every PR below the one you name, and on GitHub a PR whose base is still its parent's branch merges into that branch, not trunk. After each merge, retarget the next PR to trunk (`origin pr edit <pr> --base <trunk>` or `gh pr edit <pr> --base <trunk>`), move its patch onto the merge result and push it with `--force-with-lease`. While the stack lands, that move is the only change to any branch or base. A base that moves to trunk when its parent merges is expected.
- Watching a stack land → on GitHub, run `../scripts/watch-pr/watch-pr --queued-stack --stack-prs <the run's PRs, bottom-to-top>` in the background, and rerun it with the same list until it reports `COMPLETE`. On Origin, re-read the PR with `origin pr view <pr> --checks` each time `origin pr checks <pr> --watch` returns, until the top of the run reads merged.

**Next:** none.
