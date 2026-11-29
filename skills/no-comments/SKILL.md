---
name: no-comments
description: Cut needless comments from a diff via Comment Sicko.
disable-model-invocation: true
---

# No comments

Other empstack skills live at `../<name>/SKILL.md`. Read one to run it.

Spawn Comment Sicko. Act on accepted findings.

Defer to Comment Sicko's fresh perspective.

## Scope

Use the caller's files or diff. Otherwise use the current diff against the base branch, including the working tree. With no base named, use the repo's default branch, or `main` if you cannot tell.

## Steps

1. Spawn `Agent` with `subagent_type: "empstack:comment-sicko"`. Pass the scope in a brief that carries `Switch: comment-sicko`. Do not restate its rules.
2. Inspect its report and diff. Reject application-code edits, scope escapes, exception-protected deletions, misstated `MUST KILL` reasons, and flags that treat kept intentional code as guilty. Reshape flags on our-code surprises stay actionable. Do not restore those comments. A keep survives only with proof it is about something we cannot change. Audit missed scoped lint and TypeScript suppressions. Correctness or safety suppressions stay actionable `MUST KILL`s, unless they carry the reason, unexpired date, and human approval that **correct** asks for. Restore deletions only with exact exceptions and scoped proof. Before accepting thin `IMPORTANT` or `do not remove` kills or keeps, trace their symbol or run `/empstack:why` on it. If a kill is ambiguous, do not restore. If a keep is refuted or still ambiguous, delete it. Revert and rerun one rejected report with the failure named. Reject a second, report it open, and fail `/empstack:no-comments`.
3. Fix trivial accepted flags directly by deleting a dead path, dropping a parameter, or using the real API. If any fix needs a shape, run `/empstack:architect` once for the accepted set and surrounding code. Stop at the sketch. Architect shapes. Step 4 implements.
4. Implement the smallest root-cause fix in scope. Remove every named workaround. If the root cause is out of scope, land the smallest in-scope fix and report the rest open. The **fix-root-causes** and **redesign-from-first-principles** principle skills guide intent only. Neither authorizes widening the fence nor fixing instances outside it. Never bolt on symptom guards.
5. Constraint comments say `do not remove`, `do not change wording`, or `talk to X before changing`. Leave keeps about things we cannot change. Encode each of the rest with the cheapest in-scope type, runtime check, test, or CI lint, without asking, then delete the comment. When no in-scope encoding exists, delete it, report the constraint open, and sketch the out-of-scope work.
6. Report the deletion count, restored comments, reruns, architect sketch, fixes, encodings, unenforced constraints, and other open work.
