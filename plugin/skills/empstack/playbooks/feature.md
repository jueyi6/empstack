### Feature

1. Write the throughput checkpoint before any fan-out. Make it four todo items, mark one that does not apply `n/a: <reason>`, and rewrite it at each phase boundary:
   - **Blocking first steps** that gate the fan-out.
   - **Independent workstreams.** Disjoint files, services or layers parallelize; shared writes serialize.
   - **Shared mutable state.** Split the target first (the **separate-before-serializing-shared-state** principle); serialize only for a real invariant.
   - **Smallest safe decomposition.** If one worker is best, say why.
2. Choose the data shape first. Put its rules in a structure (the **model-the-domain** principle) before you or any worker writes logic. Several valid shapes and a pick that is hard to reverse (a public interface, a shared abstraction, a schema) → **arena**.
3. Write the code. Delegate per the mode in `../references/subagents.md`. Briefs for implementation pieces carry `Switch: feature`; slices with independent deliverables (audits, cross-subsystem investigations, competing experiments) carry `Switch: swarm workers`. A subagent that may not spawn writes the code itself, and never replies "standing by" on a nested agent. Change a file derived from upstream against its source.
4. Verify on the matching interface. Inconclusive, or a run on another interface, is not a pass.

   Before you edit, say what the change does differently that a caller or reader could notice (signature, output shape, timing, errors, stored format), and find every such caller and reader, including those no name links: fixtures, config, stored data, another process, docs. Update them all. A small diff that leaves a caller broken is unfinished. A difference that reaches a reader no test covers (persisted data, another process or language, a library's behavior, timing) → **blast-radius**.

5. Commit in small ordered units. Verify each before the next, and stack follow-ups.
6. Run **Opening a PR**.

**Reply:** what you built, what you chose and why (a table for design alternatives), the throughput checkpoint if you wrote one, open decisions.

**Next:** the **Opening a PR** playbook.
