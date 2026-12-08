---
name: correct
description: Make repeated agent mistakes in this repo impossible with types, lints, or tests, each proved on a past mistake.
disable-model-invocation: true
---

# Correct

The operator keeps correcting agents in this repo for the same mistakes. Change the repo so the next agent can't make them.

Assume every contributor is an agent that sees only the files it opened, copies the nearest example, and takes the shortest path that compiles. Design the repo so a change that looks right from one file is right for the whole repo.

## Find the mistake classes

1. Read recent commits, reverts, review comments, agent instruction files, and comments that explain workarounds.
2. Group the mistakes into classes. A class counts once it has happened twice.

## Fix each class at the highest level that works

1. **Eliminate it with architecture.** Give each piece of state one owner and each task one supported way. Hide internals so the wrong import fails. Replace hand-synced lists with one source of truth. Delete old ways and dead code an agent would copy.
2. **Enforce it with types so the bad state can't be written.** If bad code still compiles, add a lint or CI check whose error names the file, type, or function to use instead. If the pattern is already common, fail only when a change adds more.
3. **Test the behavior.** Fix or delete any test that still passes when the behavior it checks breaks, or that fails when only the internals change.
4. **Write docs or agent rules last, only for judgment calls.** Nothing fails when an agent skips them. Give each one an example of the failure it prevents.

## Fix and prove

1. Fix the most frequent classes now, one commit each.
2. Prove each new check fails on a real past mistake.
3. Run the same command locally and in CI.
   - A line needs an exception → put it on that line with a reason, an expiry date, and a human's approval.

## Keep the rule table

1. Keep a table in the agent instruction file that pairs each rule with what enforces it.
2. When the operator corrects you, fix the mistake and add the rule.
   - The rule was already there and nothing enforces it → it is a repeat. Fix it at the highest level in the same change.
3. Drop a rule once its mistake can't happen.

**Reply:** each class with its evidence, the level you picked, and why a higher level didn't work.
