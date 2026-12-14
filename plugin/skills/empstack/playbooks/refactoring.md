### Refactoring

Behavior stays; structure changes. A bug or missing feature the cleanup reveals ships separately, after the structural change. A redesign goes to Feature. Large or cross-cutting structural work → **figure-it-out**.

1. Pin current behavior before any structure moves: a characterization, snapshot or equivalence test. Type check and lint are not a pin.
2. Name the target shape (module layout, types, call graph) as you would build it today. The reshape must delete branches or invalid states, not add indirection.
3. Subtract first: dead code, one-caller wrappers, redundant validators, orphan references.
4. Move in small steps that keep the pin green. For an API reshape, move every caller and delete the old API in the same wave: no shims, no parallel old and new paths. Briefs for delegated edits carry `Switch: refactoring`.
5. Prove behavior unchanged on the real deliverable (`../references/build.md`), not "it compiles". For a larger reshape, diff old against new outputs, replay a recorded baseline, or smoke-run the matching interface. Code a project's formal check covers → **maintain-formal-verification-skill**.

   Before you edit, say what the change does differently that a caller or reader could notice (signature, output shape, timing, errors, stored format), and find every such caller and reader, including those no name links: fixtures, config, stored data, another process, docs. Update them all. A small diff that leaves a caller broken is unfinished. A difference that reaches a reader no test covers (persisted data, another process or language, a library's behavior, timing) → **blast-radius**.

6. Keep the change only if it lowers reader load somewhere (the **minimize-reader-load** principle) or makes a change this task names easier. Otherwise revert it.
7. Commit the subtraction, then the reshape, then any follow-on cleanup, each green. Run **Opening a PR**.

**Reply:** the structure that changed, the pin, the equivalence proof, the reader-load change, what shipped and what got reverted.

**Next:** the **Opening a PR** playbook.
