---
name: maintain-formal-verification-skill
description: Update formal verification after the code changes, rerun it, and tell model drift from code bugs.
disable-model-invocation: true
---

# Maintain a formal verification skill

This is the upkeep loop for a verify skill that `/empstack:create-formal-verification-skill` generated, or for any project-local skill that runs a model checker, prover, or code-level verifier against named code. The project-local skill handles a change that an agent makes while it uses that skill. This skill handles changes that skipped it: merges, edits made without the skill, and drift that builds up across many commits.

## Outcomes

Give each check one outcome, and say which:

- **in sync**: no change since the last sync alters what the check describes, and the check passes.
- **updated**: the code changed, the verification now describes the new code, and the check passes.
- **bug**: the verification describes the current code, and the code breaks the property. This is a finding about the code. It is not drift.
- **blocked**: the check could not be brought back in line or could not run. Say exactly why.

A check can be both updated and bug: the update makes the verification describe the code again, and then the property fails on it.

## Edit scope

Edit only the verification: models, driver code, property files, and the verify skill itself. Leave product code alone unless the user asks you to change it. When a property fails on the current code, report the failure, and keep the property and the model as strong as they were. Put the verification updates in a change of their own, separate from any product fix.

## Find the checks

1. Find the verify skill by what it does, since it has no fixed name: a project skill that runs a model checker, a prover, or another verifier against named code. Take the one the user named, else each one you find.
   - None exists → stop and point at `/empstack:create-formal-verification-skill`.
2. Read each one you took. For each check, collect the property, the code it covers, the bounds and assumptions, the command that runs it, and the sync commit, where it was last confirmed to describe the code.
   - The skill records no sync commit → use the last commit that changed the verification files, and say that you did.

## Run each check as it is

1. Run each check once before you change anything, and record the result. A pass shows only that the old description still holds. A failure can be drift or a bug: judge it after the rerun, not now.

## Read every change to covered code

1. Diff the covered files from the sync commit to the current commit, and read each commit message.
2. Look for covered code that moved. A covered function that is renamed, split, or moved to another file is still covered code.
3. Look for new code that touches the state a check guards, such as a new function that writes the same fields.
4. Decide which kind each change is:
   - **No effect.** The change does not alter anything the verification describes, such as formatting, comments, or code paths that the verification does not cover. Check this against the model or its driver code, not against the commit message.
   - **The verification no longer describes the code.** A step that was one indivisible action is now two, a branch was added or removed, a check moved, a new path reaches the guarded state, or a value now has a different range. The model or its driver code must change.
   - **The promise changed on purpose.** The change alters what the code promises, and evidence in the change says that this is intended: the doc comment, the tests, the changelog, or the commit message. The property must change, and you must cite that evidence.
   - **The promise may be broken.** The code changed, and no evidence says that the promise changed. Treat a failure that follows as a bug candidate.

## Update from the code, not from the result

1. Change the model or its driver code so that each changed part again points to code that a reviewer can open, and one indivisible step in the code stays one step in the verification. Write the update from the code before you rerun, never shaped by what makes the check pass.
2. Change a property only for a promise that changed on purpose. Write down the old wording, the new wording, and the evidence.
3. Keep the bounds unless the change makes them wrong.
   - A bound must shrink → say so in the report.

## Rerun and judge each result

1. Rerun each check.
   - Pass → the check can now pass on a description that has lost the ability to fail. Break the new code the way the property guards against, such as removing a new check or reordering a new step, and confirm that the check catches it. Then drop the break.
   - Fail → replay the counterexample against the real code, step by step.
     - A step cannot happen in the code → the verification is wrong. Fix the verification, and say what was wrong.
     - Every step can happen → it is a bug. Name the commit that introduced it, tell the counterexample as a sequence of steps in the code's own words, and state the harm in one sentence. A cheap test or reproduction against the real code that shows the bug goes in the report as evidence, not into the product code.

## Update the verify skill

1. Update the code that each check covers, the commands, the bounds, the assumptions, and the sync commit. Set the sync commit to the commit that you checked.
   - A blocked check → keep its sync commit where it was, and say so in the report.
2. Follow the verify skill once as the next agent would, so that you know its steps still run.

## Report

Tell the user, for each check:

- the outcome, and the commits that you read;
- what changed in the verification and why, with a short reason for each change: the code changed shape, or the promise changed on purpose (with the evidence);
- the rerun result, and the break that you used to show the updated check can still fail;
- each bug, in plain words: the counterexample as steps in the code's words, the harm, and the commit that introduced it;
- what the verification still does not cover, including new code that it should cover and does not.

Say outright which failures were drift in the verification and which were bugs in the code. For a check that passed before you updated it and fails after, say that the old pass was on a stale description.
