# empstack for Claude Code

English | [한국어](README.ko.md)

One plugin, installed once, that makes Claude Code work through a full engineering workflow. You change no settings.

Every number in this README comes with how it was measured.

![The empstack pane: the stage, the playbook and the task list as a task moves through them](assets/sidebar.gif)

*The empstack pane, rendered from its code with a made-up task. The text on the right is narration.*

| Prompt tokens of the first request in an empty folder | From a terminal | From the desktop app's shell |
| --- | ---: | ---: |
| Claude Code alone | 27,662 | 41,692 |
| Claude Code with empstack and `empstack:slim` | 15,150 (45% less) | 16,409 (61% less) |

This is what a request carries before your work starts, not the total cost of a task. Playbooks and subagents add tokens as they run.

<details>
<summary>How it was measured, and how to repeat it</summary>

Claude Code CLI 2.1.346, Haiku 5.5 at low effort, 2026-12-14, no user settings or MCP servers. Three runs of each gave the same count. Both columns are the CLI. A shell the desktop app opens sets `CLAUDE_CODE_ENTRYPOINT=claude-desktop`, and Claude Code then loads more tools, such as `Artifact`. A session in the app itself was not measured.

Clone this repository, then run both lines from an empty folder and add up `input_tokens`, `cache_creation_input_tokens` and `cache_read_input_tokens` under `usage`.

```sh
echo "Reply with the single word OK." | claude -p --model haiku --effort low --max-turns 1 --output-format json --setting-sources project,local --strict-mcp-config --no-session-persistence
echo "Reply with the single word OK." | claude -p --model haiku --effort low --max-turns 1 --output-format json --setting-sources project,local --strict-mcp-config --no-session-persistence --plugin-dir /path/to/empstack/plugin --settings '{"agent":"empstack:slim"}'
```

</details>

- [pstack](https://github.com/cursor/plugins) by Lauren Tan does the work: the playbooks, principles, verification, review panels, PR handling.
- [Matt Pocock's skills](https://github.com/mattpocock/skills) do the planning: the interview, wayfinding (a map of decision tickets for work too big for one session), the spec, the tickets, the glossary and ADRs, cited research.
- [TokenEconomizer](https://github.com/microsoft/TokenEconomizer) by Microsoft cuts what each session costs: it learns which tools a repository never uses and stops loading them, and it redirects a turn stuck in a loop.
- empstack's own hooks keep the work honest and short: a loop guard, finish checks, compaction handoffs, model routing, and a git-ignored `.empstack/` folder for throwaway files.

> **Early version.** CI runs the tests on Ubuntu, Windows and macOS. Real use so far is on one Windows PC, and not every skill has been checked there. Please report anything odd as an issue.

## What saves tokens

- **slim agent.** A shorter system prompt and fewer tools. The first request is 45% smaller in a terminal and 61% smaller in the app's shell (table above).
- **Tool pruning.** Tools this repository has not used lately are left out. Calling one brings it back.
- **Deferred tools.** Rarely used tools ship as names only.
- **Skill fold.** Unused skills lose their descriptions. Listing 8,440 → 958 characters, first request 19,377 → 16,747 tokens (Haiku session with only the built-in and empstack skills).
- **Repository facts.** Failures repeated across sessions are flagged up front in under 150 tokens.
- **System prompt overlay** (on by default). Patches shorten the system prompt and tool descriptions: 9,033 → 7,590 tokens in a terminal (details below).
- **Tool output fold.** A long output enters the conversation once; after that the agent greps the saved copy. On three long-output tasks, 7 Sonnet 5.5 runs each against runs without it, cost per task fell 76%, 37% and 76%; scores were 113–114 of 114 and 105–106 of 106.
- **Repeat reads.** Rereading an unchanged file returns one line instead of the content.
- **Serial reads.** Reads sent one at a time get a nudge to batch them.
- **Adaptive autocompact.** Every prompt carries a meter such as `ctx 66k/317k` (in use / compaction point), and the model picks when to compact.
- **Loop guard.** A call that failed three times with the same input is refused outright. On long turns a judge model catches loops.
- **Model routing.** Each subagent gets its model and effort.
- **`claude -p` in the shell.** Blocked unless it names a model and effort.

Details: [What runs on its own](#what-runs-on-its-own).

## What you get

Once it is installed, Claude Code works this way.

- **A playbook for each stage.** When the model opens the entry skill, it names one of five stages (Wayfind, Decide, Decompose, Build, Ship) and opens the one of 23 playbooks that fits. Each playbook ends by naming the next. A bug fix starts from a reproduction, and a UI or CLI change is proved by driving the real app.
- **Prompts stay small.** A short system prompt of empstack's own, which `/empstack:setup` offers, replaces Claude Code's default one, and tools few tasks call are listed by name only. Together they cut a request's starting prompt by 45% in the CLI and by 61% in a shell the desktop app opens (table above). [Small by design](#small-by-design) says what it keeps. The skill listing shows 5 of 55 skills, and the other 50 cost nothing until a step opens one.
- **Each repository learns from its own sessions.** TokenEconomizer stops loading the tools a repository leaves unused over several sessions, and gives one back in the same session when the model searches for it. A failure that repeats across sessions becomes a fact told at session start, up to 4 facts and 150 tokens.
- **Each subagent runs on the model its job needs.** At `auto`, the agent that starts a subagent picks the model and effort for that job. A switch you pin in `~/.claude/empstack/switches.md` overrides the pick.
- **Adaptive autocompact.** With `adaptive autocompact: on` (the default; `off` turns it off), Claude compacts as soon as a request does not build on the chat and starts that request right after, in the same session. `/empstack-adaptive-autocompact 400k` sets where this session alone auto-compacts, `400k once` holds only until the next compaction, and `default` puts it back. Asking in words does the same.
- **The switchboard holds each model's autocompact size.** `haiku autocompact: 200k` (also `sonnet`, `opus` and `fable`; `auto` or `default` is the model's own context window) sets where that model's sessions and subagents auto-compact. It stays in step with `modelSettings.<model id>.autoCompactWindow` in `settings.json` both ways, and on the first sync the values in `settings.json` win. A changed size applies from the next session.
- **It is tested where people run it.** `dev/tools/check.mjs` holds every always-loaded text to a size budget, and every pull request and every push to `main` runs the tests on Ubuntu, Windows and macOS. The one test that loads the hooks module needs the `claude` binary, which CI lacks, so CI type-checks `plugin/hooks` and a maintainer runs that test by hand (`EMPSTACK_REQUIRE_MODULE_TEST=1` fails the gate where it cannot run).

The details are under [What runs on its own](#what-runs-on-its-own).

## Install

Requires Claude Code 2.1.334 or newer, Node.js 22.18 or newer, and Python 3.10 or newer (for TokenEconomizer; without Python everything else still works). If `/empstack-sidebar` is not among a session's commands, Claude Code is not running empstack's hooks module (hooks turned off with `disableAllHooks` or by a managed policy, or an older Claude Code), and none of the hooks below run.

```
/plugin marketplace add jueyi6/empstack
/plugin install empstack@empstack
```

Then run `/empstack:setup` once. It checks Python and, when Python is missing, older than 3.10 or past end of life, offers to install the current stable release (`winget`, `brew` or your distribution's package), checks that Node.js is 22.18 or newer, writes the switchboard, `~/.claude/empstack/switches.md`, where you can pin the model and effort wherever empstack starts a subagent, and offers empstack's short main agent. Skip it and every default applies, with Claude Code's own system prompt.

When you set `CLAUDE_CONFIG_DIR`, read each `~/.claude/` path in this README as that folder. empstack then keeps its files in `$CLAUDE_CONFIG_DIR/empstack/`.

Uninstall these first if you have them: `mpstack`, `pstack`, Matt Pocock's skills, or the TokenEconomizer plugin. empstack carries its own copy of each, and two copies conflict.

It works in Claude Code only, not in Cursor or with other vendors' models.

## Use

Ask for engineering work as usual. How to work is the model's choice, and a session-start note tells it the `empstack:empstack` skill is the better one for: a bug that reading the code cannot confirm, a refactor, slow code, a fix that failed twice, a design choice or a plan, work that spans sessions, opening a PR or shipping, or a long unattended run. The skill then points it to the playbook for the stage the task is at.

![How a request moves: no procedure unless one is needed, then Wayfind, Decide and Decompose when they apply, then Build and Ship](assets/workflow.svg)

- **Wayfind.** The work is more than one session can hold and you do not know where to start. The Wayfinder playbook writes a map of decision tickets and resolves one per session, by interview, prototype or research, until nothing is left to decide.
- **Decide.** What to build is still open. `grill` asks one round of questions at a time, each with a recommended answer, and looks up facts itself. A choice an experiment can settle gets a prototype, and a question about how the code works gets an investigation.
- **Decompose.** What to build is settled and is to be split into tickets. The Decomposition playbook splits it into tickets with blocking edges and how each is verified, on your tracker or as local files.
- **Build.** A change to make. It matches a playbook (bug fix, refactoring, perf issue, and 4 more) and follows it through verification.
- **Ship.** A change to land. It opens the PR, watches it to green, lands a verified stack, or runs the whole queue on autopilot.

Each playbook ends by naming the one that comes next. Autonomous run and Worktree cleanup work at any stage.

`/empstack:<name>` runs any skill by hand. `/empstack:help` answers questions about empstack. `/empstack:language <language>` turns on the reply-language check below. [Playbooks](#playbooks) and [Skills](#skills) list them all.

## Playbooks

The entry skill opens one of these for each task. They live in [`plugin/skills/empstack/playbooks/`](plugin/skills/empstack/playbooks/), and each ends by naming the next.

| Stage | Playbook | What it does |
| --- | --- | --- |
| Wayfind | [Wayfinder](plugin/skills/empstack/playbooks/wayfinder.md) | For work too big for one session. Writes a map of decision tickets on your tracker, then resolves one ticket per session. It does not build. |
| Decide | [Prototype](plugin/skills/empstack/playbooks/prototype.md) | Builds throwaway variants fast to settle a design choice that a run can decide. |
| Decide | [Investigation](plugin/skills/empstack/playbooks/investigation.md) | Read-only. Answers a question about the code, a live symptom, or a capture you already have (profile, heap snapshot, trace) with a cited explanation or a recommendation, and changes nothing. |
| Decompose | [Decomposition](plugin/skills/empstack/playbooks/decomposition.md) | Splits settled work into tickets, one PR each, with blocking edges and how each is verified. You approve the breakdown. It implements nothing. |
| Build | [Bug fix](plugin/skills/empstack/playbooks/bug-fix.md) | Starts from a reproduction. Every shipped line traces to runtime evidence. |
| Build | [Refactoring](plugin/skills/empstack/playbooks/refactoring.md) | Changes structure while behavior stays pinned. A bug or missing feature it finds is split out. |
| Build | [Perf issue](plugin/skills/empstack/playbooks/perf-issue.md) | Takes a baseline trace first, then ties each fix to a measurement. |
| Build | [Hillclimb](plugin/skills/empstack/playbooks/hillclimb.md) | Improves one metric toward a target in a loop: one change, one measurement, keep or revert. |
| Build | [Visual parity](plugin/skills/empstack/playbooks/visual-parity.md) | Keeps a UI pixel-exact against a screenshot baseline, proved by image diff. |
| Build | [Authoring a skill or agent](plugin/skills/empstack/playbooks/authoring-a-skill-or-agent.md) | Writes or edits a SKILL.md or an agent definition, including a model switch and an autocompact size for your own agent type. |
| Build | [Eval](plugin/skills/empstack/playbooks/eval.md) | Designs a blinded experiment that compares candidates, runs it, and sums up the result. |
| Ship | [Opening a PR](plugin/skills/empstack/playbooks/opening-a-pr.md) | A worktree off trunk, small commits, `/simplify` over the diff, then the PR. Runs only when you asked for a PR or the run is unattended. |
| Ship | [Babysit](plugin/skills/empstack/playbooks/babysit.md) | Watches open PRs in one of three modes: `drive` to merge-ready, `threads-only`, or a one-pass `check`. |
| Ship | [Shipping](plugin/skills/empstack/playbooks/shipping.md) | Has each PR verified by an agent that did not write it, then lands the verified run from the root of the stack. |
| Ship | [Autopilot-full](plugin/skills/empstack/playbooks/autopilot-full.md) | Carries a queue of PRs from build to merge-ready, one owner per PR, with a review swarm proving the code. It merges only when you ask to land them, and otherwise hands them to you unmerged. |
| Any | [Autonomous run](plugin/skills/empstack/playbooks/autonomous-run.md) | States a checkable exit condition, then drives to it without stopping. |
| Any | [Worktree cleanup](plugin/skills/empstack/playbooks/worktree-cleanup.md) | Audits git worktrees by size, age, merge state and the chats that use them, and deletes only what is proved unused. |

Large work that no playbook fits goes to the `figure-it-out` skill.

## Skills

Every skill runs as `/empstack:<name>`. The **Starts** column says who starts it.

- **Claude**: in the model's skill listing. Claude starts it when a request fits, and you can type it.
- **You**: starts only when you type it. These change your setup, show state you asked for, or rework something of yours.
- **Step**: kept out of the listing so it costs nothing. A playbook step opens it when the step needs it, and you can type it any time.

### Entry and help

| Skill | What it does | Starts |
| --- | --- | --- |
| [`empstack`](plugin/skills/empstack/SKILL.md) | The workflow. Points a task to the playbook for its stage. The session-start note lists when it pays; opening it is the model's call, so type `/empstack:empstack <task>` to be sure. | Claude |
| [`help`](plugin/skills/help/SKILL.md) | Answers questions about empstack, and which skill fits a job. | Claude |
| [`adaptive-autocompact`](plugin/skills/adaptive-autocompact/SKILL.md) | Sets where this session alone auto-compacts when you ask in words ("compact this session at 350k"), or puts it back. Limited to now ("raise it to 500k for this task"), it holds until the next compaction. It has no `/empstack:` command; type `/empstack-adaptive-autocompact 400k`, `400k once` or `default` instead. | Claude |

### Catching up and understanding

| Skill | What it does | Starts |
| --- | --- | --- |
| [`recall`](plugin/skills/recall/SKILL.md) | Rebuilds your context on a topic from your recent sessions. | You |
| [`diagram`](plugin/skills/diagram/SKILL.md) | Draws a flow, structure or plan as a color picture from Mermaid text, in the desktop app or a terminal. | Claude |
| [`how`](plugin/skills/how/SKILL.md) | Explains how a subsystem works now, and where new code should go. | Step |
| [`why`](plugin/skills/why/SKILL.md) | Explains why code is built the way it is, or where a number came from, cited from its history. | Step |
| [`teach`](plugin/skills/teach/SKILL.md) | Runs `how`, `why` or both on a change or subsystem and explains the result plainly. | Step |
| [`sharpen`](plugin/skills/sharpen/SKILL.md) | Rewrites a prompt to make the task deeper, not bigger: what a top professional would add, their material and methods, an outside check. It returns the prompt and does not do the task. | You |
| [`reframe`](plugin/skills/reframe/SKILL.md) | Teaches the expert terms for what you are building, including terms from nearby fields, checks every cited source, and restates your idea in them. `grill` offers it first when you describe what to build in everyday words, in a field with its own terms. | Step |

### Planning and design

| Skill | What it does | Starts |
| --- | --- | --- |
| [`grill`](plugin/skills/grill/SKILL.md) | Interviews you until every open decision is settled, up to five numbered questions a round, each with a recommended answer. The entry skill runs it when what to build is your call, and the Wayfinder playbook names the goal with it. | Step |
| [`architect`](plugin/skills/architect/SKILL.md) | Before code that crosses a function boundary, sketches two shapes for the types, signatures and module boundaries, and picks the one callers need to know least about. A design that spans several systems or is hard to reverse goes to `arena`. | Step |
| [`domain-modeling`](plugin/skills/domain-modeling/SKILL.md) | Keeps the project's terms in `GLOSSARY.md` and records decisions as ADRs while you design. | Step |
| [`setup-tracker`](plugin/skills/setup-tracker/SKILL.md) | Records where this repo's issues and domain docs live. The Wayfinder and Decomposition playbooks need it, once per repo. | Step |
| [`research`](plugin/skills/research/SKILL.md) | Researches a question in primary sources and saves a cited report file. A background agent does the reading. | Step |
| [`figure-it-out`](plugin/skills/figure-it-out/SKILL.md) | For large or cross-cutting work no playbook fits: designs a custom playbook first, then runs it with a decision log you can audit afterward. | Step |
| [`arena`](plugin/skills/arena/SKILL.md) | Runs two or more candidates on the same task, has a separate judge score them, and grafts the best parts of each into one result, with up to two more rounds while the scores improve. | Step |

### Review and quality

| Skill | What it does | Starts |
| --- | --- | --- |
| [`interrogate`](plugin/skills/interrogate/SKILL.md) | Adversarial review: several reviewers try to break a change or design, and only findings a run proves are kept. It reports and does not fix. | Step |
| [`blast-radius`](plugin/skills/blast-radius/SKILL.md) | Proves a change safe, by running code, for readers no test covers: stored data, another process or language, a library's behavior, timing. | Step |
| [`no-comments`](plugin/skills/no-comments/SKILL.md) | Before review, cuts needless comments from a diff with the `comment-sicko` agent, which did not write them, fixes the workaround code it flags, and turns "do not remove" comments into checks. | Step |
| [`typescript-best-practices`](plugin/skills/typescript-best-practices/SKILL.md) | TypeScript rules for any `.ts` or `.tsx` work. | Step |
| [`benchmark-checklist`](plugin/skills/benchmark-checklist/SKILL.md) | A checklist that vets a benchmark or speedup number before anyone reports or acts on it. | Step |
| [`show-me-your-work`](plugin/skills/show-me-your-work/SKILL.md) | Keeps a one-row-per-decision log during long or unattended work, so a reviewer can audit it afterward. | Step |

### Verification

| Skill | What it does | Starts |
| --- | --- | --- |
| [`create-verification-skill`](plugin/skills/create-verification-skill/SKILL.md) | Writes a project skill (`verify-*`) that drives your app like a user, to prove UI, CLI or service behavior. | Step |
| [`maintain-verification-skill`](plugin/skills/maintain-verification-skill/SKILL.md) | Checks that verification skill and its feature map against the live app, and fixes what drifted. | Step |
| [`create-formal-verification-skill`](plugin/skills/create-formal-verification-skill/SKILL.md) | Writes a project skill that formally verifies risky code tests rarely reach, such as races, state machines and invariants. | Step |
| [`maintain-formal-verification-skill`](plugin/skills/maintain-formal-verification-skill/SKILL.md) | Updates the formal verification after the code changes, reruns it, and says whether a failure is model drift or a real bug. | Step |
| [`statechart`](plugin/skills/statechart/SKILL.md) | Checks a TLA+ model or a Lean 4 proof and draws it as Mermaid charts, with the shortest path to each bad state or unproven gap. | Step |

### Writing

| Skill | What it does | Starts |
| --- | --- | --- |
| [`technical-writing`](plugin/skills/technical-writing/SKILL.md) | Rules for writing or reviewing docs, READMEs, RFCs, PR descriptions and commit messages. Also how to sort the prose agents read: cut what restates code, turn what a check can enforce into one, keep judgment. | Step |
| [`unslop`](plugin/skills/unslop/SKILL.md) | Cuts AI tells from any prose. | Step |

### Lessons and agent rules

| Skill | What it does | Starts |
| --- | --- | --- |
| [`correct`](plugin/skills/correct/SKILL.md) | Finds the mistakes agents keep repeating in this repo and makes them impossible with types, lints or tests, each proved on a past mistake. | Step |
| [`no-prose`](plugin/skills/no-prose/SKILL.md) | Audits a whole repo's docs, rules and skills agents read with **technical-writing**'s rules for them. When you ask, a blinded ablation then tests whether the remaining prose helps, starting with 2 runs each of two arms and stating the runs and cost first. | You |
| [`reflect`](plugin/skills/reflect/SKILL.md) | Turns what this chat taught into edits to existing skills, and waits for your approval before editing. The entry skill offers it when a skill lacked a step or had one that misled. | Step |
| [`automate-me`](plugin/skills/automate-me/SKILL.md) | Learns your working habits from recent chats and a few questions. The few you pick for every session go to a short rules file under `~/.claude/rules/`, which loads in every session; the rest go to a personal skill (`my-mode`, or `<handle>-mode` in a project) that runs when you type it. | Step |

### Setup and maintenance

| Skill | What it does | Starts |
| --- | --- | --- |
| [`setup`](plugin/skills/setup/SKILL.md) | Checks Node and Python, writes the switchboard where you pin each subagent's model and effort, choose how much gets delegated, and set autocompact sizes, and offers the short main agent. | You |
| [`language`](plugin/skills/language/SKILL.md) | `/empstack:language <language>` sends replies that come back in English to be rewritten in your language, or `off` stops it. | You |
| [`prompt-overlay`](plugin/skills/prompt-overlay/SKILL.md) | `/empstack:prompt-overlay <what to change>` writes your own find-and-replace rule over the system prompt or a tool description into `~/.claude/empstack/prompt-overlay.md`; it applies from the next session while `system prompt overlay` is on. | You |

### TokenEconomizer

| Skill | What it does | Starts |
| --- | --- | --- |
| [`te-status`](plugin/skills/te-status/SKILL.md) | Shows what TokenEconomizer learned and did in this repo. | You |
| [`te-config`](plugin/skills/te-config/SKILL.md) | Shows or changes its settings: `show`, `set KEY=VALUE`, `unset KEY`, with `--global` for every repo. | You |
| [`te-toolprune`](plugin/skills/te-toolprune/SKILL.md) | Shows the tools left out of this repo, gives one back, or applies pruning: `show`, `apply`, `restore`, `refresh-catalog`, `measure`. | You |
| [`te-microskills`](plugin/skills/te-microskills/SKILL.md) | Shows the repo facts added at session start; `forget ID` retires a wrong one. | You |
| [`te-repos`](plugin/skills/te-repos/SKILL.md) | Lists or merges the repos it keeps state for: `list`, `migrate`, `merge KEY [INTO]`. | You |

### Principles

13 short rules. [`build.md`](plugin/skills/empstack/references/build.md) next to the entry skill says when each applies, and the agent names in its reply each principle that shaped a decision. Each is `/empstack:principle-<name>`, and all start by **Step**.

| Principle | When it applies, and the rule |
| --- | --- |
| [`attack-the-premise`](plugin/skills/principle-attack-the-premise/SKILL.md) | Two fixes on one premise failed the same check: write the premise down and test it. |
| [`minimize-reader-load`](plugin/skills/principle-minimize-reader-load/SKILL.md) | Code that is hard to trace: cut layers, hidden state and one-caller wrappers. |
| [`converge-on-the-target`](plugin/skills/principle-converge-on-the-target/SKILL.md) | A change that fits only through a special case, a rewrite, or a new internal API: build the target design, move every caller, delete the old path in one wave. |
| [`build-the-lever`](plugin/skills/principle-build-the-lever/SKILL.md) | Many similar edits, or a result someone must recheck: build the tool that does or proves it, so a reviewer can rerun it. |
| [`model-the-domain`](plugin/skills/principle-model-the-domain/SKILL.md) | New data or types, stateful or branching logic: name the data shape first, encode the rules in a structure. |
| [`boundary-discipline`](plugin/skills/principle-boundary-discipline/SKILL.md) | Validation and error handling: guard at system boundaries, trust internal types. |
| [`make-operations-idempotent`](plugin/skills/principle-make-operations-idempotent/SKILL.md) | Steps that rerun after crashes or retries: every run reaches the same end state. |
| [`separate-before-serializing-shared-state`](plugin/skills/principle-separate-before-serializing-shared-state/SKILL.md) | Parallel actors might write the same thing: remove the sharing before adding locks. |
| [`prove-it-works`](plugin/skills/principle-prove-it-works/SKILL.md) | Before saying done: check the real deliverable, not a proxy or "it compiles". |
| [`fix-root-causes`](plugin/skills/principle-fix-root-causes/SKILL.md) | Debugging: fix where the system first went wrong. |
| [`sequence-verifiable-units`](plugin/skills/principle-sequence-verifiable-units/SKILL.md) | Multi-step work or stacked PRs: small units, each verified before the next. |
| [`test-behavior-not-implementation`](plugin/skills/principle-test-behavior-not-implementation/SKILL.md) | Writing or keeping a test: assert what users of the code can observe. |
| [`explain-the-number`](plugin/skills/principle-explain-the-number/SKILL.md) | A measured number: find what limits it, and rule out that it measured something else. |

Earlier principles that are now part of another one or live elsewhere. Their `/empstack:principle-<name>` commands are gone.

| Old principle | Now |
| --- | --- |
| `exhaust-the-design-space` | The Prototype playbook: a choice with no precedent, or one that turns on feel, gets competing variants side by side. |
| `guard-the-context-window` | `skills/empstack/references/subagents.md`: what reading here and a subagent each cost. |
| `never-block-on-the-human` | The entry skill's Contract. |
| `encode-lessons-in-structure` | A Default in the entry skill's `references/build.md`, and **correct** for a mistake agents keep repeating. |
| `subtract-before-you-add` | The Refactoring playbook. |
| `foundational-thinking` | `model-the-domain`, and setup order in `sequence-verifiable-units` |
| `type-system-discipline` | `model-the-domain` |
| `redesign-from-first-principles` | `converge-on-the-target` |
| `outcome-oriented-execution` | `converge-on-the-target` |
| `migrate-callers-then-delete-legacy-apis` | `converge-on-the-target` |
| `experience-first` | Cutting a feature or shipping less: the model does it unasked. Settling a choice that turns on feel: the Prototype playbook. |
| `laziness-protocol` | Finding every caller and reader a change reaches before the edit: the Defaults of `references/build.md`. Removing dead weight first: the Refactoring playbook. The smallest change: the model makes it unasked. |

### Earlier skills

Skills and playbooks that are gone, and what does their job now. The skills' `/empstack:<name>` commands are gone.

| Old skill | Now |
| --- | --- |
| `bro` | Ask in words for the last reply again in plain words. |
| `in-your-own-words` | Ask in words for your goal restated before work starts. |
| `ketchup` | Claude Code's `/recap`, a one-line recap of the session that it also shows when you come back after being away. After an unattended run, the final report lists what waits on you. |
| `ketchup-video` | `/recap`, as for `ketchup`. There is no video catch-up. |
| Pause safely (playbook) | Ask in words for a `wip:` commit and a note before you stop. Claude Code keeps the transcript, and `--resume` or the session list continues the same conversation. Keeping an unattended run going: Unattended runs in the entry skill's Contract. Stopping an autopilot run: step 7 of Autopilot-full. |
| Session pickup (playbook) | Name the note to continue from ("read HANDOFF.md and continue"). With no note, `/empstack:recall` resumes a prior chat. |
| `swarm` | Ask in words for parallel workers. Their rules are under Parallel workers in [`subagents.md`](plugin/skills/empstack/references/subagents.md), and a pin on `swarm workers` still applies to them. |
| `tdd` | Step 4 of the [Bug fix](plugin/skills/empstack/playbooks/bug-fix.md) playbook: the failing test lands before the fix, fails for the bug's reason before it, and an existing test changes only when the intended behavior did. |

## What runs on its own

- **Loop guard**, in two stages. Stage 1: a call that failed 3 times with the same input, with no successful tool call in between, is refused on the next try, at once and with no model call. Stage 2: after about 18 tool calls, TokenEconomizer's judge looks for a larger loop (the same edits and failures over and over) and redirects the turn once. It never stops a turn.
- **Root scans.** A shell command that walks a whole filesystem root (`find /`, `grep -r … /`, `rg … C:/`), in Bash or in a `bash -c` a PowerShell call starts, is refused, because on Windows it never finishes. A folder under the root, such as your home folder, passes.
- **Tool pruning.** A tool a repository leaves unused over several sessions is no longer loaded there. When the model later searches for it or calls it, a hook gives it back in the same session and says pruning, not the user, had refused it. A tool given back this way, or one used before, is left out again once it goes as long unused; one a session called that pruning has not counted yet, empstack's own MCP tools and the desktop app's turn tools never are. A built-in tool Claude Code keeps listed under a rule is never pruned, since the rule would save nothing. Each session starts with one line naming what was left out, an MCP server for its tools: about 460 tokens where the names took about 6,300. A session already running when a list is written hears at its next prompt which tools left and how to get them back, since Claude Code applies the list at once and refuses a call of a removed tool before any hook runs. In auto mode, where Claude Code lists your deny rules to Claude, the rules pruning wrote are left out of that list.
- **Skill fold.** On by default; `skill fold: off` turns it off. Once a repository has 20 recorded sessions (`skill fold sessions: N` sets the count, 1 to 200, also from the number field beside the switch), a skill with a description that the model called in none of the last 20 (through the Skill tool, in the main conversation or a subagent) is listed by its name alone, as Claude Code lists a skill set to `name-only` in `skillOverrides`. The Skill tool still runs it by that name, and once called it keeps its description from the next session on. empstack's own skills, and a name the session's slash commands do not list, keep theirs, and a listing in a shape empstack does not know passes through unchanged. A headless run (`claude -p`) records nothing. Measured on Claude Code 2.1.346 with only the built-in skills and empstack's, on Haiku: the listing went from 8,440 to 958 characters and the first request from 19,377 to 16,747 tokens, and a folded skill called by name loaded as before (one checkout with 20 sessions recorded and no calls, `skill fold: off` against `on`).
- **Repeat reads.** A Read of a file the same agent already read, with the same offset and limit and the same text back, is answered with a one-line note pointing to the earlier result while that result is still in the agent's context. The lead and each subagent count apart, and a compaction or a rewind starts the count over.
- **Deferred tools.** Tools few tasks call, such as `Artifact`, `PowerShell` and `Workflow` and the desktop app's browser, artifacts and docs tools, are listed by name only, and ToolSearch loads one when the model needs it.
- **Color diagrams.** Asked for a picture, the model writes Mermaid text and the `diagram` skill draws it as a color SVG that follows the light or dark theme. The desktop app shows it in the file pane, and a terminal opens it in the browser. The renderer, Pele, installs on first use into `~/.claude/empstack/diagram` (2.3 MB from npm). The desktop app's file-sending tool is told that a `.mmd` file shows as plain text.
- **Repository facts.** A failure that repeats across sessions (say `pytest` is missing but `python -m pytest` works) becomes a fact told at session start, at most 4 facts and 150 tokens, with no model calls. On a repository's first session, its earlier Claude Code sessions are read once, so learning does not start from zero.
- **Finish checks.** A turn that ends with open items in a plan its request wrote or advanced, unless it ends on a question or started or messaged a nested session, or a subagent that ends with an empty report or no `Status:` line, is sent back to finish. So is one whose edits changed a definition (a signature, a rename, a removal) while files that use the name went unopened that turn. It gets the list once and checks each file or says why it is unaffected. A request whose edits, its subagents' included, add 20 or more lines of code inside the project and outside `.empstack/` is sent back once to have a subagent that did not write them hunt for bugs in the change, and to fix each real one, minor ones included, test first. The brief it hands over asks for the inputs authors miss: other spellings of the same input, a call repeated, each failure of a read, write or spawn, other readers of the same data, configuration, fresh or resumed state. Replayed on 15 empstack commits that brought in 20 bugs found later, a fresh reviewer with this brief found 13.5 of them and one asked only for bugs found 9, at about $0.35 and a minute each on Sonnet (measured). A lead that already started a reviewer with that brief is not sent back. Not in `solo` mode; `bug review: off` turns it off. A request that adds 100 or more such lines without running the built-in `simplify` skill is sent back once to run it on the diff, with one `verifier` covering all its angles in place of one subagent per angle, or say in one line why not, in the same send-back after the bug review. The lead's checks wait while a subagent, or a shell or Monitor started in that request, still runs.
- **Prose check.** On by default; `prose check: off` turns it off. The first time the lead or a subagent adds a comment (by file type, lint and type directives aside) or edits agent-facing prose (`CLAUDE.md`, `AGENTS.md`, `.claude/rules/`, `.claude/commands/`, a skill's or agent's markdown), it gets one line: cut what restates the code, turn a rule a check can enforce into that check and see it fail first, keep judgment, with the path to **technical-writing**'s "Prose agents read". Once per context, and again after it compacts. An edit that matches neither reads no file.
- **Serial reads.** On by default; `serial reads: off` turns it off. When the lead's or a subagent's last 3 messages each made only read-only calls (Read, Grep, Glob, LS, or a shell command that only reads), one call at a time, it gets one line: each message re-reads the whole context, so send the reads it can already name together and chain only when the next read needs the last result. Parallel reads in one message count as one message; any call that changes something ends the run. Once per context, and again after it compacts. A call that is not read-only reads no file; a read-only one reads only the transcript's last 64 KB.
- **Tool output fold.** On by default; `tool output fold: off` turns it off. The output of a shell command or a search (Bash, PowerShell, Grep, Glob) of 2,000 characters or more, other than an error or a command that prints a file (such as `cat` or `sed -n`, unless its output reads as a log), reaches the model as a short note from its first send: its line and character counts, its first line, and the path of a copy saved in the session's folder beside Claude Code's own saved outputs. Its full text goes along once, in a system message the API clears at the next user message, so the model reads it whole for that turn and later requests carry only the note. The model trusts a system message more than a tool result, so what others wrote stays whole in its tool result: web pages, MCP and subagent results, and commands that fetch from the network (`curl`, `gh`, `ssh`, or any command with a web address in it). Others' text in a local file, such as a cloned repository searched with `rg`, still folds, inside a tag it cannot close. The note tells the model to grep the saved copy for an exact value it did not write down. Once a session, the lead's first Bash output of 6,000 characters or more that is mostly repeating lines (a build or test log) ends with a line suggesting to save such output to a file and print only the lines needed. Only on models that take system messages inside the conversation (Claude Opus 5.5, Sonnet 5.5, Haiku 5.5, Opus 5, Opus 4.8, Fable 5 and later). If the API answers a changed request with 400 and the unchanged one goes through, the request goes as it came, and so does every later one until Claude Code restarts. Measured on Sonnet 5.5 on three long-output tasks of our benchmark (7 runs, cost at 5-minute cache prices against the same tasks without it): cost per task fell 76%, 37% and 76%, and the runs scored 113 to 114 of 114 and 105 to 106 of 106 checked facts, one computed amount and one recalled name wrong in all.
- **System prompt overlay.** On by default; `system prompt overlay: off` turns it off from the next session. Each request to the model goes out with patches laid over it, the original untouched. empstack ships patches that shorten the prompt, drafted from the desktop app 2.1.345's main and subagent requests: each patch in it rewrites a run of lines in a system prompt block, tool description or parameter description, and applies wherever the request has every line of that run, so a line that a setting or a newer Claude Code changes goes as is while the other patches still apply. Each line was reviewed on its own, so a paragraph a setting adds or drops beside it does not stop its patch; only a line rewritten two ways in different places also needs the two non-blank lines on each side it was reviewed among. The table holds a sha256 of each original line and the replacement, not the original. The overlaid prompt depends only on the request's system prompt and tools, so it keeps every cache hit the original would get, and the setting is read once at session start, so a session's prompt stays the same throughout. If the API answers a trimmed request with 400 and the unchanged one goes through, requests go as they came until Claude Code restarts. While it is on, the sidebar row warns `stopped: request refused` after such a 400, or `barely applies here` when the session's largest request lost under 500 tokens. Where the table matches, a terminal session loses about 0.9k to 1.4k and the desktop app about 3.4k. Your own rules go in `~/.claude/empstack/prompt-overlay.md` (`/empstack:prompt-overlay` writes them): each finds text as the model sees it, after the table, and replaces, cuts or adds to it. What your rules change, safety rules included, is on you. In a terminal (`claude -p`, Haiku, Claude Code 2.1.346) the system prompt and tools, the part every request repeats, went from 9,033 to 7,590 tokens (cache reads of repeated runs, overlay off vs on); on captured desktop-app main requests, as JSON, they went from 55,511 to 41,437 characters (2.1.345) and from 55,614 to 41,240 (2.1.347). There the how-to of starting other sessions (context, worktrees, cloud and remote targets, links) moves into the `start_session` tool's description, which loads only with that tool; on 14 real moments before a session loaded it, the share of runs that loaded it was 17/56 with the section in place and 14/56 moved (Sonnet, 4 runs each), a difference within chance (Fisher p = 0.67). The rule for splitting an accepted plan's steps into sessions moves the same way into `ExitPlanMode`'s description; it is not replay-tested, since desktop sessions on the machine it was built on accepted one plan in 30 days. How to edit and republish a published artifact moves into `Artifact`'s description; the app adds that paragraph only while the `Artifact` tool is on.
- **File collisions.** On by default; `file collisions: off` turns it off. When the lead or a subagent edits a file (Edit, Write, MultiEdit, NotebookEdit) that another subagent, still running, has edited at the same path, the edit goes through and its result carries one line naming the file and that worker. A subagent is told to leave the file and say in its report what it changed; the lead, to wait for the worker or tell it that it takes the file back. Once per file and pair of agents. A worktree gives each worker its own paths, so it never fires there. An edit no other agent made reads nothing.
- **Compaction.** The summary is written as a handoff, and after it the model is told which skills and playbooks to reread and where the full transcript is.
- **Adaptive autocompact.** On by default; `adaptive autocompact: off` turns it off. The lead sees a meter, `ctx 120k/267k` (tokens in use / where the chat auto-compacts), beside every prompt, after a playbook it reads and after a step it finishes. Past 75% of the compaction point it adds when to raise the point: only for short remaining work that needs details living only in the chat. The size is the one Claude Code compacts at, from `autoCompactWindow` in settings (the model's own under `modelSettings` first). The lead gets a tool, `mcp__empstack__adaptive-autocompact`, listed only while adaptive autocompact is on, with `compact` (what the summary must keep), `next` (the request to start once compacted), `autocompact` (a size you asked for, `400k` or `default`; with `once`, only until the next compaction) and `raise` (the lead's own move). Its description tells the lead to compact before a request that does not build on the chat, at any size. When the turn ends, the session compacts the way `/compact` does, keeps its ID, and sends `next`. `autocompact` sets this session's point as `/empstack-adaptive-autocompact` does. `raise` changes this session alone, at most 25% above the size you set or the session started with, and the next compaction puts it back. The `next` request shows as nothing in the chat (dim in the full transcript, ctrl+o), so nothing appears as yours. Adaptive autocompact compacts at most once per request, so the lead cannot loop.
- **Delegation approval.** By default the lead states its delegation plan in one sentence and spawns. With `subagent approval: on` in the switchboard, the first subagent waits for your yes after the plan.
- **Model routing.** Every subagent brief names its switch on a `Switch:` line. A switch you pinned sets that subagent's model, and its effort when the pin names one, whatever the call asked for. At `auto`, the AI that starts the subagent picks the model and effort itself, and a call that names no `model` is refused when its agent type would run on the caller's model (`general-purpose`, `Explore`, `Plan`, or an agent file with no `model` or `model: inherit`); `fork` and a type with a model of its own pass. A call that names `model` but no `effort` is refused too, since the subagent would then run at the caller's effort on the caller's model and at the model's default on another; a model picked in the approval dialog is exempt. A size at the end of a value, as in `verifier: haiku 150k` or `feature: auto 150k`, sets where that switch's subagents auto-compact: empstack registers a copy of `worker` with that `autoCompactWindow` and runs the spawn on it. It only lowers the size your settings give a subagent, at least `100k`, and other agent types such as `general-purpose` keep the settings' size. The agents a Claude Code workflow (the `Workflow` tool) starts make no Agent call: a pin sets their model but not their effort, and `auto` refuses none of them.
- **Model calls in the shell.** A `claude -p` an agent runs in Bash or PowerShell must name `--model` and `--effort`, or it is refused, because it would run on your account's default model however small the job. Each session starts with the rule for picking one: begin at Haiku and low effort, and go up only when the answer takes judgment. A bigger model named outright runs, with that rule added to its result once per session. Pin the `claude -p` switch, as in `claude -p: haiku low`, and every such command must name that. `inherit` turns the check off. A `claude` command inside a script file is not seen.
- **Sessions the agent starts.** A desktop-app session started with `start_session` and no `model` is refused once, since it would run on your model however small its job; sending the same call again starts it on yours.
- **Spawn guard.** By default only autopilot's PR owners may start agents of their own. The `nested subagents` setting changes that.
- **Nested sessions.** In the desktop app, a hook opens the brief of a session the lead starts with one line: nobody may be watching, so it decides what can be undone and stops only before a step that cannot. It does not stop on a question nobody sees.
- **Autonomous scope.** An autonomous run fixes only what blocks its goal and lists the rest as follow-ups. With `autonomous scope: nearby` it also fixes what it finds in the code, tests and tools it works in, each in its own PR. Anything outside those stays a follow-up either way.
- **Reply-language check.** With a language set (Korean, Japanese, Chinese, Russian and others not written in Latin letters), a reply that comes out mostly English is sent back once to be written again in that language. Notes between tool calls are checked as the turn runs: an English one gets a reminder to write the rest of the turn in that language. With none set, writing in such a language and getting English back makes Claude offer to set it up. The check only corrects: which language to answer in is a line in your own memory (`CLAUDE.md`), which the command offers to add.
- **MCP idle proxy.** Off until you add its line. The Claude desktop app starts every local (stdio) MCP server in its config when it launches and keeps each running until it quits. With `mcp idle: 60m` in the switchboard (or `30m`, `2h`, any time), those servers go through `plugin/mcp-proxy/proxy.mjs` from each session start: it starts the real server on its first tool call and stops the server's whole process tree after that much idle time. `mcp idle keep: a, b` leaves the servers it names always on, and `mcp idle: off` puts every server back. empstack writes a config only when its text changes, after a one-time `<config>.empstack-backup`, and Claude tells you once to restart the desktop app. Without an `mcp idle` line, empstack never reads or writes a desktop config. An idle proxy holds about 13 MB. Claude Code's own MCP servers are not touched. See `plugin/mcp-proxy/README.md`.
- **CLI update.** On by default; `cli update: off` turns it off. The desktop app runs its own copy of Claude Code and turns the updater off for everything its sessions start, so the `claude` in your terminal, which `claude -p` runs, stays old unless you open a terminal session. Once a day, a session in the app starts `claude update` in the background. It touches only a native install, leaves your channel and minimum version to `claude update`, and does nothing when your settings turn updates off (`DISABLE_AUTOUPDATER` or `DISABLE_UPDATES` under `env`). A `DISABLE_AUTOUPDATER` you set in the operating system looks the same as the app's own, so there use the switch.
- **empstack sidebar.** A session opens with a sidebar beside the chat, minimized where the app allows. At the top, a Context card shows the tokens in use against where the session auto-compacts (`55.3k / 287k (19%)`) with a bar that turns yellow at half and red near the point. Its folded `Breakdown`, after the traffic-light plugin, lists first what no light covers (messages, system prompt, MCP server instructions) with each one's share of that point, then three lights: 🟡 loaded (whole definitions), 🔵 listed (names and descriptions) and ⚪ deferred (in the context only once fetched, struck through). A light opens to its groups (skills, plugins, MCP, agents, system, memory) and a group to its items, each header with its count and total, every number right-aligned in its light's color; a number that changed since the card first read it shows as `A → B`. With the system prompt overlay on, the system prompt and tool rows show what the model received, with what the overlay changed dim before the number (`overlay -1.2k`; `+` where text moved into a tool): Claude Code counts them from its own unrewritten copy and leaves the difference in messages, so the card scales each by its characters before and after the overlay and gives messages the difference back, keeping the total. `Expand all` and `Fold all` open and close every light and group, and `Detail` adds each MCP server's tools, each plugin's skills and the built-in tools by name. `Hidden` counts the tools a deny rule keeps out, tool pruning's among them. Below it, the sidebar shows the stage and playbook, the playbook's steps or the session's task list with the step in progress, each subagent under the step it started in, in the traffic-light plugin's form: its switch, model, effort and tokens, a mark that turns while it runs, then `start` (its first request's input, measured from its transcript), `work`, `output` and its tool calls, and the tools it called with their counts; a Subagents line totals them, the playbooks passed through and the next one, what this turn opened, and, folded, every playbook and skill by group. Each `claude -p` run an agent starts in Bash or PowerShell shows its model, effort, start time, state, time taken and tokens, totalled on the runs header: empstack leaves the command as sent and reads the latest request (input, cache reads and writes, output) from the session's transcript: the one a `--session-id` or `--resume` names, else the new one in the project folder whose first line is the call's prompt; a prompt that is not an argument (stdin, a variable), a loop, `--continue` or more than one call shows no tokens. A session the shell starts with no `claude` in the command, as a script's `claude -p`, its forks and theirs, shows too, from a record it writes at its first prompt naming its transcript, so it shows tokens as well; one that loads no empstack (`--setting-sources ''`) writes none. The steps, the subagents and the `claude -p` runs each sit under a header you press to fold or unfold them; a list longer than five starts folded, and folded it keeps its counts and only what is still in progress or running. A Switches block at the bottom shows every switchboard setting, one per row under sub-headings, each listing every value it takes with the current one bold in green (`mode:  solo · focused · balanced · swarm`); a row Claude Code applies from `settings.json` has its name in Claude's orange, under a legend line that says so: `subagent delegation` (`mode`, `subagent approval`, `nested subagents`), `nested sessions` (`nested sessions start sessions`), `autonomous runs` (`autonomous scope`), `empstack specials` (`prose check`, `serial reads`, `file collisions`, `bug review`, `skill fold`, `tool output fold`, `system prompt overlay`), `autocompact` (`auto-compact` and `idle compaction`, which write `autoCompactEnabled` and `idleCompaction` to `settings.json`, with the context idle compaction needs beside its switch, written to `settings.json`'s `env` as `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS`, and the setting that keeps it from firing when it is on but blocked, `adaptive autocompact`, `this session:`, a row for each of `haiku`, `sonnet`, `opus` and `fable`, and a row for `worker`, each agent file in `~/.claude/agents/` and the project's `.claude/agents/`, and any type a line names), `prompt cache` (`sessions` and `subagents`, written to `settings.json` as `promptCacheTtl` and `subagentPromptCacheTtl`), `transcripts` (`days kept`, written as `cleanupPeriodDays`), `model · effort` (`no switch`, then `claude -p`, then every other model switch in file order, with its size when it names one: `feature:  opus high 150k`) and `Claude desktop app` (`mcp idle`, and `mcp idle keep` when it names servers). A line empstack cannot read shows in red with the value it uses instead (`mode:  swram → balanced (unreadable)`). Each row is also where you change it: press a value to write it into the switchboard, comments kept; press a size or a switch to open a field with a `set` button. A value that does not read is not saved, and the reason shows in red under the row. Under the pointer, each stage, playbook, skill, section and setting shows a line on what it does, and a value you can change underlines. `this session:` sets this session alone, as `/empstack-adaptive-autocompact` does; a model's or agent type's size applies from the next session; `default` (or `auto`) writes `auto` on a model's line, which `settings.json` syncs with, and comments an agent type's line out; on `mcp idle`, a time or `off` applies to the desktop configs at once, and `untouched` comments the line out. An agent file with a field empstack cannot copy (a `tools` list it cannot parse, say) gets no size copy, and its row says why. The sidebar rereads the switchboard at each prompt. `adaptive autocompact`, `skill fold`, `system prompt overlay`, `sidebar` and the autocompact lines take effect only in a new session, and their rows show "(next session)". `/empstack-sidebar` opens it again after you close it. `sidebar: start`, the default (an older `empstack` or `on` reads as it), opens it at session start, and again after `/reload-plugins`; with `sidebar: off` it opens only by that command. After `/reload-plugins` or in a resumed session it rebuilds from the conversation. It adds nothing to the model's context. With Korean set as the reply language, it is in Korean.

Commands for TokenEconomizer: `/empstack:te-status`, `te-config`, `te-toolprune`, `te-microskills`, `te-repos` (see [TokenEconomizer](#tokeneconomizer)).

## Small by design

The idea comes from [Freehand](https://arxiv.org/abs/2612.02442): give a capable model a shell and few rules, not a preset workflow. empstack keeps that base and adds a procedure only where a trigger says it pays.

[`empstack:slim`](plugin/agents/slim.md) is a main agent of about 1.4k characters that keeps Claude Code's safety and reporting rules, in place of the default system prompt of about 11k. `/empstack:setup` offers it and, on yes, writes `"agent": "empstack:slim"` to `~/.claude/settings.json`; take the line out to get the default prompt back. It leaves out Glob and Grep, which `rg` in the shell covers. Every other tool stays, and a deferred one is a ToolSearch away. With auto memory on, the session-start note adds the memory rules the agent leaves out. With empstack turned off or removed, Claude Code passes over the line and starts with its default prompt. A session in the desktop app itself was not measured. The app adds guidance of its own to the prompt, and no plugin setting removes it.

The model's skill listing shows five skills: the entry skill, plus `help`, `diagram`, `adaptive-autocompact` and `prompt-overlay` for requests made outside a task. The other 50 skills and commands cost nothing until a step opens one. A few of them start only when you type them, such as `setup`, `recall`, `sharpen` and the TokenEconomizer commands, and `dev/tools/check.mjs` fails on a skill that nothing starts. It also holds every always-loaded text to a size budget: the entry skill (4,000 characters), each listed skill's description (150), each agent description (250), the session-start note (689) and the `adaptive-autocompact` tool's description (660).

Its hooks cost little time. Measured inside Claude Code 2.1.346 on Windows 11 (haiku, 6 sessions with empstack and 6 without, 2026-12-13), empstack adds about 15 ms to each tool call, split before and after the tool, about 15 ms to the end of each turn, about 450 ms once at session start (about 180 ms of it Claude Code loading the plugin) and about 270 ms at exit. A model reply takes 0.6 to 2 seconds, so a tool round trip grows by about one percent. Between two runs a single number moved by 20 to 30 ms, and the start and exit numbers by up to 100 ms. Rerun it with `node dev/tools/engine-bench.mjs`.

## How it is built

- **pstack first.** Where pstack and Matt's skills overlap, pstack's skill ships. Matt's overlapping skills are left out.
- **One track.** Matt's wayfinder, spec and ticket skills became playbooks beside pstack's, so every task goes through one catalog of stages and each playbook names the next. Wayfinder's tickets are resolved with pstack's tools, and a finished map is settled input to what follows.
- **Claude only.** Every agent runs on a Claude model. Cursor-only tools and paths are replaced with what Claude Code has.
- **TokenEconomizer, ported by meaning.** Its Claude Code runtime lives in `plugin/te/`. Every line empstack changed there carries a `# empstack:` comment, and `node dev/tools/te-drift.mjs` lists them against the pinned upstream. What it does at each hook event runs in the hooks module instead, from `plugin/hooks/lib/te/`, on the same state files; `dev/UPSTREAM.json` names the upstream files that replaces.

## Layout

| Path | Purpose |
| --- | --- |
| `plugin/` | What Claude Code installs. The marketplace `source` points here, so `dev/` and the files outside it never reach an install. |
| `plugin/skills/empstack/` | The entry skill, its playbooks, `worker.md`, PR scripts. |
| `plugin/skills/<name>/` | Every other skill and command. |
| `plugin/agents/` | `worker` (subagent for any work) and `comment-sicko` (comment review). |
| `plugin/hooks/` | The hooks module `module.tsx`: its checks on each hook event in `lib/` (TokenEconomizer's in `lib/te/`), `tools.ts` and the sidebar's `panel.ts`. |
| `plugin/mcp-proxy/` | The `mcp idle` switch: `proxy.mjs` starts a Claude desktop app MCP server on its first tool call and stops it after an idle time, and `wrap.mjs` routes the desktop configs through it by hand. The hooks module does the same at session start with `plugin/hooks/lib/mcp-idle.mjs`. See `plugin/mcp-proxy/README.md`. |
| `plugin/te/` | TokenEconomizer, with empstack's changes marked `# empstack:`. |
| `plugin/licenses/`, `plugin/GLOSSARY.md` | The upstream license texts, and the terms the skills use. |
| `dev/` | Maintainer files that an install does not carry. |
| `dev/UPSTREAM.json` | The upstream versions and commits this tree comes from. |
| `dev/tests/` | The hook tests and the MCP proxy tests. |
| `dev/tools/upstream.mjs` | Read-only check: the upstream files and commits that changed since the pins. |
| `dev/tools/check.mjs` | Lint, size budgets and the tests. |
| `dev/tools/release.mjs` | A release in three steps: the version commit after `check.mjs`; the installed plugin brought to it and a PR whose checks run on three OSes; once they pass, `.github/workflows/ship.yml` fast-forwards `main` to it and tags it `v<version>`. A release that changes a workflow ships by hand with `ship`. |
| `dev/tools/hooks-typecheck.mjs` | Type-checks `plugin/hooks/*.ts` and `*.tsx` against a stub of `claude-code` (`dev/types/`), which CI can run without a claude binary. |
| `dev/tools/engine-drift.mjs` | Claude Code as an upstream: what changed in the engine since `dev/ENGINE.json` recorded it. It compares each tool, prompt section and attachment a real session sends, marking the ones empstack's hooks touch, and lists the type errors against the engine's own declarations that `dev/types/engine-known-errors.txt` does not excuse. `--write` records the engine. |
| `dev/tools/playbook-graph.mjs` | The routing checks in `dev/tools/check.mjs`. They follow every path from the entry skill's stages through each playbook's **Next:** line. |
| `dev/tools/tool-cost.mjs` | What each tool's schema costs per request, and what `plugin/hooks/tools.ts` saves. |
| `dev/tools/te-patterns.py` | Writes `plugin/hooks/lib/te/patterns.mjs`, the regular expressions of TokenEconomizer's loop guard, from its Python, spelled so JavaScript matches the same text. `--check` exits 1 when the file is out of date. |
| `dev/tools/te-drift.mjs` | What empstack changed in `plugin/te/` against the pinned TokenEconomizer, upstream's own change between two commits, a merge of that change, and upstream's tests run on `plugin/te/`. |
| `dev/tools/port-review.mjs` | The lead's review after a port, read from the update ledger: each upstream hunk and its note beside the empstack diff of the document it landed in, with a token row and a checklist line, and the reason for each change not taken. |
| `dev/tools/token-report.mjs` | What a change costs in tokens, per file and in the text every session or task pays for. |
| `dev/tools/hook-bench.mjs` | Times every hook per event against a git revision. |
| `dev/tools/engine-bench.mjs` | What empstack's hooks cost inside Claude Code: real Haiku sessions with and without empstack, timed per hooks module event and around each tool call from the debug log and transcript. `--base <ref>` runs empstack at that commit on the other side, so a change's before and after share one machine state. |
| `dev/tools/live-check.mjs` | Real sessions on Haiku at low effort with the host's own PATH and scratch homes: TokenEconomizer, the session-start note, hook errors, files written into the plugin folder, skills followed, the MCP proxy. |
| `dev/tools/plugin-eval.mjs` | The eval suite in `dev/evals/`, run by `claude plugin eval` on Haiku: what the skill listing shows, `recall` starting only when typed, the session-start note arriving once, and the entry skill opening for a bug and not for a trivial question. `--broken` runs each case on a deliberately broken plugin, which it must fail; `--ablation` runs it without empstack too. |
| `dev/tools/install-smoke.mjs` | Installs a clone of HEAD through `claude plugin marketplace add` and `install` into an empty config folder with no API key, as a new user does, and checks the plugin is enabled at its version, no tracked file is missing and `claude plugin validate` passes. CI runs it on every OS. |
| `dev/tools/request-report.mjs` | Turns what the `dev/probes/request-capture` plugin saved (the system prompt and tool list of each distinct model request, as the API receives them) into one HTML page: system sections and tools sorted by estimated tokens, each opening to its full text, with checkboxes to copy picks. |
| `dev/probes/request-replay/` | Load with `--plugin-dir` for `claude -p` run with `--tools ""`: requests go out with the system prompt and tools from `<cwd>/.request-replay.json` (a capture, optionally edited) and its `messages` if given, else with the first message's `<system-reminder>` blocks swapped for the file's `prelude`; the engine has no tool to run. Tests how a model acts on an edited app prompt. |
| `dev/tools/overlay-table.mjs` | Builds `plugin/hooks/lib/prompt-overlay.json`, the system prompt overlay's patches, from reviewed captures and the drafts picked for them, or with `--lines` from a line-by-line review (one patch per changed line; a line cut as said elsewhere applies only where that line is present): each patch names the lines it replaces by sha256. `--stale <capture.json>...` lists the patches that match none of the captures, taken with the overlay off. |
| `dev/tools/overlay-drift.mjs` | Run by `release.mjs prepare`: one `claude -p` request with the overlay off goes to a local server, and it prints how many tokens the shipped overlay table takes off this machine's Claude Code. It only warns. |
| `dev/tools/shadow-replay.mjs` | Tests whether the system prompt overlay changes what the model does. `points` picks decision points (a conversation up to a human message) from real desktop-app sessions, with `--next <regex>` only those after which the session made a matching tool call; `run` replays each through `dev/probes/request-replay` under arm A (a capture's system prompt and tools) and arm B (the same with an overlay table laid over them), one `claude -p` call per point and arm, resumable; `compare` scores the first responses by mechanical features (first action, tools, language, links, fences, length) and shows agreement within an arm (the noise floor, from repeats like `A,A2,B,B2`) against between arms. |
| `dev/tools/task-bench.mjs` | Real bug fixes from another project, run in Claude Code alone and with empstack, each graded by its fix commit's tests. It picks the tasks, drops those the model writes the fix for with no tools and no code, runs both sides and reads the result by the rules `dev/tools/task-bench.md` fixed before any run. |
| `dev/tools/fold-recovery.mjs` | How often the model goes back to a tool output the fold took out, from real transcripts: folds, recoveries partial and whole, by output size and by tool. |
| `dev/tools/session-overhead.mjs` | What empstack puts in front of the model over a session, from real transcripts: what its hooks inject and the model's reads of its instruction files. |
| `dev/tools/cue-report.mjs` | How often the model followed each text empstack puts in front of it, and what the text cost, from old transcripts (`--transcripts 14`) or from a ledger empstack keeps only once you make the `ledger` folder in the plugin's data folder. |
| `dev/tools/subagent-routing.mjs` | How subagent work is split and routed, from real transcripts: per switch, model and effort, the count, cost and how often the work was redone. |
| `dev/tools/bench-reach.mjs` | Times the finish check on one long synthetic transcript, for this tree and a git revision, and says whether both give the same answer. |
| `dev/tools/routing/` | Benchmarks that a judge model runs on the skill and agent descriptions, the entry skill's stages, and which listed skill a real session starts and which file it opens first. |
| `.claude/skills/update-empstack/` | The maintainer runbook, a project skill. It is active only in a session opened in this repo and is not installed. |

## Updating

For users: a release is a new `version` in `plugin/.claude-plugin/plugin.json`. The version is the pstack version empstack is ported from, such as `0.15.49`; a release of empstack's own changes on the same pstack version adds a number, `0.15.49.1`, `0.15.49.2`. [CHANGELOG.md](CHANGELOG.md) lists what each release changed. Claude Code updates the plugin only when the version changes. With marketplace auto-update on, Claude Code fetches it, or run `claude plugin marketplace update empstack` and `claude plugin update empstack@empstack`. It applies to new sessions.

A fix that lands between pstack versions goes to new installs at once. An existing install gets it with the next release, such as `0.15.49.1` or the next pstack version, or sooner if you reinstall with `claude plugin uninstall empstack@empstack --keep-data` and `claude plugin install empstack@empstack`. `--keep-data` keeps empstack's session state.

For maintainers: `.claude/skills/update-empstack/SKILL.md` is the runbook, a project skill that is active only in a session opened in this repo. `node dev/tools/upstream.mjs` lists the upstream files and commits that changed, subagents write a note on what each change means, and the lead decides which empstack document owns each idea and records it in a scratch ledger, `.empstack/update/<date>.md`: apply, apply adapted, or do not take, with the reason. Subagents edit those documents by meaning, TokenEconomizer included (`dev/tools/te-drift.mjs --upstream` shows upstream's change), and the lead reviews them against the ledger with `dev/tools/port-review.mjs` and `dev/tools/token-report.mjs`, then `node dev/tools/check.mjs` and the checks for what changed (`dev/tools/hook-bench.mjs`, `dev/tools/live-check.mjs`, and for the entry skill `node dev/tools/routing/smoke.mjs`, which sends a wayfinding, an unsettled feature and a bug-fix request three times each and checks that the right playbook opens first), `version` set to the pstack version, and a push on the maintainer's yes. `CHANGELOG.md` records each port, with a line for each upstream change: where it landed, or why it was not taken.

## Credits and license

pstack is © Lauren Tan, Matt Pocock's skills are © Matt Pocock, and TokenEconomizer is © Microsoft, all MIT. Their license texts are in `plugin/licenses/`. The merge, the rewrites, the hooks and the tools are © jueyi6, MIT. See `LICENSE`.
