---
name: principle-foundational-thinking
description: Before writing logic, get the core types and data structures right.
disable-model-invocation: true
---

# Foundational Thinking

Get the data shape right before writing logic. Define core types early, trace every access pattern, and choose structures that match the dominant paths. DRY the structure, not every line.

Setup comes first. Whatever helps every later phase (CI, tests, shared types) goes in right after the dead code comes out (**subtract-before-you-add**).

Before actors share state, apply **separate-before-serializing-shared-state**.
