### Refactoring

**You own the contract. The structure changes. The behavior does not.**

If the cleanup reveals a missing feature or a real bug, split it out and ship the structural change first against the pinned contract. A redesign is allowed, but name it and route to Feature. Large or cross-cutting structural work belongs to the **figure-it-out** skill.

1. Pin the behavior contract first. Trace the affected subsystem to learn the contract, then write a characterization test, snapshot, or equivalence test that captures current behavior before any structure moves. If the area has no coverage, write the pin before touching structure. Type check and lint are not a pin.
2. Name the structure the code is missing per **model-the-domain**. Boring code stays when the shape is clear and local. The reshape must delete branches or invalid states, not add indirection.
3. Name the target shape. State what the module layout, types, and call graph should be if built today (**converge-on-the-target**). If the target crosses a function boundary, run the **architect** skill for the shape before the move.
4. Subtract before you add. Delete dead code, collapse one-caller wrappers, drop redundant validators, and remove orphan references before introducing the new shape. The smallest change that reaches the target shape ships (**laziness-protocol**). A speculative cleanup that "might help" gets reverted.
5. Move in small behavior-preserving steps, each keeping the pin green. For API reshapes, migrate every caller and delete the old API in the same wave (**converge-on-the-target**). No compatibility shims, no parallel old-and-new paths. Spot-check every rename against the actual files. Delegate the mechanical edits as the delegation mode allows, to a subagent whose brief carries `Switch: refactoring`, with a specific scope (file paths, the names being moved, the behavior to hold).
6. Prove behavior is unchanged on the real deliverable, not "it compiles" (**prove-it-works**). For larger reshapes, run an equivalence check: a script that diffs old-vs-new outputs, a recorded baseline replayed against the new code, or a smoke run on the matching interface, driving the real thing (Non-negotiables). Code that a project's formal check covers → run **maintain-formal-verification-skill**.

   Say what the change does differently that a caller or reader could notice: signature, output shape, timing, errors, stored format. Before you edit, find each such caller and reader, and update them all. A small diff that leaves a caller broken is unfinished. empstack's turn-end check lists files that use code names you changed and never opened, so check yourself what no name links: fixtures, config, another runtime reading the same file, stored data, docs, tests. A difference that reaches a reader no test covers (persisted data, another process or language, a library's behavior, timing) → **blast-radius**.

7. Confirm the change is worth keeping. The measure is reduced reader load (**minimize-reader-load**). If the diff neither lowers reader load somewhere nor makes a change this task names easier, revert it.
8. Rebase into small ordered commits. A subtraction commit, then the reshape, then any follow-on cleanup. Shape them with the **sequence-verifiable-units** principle skill, so each behavior-preserving slice stays green before the next. Run **Opening a PR**.

**Reply:** the structure that changed, the pin you held it against, the equivalence proof, the reader-load delta, what shipped and what got reverted. No new behavior.

**Next:** the **Opening a PR** playbook.
