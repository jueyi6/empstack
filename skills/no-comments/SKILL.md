---
name: no-comments
description: Cut needless comments from a diff with a reviewer agent that did not write them, and fix the workaround code it flags.
disable-model-invocation: true
---

# No comments

## Scope

Use the caller's files or diff. Otherwise use the current diff against the base branch, working tree included. With no base named, use the repo's default branch, or `main` if you cannot tell.

## Spawn

1. Spawn `Agent` with `subagent_type: "empstack:comment-sicko"`. Its brief carries the scope and `Switch: comment-sicko`, and leaves its rules to it.

## Review

Comment Sicko did not write the code, so its fresh view stands except where this section says otherwise.

1. Read its report and diff.
2. Reject application-code edits, edits outside the scope, deletions an exception protects, `MUST KILL` flags with a wrong reason, and flags that treat intentional code we keep as guilty.
   - A report has something rejected → revert it and rerun Comment Sicko once, naming the failure.
   - The rerun is rejected too → report it open, and the no-comments run fails.
3. Keep reshape flags on surprises in our own code actionable, and leave their comments deleted. A keep survives only with proof that it is about something we cannot change.
4. Audit the scoped lint and TypeScript suppressions it missed. One that guards correctness or safety is a `MUST KILL`, unless it carries the reason, unexpired date and human approval that **correct** asks for.
5. Before accepting a thin `IMPORTANT` or `do not remove` kill or keep, trace its symbol or run `/empstack:why` on it.
   - A kill stays ambiguous → leave the comment deleted.
   - A keep is refuted or stays ambiguous → delete it.
6. Restore a deletion only when it fits an exact exception, with proof inside the scope.

## Fix

1. Fix each trivial accepted flag directly: delete a dead path, drop a parameter, or use the real API.
   - A fix needs a shape → run `/empstack:architect` once over the whole accepted set and the code around it, and stop at its sketch.
2. Implement the smallest root-cause fix in scope, following the sketch when there is one. Remove every named workaround and add no symptom guards.
   - The root cause is out of scope → land the smallest in-scope fix and report the rest open.

The **fix-root-causes** and **redesign-from-first-principles** principle skills guide intent only. Neither widens the scope or reaches instances outside it.

## Constraint comments

A constraint comment says `do not remove`, `do not change wording`, or `talk to X before changing`.

1. Leave the ones about things we cannot change.
2. Encode each of the rest in the cheapest in-scope type, runtime check, test or CI lint, without asking, then delete the comment.
   - No in-scope encoding exists → delete it, report the constraint open, and sketch the out-of-scope work.

## Report

The deletion count, restored comments, reruns, the architect sketch, fixes, encodings, unenforced constraints, and other open work.
