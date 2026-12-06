---
name: swarm
description: Run parallel workers and merge their results into one report.
disable-model-invocation: true
---

# Swarm

## Frame

1. State the done predicate and the deliverable or report the swarm returns.
2. Choose the shape: partition into slices, race workers on identical briefs, or mix both.
   - A race or mixed shape → declare the selection rule before spawning: `first pass`, `rank all` or `best-of`.
3. Each worker's brief carries `Switch: swarm workers`. Pick model and effort per `../empstack/references/subagents.md`.
   - A model race → name each arm's model up front and leave the `Switch:` line out, so only the `default` switch applies. If `default` is pinned, every arm runs on that value: say the race cannot compare models.
4. Give each worker that writes its own output location, and each one that edits files its own checkout.
5. When workers verify or measure commits, each brief names the exact SHAs. A measurement brief also names the method (sample count, what one sample is, order), and the worker records both in its result.

## Spawn

1. Write each brief to stand alone: the goal, scope, exact slice or race arm, how to verify, and what to report. Its Result holds the verdict, `PASS` or `ISSUES`. A worker that can prove a defect reports `ISSUES` with every issue it can prove, not only the first.
2. Spawn all workers in one message as `general-purpose`.
   - A worker drops out → go on without it and note the dropout.

## Aggregate

1. Read the terminal results.
   - A result lacks the SHAs or method its brief names → drop it and respawn that worker once. A second miss is a gap, and a gap never counts as a pass.
2. Settle the outcome.
   - Coverage → every required slice needs a result.
   - Race → apply the selection rule declared in Frame.

## Report

One consolidated in-chat report, in your own words rather than raw worker output:
- a result table
- one line per issue
- gaps and dropouts
- the race rule, when one was used
