---
name: setup
description: Set up empstack, including subagent model and effort.
disable-model-invocation: true
---

# Set up empstack

Write the switchboard, `~/.claude/empstack/switches.md`. No session loads it. empstack's hooks read it at every subagent spawn, and the next prompt names any line that changed, so a change also reaches sessions already running.

A switch is one place where empstack starts subagents. Its value is one of these.

- `auto`: empstack picks the model and effort per call from the ladder in `../empstack/references/subagents.md`.
- `inherit`: the call carries no model or effort, so the subagent runs on its agent type's default.
- `<model> <effort>`: a pin. A hook replaces the call's model, and its effort when the pin names one. `model` is `opus`, `sonnet`, `haiku`, or `fable`, an alias that always resolves to the newest version. `effort` is `low`, `medium`, `high`, `xhigh`, or `max`, and may be left off.

A panel switch (`arena runners`, `interrogate reviewers`) takes a comma-separated list, one entry per seat. A value the Agent tool would reject reads as `auto`.

## 0. Python and Node

TokenEconomizer, bundled in empstack, needs Python 3.10 or newer, and does nothing without it. Run `"${CLAUDE_PLUGIN_ROOT}/vendor/tokeneconomizer/scripts/te" doctor`, which picks a Python the way the hooks do. Its first line gives the version, `python <version> ok`, or says the Python is too old, or nothing answers.

Find the stable release in `https://endoflife.date/api/v1/products/python/`. Under `result.releases`, it is the newest release whose `releaseDate` has passed, and `isEol` marks the versions past end of life. If the lookup fails, take the newest `Python.Python.3.<minor>` that `winget search --id Python.Python.3` lists, or Homebrew's `python`.

When the Python is missing, older than 3.10, or past end of life, ask with `AskUserQuestion` whether to install the stable release, and recommend yes. On yes, run the line for this OS, where `<minor>` is the stable release's minor version. The install sits beside the old Python and removes nothing.

- Windows: `winget install -e --id Python.Python.3.<minor>`
- macOS: `brew install python@3.<minor>`
- Linux: the distribution's `python3.<minor>` package, or its newest `python3` when it has none, for example `sudo apt install python3`

empstack needs Node 22.18 or newer. The PR watcher Babysit and Shipping use, `../empstack/scripts/watch-pr/watch-pr`, is TypeScript, which Node runs from that version on. Run `node -p process.features.typescript`. If it prints neither `strip` nor `transform`, tell the user, and let them upgrade Node the way they installed it.

Then tell the user that what was installed applies to new sessions.

## 1. Read what is there

If the switchboard exists, its settings and pinned switches are the current choices. A switch not in the shape below is retired. Drop its line and tell the user.

Look for an old models file in `~/.claude/rules/`: `empstack-models.md`, `mpstack-models.md`, or `pstack-models.md`. Every session loads it, and no hook reads it any more. If one exists, show its role lines and ask with `AskUserQuestion` whether to start every switch at `auto` or carry its values over as pins. Recommend `auto`, since the ladder holds the same rule. Copy no line as it is. To carry a value over:

- `feature, refactoring` sets both `feature` and `refactoring`. Another role whose name is a switch keeps its name.
- `auto` and `inherit-parent` become `inherit`, because they ran the role on the session's model.
- `arena cross-judge pool` leaves `arena cross-judge` at `auto`, which picks a judge model other than the session's, as the pool did.
- `judgment and prose` and any other role with no switch are dropped. The ladder covers them.

## 2. Show and confirm

Show the whole switchboard as one table, the settings first, with each value and what it does. Ask with `AskUserQuestion` whether to accept it or change specific lines.

- `mode`: how much of a task the lead hands to subagents, as `../empstack/references/subagents.md` describes. `solo`, `focused` (the default), `balanced`, or `swarm`.
- `approval`: `off`, the default, states the delegation plan in one sentence and spawns. `on` shows the plan and waits for the person's yes before the first subagent.
- `grandchildren`: which subagents may start agents. `autopilot`, the default, allows only an autopilot PR owner. `on` allows any subagent whose brief says it may. `off` allows none.
- `side fixes`: what an Autonomous run fixes of what it finds on the way. `goal`, the default, fixes only what blocks or slows the goal and lists the rest as follow-ups. `all` fixes every discovery that supports the goal, each out-of-band fix in its own PR.

Keep two different models in a pinned panel list, so the second opinion comes from another model.

## 3. Write the switchboard

Write the file in this shape, with every switch the user did not pin at `auto`. Keep any comment lines the user added to an existing switchboard below the header.

```
# empstack switchboard. Hooks read it at every subagent spawn. No session loads it.
# auto: empstack picks per call. inherit: the agent type's default model. Pin with "<model> <effort>".
# A panel switch takes a list, one entry per seat.

mode: focused              # solo | focused | balanced | swarm
approval: off              # on: the first subagent waits for the person's yes
grandchildren: autopilot   # off | autopilot | on
side fixes: goal           # all: an autonomous run also fixes what it finds off the goal

default: auto              # a spawn whose brief names no switch below
bug-fix: auto
feature: auto
refactoring: auto
perf-issue: auto
hillclimb: auto
autopilot owner: auto
watcher: auto
artifact parser: auto
transcript reader: auto
swarm workers: auto
verifier: auto
visual-parity workers: auto
arena runners: auto
arena cross-judge: auto
interrogate reviewers: auto
comment-sicko: auto
explorer: auto
research: auto
history reader: auto
record investigator: auto
feature reader: auto
trail reviewer: auto
figure-it-out workers: auto
```

If an old models file exists, ask whether to delete it, and delete it only on yes. While it stays, every session still loads its lines.

## 4. Offer verification skills

Each offer is made once, and a no ends it.

- The project has no way to drive the real app for proof (no `verify-*` skill or driver script) → offer **create-verification-skill**.
- The project has no formal verification skill → offer **create-formal-verification-skill**.

On yes, read `../<name>/SKILL.md` and follow it.

When **create-formal-verification-skill** picks a TLA+ model, run `mise --version` before you write it. Its results are read with **statechart**, whose first run installs Java and TLC through `mise`. If the command fails, ask with `AskUserQuestion` whether to install `mise`, and on yes run the line for this OS:

- Windows: `winget install -e --id jdx.mise`
- macOS: `brew install mise`
- Linux: `curl https://mise.run | sh`

A new install is on the PATH only in new sessions, so say so. On no, tell the user that **statechart** also runs with `TLA2TOOLS` set to the path of `tla2tools.jar` and `JAVA` set to a Java 11 or later binary.

## 5. Reply language

Optional. Ask whether replies that come out in English instead of the user's language should be sent back to be rewritten. On a language, read `../language/SKILL.md` and follow it with that language.
