---
name: principle-migrate-callers-then-delete-legacy-apis
description: When replacing an internal API, migrate callers and delete the old one.
disable-model-invocation: true
---

# Migrate Callers Then Delete Legacy APIs

When a new internal API replaces an old one, migrate every caller and delete the old API in the same wave, with no compatibility layer left behind. Update tests to assert the new contract, and delete tests that only protect pre-refactor implementation details (**test-behavior-not-implementation**).

This applies when no external users depend on backward compatibility, the project can absorb a coordinated breaking change, and the new API is part of a simplification or refactor.
