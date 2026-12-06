---
name: create-verification-skill
description: Create a project skill that drives the app like a user to prove its UI, CLI, or service behavior.
disable-model-invocation: true
---

# Create a verification skill

Generate a project-local skill (`.claude/skills/verify-<app>/`) that launches the real app, exercises a feature the way a user would, and captures evidence. Write it for the next agent, which reads it cold, mid-task, never having seen the app.

## Interview the repo, not the user

Answer these from the codebase, and ask the user only what you cannot observe:

- **Interface:** what does a user actually touch? A web UI, a CLI or TUI, a desktop app, an API, a mobile app, a library? A repo can have several: pick the primary one and note the rest.
- **Run:** how does the app start locally? Prefer the repo's own documented dev command (package scripts, Makefile, README quickstart). Note ports, env vars, seed data, auth.
- **Drive:** how can an agent interact with it programmatically? Existing drivers first: Playwright or Cypress specs, expect scripts, PTY helpers, curl-able endpoints, a debug port. Only then pick a generic recipe: browser/CDP for web and Electron, a tmux or PTY driver for a CLI or TUI (on Windows, where tmux does not run, a ConPTY library such as `node-pty`, or the CLI under WSL), plain HTTP for services.
- **Observe:** what evidence can be captured? Screenshots, terminal transcripts, response bodies, logs, exit codes, DB state.
- **Isolate:** can two instances run side by side (ports, data dirs, profiles)? If not, the generated skill says so.

The checkout must build and start as-is before you generate. If it doesn't, fix it or report it precisely.

- An irrelevant missing asset blocks startup (a static dir the API never serves, a sample config) → the generated skill may create it, clearly marked as verification-only setup, and remove it in cleanup.

## Generate the skill

Write `.claude/skills/verify-<app>/SKILL.md` with YAML frontmatter (`name: verify-<app>` and a `description` that names the app, the interface, and when to reach for it) and these sections. Ground each in what the interview found, with no placeholders left.

- **Launch:** the exact command that starts the app for verification, how to tell it's ready (a log line, a prompt), and teardown. Launch must reach a usable state from an empty data dir, migrations and seed data included. Ready means usable, not just that a process answers: a database health check can pass while its init scripts are still running.
  - A short-lived CLI or TUI has no server to keep alive → launch builds the binary (or installs deps) once, then starts each drive in its own isolated PTY or tmux session, or ConPTY session on Windows.
- **Doctor:** one read-only check that answers "is this instance worth driving?": process up, right version or build, port owned by us, auth valid. An agent runs it first whenever anything looks off.
- **Drive:** the driver recipe with real selectors and commands from this repo, not examples. Prefer stable handles (ARIA labels, data attributes, prompt strings, route paths) over coordinates and tab order.
- **Evidence:** what to capture for a proof, where it goes, and these proof standards:
  - Exercise the real user path, not internal setters or test-only endpoints.
  - Capture the action and the resulting state, not just the final screen.
  - Verify side effects (files written, rows inserted, messages sent) alongside what's visible.
  - Mock only where a production boundary already isolates the external system.
  - When the safe path is a dry-run or test mode, observe what it actually skips (files, network, git refs) rather than trusting its name: some dry-runs still touch the network or open a browser.
- **Cleanup:** how to tear down the instances the run created. Kill what you started, never by process name. Cleanup removes instances and scratch state and keeps the evidence, in a location the skill names.
- **Helpers:** any script the skill ships is executable, and the skill body shows how to invoke it.

## Seed the feature map

1. Pick the top 3-5 user-facing features to start, from routes, commands, menus, or docs.
2. Write `.claude/skills/verify-<app>/features/README.md` as the index, and one file per feature, in the shape of [`references/feature-map-example/`](references/feature-map-example/). Each file answers, from the user's point of view, what the feature is, how to reach it, how to drive it, and what observable end state proves it works. Its four H2s are `Sub-features`, `How to get to it (user POV)`, `Driving it with <driver>`, and `Gotchas`.
   - The seed data lacks a precondition that a journey needs → the journey reports a failure, and the reason goes in that feature's `Gotchas`. Never weaken the journey to make it pass.

A proof that drives one entry point is incomplete when the map lists others.

## Prove the generated skill before handing it over

1. Run its own instructions end to end once: launch, doctor, drive one mapped feature, capture evidence, clean up. One feature is enough: the map exists so later runs can cover the rest.
2. Confirm that the evidence still exists at the named location. A cleanup that eats the proof fails the run.
   - A step fails → fix it, run the generated cleanup so the failed attempt strands no processes or ports, and run again.
   - You ran it in a stand-in for the real target (a container in place of a fresh VM, a local stack in place of a remote one) → list every setup step the stand-in did that the target will not. Those steps stay unverified until a run on the real target covers them.

## Offer the maintenance loop

Point the user at `/empstack:maintain-verification-skill` for keeping the map honest as the app changes. Suggest a cadence only if they ask.
