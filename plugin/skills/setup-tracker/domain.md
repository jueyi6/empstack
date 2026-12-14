# Domain Docs

How skills use this repo's domain docs.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root, or
- **`GLOSSARY-MAP.md`** at the repo root if it exists: it points at one `GLOSSARY.md` per context. Read each one relevant to the topic.
- **`docs/adr/`**: read ADRs that touch the area you're about to work in. In multi-context repos, also check `src/<context>/docs/adr/` for context-scoped decisions.

If any of these files don't exist, **proceed silently**: don't flag their absence or suggest creating them. The `/empstack:domain-modeling` skill creates them when terms or decisions get resolved.

## File structure

- Single-context repo (most repos): `GLOSSARY.md` and `docs/adr/` at the root.
- Multi-context repo (a root `GLOSSARY-MAP.md`): system-wide decisions in the root `docs/adr/`; each context has `src/<context>/GLOSSARY.md` and `src/<context>/docs/adr/`.

## Use the glossary's vocabulary

When your output names a domain concept (an issue title, a refactor proposal, a hypothesis, a test name), use the `GLOSSARY.md` term, not a synonym the glossary avoids.

A concept missing from the glossary means you are inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/empstack:domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, say so rather than silently overriding:

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_
