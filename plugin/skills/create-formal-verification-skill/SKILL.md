---
name: create-formal-verification-skill
description: Create a project skill that formally verifies risky code tests miss, such as races, state machines, and invariants.
disable-model-invocation: true
---

# Create a formal verification skill

Find the part of the repo where checking every case matters most, verify one property of it, and leave a project-local skill that lets the next agent, reading it cold mid-change, check a change against that property. The user must be able to trust and act on the result without learning the verification language.

## Choose the target

Answer from the codebase; ask the user only what you cannot observe. Take the strongest target, not the easiest to verify: a promise the code makes, where a break harms users and tests rarely reach the case that breaks it. If the user named an area or a bug, start there.

## Choose the tool

Pick the cheapest tool that answers the question, one the repo's developers can install and run. For whether events can happen in a bad order, TLA+ over a small model of the design is the default, in any language. For whether the code itself holds for every input, use a verifier that runs on the code; if none runs on this language, say so and test the real code with generated inputs, not a hand model of the function. A property that must hold at every size, where no bound is enough, can need a proof assistant.

Before you write a TLA+ model, run `mise --version`. [`/empstack:statechart`](../statechart/SKILL.md) installs Java and TLC through `mise` on its first run.

- The command fails → ask with `AskUserQuestion` whether to install `mise`. On yes, run the line for this OS, and say a new install is on the PATH only in new sessions:
  - Windows: `winget install -e --id jdx.mise`
  - macOS: `brew install mise`
  - Linux: `curl https://mise.run | sh`
- The user says no → tell them how `/empstack:statechart` runs without `mise`, as its TLA+ models section says.

## What makes it good

- **True to the code.** Every part of the model or proof points to code a reviewer can open. One indivisible step in the verification is one indivisible step in the code. Names come from this repo.
- **Able to fail.** Show each property failing on a broken variant of the code it guards, such as a removed check or a reordered step.
- **Findings stay findings.** When the current code breaks the property, report it with the counterexample in the code's terms. Never weaken the property or the model to make it pass. Change product code only when the user asks.
- **Honest about scope.** Say what is verified, under which bounds and assumptions, and what is left out. A pass covers the model or the bound, not the whole system.
- **Readable without the tool.** The property and the harm in one plain sentence each; a counterexample as a short sequence of steps in the code's words.
- **Cheap to rerun.** One command, a reproducible tool version, and a run short enough to use on every relevant change.
- **Kept in step with the code.** Record which files and functions each check covers, and the sync commit: the commit at which you last confirmed the verification describes them.

## Generate the verify skill

Write a project-local skill whose frontmatter names the area and says when to use it. From it alone, the next agent must be able to tell whether a change touches the verified code, run the check, tell a real bug from a modeling error, and update the verification when a change is intended. Put the coverage record and the sync commit in it, and tell the next agent to move the sync commit forward only after confirming the verification describes the code at the new commit. Use this repo's real commands, paths and nouns; no placeholders.

If the check is a TLA+ model, tell the next agent to read every result as the `statechart/SKILL.md` file in empstack's installed `skills` folder says, which tells each invariant violation as its shortest path in plain words and charts the model's states. Name it only; copy none of its commands, options or file paths into the generated skill or its scripts.

## Prove it before you hand off

1. Follow the generated skill once, as the next agent would, on a scratch change that breaks the property in the real code. It must catch the break. If it misses or a step does not run, fix the skill or the verification, not the scratch change, and follow it again.
2. Drop the scratch change and confirm the check is back where it started: passing, or failing only on the findings you will report.

## Hand off

Tell the user what you verified, which tool and why, the bounds, what the check found in plain words, how to run it, and what it does not cover. Suggest a second target only if you found a close one. Point them at `/empstack:maintain-formal-verification-skill` for bringing the verification back in line after changes that did not recheck it.
