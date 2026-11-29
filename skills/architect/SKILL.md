---
name: architect
description: Design types, signatures, and module boundaries before writing code, then guide the build.
disable-model-invocation: true
---

# Architect

Other empstack skills live at `../<name>/SKILL.md`. Read one to run it.

Before writing code, trace every system the change touches, then sketch two different shapes for it (types, signatures, module boundaries) and pick the one where each piece of state has one owner, each task has one way to do it, and callers need to know least. Redesign instead of patching if workarounds repeat.

For a large design, or one with several hard-to-reverse shapes, run the **arena** skill instead of sketching alone. To attack a design already chosen, run **interrogate**.
