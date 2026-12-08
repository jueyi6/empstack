---
name: principle-sequence-verifiable-units
description: For multi-step work or stacked PRs, verify each small unit before the next.
disable-model-invocation: true
---

# Sequence work into verifiable units

Order work as small units that each end in a state you can check, and advance only when the current one is green.

In a sweep, migration, or run of similar edits, each unit is a bracket: known-good state, one change, run the check, proceed. Run the per-unit check even when a tool does the edits.

Deliver in the order that proves the work: the failing test first, then the fix. The subtraction before the reshape, and setup every later unit uses (CI, tests, shared types) right after it. The baseline before the treatment. Each commit is small, single-purpose, and lands on its own.
