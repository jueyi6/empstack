---
name: create-formal-verification-skill
description: Create a project skill that formally verifies risky code tests miss, such as races, state machines, and invariants.
disable-model-invocation: true
---

# Create a formal verification skill

Formal verification checks every case in a stated scope: every order of steps in a model, every input up to a bound, or every input. Find the part of the repo where that matters most, verify one property of it, and leave a project-local skill that lets the next agent check a change against that property. Write it for an agent who reads it cold, mid-change. The user must be able to trust and act on the result without learning the verification language.

## Choose the target from the code

1. Answer from the codebase, and ask the user only what you cannot observe.
2. Choose the strongest target in the repo, not the one that is easiest to verify: a promise the code makes, where a break harms users and tests rarely reach the case that breaks it.
   - The user named an area or a bug → start there.

## Let the question choose the tool

1. Pick the tool that answers the question at the lowest cost: a model checker, a proof assistant, an SMT-backed verifier, or another tool. Prefer one that the repo's developers can install and run.
   - Whether events can happen in a bad order → usually a model checker over a small model of the design. TLA+ is the default for that, in any language.
   - Whether the code itself behaves for every input, as with memory safety, overflow, or a data-structure invariant → usually a verifier that runs on the code. If no verifier runs on this language, say so, and test the real code with generated inputs, not a hand model of the function.
   - A property that must hold at every size, where a bound is not enough → it can need a proof.
2. Before you write a TLA+ model, run `mise --version`. [`/empstack:statechart`](../statechart/SKILL.md) installs Java and TLC, the program that checks TLA+ models, through `mise`, a tool installer, on its first run.
   - The command fails → ask with `AskUserQuestion` whether to install `mise`. On yes, run the line for this OS, and say that a new install is on the PATH only in new sessions:
     - Windows: `winget install -e --id jdx.mise`
     - macOS: `brew install mise`
     - Linux: `curl https://mise.run | sh`
   - The user says no → tell them how `/empstack:statechart` runs without `mise`, as its TLA+ models section says.

## What makes it good

- **True to the code.** Every part of the model or proof points to code that a reviewer can open. What the verification treats as one indivisible step is one indivisible step in the code. Names come from this repo.
- **Able to fail.** Show each property failing on a broken variant of the code it guards, such as a removed check or a reordered step.
- **Findings stay findings.** When the current code breaks the property, report it with the counterexample in the code's terms. Never weaken the property or the model to make it pass. Change product code only when the user asks.
- **Honest about scope.** Say what is verified, under which bounds and assumptions, and what is left out. A pass covers the model or the bound, not the whole system.
- **Readable without the tool.** State the property and the harm in one plain sentence each. Tell a counterexample as a short sequence of steps in the code's words.
- **Cheap to rerun.** One command, a reproducible tool version, and a run short enough that the next agent will use it on every relevant change.
- **Kept in step with the code.** Record which files and functions each check covers, and the commit at which you last confirmed that the verification describes them. When the covered code changes after that commit, the next agent can see that the verification needs another look.

## Generate the verify skill

Write a project-local skill with frontmatter that names the area and says when to use it. From the skill alone, the next agent must be able to:

- tell whether a change touches the verified code,
- run the check,
- tell a real bug from a modeling error,
- update the verification when a change is intended.

Put the coverage record and the sync commit in the skill, and tell the next agent to move the sync commit forward only after it confirms that the verification describes the code at the new commit. Use this repo's real commands, paths, and nouns, and leave no placeholders.

If the check is a TLA+ model, tell the next agent to read every result with `/empstack:statechart`, which tells each invariant violation as its shortest path in plain words and charts how a small model moves between states. Refer to it by name only, and copy none of its commands, options or file paths into the generated skill or its scripts.

## Prove it before you hand off

1. Follow the generated skill once, as the next agent would, on a scratch change that breaks the property in the real code. It must catch the break.
   - The skill misses the break or a step does not run → fix the skill or the verification, not the scratch change, and follow it again.
2. Drop the scratch change and confirm that the check is back where it started: passing, or failing only on the findings you will report.

## Hand off

Tell the user what you verified, which tool you used and why, the bounds, what the check found in plain words, how to run it, and what it does not cover. Suggest a second target only if you found a close one. Point the user at `/empstack:maintain-formal-verification-skill` for bringing the verification back in line after changes that did not recheck it.
