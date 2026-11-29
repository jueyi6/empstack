# Tickets

Read before you build from a ticket or under a wayfinder map. Other empstack skills are `../../<name>/SKILL.md` from this file. `docs/agents/issue-tracker.md` says how this repo's tracker does each step below. Where that doc is missing or lacks a step, use the seed for the repo's tracker in `../../setup-tracker/` (`issue-tracker-github.md`, `issue-tracker-gitlab.md` or `issue-tracker-local.md`). Another tracker gets the step from a rerun of **setup-tracker**.

- A wayfinder map covers this work → its Decisions so far are settled input. Send a new open decision back to the map as a ticket, reopening the map if it is closed.
- Working from a ticket → fetch it as the tracker doc says, then read the area's glossary (the one `docs/agents/domain.md` names, else `GLOSSARY.md` or the one `GLOSSARY-MAP.md` names) and ADRs if present, and name things in the glossary's terms.
- The verify step must show the ticket's acceptance criteria and Proof line, and check every Verification box. A perf box's trunk baseline is measured before the change. A review-gated ticket's PR waits for the operator's review before merge.
- One ticket per playbook run, and only an unblocked one. Under Autopilot-stack, a ticket whose every open blocker has a PR stacks on that PR's branch.
- Work the ticket as the tracker doc's "When a build works a ticket" says.
- A new term or hard-to-reverse decision → **domain-modeling**.
