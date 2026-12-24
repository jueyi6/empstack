# Panels

A panel is several subagents that take the same question separately. **arena** seats one as `arena runners`, and **interrogate** as `interrogate reviewers`.

- Seat at least two, and at most five unless the person asks for more. Number the seats from 1.
- Each seat gets its own lens, such as a different design direction or a different way to break the change, and sees no other seat's output before it reports.
- Give each seat its own output location: a git worktree where possible, else a folder under `.empstack/<skill>/<slug>/` (**separate-before-serializing-shared-state**).
- Seat `<n>`'s brief carries `Switch: <name> <n>`, and you pick its model and effort per `subagents.md`.
- A panel switch pinned as a list gets one seat per entry. Under `auto`, pick per seat.
