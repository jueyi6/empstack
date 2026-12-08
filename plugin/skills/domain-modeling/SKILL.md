---
name: domain-modeling
description: Define project terms in GLOSSARY.md and record ADRs.
disable-model-invocation: true
---

# Domain Modeling

Build and sharpen the project's domain model as you design: challenge terms, invent edge-case scenarios, and write the glossary and decisions down the moment they crystallise. Reading `GLOSSARY.md` alone is not this skill.

## File structure

If `docs/agents/domain.md` exists, the layout it gives wins over the one below.

Most repos have a single bounded context, in the DDD sense:

```
/
├── GLOSSARY.md
├── docs/
│   └── adr/
│       ├── 0001-event-sourced-orders.md
│       └── 0002-postgres-for-write-model.md
└── src/
```

If a `GLOSSARY-MAP.md` exists at the root, the repo has multiple contexts. The map points to where each one lives:

```
/
├── GLOSSARY-MAP.md
├── docs/
│   └── adr/                          ← system-wide decisions
├── src/
│   ├── ordering/
│   │   ├── GLOSSARY.md
│   │   └── docs/adr/                 ← context-specific decisions
│   └── billing/
│       ├── GLOSSARY.md
│       └── docs/adr/
```

With multiple contexts, infer which one the current topic belongs to, and ask when it is unclear.

Create files lazily, only when you have something to write: a `GLOSSARY.md` when the first term is resolved, and `docs/adr/` when the first ADR is needed.

## During the session

- **Challenge against the glossary.** When the user uses a term that conflicts with the language in `GLOSSARY.md`, call it out at once: "Your glossary defines 'cancellation' as X, but you seem to mean Y. Which is it?"
- **Sharpen fuzzy language.** When the user uses a vague or overloaded term, propose a precise canonical one: "You're saying 'account': do you mean the Customer or the User? Those are different things."
- **Discuss concrete scenarios.** When domain relationships come up, stress-test them with specific scenarios. Invent ones that probe edge cases and force the user to be precise about the boundaries between concepts.
- **Cross-reference with code.** When the user states how something works, check whether the code agrees, and point out a contradiction: "Your code cancels entire Orders, but you just said partial cancellation is possible. Which is right?"
- **Update GLOSSARY.md inline.** Write each term down the moment it is resolved, in the format in [GLOSSARY-FORMAT.md](./GLOSSARY-FORMAT.md). `GLOSSARY.md` holds no implementation details. It is not a spec or a scratch pad.
- **Offer ADRs sparingly.** Offer one only when the three conditions in [ADR-FORMAT.md](./ADR-FORMAT.md) all hold, and use its format.
