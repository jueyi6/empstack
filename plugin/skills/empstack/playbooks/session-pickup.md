### Session pickup

Resume from the prior trail; don't redo it.

1. Find the trail: a decision trail in `.empstack/`, a local transcript of this workspace (located as `../../recall/references/reading-history.md` says), or a pushed branch. Read the metadata and last messages first, then scan back for decision points. Parse a long transcript in a subagent whose brief carries `Switch: transcript reader`, and keep only the reduced timeline in the main thread.
2. An open wayfinder map (**Open maps** in `docs/agents/issue-tracker.md`) is the trail for a planning effort: continue with "Work through the map" in the Wayfinder playbook. The rest of this playbook is for build work.
3. Reconstruct the branch and worktree, what landed (`git log`, `git diff` against the base), the open todos and the decisions made. Name the resume point. Do not re-run the prior repro or redo finished work.
4. Check each inherited claim of done once against the original goal on the real deliverable (**principle-prove-it-works**). A prior self-report is not proof. A claim that fails goes back to pending.
5. Route the rest to the matching playbook with a verdict: continue the execution, ship a finished recommendation, ratify or override a prior conclusion, or postmortem a failed run.

**Reply:** where the prior agent stopped, what you inherited vs redid, the resume point, and the outcome.

**Next:** the playbook the prior trail stopped in.
