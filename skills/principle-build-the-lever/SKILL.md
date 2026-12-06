---
name: principle-build-the-lever
description: For non-trivial work, build a tool that does or proves it instead of working by hand.
disable-model-invocation: true
---

# Build the Lever

When the work isn't trivial, build the tool that does it (a codemod, script, generator, or rerunnable check) instead of doing it by hand. The bar is triviality, not repetition. Work by hand only for a couple of obvious edits.

- Do the first unit by hand, then build the tool and prove it by rerunning it on that unit. Make it safe to rerun.
- Build the smallest script that does or proves the job, never a framework. A script that reruns a check beats a one-time look.
- A deterministic tool beats fan-out. When you do fan out, write the recipe, the verification contract, and the fences as one skill the subagents read and cannot edit.
- Applying this produces a file. No script, codemod, generator, or subagent skill in the diff means you didn't apply it. Commit it when the work outlives the session or its trail must be auditable later.
