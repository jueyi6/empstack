### Feature

**You own the design. Plan, review, verify.** Delegate implementation as the delegation mode allows. Stay in the lead.

1. Trace the affected subsystem.
2. `architect` for the shape.
3. Write the throughput checkpoint as four todo items, unless the mode is `focused` and nothing will fan out. A dimension that genuinely does not apply (single file, no fan-out) keeps its item with `n/a: <reason>` rather than being dropped:
   - **Blocking first steps.** Gates run before fan-out.
   - **Independent workstreams.** Disjoint files, services, or layers parallelize. Shared writes serialize.
   - **Shared mutable state.** Default to splitting the target (the **separate-before-serializing-shared-state** principle skill). Serialize only for real invariants.
   - **Smallest safe decomposition.** If one worker is best, name why.
4. Write the code. In `focused` mode you write it, and the `simplify` reviewers give the review separation. In `balanced` mode, the default, and in `swarm` mode, delegate code-writing to a subagent whose brief carries `Switch: feature`, with a specific scope (file paths, named data shape and its organizing structure per **principle-model-the-domain**, a state machine over scattered booleans, a table/registry over branching, a typed model over repeated shape assumptions, chosen before the subagent writes logic, and success criteria). The brief-shorter-than-the-work rule in `references/subagents.md` still decides each piece, and a piece you keep gets its review separation from `simplify`. In every mode but `solo`, when the implementation admits several valid shapes and the pick is hard to reverse or contested (a public interface, a shared abstraction, a schema), run the **arena** skill instead so the runners lay out the alternatives and the cross-judge guards the pick. A subagent forbidden to spawn satisfies this by owning the diff directly with the same review separation. No "standing by" reply that waits on a nested subagent. Surgical edits, re-ground against the source for upstream-derived files. Port improvements to shared code to all its consumers and verify each. Commit liberally.
5. Verify on the matching interface. "Inconclusive" or a run on the wrong interface is not a pass. Flag it.
6. Rebase into small, ordered commits. Stack follow-ups.
   Use the **sequence-verifiable-units** principle skill, building, verifying, and committing each small unit before the next.
7. If the design is contested, `interrogate` before shipping.
8. Run **Opening a PR**.

Code-coupled work (one feature, one migration) stays with you, with the checkpoint inline. In `balanced` and `swarm` modes, after the blocking phase, start workers for its independent pieces, with no owner between you and them. In every mode but `solo`, fan out slices that produce independent artifacts (audits, cross-subsystem investigations, competing experiments). Rewrite the checkpoint at phase boundaries. Spawn a fresh worker rather than chaining interrupts.

**Reply:** what you built, what you chose and why, the throughput checkpoint if you wrote one, open decisions. Tables for design alternatives.

**Next:** the **Opening a PR** playbook.
