---
name: tdd
description: Fix a bug test-first when asked for TDD or a cheap test exists.
disable-model-invocation: true
---

# TDD bug fix

Make the broken behavior executable before changing production code.

## Steps

1. Pin down the bug: the intended behavior, the current behavior, the affected path, and the smallest observable reproduction.
2. Pick the narrowest executable check: the closest unit, component, integration or regression test already used for that path.
   - The test would need broad setup, brittle mocks, slow end-to-end infrastructure, production-only state, vague repro steps or large unrelated fixture churn → add no new test. Use the closest executable regression check instead: a targeted script, a repro command, browser automation, a snapshot comparison, a log assertion or a focused integration check.
   - The only test you could write is a bad one: it mostly tests mocks, encodes implementation details, depends on timing or unrelated global state, needs expensive infrastructure for a small fix, or would be deleted right after proving the fix → the same fallback. No new test beats a bad one.
   - No practical test path is obvious → the same fallback, rather than building one from scratch for the workflow's sake.
3. Write the smallest focused test that would have caught the bug. It encodes the intended behavior, not the implementation, and stays on the bug, with no broad fixture churn or unrelated coverage.
   - The bug is flaky → make the test deterministic where possible, and document the signal it locks down.
4. Run it before fixing, and confirm it fails for the intended reason.
   - It passes, or fails for another reason → correct the test or the reproduction before touching the implementation.
5. Make the smallest production change that gives the intended behavior and keeps nearby contracts.
6. Rerun the test and confirm it passes.

Change an existing test or weaken its assertions only when the expected behavior has really changed and the reason is clear, never to match a wrong implementation.

## Report

Give the evidence, not just the outcome:
- the failing-before test or check, and the failure it produced
- the passing-after run, and any nearby validation
- when failing-before evidence could not be shown, why, and the closest regression check used instead
