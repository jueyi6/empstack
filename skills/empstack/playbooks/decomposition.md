### Decomposition

**You own the breakdown, not the code. The breakdown is a set of tickets on the tracker, each one PR and one Build playbook run, and the operator approves it before anyone builds.** Do not implement.

Every other empstack skill lives at `../../<name>/SKILL.md`. Other playbooks are `<title>.md` beside this file.

1. When the change is one or two files with an obvious approach, skip the breakdown. Say so and take its Build playbook.
2. Settle open questions by prototype before you write, per `prototype.md`. Ask the operator only about a product or preference call that no run can settle. More open decisions than one session can settle → map them with the Wayfinder playbook and come back when the map is done. A map, spec or ticket that already covers this work is settled input. Fetch one passed by reference with its full body and comments.
3. Explore the area. Name things in the glossary's terms, respect its ADRs, and look for a prefactor that makes the change easy.
4. Draft the tickets as vertical slices. Each cuts a narrow but complete path through every layer it touches (schema, API, UI, tests), is verifiable on its own, and fits one fresh session. A prefactor comes first. Give each ticket its **blocking edges**, the tickets that must finish before it can start. One ticket is one PR with its own evidence (the **principle-sequence-verifiable-units** skill).
5. A **wide refactor** is the exception. It is one mechanical change, such as renaming a column or retyping a shared symbol, whose blast radius spans the codebase, so no vertical slice can land green. Sequence it as expand-contract. The expand ticket adds the new form beside the old. Migrate tickets move the callers in batches sized by blast radius (per package, per directory), each blocked by the expand and green because the old form still exists. The contract ticket deletes the old form, blocked by every batch. When even a batch cannot stay green alone, keep the sequence on one integration branch, all batches blocking a final integrate-and-verify ticket, and promise green only there.
6. Show the breakdown as a numbered list: each ticket's title, what blocks it, the behavior it delivers, and its Proof. Ask whether the granularity is right, whether each edge truly gates, and what to merge or split. Iterate until the operator approves it.
7. A spec is optional, for work handed to someone else or a spec the operator asks for. Write it before the tickets, per **technical-writing**, in the spec form below, and publish it to the tracker, running **setup-tracker** first as step 8 says. Do not interview for it. Write what the conversation and the code already settled, and check with the operator only that its test seams match their expectations. Prefer seams that exist, as high as possible and as few as possible.
8. Publish the approved tickets as `docs/agents/issue-tracker.md` says, in dependency order, blockers first, written per **unslop**, in the ticket form below. With no tracker doc, run **setup-tracker** first, choosing local markdown when there is no remote.
   - Local markdown → one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, never one combined file.
   - A real tracker → one issue per ticket, so each edge names a real id. Use the tracker's native blocking link where it has one. When the source was an issue, make each ticket its sub-issue. Do not close or edit a parent issue.
9. Stop once the tickets are published. Building starts on the operator's go. One ticket → its Build playbook. Several → the Autopilot-stack playbook, with the tickets as its queue.

#### Ticket form

A ticket is done only when its unit, live and perf boxes are all checked. Tests alone are not enough. The live box drives the real interface with a concrete scenario and a pass predicate. The perf box names the metric, the probe, the trunk baseline measured first, and the number that fails, or reads `n/a: <reason>` for a ticket that cannot move a metric (docs, config). A ticket that changes an interaction is review-gated: its PR waits for the operator's review before merge.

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

On a real tracker the heading is the issue title and the tracker holds the status, so drop those two lines. Drop the Blocked by line when the edges are native links.

#### Spec form

The spec goes to `.scratch/<feature-slug>/spec.md` with local markdown. Link the map at its top when one led here.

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

One user story per behavior the feature adds, covering every one and adding none. Testing decisions follow the **principle-test-behavior-not-implementation** skill. In both forms, leave out file paths and code, which go stale fast. A snippet from a prototype that states a decision more precisely than prose (a state machine, a reducer, a schema, a type shape) is the exception: inline its decision-rich part and say it came from a prototype.

**Reply:** each ticket with its link, its blocking edges, the review-gated set, and what stays unproven.

**Next:** a **Build** playbook for one ticket, the **Autopilot-stack** playbook for several, on the operator's go.
