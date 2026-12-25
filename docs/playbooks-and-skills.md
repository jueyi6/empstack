# Playbooks and skills

[README](../README.md) · [한국어](playbooks-and-skills.ko.md)

## Playbooks

The session-start note and the entry skill open one of these for work that needs it. They live in [`plugin/skills/empstack/playbooks/`](../plugin/skills/empstack/playbooks/), and each ends by naming the next.

| Stage | Playbook | What it does |
| --- | --- | --- |
| Wayfind | [Wayfinder](../plugin/skills/empstack/playbooks/wayfinder.md) | For work too big for one session. Writes a map of decision tickets on your tracker, then resolves one ticket per session. It does not build. |
| Decide | [Prototype](../plugin/skills/empstack/playbooks/prototype.md) | Builds throwaway variants fast to settle a design choice that a run can decide. |
| Decide | [Investigation](../plugin/skills/empstack/playbooks/investigation.md) | Read-only. Answers a question about the code, a live symptom, or a capture you already have (profile, heap snapshot, trace) with a cited explanation or a recommendation, and changes nothing. |
| Decompose | [Decomposition](../plugin/skills/empstack/playbooks/decomposition.md) | Splits settled work into tickets, one PR each, with blocking edges and how each is verified. You approve the breakdown. It implements nothing. |
| Build | [Bug fix](../plugin/skills/empstack/playbooks/bug-fix.md) | Starts from a reproduction. Every shipped line traces to runtime evidence. |
| Build | [Refactoring](../plugin/skills/empstack/playbooks/refactoring.md) | Changes structure while behavior stays pinned. A bug or missing feature it finds is split out. |
| Build | [Perf issue](../plugin/skills/empstack/playbooks/perf-issue.md) | Takes a baseline trace first, then ties each fix to a measurement. |
| Build | [Hillclimb](../plugin/skills/empstack/playbooks/hillclimb.md) | Improves one metric toward a target in a loop: one change, one measurement, keep or revert. |
| Build | [Visual parity](../plugin/skills/empstack/playbooks/visual-parity.md) | Keeps a UI pixel-exact against a screenshot baseline, proved by image diff. |
| Build | [Authoring a skill or agent](../plugin/skills/empstack/playbooks/authoring-a-skill-or-agent.md) | Writes or edits a SKILL.md or an agent definition, including a model switch and an autocompact size for your own agent type. |
| Build | [Eval](../plugin/skills/empstack/playbooks/eval.md) | Designs a blinded experiment that compares candidates, runs it, and sums up the result. |
| Ship | [Opening a PR](../plugin/skills/empstack/playbooks/opening-a-pr.md) | A worktree off trunk, small commits, `/simplify` over the diff, then the PR. Runs only when you asked for a PR or the run is unattended. |
| Ship | [Babysit](../plugin/skills/empstack/playbooks/babysit.md) | Watches open PRs in one of three modes: `drive` to merge-ready, `threads-only`, or a one-pass `check`. |
| Ship | [Shipping](../plugin/skills/empstack/playbooks/shipping.md) | Has each PR verified by an agent that did not write it, then lands the verified run from the root of the stack. |
| Ship | [Autopilot-full](../plugin/skills/empstack/playbooks/autopilot-full.md) | Carries a queue of PRs from build to merge-ready, one owner per PR, with a review swarm proving the code. It merges only when you ask to land them, and otherwise hands them to you unmerged. |
| Any | [Autonomous run](../plugin/skills/empstack/playbooks/autonomous-run.md) | States a checkable exit condition, then drives to it without stopping. |
| Any | [Worktree cleanup](../plugin/skills/empstack/playbooks/worktree-cleanup.md) | Audits git worktrees by size, age, merge state and the chats that use them, and deletes only what is proved unused. |

Large work that no playbook fits goes to the `figure-it-out` skill.

<details>
<summary>How a request moves through the stages.</summary>

![How a request moves: no procedure unless one is needed, then Wayfind, Decide and Decompose when they apply, then Build and Ship](../assets/workflow.svg)

</details>

## Skills

Every skill runs as `/empstack:<name>`. The **Starts** column says who starts it.

- **Claude**: in the model's skill listing. Claude starts it when a request fits, and you can type it.
- **You**: starts only when you type it. These change your setup, show state you asked for, or rework something of yours.
- **Step**: kept out of the listing so it costs nothing. A playbook step opens it when the step needs it, and you can type it any time.

### Entry and help

| Skill | What it does | Starts |
| --- | --- | --- |
| [`empstack`](../plugin/skills/empstack/SKILL.md) | The workflow. Points a task to the playbook for its stage. The session-start note sends planning, bugs, slowness and refactors straight to their file and other large work here; opening it is the model's call, so type `/empstack:empstack <task>` to be sure. | Claude |
| [`help`](../plugin/skills/help/SKILL.md) | Answers questions about empstack, and which skill fits a job. | Claude |
| [`adaptive-autocompact`](../plugin/skills/adaptive-autocompact/SKILL.md) | Sets the autocompact size of this session alone when you ask in words ("set this session's autocompact to 350k"), or puts it back; it compacts about 33k before the size. Limited to now ("raise it to 500k for this task"), it holds until the next compaction. It has no `/empstack:` command; type `/empstack-adaptive-autocompact 400k`, `400k once` or `default` instead. | Claude |

### Catching up and understanding

| Skill | What it does | Starts |
| --- | --- | --- |
| [`recall`](../plugin/skills/recall/SKILL.md) | Rebuilds your context on a topic from your recent sessions. | You |
| [`diagram`](../plugin/skills/diagram/SKILL.md) | Draws a flow, structure or plan as a color picture from Mermaid text, in the desktop app or a terminal. | Claude |
| [`how`](../plugin/skills/how/SKILL.md) | Explains how a subsystem works now, and where new code should go. | Step |
| [`why`](../plugin/skills/why/SKILL.md) | Explains why code is built the way it is, or where a number came from, cited from its history. | Step |
| [`teach`](../plugin/skills/teach/SKILL.md) | Runs `how`, `why` or both on a change or subsystem and explains the result plainly. | Step |
| [`sharpen`](../plugin/skills/sharpen/SKILL.md) | Rewrites a prompt to make the task deeper, not bigger: what a top professional would add, their material and methods, an outside check. It returns the prompt and does not do the task. | You |
| [`reframe`](../plugin/skills/reframe/SKILL.md) | Teaches the expert terms for what you are building, including terms from nearby fields, checks every cited source, and restates your idea in them. `grill` offers it first when you describe what to build in everyday words, in a field with its own terms. | Step |

### Planning and design

| Skill | What it does | Starts |
| --- | --- | --- |
| [`grill`](../plugin/skills/grill/SKILL.md) | Interviews you until every open decision is settled, up to five numbered questions a round, each with a recommended answer. The entry skill runs it when what to build is your call, and the Wayfinder playbook names the goal with it. | Step |
| [`architect`](../plugin/skills/architect/SKILL.md) | Before code that crosses a function boundary, sketches two shapes for the types, signatures and module boundaries, and picks the one callers need to know least about. A design that spans several systems or is hard to reverse goes to `arena`. | Step |
| [`domain-modeling`](../plugin/skills/domain-modeling/SKILL.md) | Keeps the project's terms in `GLOSSARY.md` and records decisions as ADRs while you design. | Step |
| [`setup-tracker`](../plugin/skills/setup-tracker/SKILL.md) | Records where this repo's issues and domain docs live. The Wayfinder and Decomposition playbooks need it, once per repo. | Step |
| [`research`](../plugin/skills/research/SKILL.md) | Researches a question in primary sources and saves a cited report file. A background agent does the reading. | Step |
| [`figure-it-out`](../plugin/skills/figure-it-out/SKILL.md) | For large or cross-cutting work no playbook fits: designs a custom playbook first, then runs it with a decision log you can audit afterward. | Step |
| [`arena`](../plugin/skills/arena/SKILL.md) | Runs two or more candidates on the same task, has a separate judge score them, and grafts the best parts of each into one result, with up to two more rounds while the scores improve. | Step |

### Review and quality

| Skill | What it does | Starts |
| --- | --- | --- |
| [`interrogate`](../plugin/skills/interrogate/SKILL.md) | Adversarial review: several reviewers try to break a change or design, and only findings a run proves are kept. It reports and does not fix. | Step |
| [`blast-radius`](../plugin/skills/blast-radius/SKILL.md) | Proves a change safe, by running code, for readers no test covers: stored data, another process or language, a library's behavior, timing. | Step |
| [`no-comments`](../plugin/skills/no-comments/SKILL.md) | Before review, cuts needless comments from a diff with the `comment-sicko` agent, which did not write them, fixes the workaround code it flags, and turns "do not remove" comments into checks. | Step |
| [`typescript-best-practices`](../plugin/skills/typescript-best-practices/SKILL.md) | TypeScript rules for any `.ts` or `.tsx` work. | Step |
| [`benchmark-checklist`](../plugin/skills/benchmark-checklist/SKILL.md) | A checklist that vets a benchmark or speedup number before anyone reports or acts on it. | Step |
| [`show-me-your-work`](../plugin/skills/show-me-your-work/SKILL.md) | Keeps a one-row-per-decision log during long or unattended work, so a reviewer can audit it afterward. | Step |

### Verification

| Skill | What it does | Starts |
| --- | --- | --- |
| [`create-verification-skill`](../plugin/skills/create-verification-skill/SKILL.md) | Writes a project skill (`verify-*`) that drives your app like a user, to prove UI, CLI or service behavior. | Step |
| [`maintain-verification-skill`](../plugin/skills/maintain-verification-skill/SKILL.md) | Checks that verification skill and its feature map against the live app, and fixes what drifted. | Step |
| [`create-formal-verification-skill`](../plugin/skills/create-formal-verification-skill/SKILL.md) | Writes a project skill that formally verifies risky code tests rarely reach, such as races, state machines and invariants. | Step |
| [`maintain-formal-verification-skill`](../plugin/skills/maintain-formal-verification-skill/SKILL.md) | Updates the formal verification after the code changes, reruns it, and says whether a failure is model drift or a real bug. | Step |
| [`statechart`](../plugin/skills/statechart/SKILL.md) | Checks a TLA+ model or a Lean 4 proof and draws it as Mermaid charts, with the shortest path to each bad state or unproven gap. | Step |

### Writing

| Skill | What it does | Starts |
| --- | --- | --- |
| [`technical-writing`](../plugin/skills/technical-writing/SKILL.md) | Rules for writing or reviewing docs, READMEs, RFCs, PR descriptions and commit messages. Also how to sort the prose agents read: cut what restates code, turn what a check can enforce into one, keep judgment. | Step |
| [`unslop`](../plugin/skills/unslop/SKILL.md) | Cuts AI tells from any prose. | Step |

### Lessons and agent rules

| Skill | What it does | Starts |
| --- | --- | --- |
| [`correct`](../plugin/skills/correct/SKILL.md) | Finds the mistakes agents keep repeating in this repo and makes them impossible with types, lints or tests, each proved on a past mistake. | Step |
| [`no-prose`](../plugin/skills/no-prose/SKILL.md) | Audits a whole repo's docs, rules and skills agents read with **technical-writing**'s rules for them. When you ask, a blinded ablation then tests whether the remaining prose helps, starting with 2 runs each of two arms and stating the runs and cost first. | You |
| [`reflect`](../plugin/skills/reflect/SKILL.md) | Turns what this chat taught into edits to existing skills, and waits for your approval before editing. The entry skill offers it when a skill lacked a step or had one that misled. | Step |
| [`automate-me`](../plugin/skills/automate-me/SKILL.md) | Learns your working habits from recent chats and a few questions. The few you pick for every session go to a short rules file under `~/.claude/rules/`, which loads in every session; the rest go to a personal skill (`my-mode`, or `<handle>-mode` in a project) that runs when you type it. | Step |

### Setup and maintenance

| Skill | What it does | Starts |
| --- | --- | --- |
| [`setup`](../plugin/skills/setup/SKILL.md) | Checks Node and Python, writes the switchboard where you pin each subagent's model and effort, choose how much gets delegated, and set autocompact sizes, and offers the short main agent. | You |
| [`language`](../plugin/skills/language/SKILL.md) | `/empstack:language <language>` sends replies that come back in English to be rewritten in your language, or `off` stops it. | You |
| [`prompt-overlay`](../plugin/skills/prompt-overlay/SKILL.md) | `/empstack:prompt-overlay <what to change>` writes your own find-and-replace rule over the system prompt or a tool description into `~/.claude/empstack/prompt-overlay.md`; it applies from the next session while `system prompt overlay` is on. | Claude |
| [`secret-masking`](../plugin/skills/secret-masking/SKILL.md) | Adds or lists the rules that [hide files and values from Claude](features.md#secret-masking). | You |

### TokenEconomizer

| Skill | What it does | Starts |
| --- | --- | --- |
| [`te-status`](../plugin/skills/te-status/SKILL.md) | Shows what TokenEconomizer learned and did in this repo. | You |
| [`te-config`](../plugin/skills/te-config/SKILL.md) | Shows or changes its settings: `show`, `set KEY=VALUE`, `unset KEY`, with `--global` for every repo. | You |
| [`te-toolprune`](../plugin/skills/te-toolprune/SKILL.md) | Shows the tools left out of this repo, gives one back, or applies pruning: `show`, `apply`, `restore`, `refresh-catalog`, `measure`. | You |
| [`te-microskills`](../plugin/skills/te-microskills/SKILL.md) | Shows the repo facts added at session start; `forget ID` retires a wrong one. | You |
| [`te-repos`](../plugin/skills/te-repos/SKILL.md) | Lists or merges the repos it keeps state for: `list`, `migrate`, `merge KEY [INTO]`. | You |

### Principles

13 short rules. [`build.md`](../plugin/skills/empstack/references/build.md) next to the entry skill says when each applies, and the agent names in its reply each principle that shaped a decision. Each is `/empstack:principle-<name>`, and all start by **Step**.

| Principle | When it applies, and the rule |
| --- | --- |
| [`attack-the-premise`](../plugin/skills/principle-attack-the-premise/SKILL.md) | Two fixes on one premise failed the same check: write the premise down and test it. |
| [`minimize-reader-load`](../plugin/skills/principle-minimize-reader-load/SKILL.md) | Code that is hard to trace: cut layers, hidden state and one-caller wrappers. |
| [`converge-on-the-target`](../plugin/skills/principle-converge-on-the-target/SKILL.md) | A change that fits only through a special case, a rewrite, or a new internal API: build the target design, move every caller, delete the old path in one wave. |
| [`build-the-lever`](../plugin/skills/principle-build-the-lever/SKILL.md) | Many similar edits, or a result someone must recheck: build the tool that does or proves it, so a reviewer can rerun it. |
| [`model-the-domain`](../plugin/skills/principle-model-the-domain/SKILL.md) | New data or types, stateful or branching logic: name the data shape first, encode the rules in a structure. |
| [`boundary-discipline`](../plugin/skills/principle-boundary-discipline/SKILL.md) | Validation and error handling: guard at system boundaries, trust internal types. |
| [`make-operations-idempotent`](../plugin/skills/principle-make-operations-idempotent/SKILL.md) | Steps that rerun after crashes or retries: every run reaches the same end state. |
| [`separate-before-serializing-shared-state`](../plugin/skills/principle-separate-before-serializing-shared-state/SKILL.md) | Parallel actors might write the same thing: remove the sharing before adding locks. |
| [`prove-it-works`](../plugin/skills/principle-prove-it-works/SKILL.md) | Before saying done: check the real deliverable, not a proxy or "it compiles". |
| [`fix-root-causes`](../plugin/skills/principle-fix-root-causes/SKILL.md) | Debugging: fix where the system first went wrong. |
| [`sequence-verifiable-units`](../plugin/skills/principle-sequence-verifiable-units/SKILL.md) | Multi-step work or stacked PRs: small units, each verified before the next. |
| [`test-behavior-not-implementation`](../plugin/skills/principle-test-behavior-not-implementation/SKILL.md) | Writing or keeping a test: assert what users of the code can observe. |
| [`explain-the-number`](../plugin/skills/principle-explain-the-number/SKILL.md) | A measured number: find what limits it, and rule out that it measured something else. |

Earlier principles that are now part of another one or live elsewhere. Their `/empstack:principle-<name>` commands are gone.

| Old principle | Now |
| --- | --- |
| `exhaust-the-design-space` | The Prototype playbook: a choice with no precedent, or one that turns on feel, gets competing variants side by side. |
| `guard-the-context-window` | `skills/empstack/references/subagents.md`: what reading here and a subagent each cost. |
| `never-block-on-the-human` | The entry skill's `references/unattended.md`. |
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
| Pause safely (playbook) | Ask in words for a `wip:` commit and a note before you stop. Claude Code keeps the transcript, and `--resume` or the session list continues the same conversation. Keeping an unattended run going: the entry skill's `references/unattended.md`. Stopping an autopilot run: step 7 of Autopilot-full. |
| Session pickup (playbook) | Name the note to continue from ("read HANDOFF.md and continue"). With no note, `/empstack:recall` resumes a prior chat. |
| `swarm` | Ask in words for parallel workers. Their rules are under Parallel workers in [`subagents.md`](../plugin/skills/empstack/references/subagents.md), and a pin on `swarm workers` still applies to them. |
| `tdd` | Step 3 of the [Bug fix](../plugin/skills/empstack/playbooks/bug-fix.md) playbook: the failing test lands before the fix, fails for the bug's reason before it, and an existing test changes only when the intended behavior did. |
