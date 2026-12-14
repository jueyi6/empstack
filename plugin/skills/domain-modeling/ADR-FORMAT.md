# ADR Format

## When to offer an ADR

All three must be true:

1. **Hard to reverse**: changing your mind later has a real cost.
2. **Surprising without context**: a future reader will wonder why it was done this way.
3. **The result of a real trade-off**: there were genuine alternatives and you picked one for specific reasons.

Typical cases: architectural shape (event-sourced write model), how contexts integrate (domain events, not synchronous HTTP), technology with lock-in (database, message bus, auth provider; not every library), ownership and scope boundaries, including the explicit no-s, deliberate deviations a reader would "fix" (manual SQL instead of an ORM), constraints the code doesn't show (compliance, a partner's latency contract), and alternatives rejected for non-obvious reasons.

## Numbering

`0001-slug.md`, `0002-slug.md`, ... within their `docs/adr/` folder: the highest existing number plus one.

## Template

```md
# {Short title of the decision}

{1-3 sentences: what's the context, what did we decide, and why.}
```

Add **Considered Options** only when the rejected alternatives are worth remembering, and **Consequences** only for non-obvious downstream effects.

## When a decision changes

The code stays the source of truth for what the app does; an ADR adds why. When the code moves on from an ADR, write a new ADR for the new decision, list the old approach in its Considered Options ("we did this, and dropped it, because..."), and delete the old ADR. Git keeps it. Also delete any ADR that fails the three conditions above.
