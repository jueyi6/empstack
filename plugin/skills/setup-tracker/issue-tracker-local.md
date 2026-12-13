# Issue tracker: Local Markdown

Issues and specs for this repo live as markdown files in `.scratch/`.

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`
- The spec is `.scratch/<feature-slug>/spec.md`
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, never a single combined tickets file
- State is recorded as a `Status:` line near the top of each issue file (`open`, `in-progress`, `done`)
- Comments and conversation history append to the bottom of the file under a `## Comments` heading

## When a skill says "publish to the issue tracker"

Create a new file under `.scratch/<feature-slug>/` (creating the directory if needed).

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The user will normally pass the path or the issue number directly.

## When a build works a ticket

Set its `Status:` to `in-progress` when you start and `done` when the work lands.

## Wayfinding operations

The **map** is a file with one **child** file per ticket.

- **Map**: `.scratch/<effort>/map.md` (the Goal / Notes / Decisions-so-far / Not-yet-specified body).
- **Open maps**: each `.scratch/*/map.md` with no `Status: closed` line under its title.
- **Close the map**: put a `Status: closed` line under the title.
- **Reopen the map**: delete that `Status: closed` line.
- **Child ticket**: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`grilling`/`task`); a `Status:` line reads `open` when created, then `in-progress` and `done`, as for build tickets.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `done`.
- **Ready query**: scan `.scratch/<effort>/issues/` for files with `Status: open` that are unblocked; first by number wins.
- **Claim**: set `Status: in-progress` and save before any work.
- **Resolve**: append the answer under an `## Answer` heading, set `Status: done`, then add a context pointer (gist + link) under the `## Decisions so far` heading in `map.md`.
