### Opening a PR

Invoked at the end of every other playbook. Run it only when the person asked for a PR or the run is unattended (see Unattended runs). Otherwise end with the verified change and offer the PR in one line.

Work from a git worktree off trunk, and keep unrelated work out of it. Rebase into small, landable commits. Run the built-in `simplify` skill (`/simplify`) over the diff before commit.

Title: `type(scope): subject`, naming a real symbol when one carries the change. Body: a one-minute briefing under 40 lines with these `##` headings in order, dropping empty ones: `## Why`, `## What changed`, `## Scope`, `## Tradeoffs` (only rejected alternatives a reviewer would otherwise ask about), `## Blast Radius`, `## Verification`.

Stack follow-ups by base branch. Open PRs ready, through the run's PR tool with `draft: false`. Without one, use `gh pr create` without `--draft`, or `origin pr create --status open` when Origin's CLI resolves the repository. Opening a PR does not start a babysit.

**Next:** the **Babysit** playbook when the person asks for the PR's status.
