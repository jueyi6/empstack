### Refactoring

Briefs for delegated edits carry `Switch: refactoring`.

- Behavior no test pins yet → pin it before any structure moves: a characterization, snapshot or equivalence test. Type check and lint are not a pin.
- The rendering changes and the look must stay identical → `visual-parity.md`.
- Dead code, one-caller wrappers, redundant validators, orphan references → delete them first.
- An API reshape → move every caller and delete the old API in the same wave: no shims, no parallel old and new paths.
- A larger reshape → prove behavior unchanged: diff old against new outputs, replay a recorded baseline, or smoke-run the matching interface (`../references/build.md`). Code a project's formal check covers → `../../maintain-formal-verification-skill/SKILL.md`.
- A result that neither lowers reader load (`../../principle-minimize-reader-load/SKILL.md`) nor makes a change this task names easier → revert it.
- A bug or missing feature the cleanup reveals → ship it separately, after the structural change.
- Committing → the subtraction, the reshape and any follow-on cleanup go in separate green commits, in that order.

**Next:** the **Opening a PR** playbook.
