### Wayfinder

The goal is too big for one session and its questions cannot all be stated yet. Wayfinder writes the way to it as a **shared map** on the repo's issue tracker, then resolves its **decision tickets** until nothing is left to decide. A decision ticket's answer is a decision, not a slice of the build. Wayfinder builds nothing: wanting to just do the work means nothing is left to decide, so go to [Done](#done). An effort can override this in its **Notes**.

Every other empstack skill lives at `../../<name>/SKILL.md`. Other playbooks are `<title>.md` beside this file.

A **user ticket** is the user's decision: put it to them and wait, however reversible it looks, and never answer it for them. An **agent ticket** is yours: proceed without asking.

#### The map

The map is one item on the tracker, and each ticket is its child. The "Wayfinding operations" section of `docs/agents/issue-tracker.md` says how this repo's tracker does each step. With no tracker doc, run **setup-tracker** first, choosing local markdown when there is no remote. A step the doc lacks is in its tracker's seed in `../../setup-tracker/`.

The map gists each decision in one line and links its ticket. In everything the user reads, name a ticket by its linked title, never by a bare number.

```markdown
## Goal

<what done looks like: the spec, decision, or change. One or two lines.>

## Notes

<domain, skills every session should read, standing preferences for this effort>

## Decisions so far

- [<closed ticket title>](link): <one-line answer> (<measured | inferred | guess>)

## Not yet specified

<unstated questions: questions you can tell are coming but cannot state precisely yet>

## Out of scope

<work ruled outside the goal, one line each with why>
```

Open tickets are open child issues found by query, not listed in the body. The map is the decision log, so **show-me-your-work** adds no second one.

#### Tickets

A ticket body is one `## Question`, sized to one session, and records one type as the tracker doc's **Child ticket** says. A **ready ticket** is open, unclaimed, and has no open blocker. Claim a ticket before any work, so parallel sessions skip it.

| Type | Who | Resolve it with |
| --- | --- | --- |
| `research` | agent | A fact a decision waits on. Outside the repo → **research**. What the code does now → **how**. Why it is shaped this way → **why**. |
| `prototype` | agent or user | How it should look or behave: the Prototype playbook. A behavior or timing question is yours, settled by what the run shows. A look or interaction choice is the user's pick. Link the deliverable from the ticket. |
| `grilling` | user | **grill**. A term resolved or a hard-to-reverse choice → **domain-modeling**. |
| `task` | agent or user | Manual work a decision waits on: an account, access, data moved so its shape can be seen. Reversible → do it. Irreversible or only the user can do it → hand them an exact checklist. Record what was done and the facts later tickets need. |

- Never ask the user what an experiment can answer: a choice a run can settle is a `prototype` or `research` ticket, not `grilling`.
- A one-way-door shape (a schema, a public interface, a protocol) → run **architect** before you recommend it. A recommendation the user doubts → **interrogate** it.
- Every answer states its evidence or a label: measured, inferred, or guess. A guess that later tickets build on gets its own `research` or `prototype` ticket.

#### Unstated questions and scope

- **Ticket**: you can state the question precisely now, even if it is blocked.
- **Not yet specified**: you cannot yet. Do not split it into ticket-sized pieces in advance; it becomes a ticket once it is precise.
- **Out of scope**: the work lies outside the goal. Close a ticket that turns out to, with one line under Out of scope saying why, not under Decisions so far.

#### Create the map

This takes one session and resolves no ticket by hand.

1. **Name the goal** with **grill**. When the user describes it in everyday words, in a field with its own established terms, offer **reframe** first, so the map and its tickets use those terms.
2. **Find the ready questions.** Grill again, breadth-first across the whole space. Look up every fact the repo can answer before you ask. No unstated question and open decisions that fit one session → no map is needed: say so and name the Build playbook, or take the Decomposition playbook.
3. **Create the map** with Goal, Notes and Not yet specified filled in.
4. **Create the tickets you can state now** as children, including decisions the user settled while you grilled, recorded as step 4 of Work through the map says. Wire blocking edges in a second pass, once the issues have ids.
5. **Start the research.** Only `research` tickets fan out. Claim each and spawn one agent per ticket together, none editing product code: the `Explore` agent **how** names for a code question, else `general-purpose` with `Switch: research`. Findings go where **research** says; save the ones an `Explore` agent reports, since it cannot write. Record each ticket as it reports, the comment linking the findings file.
6. Stop and report: the map, the ready tickets, the unstated questions.

#### Work through the map

One ticket per session; `research` tickets are the exception.

1. Load the map body, not every ticket.
2. Take the ticket the user named, else the first ready one, and claim it before any work.
3. Resolve it as its type says, reading the skills the map's Notes name. Fetch a related or closed ticket's body only when you need its detail.
4. Record it: post the answer as a resolution comment, close the ticket, and add its line to Decisions so far.
5. Update the map: create and wire the tickets the answer raised, turn each unstated question it made precise into a ticket, close what it put out of scope. An answer that overturns an earlier decision reopens it as a new ticket and fixes the map; do not patch around it.

#### Done

The map is done when no ready ticket and no unstated question is left. Do not build inside the map. Hand the work to the tool that fits, telling it the map's Decisions so far are settled input, then close the map as the tracker doc's **Close the map** says.

- A spec, tickets or a stack of PRs → the Decomposition playbook.
- A large or cross-cutting change made in place → **figure-it-out**, its Phase A frame read off the map.
- A single decision → report it, and record it with **domain-modeling** if it is hard to reverse.

**Next:** the **Decomposition** playbook, or **figure-it-out** for a change made in place, as Done says.
