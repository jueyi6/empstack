### Wayfinder

Build nothing that rests on an open decision until that decision is closed.

Put a user ticket to the user and wait, however reversible it looks; never answer it for them. In an unattended run, leave the ticket open and list it in the final report as waiting on the person.

#### The map

The map is one item on the tracker, and each ticket is a sub-issue of it. The "Wayfinding operations" section of `docs/agents/issue-tracker.md` says how this repo's tracker does each step. With no tracker doc, run `../../setup-tracker/SKILL.md` first. A step the doc lacks is in its tracker's seed in `../../setup-tracker/`.

In everything the user reads, name a ticket by its linked title, never by a bare number.

```markdown
## Goal

## Notes

<skills every session should read>

## Decisions so far

- [<closed ticket title>](link): <one-line answer> (<measured | inferred | guess>)

## Not yet specified

## Out of scope

<one line each with why, including tickets closed as outside the goal>
```

Open tickets are found by query, not listed in the body. The map is the decision log, so `../../show-me-your-work/SKILL.md` adds no second one.

#### Tickets

A ticket body is one `## Question`, sized to one session, and records one type as the tracker doc's **Sub-issue** says.

| Type | Who | Resolve it with |
| --- | --- | --- |
| `research` | agent | A fact outside the repo → `../../research/SKILL.md`. What the code does now → `../../how/SKILL.md`. Why it is shaped this way → `../../why/SKILL.md`. |
| `prototype` | agent or user | `prototype.md` |
| `grilling` | user | `../../grill/SKILL.md` |
| `task` | agent or user | Manual work a decision waits on: an account, access, data moved so its shape can be seen. |

- Before you recommend a one-way-door shape (a schema, a public interface, a protocol) → `../../architect/SKILL.md`. A recommendation the user doubts → `../../interrogate/SKILL.md`.
- A guess that later tickets build on gets its own `research` or `prototype` ticket.
- Every `research` ticket blocks a `grilling` ticket, where the user discusses what it found.
- A question you cannot state precisely yet goes under Not yet specified, not split into tickets in advance; it becomes a ticket once it is precise.

#### Create the map

This takes one session and resolves no ticket by hand. Stop when these steps are done.

1. **Name the goal** with `../../grill/SKILL.md`.
2. **Show the map and the ticket titles.** On a tracker others can see, file them only on the operator's yes; unattended, `../references/unattended.md` decides.
3. **Create the tickets you can state now** as sub-issues, including decisions the user settled while grilling, recorded as Work through the map says.
4. **Start the research.** Only `research` tickets fan out: resolve each with its row's skill, spawning their agents together, none editing product code. An `Explore` agent cannot write, so save its findings yourself.

#### Work through the map

Take the ticket the tracker doc's **Ready query** gives and **Claim** it before any work, so parallel sessions skip it. When it gives none and Not yet specified still has lines, ask the user how to turn them into tickets. Resolve it with its type's row, then record it as the doc's **Resolve** says. A term it settles or a hard-to-reverse choice → `../../domain-modeling/SKILL.md`. An answer that overturns an earlier decision reopens it as a new ticket and fixes the map; do not patch around it.

#### Done

The map is done when no open ticket is left and Not yet specified is empty. Close it as the tracker doc's **Close the map** says.

**Next:** the **Decomposition** playbook or **figure-it-out** (`../../figure-it-out/SKILL.md`), or none when the map ends in a single decision.
