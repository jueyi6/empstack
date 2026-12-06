---
name: principle-outcome-oriented-execution
description: In a phased rewrite, go to the target with no compatibility shims.
disable-model-invocation: true
---

# Outcome-Oriented Execution

In a planned rewrite or migration with explicit phase boundaries, optimize for the verifiable end state, not smooth intermediate states. Keeping every step fully stable often breeds temporary compatibility code that becomes long-lived debt. Converge on the target architecture and prove correctness at explicit verification points.

Intermediate breakage is fine when it is planned, scoped, and reversible. Declare up front where it may happen. While migrating, keep high-signal checks on the areas you touch. At plan completion, run full static and runtime verification.
