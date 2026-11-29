### Session pickup

**You own the resume point. Read the prior trail, don't redo it.**

1. Locate the prior trail. A resume note or decision trail in `.empstack/`, a local transcript in this workspace's transcript folder, found as `../../recall/references/reading-history.md` says, or a pushed branch. Read the metadata overview and last messages first, then scan back for the decision points. Parse a long transcript in a subagent whose brief carries `Switch: transcript reader`, and keep the reduced timeline in the main thread (the **principle-guard-the-context-window** skill).
2. An open wayfinder map (see **Open maps** in `docs/agents/issue-tracker.md`) is the trail for a planning effort. Read its body and continue with "Work through the map" in the Wayfinder playbook. The rest of this playbook is for build work.
3. Reconstruct operational state. The branch and worktree, what already landed (`git log`, `git diff` against the base), the open todos, the decisions made. The prior trail is authoritative input. Resist the bias to re-derive it.
4. Diff done vs pending. Compare what shipped against what was planned and name the resume point. Do not re-run the prior repro or redo completed work. A "let me verify from scratch" pass means you're treating the trail as untrustworthy when it's authoritative.
5. Check each inherited claim of done once against the original goal on the real artifact (the **principle-prove-it-works** skill). A passing prior self-report is not the proof. A claim that holds stays done. One that fails goes back to pending.
6. Route the remaining work to the matching playbook and pick the verdict: continue the execution, ship a finished recommendation, ratify or override a prior conclusion, or postmortem a failed run. The pickup playbook ends here. The routed playbook owns the rest.

**Reply:** where the prior agent stopped, what you inherited vs redid (ideally nothing redone), the resume point, and the outcome.

**Next:** the playbook the prior trail stopped in.
