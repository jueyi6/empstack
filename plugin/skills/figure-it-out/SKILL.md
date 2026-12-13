---
name: figure-it-out
description: For large work no ready-made workflow fits, design a custom one and run it, keeping a decision log a reviewer can audit.
disable-model-invocation: true
---

# Figure it out

When the task matches no playbook, design one. The deliverable before any code is the workflow: phases that scale rigor to the task and leave a decision trail a human can audit.

## Start

1. Read the **empstack** skill if it is not loaded yet, and its `../empstack/references/build.md`. Its Contract, `../empstack/references/subagents.md`, and the Defaults and Principles in `build.md` hold for this run.
2. Open a task list with one entry per phase below.
3. Start the decision trail with **show-me-your-work**, at a tracked path from its first row: this work is usually ambitious enough that the reviewer reads the trail in the PR. Add a row as each decision or step lands, in every phase, rather than writing the trail at the end.

## Phase A: Frame

1. Ground the work before you commit to a frame: look at what it touches, and note the blockers you find.
   - A Wayfinder map covers this work → read the frame off it. Its Goal and its Decisions so far are settled, not reopened.
   - Decisions are open that no run can settle, and the work exceeds one session → stop and map it with the Wayfinder playbook (`../empstack/playbooks/wayfinder.md`) first.
2. State the frame. Start the run only once you can state all three:
   - The definition of done as a falsifiable predicate (**prove-it-works**).
   - Scope, quantified: rough units and effort, plus the blockers grounding found.
   - The rigor level, biased high. One-way doors and high blast radius get more. Reversible low-stakes steps get less.
3. Present the framing and tradeoffs before committing to a long run. Reversible work proceeds without waiting (Autonomy in **empstack**).
   - The person is there and the run will take hours → wait for their yes on the framing.

## Phase B: Design the workflow

1. Decompose the work into atomic, independently landable units. Sequence the riskiest unknown first, and setup and verification before features (**sequence-verifiable-units**).
2. Build the verification script before the work, with its baseline captured from the pre-change state.
3. Run **architect** for each one-way-door design decision. It runs **arena** for a large or contested design.
   - Mechanical work whose shape is already concrete → skip it. A second arena over a settled design is over-engineering.
4. Decide what fans out. Parallelize only across seams, and give each worker its own worktree or branch (**separate-before-serializing-shared-state**). Each worker's brief carries `Switch: figure-it-out workers`.
5. Write the designed phase list down. That list is what the human reviews.
6. Add the designed steps to the task list as concrete items, between the Phase C and Phase D entries.

## Phase C: Run the loop

Run each designed step as an experiment, and verify it before starting the next instead of batching checks at the end (**sequence-verifiable-units**).

1. State the hypothesis.
2. Make the smallest change. Pair delegated work with a judge: a gate, or a subagent whose brief carries `Switch: verifier`.
   - A worker games the gate → reset it and harden the contract.
   - The gate itself is wrong → fix the gate in its own change rather than routing around it.
3. Measure the change against the predicate on the real product. Inspect the deliverable itself, never a self-report.
   - It passes too easily → suspect the observation method before the system.
4. Give it a verdict: VERIFIED, NOT VERIFIED, or INCONCLUSIVE. Inconclusive is not a pass.
5. Keep the change if it advanced, revert it if it did not, and log the verdict, negatives included.

## Phase D: Verify and hand back

1. Check the whole against the Phase A predicate on the real product, not just the verification script.
2. Encode any recurring correction as a gate, a lint rule, a check, or a script (**correct**).
3. Finish the trail as **show-me-your-work** says.
4. Follow `../empstack/playbooks/opening-a-pr.md`, which says when to open the PR.

**Reply:** the playbook you designed, the rigor level and why, the decision-trail path, what's verified against the predicate, and what's still open.

**Next:** the **Babysit** playbook for each PR it opened, when the person asks for its status.
