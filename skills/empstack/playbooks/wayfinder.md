### Wayfinder

The user has an idea too big for one agent session, with questions nobody can state yet, so the way from here to the **goal** is unclear. Wayfinder finds that way. It does not start building toward the goal. It writes the way down as a **shared map** on the repo's issue tracker, then works its **decision tickets** one at a time until nothing is left to decide. A decision ticket is a question whose resolution is a decision, not a slice of a build.

Every other empstack skill lives at `../../<name>/SKILL.md`. Other playbooks are `<title>.md` beside this file.

The goal varies per effort, and naming it is the first step of creating the map. It might be a spec to hand off, a decision to lock before planning, or a change made in place such as a data-structure migration.

#### Plan, don't do

Each ticket resolves a decision, and the map is done when nothing is left to decide before someone builds. Wanting to just do the work means nothing is left to decide: go to [Done](#done). An effort can override this in its **Notes**. Absent that, produce decisions, not deliverables.

#### Who decides

The Build rules of **empstack** hold here with one change. A **user ticket** is the user's decision: put it to them and wait, however reversible it looks. An **agent ticket** is yours: proceed without asking, as Never Block on the Human says. Never answer a user ticket for the user.

#### The map

The map is one item on the tracker, and each ticket is a child of it. Read the "Wayfinding operations" section of `docs/agents/issue-tracker.md` for how this repo's tracker does each step on the map and its tickets. With no tracker doc, run **setup-tracker** first, choosing local markdown when there is no remote. A step the doc lacks is in the seed for its tracker in `../../setup-tracker/`, and another tracker gets it from a rerun of **setup-tracker**.

The map is an index, not a store. A decision lives in one place, its ticket. The map gists it in one line and links. In everything the user reads, name a ticket by its title, with the link inside the name, never by a bare number.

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

Open tickets are not listed in the body. They are open child issues, found by query. For a wayfinder effort the map is the decision log, so **show-me-your-work** adds no second log for the planning.

#### Tickets

A ticket body is the question, sized to one session:

```markdown
## Question

<the decision or investigation this ticket resolves>
```

Each ticket records one type, as the tracker doc's **Child ticket** says. A ticket is unblocked when every blocker is done. A **ready ticket** is an open, unblocked child that no session has claimed. A session **claims** a ticket before any work, so parallel sessions skip it.

| Type | Who | Resolve it with |
| --- | --- | --- |
| `research` | agent | A fact a decision waits on. Outside the repo → **research**. What the code does now → **how**. Why it is shaped this way → **why**. |
| `prototype` | agent or user | "How should it look or behave" is the question. Run the Prototype playbook: throwaway variants behind one switcher. A behavior or timing question is yours, settled by what the run shows. A look or interaction choice is the user's pick. Link the artifact from the ticket. |
| `grilling` | user | Conversation, the default. Run **grill**. A term resolved or a hard-to-reverse choice → **domain-modeling**. |
| `task` | agent or user | Manual work a decision waits on: an account, access, data moved so its shape can be seen. Reversible → do it. Irreversible or yours alone to do → hand the user an exact checklist. The answer records what was done and the facts later tickets need. |

Two rules cut across the types.

- A design choice you could settle by running something is a `prototype` or `research` ticket, not a `grilling` one. Never ask the user what an experiment can answer.
- A one-way-door technical shape (a schema, a public interface, a protocol) → run **architect** before you put a recommendation to the user. A recommendation the user doubts → **interrogate** it.

Every answer states its evidence or a label: measured, inferred, or guess. A guess that later tickets build on gets its own `research` or `prototype` ticket.

#### Unstated questions and scope

The map is deliberately incomplete. Do not write tickets for what you cannot state yet. **Not yet specified** holds the unstated questions: the suspected question, the area to revisit. Resolving a ticket can make some of them precise, and each one that becomes precise becomes a ticket.

- **Ticket** when you can state the question precisely now, even if it is blocked.
- **Not yet specified** when you cannot. Do not split an unstated question into ticket-sized pieces in advance.
- **Out of scope** when the work lies outside the goal. It is not an unstated question and never becomes a ticket. A ticket that turns out to lie outside the goal is closed, with one line under Out of scope saying why. It stays out of Decisions so far.

#### Create the map

The user brings an idea. Creating the map takes one session and resolves no ticket by hand.

1. **Name the goal** with **grill**. It fixes the scope, so it is settled first.
2. **Find the ready questions.** Grill again, breadth-first: cover the whole space, finding the open decisions and the steps takeable now. Look up every fact the repo can answer before you ask. If this finds no unstated question and the open decisions fit one session, you do not need a map. Say so and name the Build stage and its playbook, or take the Decomposition playbook.
3. **Create the map**: Goal and Notes filled in, the unstated questions listed under Not yet specified.
4. **Create the tickets you can state now** as children. A decision the user settled while you grilled gets its ticket too, recorded as step 4 of Work through the map says. Then wire blocking edges and cross-references in a second pass, once the issues have ids.
5. **Start the research.** The `research` tickets are the only ones that fan out. Claim each, list them in the delegation plan (one agent each, none edits product code: the `Explore` agent **how** names for a code question, else `general-purpose` with `Switch: research`), and spawn them together. Findings go where **research** says, and you save the ones an `Explore` agent reports, since it cannot write. As each reports, record its ticket as step 4 of Work through the map says, the comment linking the findings file.
6. Stop and report: the map, the ready tickets, the unstated questions.

#### Work through the map

The user brings a map. Resolve one ticket per session. Research tickets are the exception.

1. Load the map body, not every ticket.
2. Choose the ticket the user named, else the first ready ticket. Claim it before any work.
3. Resolve it as its label says. Fetch the body of a related or closed ticket only when you need its detail. Read the skills the map's Notes name.
4. Record it: post the answer as a resolution comment, close the ticket, and add its line to Decisions so far.
5. Update the map: create and wire tickets the answer raised, turn each unstated question it made precise into a ticket, close what it put out of scope. If it overturns an earlier decision, reopen that as a new ticket and fix the map. Do not patch around it (Attack the Premise).

Other sessions may be editing the tracker at the same time.

#### Done

The map is done when no ready ticket and no unstated question is left. Do not build inside the map. Hand the work to the tool that fits the goal, and tell it the map's Decisions so far are settled input, not questions to reopen. Then close the map as the tracker doc's **Close the map** says.

- A spec, tickets or a stack of PRs → the Decomposition playbook. Each ticket then takes one Build playbook run.
- A large or cross-cutting change made in place → **figure-it-out**. Its Phase A frame is read off the map.
- A single decision → report it, and record it with **domain-modeling** if it is hard to reverse.

**Next:** the **Decomposition** playbook, or **figure-it-out** for a change made in place, as Done says.
