---
name: principle-redesign-from-first-principles
description: When adding a requirement, redesign as if it was always there.
disable-model-invocation: true
---

# Redesign From First Principles

When a change meets an existing design, redesign as if the requirement had been a foundational assumption from the start, instead of bolting it on. That keeps the design's option value for the next change.

- Read all affected files and understand the current design.
- Ask what you would build if you were writing this from scratch with the new requirement.
- Propagate the change through every reference: types, docs, examples, rationale sections.
- Think through the whole redesign, then deliver it in verifiable units (**sequence-verifiable-units**).
