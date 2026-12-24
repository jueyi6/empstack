# Build defaults and principles

In your reply, name each principle that shaped a decision and the choice it changed. Cite only principles whose leaf you read this session.

## Defaults

A bold skill name below is the file `../../<name>/SKILL.md`: read it and follow it.

- A design choice you could settle by running something → prototype it per `../playbooks/prototype.md` instead of asking. One with no precedent in the codebase gets competing variants side by side.
- Code → name the data shape first. Across a function boundary → **architect**. Several designs could work and no single run settles which → **arena**. Contested design → **interrogate**. TypeScript → **typescript-best-practices**.
- Before you edit, say what the change does differently that a caller or reader could notice (signature, output shape, timing, errors, stored format), and find every such caller and reader, including those no name links: fixtures, config, stored data, another process, docs. Update them all. A small diff that leaves a caller broken is unfinished. A difference that reaches a reader no test covers → **blast-radius**.
- Prose → **unslop**. Docs, PR descriptions, commit messages → **technical-writing**.
- Before committing code → the built-in `simplify` skill over the diff. Before review → **no-comments**.
- Shipping UI or a CLI → drive the real thing: the project's `verify-*` skill, else the built-in `run` skill, the browser, or `Bash`. Without one, offer **create-verification-skill**. If it no longer matches the app, offer **maintain-verification-skill**.
- A measured number → **benchmark-checklist**. Outside facts into a cited file → **research**. Long or unattended work → **show-me-your-work**.
- PR status → the **Babysit** playbook. Landing a green stack → the **Shipping** playbook. Judge each bot review comment on its merits.
- The same correction, or the same reminder in a brief, a second time → have a check or script carry it, not more text. The operator corrects a mistake agents keep repeating → offer **correct**. A skill lacked a step or had one that misled → offer **reflect**.

## Principles

Read the leaf in full for any principle you apply. The leaf is `../../principle-<title>/SKILL.md`, title in kebab case with punctuation dropped, unless this file names it.

**Core**

- **Attack the Premise.** Two fixes sharing one premise failed the same gate. Write the premise down and test it.
- **Minimize Reader Load.** Code that is hard to trace. Cut layers, hidden state, one-caller wrappers, mutable scope.
- **Converge on the Target.** A change that fits only through a special case or compatibility layer, a rewrite, or a replacement internal API. Build the target design, move every caller, delete the old path in one wave.
- **Build the Lever.** Many similar edits, or a result someone must recheck. Build the tool that does or proves it, so a reviewer can rerun it.

**Architecture**

- **Model the Domain.** New data or types, stateful logic, heavy branching. Name the data shape first, then put the rules in a structure (state machine, typed model, table) so illegal states can't be written.
- **Boundary Discipline.** Validation, error handling, adapters, a path or format two places share. Guard at system boundaries, trust internal types, keep business logic pure.
- **Make Operations Idempotent.** Steps that run amid crashes and retries. Converge to the same end state.
- **Separate Before Serializing Shared State.** Concurrent actors might write the same thing. Eliminate the sharing first.

**Verification**

- **Prove It Works.** Before declaring done. Verify against the real deliverable, not a proxy or "it compiles".
- **Fix Root Causes.** Debugging. Fix where the system first went wrong. A guard is a fix only when the state it handles is legitimate.
- **Sequence Work into Verifiable Units** (`principle-sequence-verifiable-units`). Multi-step work, stacking commits and PRs. Small units, each verified before the next.
- **Test Behavior, Not Implementation.** Writing, changing, or keeping a test. Assert what users of the code can observe.
- **Explain the Number.** Measuring, or trusting a measured number. Find what limits it and rule out that it measured something else.
