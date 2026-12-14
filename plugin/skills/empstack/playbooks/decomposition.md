### Decomposition

1. Name things in the glossary's terms and respect the ADRs.
2. Draft vertical-slice tickets per `../../principle-sequence-verifiable-units/SKILL.md`, each one PR that fits one fresh session. Give each the tickets that block it.
3. A mechanical change across the codebase cannot land green as slices. Sequence it expand-contract: expand, migrate in batches sized by blast radius, then contract. When a batch cannot stay green alone, keep the sequence on one integration branch ending in an integrate-and-verify ticket, and promise green only there.
4. Show the breakdown and revise it until the operator approves it.
5. A spec is optional: for work handed to someone else, or when the operator asks. Write it before publishing the tickets, in the spec form below, from what the conversation and code settled, without a new interview. Check only its test seams with the operator: existing ones, as high and as few as possible.
6. Publish the spec and the approved tickets as `docs/agents/issue-tracker.md` says, blockers first, in the ticket form below, recording each ticket's blockers and its parent (the source issue, else the spec or the map) the way that doc does. With no such doc, run `../../setup-tracker/SKILL.md` first. Do not close or edit the source issue.

#### Ticket form

Mark a ticket review-gated when it changes an interaction.

```markdown
## What to build

<the end-to-end behavior this ticket makes work, seen by the user, not a list of layers>

## Acceptance criteria

- [ ] <criterion>

## Verification

- [ ] Unit: <the check that must pass>
- [ ] Live: <the real interface to drive, the scenario, the result that passes>
- [ ] Perf: <metric, probe, trunk baseline, failing number>, or n/a: <reason>
- Review-gated: <yes, with why, or no>
```

#### Spec form

Link the map at its top when one led here.

```markdown
## Problem

<the user's problem, from the user's side>

## Solution

<the solution, from the user's side>

## User stories

1. As a <actor>, I want <feature>, so that <benefit>

## Implementation decisions

<the modules built or changed, their interfaces, architecture, schema changes, API contracts, specific interactions>

## Testing decisions

<the behaviors the tests assert from outside the code, the modules tested, similar tests already in the repo>

## Out of scope

<what this spec leaves out>
```

One user story per behavior the feature adds, covering every one and adding none. Leave file paths and code out of both forms, except the decision-rich part of a prototype snippet that states a decision more precisely than prose; say it came from the prototype.

**Next:** a **Build** playbook for one ticket, the **Autopilot-full** playbook for several, on the operator's go.
