---
name: grill
description: Interview the user until every open decision is settled.
disable-model-invocation: true
---

# Grill

Interview the user until you reach a shared understanding. Facts are your job: look up or run anything the repo or tools can answer. Decisions are the user's: put each to them and wait.

1. In a repo, read its glossary: the one `docs/agents/domain.md` names, else `GLOSSARY.md` or the one `GLOSSARY-MAP.md` names for this area.
2. Keep a **decision list**: each decision and the decisions it waits on.
3. Find the **ready questions**: decisions whose prerequisite decisions are settled, so you can ask them without guessing at answers you have not heard.
4. Settle the facts those questions rest on yourself, with `Read`, `Grep`, or `Bash`.
   - A fact needs a wide search → one read-only `Explore` agent whose brief carries `Switch: explorer`.
5. Ask up to five ready questions, the ones that block the most first. A question that depends on another one in this round waits for a later round. Number each question, give your recommended answer, and word it so "yes" accepts your recommendation. Then wait.

   ```
   ❓ **Q1** - **<question title>**: <question body, with choices where they help>

   ➡️ <your recommended answer>

   ---

   ❓ **Q2** - ...
   ```

6. Hold the answers to the repo's language and code. Call out a term used against its glossary definition, and check what the user says about the code against the code.
   - A term is resolved or a decision is hard to reverse → read `../domain-modeling/SKILL.md` and record it.
7. Find the ready questions again and ask the next round, until none is left, every fact the repo or tools can answer is looked up, and nothing is silently assumed.
8. List the settled decisions in one block, and wait for the user's yes before acting on them.
