### Bug fix

Briefs for delegated parts carry `Switch: bug-fix`.

Ship only what runtime evidence supports: no "might help" extras, and revert what a refuted hypothesis motivated.

1. Reproduce it yourself on the real interface (`../references/build.md`). If it will not fire, synthesize the trigger or instrument until it does.
2. Find the cause with runtime evidence, not by reading alone, and confirm the mechanism before you fix it.
3. See a new test fail for the bug's reason before the fix; when committing, commit it first. Change or weaken an existing test only when the intended behavior changed, never to match a wrong implementation.
4. Verify that the original repro now passes on the same interface. A fix that changes how input is read also runs on empty, boundary and combined inputs, and its output differs from the old code's only where the bug was. A race or state-machine bug that tests rarely reach → `../../create-formal-verification-skill/SKILL.md`, or `../../maintain-formal-verification-skill/SKILL.md` when a check already covers the code.

**Next:** the **Opening a PR** playbook.
