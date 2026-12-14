### Decomposition

You own the breakdown, not the code: tickets on the tracker, each one PR and one Build playbook run, approved by the operator before anyone builds. Do not implement.

Every other empstack skill lives at `../../<name>/SKILL.md`. Other playbooks are `<title>.md` beside this file.

1. One or two files with an obvious approach → skip the breakdown, say so, and take its Build playbook.
2. Settle open questions by prototype first, per `prototype.md`. Ask the operator only a product or preference call no run can settle. More open decisions than one session can settle → map them with the Wayfinder playbook and come back when the map is done. A map, spec or ticket that already covers this work is settled input; fetch one passed by reference with its full body and comments.
3. Name things in the glossary's terms and respect its ADRs.
4. Draft the tickets as vertical slices, each verifiable on its own and fitting one fresh session, with a prefactor that makes the change easy first. Give each its **blocking edges**, the tickets that must finish before it starts. One ticket is one PR with its own evidence (**sequence-verifiable-units**).
5. A **wide refactor** (one mechanical change spanning the codebase, such as renaming a column) cannot land green as slices. Sequence it expand-contract: expand, then migrate tickets in batches sized by blast radius, each blocked by the expand, then contract, blocked by every batch. When a batch cannot stay green alone, keep the sequence on one integration branch ending in an integrate-and-verify ticket, and promise green only there.
6. Show the breakdown as a numbered list: each ticket's title, its blockers, the behavior it delivers, and its Proof. Ask whether the granularity is right, whether each edge truly gates, and what to merge or split. Iterate until the operator approves it.
7. A spec is optional: for work handed to someone else, or when the operator asks. Write it before the tickets, per **technical-writing**, in the spec form below, and publish it to the tracker as step 8 says. Do not interview for it: write what the conversation and code settled, and check with the operator only that its test seams match. Prefer existing seams, as high and as few as possible.
8. Publish the approved tickets as `docs/agents/issue-tracker.md` says, blockers first, written per **unslop**, in the ticket form below. With no tracker doc, run **setup-tracker** first, choosing local markdown when there is no remote.
   - Local markdown → one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, never one combined file.
   - A real tracker → one issue per ticket, so each edge names a real id, using the tracker's native blocking link where it has one. When the source was an issue, make each ticket its sub-issue. Do not close or edit a parent issue.
9. Stop once the tickets are published. Building starts on the operator's go. One ticket → its Build playbook. Several → the Autopilot-stack playbook, with the tickets as its queue.

#### Ticket form

A ticket is done only when its unit, live and perf boxes are all checked, the perf baseline measured on trunk first. A ticket that changes an interaction is review-gated: its PR waits for the operator's review before merge.

```markdown
# <NN>: <title>

Status: open
Blocked by: <NN, NN>, or None (can start now)
Parent: <the map, spec or source issue, linked>, only when there is one

## What to build

<the end-to-end behavior this ticket makes work, seen by the user, not a list of layers>

## Acceptance criteria

- [ ] <criterion>

## Proof

<the interface to drive (UI, CLI, API) and the result to observe. The build's verify step must show it.>

## Verification

- [ ] Unit: <the check that must pass>
- [ ] Live: <the real interface, the scenario, the pass predicate>
- [ ] Perf: <metric, probe, trunk baseline, failing number>, or n/a: <reason>
- Review-gated: <yes, with why, or no>
```

On a real tracker, drop the heading (the issue title holds it) and the Status line, and drop Blocked by when the edges are native links.

#### Spec form

With local markdown the spec goes to `.scratch/<feature-slug>/spec.md`. Link the map at its top when one led here.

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

One user story per behavior the feature adds, covering every one and adding none. Leave file paths and code out of both forms, except a prototype snippet that states a decision more precisely than prose (a state machine, a reducer, a schema, a type shape): inline its decision-rich part and say it came from a prototype.

**Reply:** each ticket with its link, its blocking edges, the review-gated set, and what stays unproven.

**Next:** a **Build** playbook for one ticket, the **Autopilot-stack** playbook for several, on the operator's go.
