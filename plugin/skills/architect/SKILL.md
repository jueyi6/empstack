---
name: architect
description: Before coding, sketch two designs for types, signatures and module boundaries, and pick the one callers need to know least about.
disable-model-invocation: true
---

# Architect

Before writing code, trace every system that interacts with the change. Then design a better structure instead of patching with workarounds. Outline two different shapes (types, signatures, module boundaries). In both:
1. Each piece of state has one owner.
2. Each task has one way to be done.

Pick the shape where callers need to know the least.

For a large design affecting multiple systems, or one with hard-to-reverse decisions, run **arena** instead of outlining alone. To stress-test a chosen design, run **interrogate**.
