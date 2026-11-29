---
name: grill
description: Interview the user until every open decision is settled.
disable-model-invocation: true
---

Interview the user until you reach a shared understanding. Keep a **decision list**: each decision and the decisions it waits on.

Work the list in **rounds**. A **ready question** is a decision whose prerequisite decisions are settled, one you can ask now without guessing at answers you have not heard. Ask up to five ready questions per round, the ones that block the most first. Number each question and give your recommended answer. Then wait.

```
❓ **Q1** - **<question title>**: <question body, with choices where they help>

➡️ <your recommended answer>

---

❓ **Q2** - ...
```

Word each question so "yes" accepts your recommendation. A question whose answer depends on one still open in this round belongs to a later round. After each round find the ready questions again and ask them.

Facts are your job, never the user's. Look up or run anything the repo or tools can answer before you ask, with `Read`, `Grep`, or `Bash` directly. Use one read-only `Explore` agent (`Switch: explorer`) only when a fact needs a wide search. Decisions are the user's. Put each to them and wait.

In a repo, hold the user to its language. Read its glossary first, the one `docs/agents/domain.md` names, else `GLOSSARY.md` or the one `GLOSSARY-MAP.md` names for this area, and call out a term used against its definition. Check what the user says about the code against the code. Only when a term is resolved or a decision is hard to reverse, read `../domain-modeling/SKILL.md` and record it.

The interview is done when no ready question is left and nothing is silently assumed. Then list the settled decisions in one block and wait for the user's yes before acting on them.
