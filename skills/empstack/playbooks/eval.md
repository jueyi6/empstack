### Eval

**You own the experiment design. Plan, blind, run, synthesize.** Skip full evals for mechanical fixes, and use only the controls that can change the merge decision.

**Non-negotiables for blinding:**

- No `eval`, `test`, `judge`, `experiment`, `rubric`, `score`, `compare`, `benchmark`, `candidate`, or `arena` in any directory, file, or prompt the candidate sees.
- The candidate prompt looks like an organic user request.
- No chain-eliciting cues. Don't ask the candidate to list which skills, principles, or files they applied. Ask for design notes generally and grade chain-following from code shape, not self-report.
- Sanitize directory and slug names to project-shaped ones.
- Do not tell the candidate other candidates exist.
- The judge can know it's judging but sees outputs by sanitized label only, never by model name.
- Comparing two variants: one judge scores both sets in a single pass on one scale, blind to which set each output came from. For pairwise judging, swap A/B order across two passes (count order flips as ties) to cancel position bias, and check whether winners are simply longer.

**Steps:**

1. **Frame and preregister.** Freeze the variants, tasks, grading checks, exclusion rule, and promote threshold before running. Pair the variant against an unmodified control arm on identical `(task, model)` cells. Add a negative-control task when the edit could over-trigger or bloat unrelated work. For a multi-part edit, run an ablation (minimal subset or leave-one-out) so dead clauses do not ride along. Define deterministic behavioral checks first, and write a 3-6 criterion rubric only for what a judge must score. Hold both back from candidates.
2. **Set up sanitized environments.** Per-candidate working dir with the variant in place. Plant any context an organic task would have: a project skeleton, the skills the candidate would naturally read.
3. **Author organic prompts.** What a user would type. Pilot the control once to rule out ceiling or floor effects before scaling up.
4. **Spawn N parallel candidates** on different models per the **arena** skill's Phase A step 3 and Phase B, repeating a model when there are more seats than models. Each works in its own sanitized dir, with the same prompt per `(task, model)` cell. Run at least 2 independent trials per cell when chance could flip the verdict, report the spread, and call gaps inside the noise inconclusive. Leave the `Switch:` line and the worker.md line out of candidate prompts. Only the `default` switch then applies, so if it is pinned, every candidate runs on that value: say the run cannot compare models. Dispatch, wait for each to report, and pack results yourself.
5. **Grade deterministically first, then spawn one blinded judge** on a different model family per the **arena** skill's Phase C, its brief carrying `Switch: arena cross-judge`. Skip the judge when the deterministic checks decide the outcome.
6. **Verify adherence and zero contamination from transcripts, not self-report.** Read each candidate's local transcript in this workspace's transcript folder, found as `../../recall/references/reading-history.md` says. Its transcript sits under your session's `<session>/subagents/`. Confirm each treatment candidate opened the variant and no control read sibling variants, git history, or other runs. Grade chain-following from the files it really read plus the shape of the code, never from the candidate's own claims. When runs drop out or ignore the variant, report totals over all assigned runs before any slice that excludes them.
7. **Read every candidate output yourself** end to end. Compare to the judge's verdict; disagreement means a biased model or an ambiguous rubric. When quality is prose or judgment a person reads, include blinded control-vs-variant pairs so the operator can judge directly. Synthesize.

**Reply:** variant under test, checks and rubric, per-candidate notes, judge's verdict (if run), blinded pairs (when prose or judgment matters), your synthesis, and a recommendation to promote, trim, or reject the variant.

**Next:** the **Opening a PR** playbook when the variant is promoted.
