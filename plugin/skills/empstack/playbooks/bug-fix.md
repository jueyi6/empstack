### Bug fix

Briefs for delegated parts carry `Switch: bug-fix` (`../references/subagents.md`).

Ship only what runtime evidence supports: no "might help" extras, revert what a refuted hypothesis motivated, and make the smallest change that fixes it.

1. Reproduce it yourself on the real interface (UI, CLI, API; `../references/build.md`). Ask the user to reproduce only when your tools cannot reach the target, and say why. If it will not fire, synthesize the trigger or instrument until it does. For a regression, **why** gives the history.
2. Find the cause with runtime evidence, not by reading alone, and confirm the mechanism before you fix it.
3. Verify on the same interface: the original repro now passes. Inconclusive, or a run on another interface, is not a pass. A fix that changes how input is read (parser, state machine) also runs on empty, boundary and combined inputs, and its output differs from the old code's only where the bug was. A race or state-machine bug that tests rarely reach → **create-formal-verification-skill**, or **maintain-formal-verification-skill** when a check already covers the code.

   Before you edit, say what the change does differently that a caller or reader could notice (signature, output shape, timing, errors, stored format), and find every such caller and reader, including those no name links: fixtures, config, stored data, another process, docs. Update them all. A small diff that leaves a caller broken is unfinished. A difference that reaches a reader no test covers (persisted data, another process or language, a library's behavior, timing) → **blast-radius**.

4. Commit the failing test before the fix, after seeing it fail for the bug's reason. Change or weaken an existing test only when the intended behavior changed, never to match a wrong implementation.
5. Run **Opening a PR**.

**Reply:** what broke, the cause, the fix, and the failing and passing repro lines verbatim.

**Next:** the **Opening a PR** playbook.
