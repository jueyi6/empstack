---
name: setup
description: Set up empstack, including subagent model and effort.
disable-model-invocation: true
---

# Set up empstack

Setup runs once after install, and again only when the user wants to change something, so take the time to explain. Assume the user has just installed empstack and knows none of its words.

- Speak in the user's language.
- Before each choice, say in plain words what it changes in their daily use, what it costs, and which answer you recommend and why.
- Never ask with a term you have not explained.
- Put the explanation in the question and in each option's description. The dialog can hide the text above it.
- Mark the recommended option `(Recommended)` and list it first. With a switchboard already there, also mark the current value `(current)`.

## The words to explain first

Open with these, in a few plain sentences, before the first question.

- **Subagent**, or helper. Another Claude that this one starts for one piece of the work. It gets a short written brief, works on its own, and hands back a report. Helpers let parts of a task run at once and put a second pair of eyes on a change. Each one starts fresh and reads its own instructions first, so each one adds token usage.
- **Switchboard.** One settings file, `~/.claude/empstack/switches.md`, or `empstack/switches.md` under `CLAUDE_CONFIG_DIR` when Claude Code runs with that set. No chat loads it, so it costs no tokens. empstack's hooks, small scripts Claude Code runs by itself at set moments, read it each time a helper starts, and the next prompt names any line that changed. A change applies from the next helper on, even in a chat that is already open.
- **Switch.** One place in empstack's workflows where helpers start, such as `bug-fix`, the helper that writes a bug fix, or `verifier`, the helper that checks a change it did not write. A switch says which model its helpers run on and how hard they think.
- **Model and effort.** The model is which Claude runs. `opus` is the strongest, `sonnet` is faster and cheaper, and `haiku` and `fable` are other Claude models. Each name always means its newest version. Effort is how long the model thinks before it acts: `low`, `medium`, `high`, `xhigh` or `max`. More effort is more careful, slower, and uses more tokens.

## 0. Python and Node

Explain first. empstack includes TokenEconomizer, which lowers what each chat costs: it learns which tools a repository never uses and stops loading them, and it stops a turn that is stuck in a loop. It is written in Python, so it needs Python 3.10 or newer on this computer. Without it, the rest of empstack works and TokenEconomizer does nothing.

Run `"${CLAUDE_PLUGIN_ROOT}/te/scripts/te" doctor`, which picks a Python the way the hooks do. Its first line gives the version, `python <version> ok`, or says the Python is too old, or nothing answers.

Find the stable release in `https://endoflife.date/api/v1/products/python/`. Under `result.releases`, it is the newest release whose `releaseDate` has passed, and `isEol` marks the versions past end of life. If the lookup fails, take the newest `Python.Python.3.<minor>` that `winget search --id Python.Python.3` lists, or Homebrew's `python`.

When the Python is missing, older than 3.10, or past end of life, ask with `AskUserQuestion` whether to install the stable release, and recommend yes. Say which Python was found and why it falls short, for example that its security fixes have stopped. Say that the new one installs beside the old one, removes nothing, and applies to chats opened afterward. On yes, run the line for this OS, where `<minor>` is the stable release's minor version.

- Windows: `winget install -e --id Python.Python.3.<minor>`
- macOS: `brew install python@3.<minor>`
- Linux: the distribution's `python3.<minor>` package, or its newest `python3` when it has none, for example `sudo apt install python3`

empstack needs Node 22.18 or newer. The PR watcher Babysit and Shipping use to follow a pull request's checks, `../empstack/scripts/watch-pr/watch-pr`, is TypeScript, which Node runs from that version on. Run `node -p process.features.typescript`. If it prints neither `strip` nor `transform`, tell the user that watching pull requests will not work until Node is upgraded, and let them upgrade it the way they installed it.

## 1. Read what is there

If the switchboard exists, its settings and pinned switches are the current choices. A `grandchildren` line, the old name, becomes `nested subagents` with the same value. Any other switch not in the shape below is retired. Drop its line and tell the user.

Look for an old models file in `~/.claude/rules/`: `empstack-models.md`, `mpstack-models.md`, or `pstack-models.md`. Every session loads it, and no hook reads it any more. If one exists, show its role lines and ask with `AskUserQuestion` whether to start every switch at `auto` or carry its values over as pins. Recommend `auto`, since the ladder holds the same rule. Copy no line as it is. To carry a value over:

- `feature, refactoring` sets both `feature` and `refactoring`. Another role whose name is a switch keeps its name.
- `auto` and `inherit-parent` become `inherit`, because they ran the role on the session's model.
- `arena cross-judge pool` leaves `arena cross-judge` at `auto`, where the AI picks the judge's model.
- `judgment and prose` and any other role with no switch are dropped. The ladder covers them.

## 2. Ask the four settings

Ask all four in one `AskUserQuestion` call, one question each, from these explanations. The first option under each is the default and the recommendation.

**`mode`: how much of the work Claude hands to helpers.** `../empstack/references/subagents.md` has the full rule.

- `balanced`: Claude plans and reviews, hands each well-defined piece of the coding to a helper, and checks the helper's diff. The main chat stays on design and review, and each helper adds some tokens.
- `focused`: Claude writes the code itself, and uses helpers only for large searches, reviews and independent checks. Fewer tokens, and slower on large tasks.
- `solo`: Claude does everything itself, and starts a helper only when the user asks for one, which includes typing a skill such as `/empstack:how`. The fewest tokens. A step that needs someone other than the author, such as an independent review, is skipped, and Claude says so.
- `swarm`: Claude splits the work across many helpers that run at once, and mostly coordinates. Fastest on a large task with separate parts, and the most tokens.

**`approval`: whether Claude asks before it starts helpers.**

- `off`: Claude says in one sentence which helpers it will start and on which model, then starts them. The user can stop it at any time.
- `on`: Claude shows that plan and waits for a yes before the first helper, and asks again before it moves to a stronger model or adds a step. More control, and more interruptions.

**`nested subagents`: whether a helper may start helpers of its own.** Claude Code lets a helper start its own helpers, which its docs call nested subagents. Each layer multiplies the token cost and makes the run harder to follow, so empstack limits who may.

- `autopilot`: only inside Autopilot, empstack's hands-off mode that takes a set of pull requests all the way to merge. There one owner helper per pull request starts its own builders and checkers. Everywhere else a helper does its work itself.
- `on`: any helper Claude started may start its own, when its brief says it may.
- `off`: no helper may, Autopilot's owners included, so each owner does all of its pull request's work itself.

In every setting, a nested subagent never starts another one.

**`side fixes`: what a long unattended run fixes besides its goal.** An Autonomous run is a long job Claude does without stopping to ask, such as "keep going until the tests pass" or work left running overnight. On the way it finds other problems.

- `goal`: fix only what blocks or slows the goal, and list the rest for the user as follow-ups. The change stays small and easy to review.
- `all`: also fix each problem it finds that supports the goal, each in its own pull request. More gets done, with more pull requests to review.

## 3. Ask about models

Explain the three values a switch takes, then ask with `AskUserQuestion` whether to keep every switch automatic or pin some. Recommend automatic, or keeping the user's pins when the switchboard has some.

- `auto`: the AI that starts each helper picks its model and effort, judging the job. Its starting point is the ladder in `../empstack/references/subagents.md`: a one-fact check on `sonnet high`, routine work on `opus medium`, plans, reviews and the hardest work on `opus xhigh`, and the rest on `opus high`.
- `inherit`: the helper runs on its agent type's own default, which for most helpers is the model of the chat that started it.
- `<model> <effort>`, a pin: that switch always runs on this model, for example `sonnet` to save usage or `opus xhigh` for care. A hook replaces the call's model, and its effort when the pin names one. The effort may be left off.

To pin, show every switch as one table, with what its helpers do (the comments in the shape below) and its current value, and ask which to change. Two switches are panels: `arena runners` and `interrogate reviewers`, where several helpers take the same question separately, each from its own angle, and none sees another's answer. A panel pin is a comma-separated list with one entry per helper. A value the Agent tool would reject reads as `auto`.

## 4. Write the switchboard

Write the file in this shape, with every switch the user did not pin at `auto`. Keep any comment lines the user added to an existing switchboard below the header. Keep `pane` as an existing switchboard sets it, else `on`; setup does not ask about it.

```
# empstack switchboard. Hooks read it at every subagent spawn. No session loads it.
# auto: the AI picks per call. inherit: the agent type's default model. Pin with "<model> <effort>".
# A panel switch takes a list, one entry per seat.

mode: balanced                # solo | focused | balanced | swarm
approval: off                 # on: the first subagent waits for the person's yes
nested subagents: autopilot   # off | autopilot | on
side fixes: goal              # all: an autonomous run also fixes what it finds off the goal
pane: on                      # off: the empstack pane opens only by /empstack-panel

default: auto                 # a spawn whose brief names no switch below
bug-fix: auto                 # writes a bug fix
feature: auto                 # writes feature code
refactoring: auto             # carries out a refactor
perf-issue: auto              # writes a performance fix
hillclimb: auto               # one try at raising a measured score
autopilot owner: auto         # takes one pull request from build to merge in Autopilot
watcher: auto                 # waits for an event that takes judgment to spot
artifact parser: auto         # boils a large trace, profile or log down to the cause
transcript reader: auto       # reads an old chat's transcript
swarm workers: auto           # one slice of a parallel fan-out
verifier: auto                # checks a change it did not write
visual-parity workers: auto   # rebuilds one UI component to match a reference
arena runners: auto           # panel: competing attempts at one task
arena cross-judge: auto       # judges the arena's attempts
interrogate reviewers: auto   # panel: reviewers who challenge a design
comment-sicko: auto           # deletes needless code comments
explorer: auto                # read-only search that explains code
research: auto                # reads outside sources into a cited file
history reader: auto          # searches the user's past chats
record investigator: auto     # searches tickets, PRs and docs on a topic
feature reader: auto          # explains one feature from its source
trail reviewer: auto          # reviews a long run's record before hand-back
figure-it-out workers: auto   # one workstream of a large cross-cutting task
```

If an old models file exists, ask whether to delete it, and delete it only on yes. While it stays, every session still loads its lines.

## 5. Offer verification skills

Explain each one plainly, then offer it. Each offer is made once, and a no ends it. Both are made for the project open now, and the user can ask for either later.

- **create-verification-skill**, when the project has no way to drive the real app for proof (no `verify-*` skill or driver script). It writes a skill for this project that teaches Claude to start and use the real app, opening the page and clicking through or running the command line tool, so Claude proves a change works on the real thing instead of only running tests. Recommend it for a project with a UI or a CLI.
- **create-formal-verification-skill**, when the project has no formal verification skill. Formal verification checks a model of the design against rules that must never break, such as "two users never get the same seat" or "every job finishes", and tries every order of events, not only the orders a test happens to run. It pays off for logic with many states or parts that run at once, such as a sync protocol, a job queue or a payment flow. Recommend it only when the project has such logic, since most projects do not need it.

On yes, read `../<name>/SKILL.md` and follow it.

When **create-formal-verification-skill** picks a TLA+ model, run `mise --version` before you write it. Its results are read with **statechart**, whose first run installs Java and TLC, the program that checks TLA+ models, through `mise`, a tool installer. If the command fails, ask with `AskUserQuestion` whether to install `mise`, and on yes run the line for this OS:

- Windows: `winget install -e --id jdx.mise`
- macOS: `brew install mise`
- Linux: `curl https://mise.run | sh`

A new install is on the PATH only in new sessions, so say so. On no, tell the user that **statechart** also runs with `TLA2TOOLS` set to the path of `tla2tools.jar` and `JAVA` set to a Java 11 or later binary.

## 6. Reply language

Optional. Explain that empstack can catch a reply that comes out mostly in English instead of the user's language and send it back once to be rewritten. Ask whether to turn that on. On a language, read `../language/SKILL.md` and follow it with that language.

## 7. Finish

Show what was set as one short table: the four settings, and "all automatic" or the pins, each with what it means in a few words. Say where the file is, that its comments explain each line, and that `/empstack:setup` changes it again at any time. Anything installed in step 0 applies to chats opened from now on. Questions about empstack go to `/empstack:help`.
