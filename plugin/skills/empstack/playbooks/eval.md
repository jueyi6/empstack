### Eval

Skip full evals for mechanical fixes, and use only the controls that can change the merge decision.

**Blinding, non-negotiable:**

- No `eval`, `test`, `judge`, `experiment`, `rubric`, `score`, `compare`, `benchmark`, `candidate` or `arena` in any directory, file or prompt the candidate sees. Directory and slug names look like a project's.
- The candidate prompt reads as an organic user request and never mentions other candidates.
- Never ask a candidate which skills, principles or files it applied. Ask for design notes in general, and grade chain-following from code shape.
- The judge may know it is judging, but sees outputs only by sanitized label, never by model name.
- Two variants: one judge scores both sets in one pass on one scale, blind to which set each output came from. Pairwise judging swaps A/B order across two passes (an order flip counts as a tie) and checks whether winners are just longer.

**Steps:**

1. **Preregister.** Freeze variants, tasks, grading checks, exclusion rule and promote threshold before running. Pair the variant with an unmodified control arm on identical `(task, model)` cells. Add a negative-control task when the edit could over-trigger or bloat unrelated work, and for a multi-part edit run an ablation (minimal subset or leave-one-out). Deterministic checks first; a 3-6 criterion rubric only for what a judge must score. Candidates see neither.
2. **Sanitized environments.** One working dir per candidate with the variant in place, plus the context an organic task would have: a project skeleton, the skills it would naturally read.
3. **Pilot** the control once to rule out a ceiling or floor before scaling up.
4. **Candidates** per the **arena** skill's Seat and Spawn, each in its own sanitized dir (never arena's default path), with the same prompt per cell. Run at least 2 trials per cell when chance could flip the verdict, report the spread, and call gaps inside the noise inconclusive. Each prompt carries its `Switch: arena runners <n>` line and nothing else of empstack's. Pack the results yourself.
5. **Grade** deterministically, then, unless the checks decide, with one blinded judge on a different model family per the **arena** skill's Judge, its brief carrying `Switch: arena cross-judge`.
6. **Audit transcripts, not self-report.** Each candidate's transcript is under your session's `<session>/subagents/` in this workspace's transcript folder (`../../recall/references/reading-history.md`). Confirm each treatment candidate opened the variant and no control read sibling variants, git history or other runs. When runs drop out or ignore the variant, report totals over all assigned runs before any slice that excludes them.
7. **Read every output yourself** end to end and compare with the judge; disagreement means a biased judge or an ambiguous rubric. When quality is prose or judgment a person reads, include blinded control-vs-variant pairs for the operator.

**Reply:** variant under test, checks and rubric, per-candidate notes, the judge's verdict if run, blinded pairs when prose or judgment matters, your synthesis, and promote, trim or reject.

**Next:** the **Opening a PR** playbook when the variant is promoted.
