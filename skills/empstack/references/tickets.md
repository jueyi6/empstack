# Tickets

Read before you build from a ticket or under a wayfinder map. Other empstack skills are `../../<name>/SKILL.md` from this file.

- A wayfinder map covers this work → its Decisions so far are settled input. Send a new open decision back to the map as a ticket, reopening the map if it is closed.
- Working from a ticket → read it, then the area's glossary (the one `docs/agents/domain.md` names, else `GLOSSARY.md` or the one `GLOSSARY-MAP.md` names) and ADRs if present, and name things in the glossary's terms.
- The verify step must show the ticket's acceptance criteria and Proof line.
- One ticket per playbook run, and only one whose blockers are all done (closed, or `Status: done`).
- Close the ticket when its work lands. On GitHub or GitLab the PR's `## Why` ends with `Closes #<n>`. On a local tracker set its `Status:` to `in-progress` when you start and `done` when the work lands.
- A new term or hard-to-reverse decision → **domain-modeling**.
