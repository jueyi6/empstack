# Reference

[README](../README.md) · [한국어](reference.ko.md)

Three lists: [every switch](#switches), [what leaves your computer](#what-leaves-your-computer), and [what spends money or plan use on its own](#what-spends-on-its-own). How each part works is on the [features](features.md) page.

## Switches

Each switch is one line in `~/.claude/empstack/switches.md`, such as `bug review: off`, and most have a row in the [sidebar](features.md#empstack-sidebar). The default is in **bold** and holds where there is no line. `skill pruning`, `skill pruning sessions`, `system prompt overlay`, `memory`, `sidebar`, `adaptive autocompact`, `cli update` and the autocompact sizes of models apply from the next session. So do `mcp idle`, `mcp idle keep` and turning `image model` back on when you edit the file; a press in the sidebar applies them at once. The others apply with the next prompt at the latest.

The last three rows are TokenEconomizer's. They are neither in that file nor in the sidebar: `/empstack:te-config set` changes them for the repository you are in, and with `--global` for all.

| Switch | Values | What changes |
| --- | --- | --- |
| `sidebar` | **`start`**, `off` | `off`: the sidebar opens only by `/empstack-sidebar`, and no usage is written down for `Totals`. |
| `sidebar language` | **`auto`**, `english`, `korean` | `auto` follows Claude Code's `language` setting, else the reply language. |
| `mode` | `solo`, `focused`, **`balanced`**, `swarm` | How much Claude hands to subagents. `solo`: none unless you ask, and steps that need an independent reviewer, the bug review included, are skipped. `focused`: large searches, reviews and independent checks. `balanced`: well-defined pieces of the coding too, while Claude plans and reviews. `swarm`: as much as splits up; fastest on large tasks with separate parts, and the most tokens. Claude reads it with the `empstack` skill, so a session that has not opened the skill does not follow it, but for the bug review. |
| `subagent approval` | `on`, **`off`** | `on`: a dialog asks you before a request's first subagent. `off`: Claude says in a sentence what it starts, and starts it. The dialog comes only in a session that opened the `empstack` skill; `/empstack:empstack` opens it. |
| `nested subagents` | **`autopilot`**, `on`, `off` | Which subagents may start their own: only autopilot's PR owners, any whose brief says so, or none. Holds only in a session that opened the `empstack` skill. |
| `nested sessions start sessions` | `allow`, **`forbid`** | `allow`: a session that another session started may start sessions. Press it in the sidebar, which also tells auto mode to allow that. `forbid`: it may not. |
| `sessions start on any turn` | `on`, **`off`** | `on`: Claude may start sessions on turns you did not type (desktop app). `off`: the app refuses that. |
| `autonomous scope` | **`goal`**, `nearby` | `nearby`: an unattended run also fixes what it finds in the code it works in, each in its own PR. `goal`: it only lists that. |
| `prose check` | **`on`**, `off` | `off`: no reminder when an agent first writes comments or text for agents. |
| `serial reads` | **`on`**, `off` | `off`: no note to an agent that sends its reads one at a time. |
| `file collisions` | **`on`**, `off` | `off`: no warning when an agent edits a file another running subagent edited. |
| `bug review` | **`on`**, `off` | `off`: a request that added 20 or more lines of code ends without a bug hunt by an agent that did not write them. |
| `skill security check` | **`on opus medium`**, `off`; the model can be `opus`, `sonnet`, `haiku` or `fable`, the effort `low`, `medium` or `high` | `off`: a copied skill runs and a new plugin loads without being read first, and packages are installed without being looked up. |
| `secret masking` | **`on`**, `off` | `off`: the rules in `secret-masking.txt` hide nothing. |
| `skill pruning` | **`on`**, `off` | `off`: every skill is listed with its description, used or not. |
| `skill pruning sessions` | 1 to 200, **`20`** | For how many sessions a skill must go uncalled before it loses its description. |
| `tool output fold` | **`on`**, `off` | `off`: long command and search outputs stay whole in every later request. |
| `system prompt overlay` | **`on`**, `off` | `off`: requests carry Claude Code's own system prompt and tool descriptions, and your own rules do not apply. |
| [`memory`](features.md#memory) | `on`, **`off`** | `on`: Claude keeps the project's facts in empstack's memory instead of Claude Code's, and a regular check corrects them. Turn Claude Code's own off when you use it (`"autoMemoryEnabled": false`). |
| `memory check` | days, **`7 days`**, `off` | With `memory: on`: how often the facts are compared with the repository and searched for ones nobody needs, which are deleted. `off`: only when you press `check now` in the `Memory` tab. |
| `gpt model`, `gemini model` | **`auto`**, a model name | What `gpt` or `gemini` alone stands for. `auto`: your account's default model for GPT, Gemini Helium for Gemini. |
| `gemini tasks at once` | **`1`**, `2`, `4` | How many Gemini subagents run together on [your Google plan](features.md#gemini-on-your-google-plan) in a session. The others wait. |
| `image model` | **`auto`**, `gpt`, a Google image model, `off` | Who draws. `auto`: GPT first, then Gemini. `off`: Claude has no `image` tool. |
| `claude fallback` | **`on`**, `off` | `off`: when a GPT or Gemini model cannot answer, you see the error and no Claude model steps in. |
| `adaptive autocompact` | **`on`**, `off` | `off`: Claude does not compact by its own choice; Claude Code compacts at the autocompact point only. |
| `adaptive idle compaction` | `on`, **`off`** | `on`: a chat above the idle compaction size that sits for 55 minutes is compacted ahead. With `adaptive autocompact` on, Claude judges, and keeps the 1-hour cache instead if there is work. |
| `haiku autocompact`, `sonnet autocompact`, `opus autocompact`, `fable autocompact`, or a GPT or Gemini model's name before `autocompact` | **`auto`**, a size from `100k` | The [autocompact size](features.md#autocompact-size-per-model) of sessions and subagents on that model. |
| `worker autocompact`, or the name of one of your agent files before `autocompact` | no line, a size from `100k` | The size for subagents of that type, where it is lower than their model's. |
| `default` (`no switch` in the sidebar) | **`auto`**, `inherit`, a model with an effort, such as `opus high` | Model and effort of subagents whose work has no switch of its own. `auto`: the agent that starts one picks. `inherit`: the agent type's own model, for most the one of the agent that starts it. A size at the end, such as `opus high 150k`, is the autocompact size of empstack's `worker` subagents, where it is lower than their model's. |
| `bug-fix`, `feature`, `refactoring`, `perf-issue`, `hillclimb`, `autopilot owner`, `watcher`, `artifact parser`, `swarm workers`, `verifier`, `bug reviewer`, `visual-parity workers`, `arena runners`, `arena cross-judge`, `interrogate reviewers`, `comment-sicko`, `explorer`, `research`, `history reader`, `record investigator`, `feature reader`, `trail reviewer`, `figure-it-out workers`, `upstream reader`, `upstream port` | as `default`; `arena runners` and `interrogate reviewers` also take a list with commas, one entry per subagent | The same for the subagents that do this work. `/empstack:setup` explains each. The sidebar shows those that have a line in the file. |
| `claude -p` | **`auto`**, a model with an effort, `inherit` | `auto`: a `claude -p` command an agent runs must name a model and an effort. A model: it must name that one. `inherit`: no check. |
| `mcp idle` | no line (**`untouched`** in the sidebar), a time such as `60m`, `off` | A time: the desktop app's local MCP servers start on first use and stop after that long unused. `off`: they are put back as they were. `untouched`: empstack leaves the app's config as it is now. |
| `mcp idle keep` | server names with commas | These servers stay on. |
| `cli update` | **`on`**, `off` | `off`: the desktop app's sessions no longer update the `claude` in your terminal. |
| `toolprune` ([tool pruning](features.md#tool-pruning)) | **`auto`**, `propose`, `off` | `propose`: unused tools are left out only after `/empstack:te-toolprune apply`. `off`: every tool is loaded, used or not. |
| `loopguard` (stage 2 of the [loop guard](features.md#loop-guard)) | **`nudge`**, `off` | `off`: no judge looks for larger loops. A call that failed three times is still refused. |
| `microskills` ([repository facts](features.md#repository-facts)) | **`envfacts`**, `on`, `off` | `on`: a model also writes facts, which costs. `off`: nothing is learned or told at session start. |

Root scans, the plan check at the end of a turn, deferred tools and repeat reads have no switch. The reply-language check is on once you set a language with `/empstack:language <language>`, and `/empstack:language off` stops it.

The sidebar also shows settings of Claude Code itself, marked with an orange square. A press writes them to `~/.claude/settings.json`:

- `auto-compact` (`autoCompactEnabled`) and `idle compaction` (`idleCompaction`), with the context idle compaction needs (`CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS` under `env`)
- under `prompt cache`, `sessions` (`promptCacheTtl`) and `subagents` (`subagentPromptCacheTtl`)
- under `transcripts`, `days kept` (`cleanupPeriodDays`) and `days kept, desktop app` (`desktopSessionCleanupPeriodDays`). A desktop app chat goes only once it is older than both, and `no limit` keeps it.
- `prompt suggestions` (`promptSuggestionEnabled`)
- the autocompact sizes of models (`modelSettings`), which empstack keeps the same in the switchboard and in `settings.json`

`archive on PR close` is the desktop app's own setting, shown only there.

## What leaves your computer

empstack sends no usage data. Beyond what Claude Code itself sends to Anthropic, these go out:

| To | What | When | How to turn it off |
| --- | --- | --- | --- |
| Anthropic, under your account | The code and text of a skill or plugin | Before a new or changed one first runs | `skill security check: off` |
| Anthropic, under your account | A digest of the turn's recent actions; with `microskills=on`, also digests of finished sessions | When the loop guard asks its judge; when the fact writer runs | `/empstack:te-config set loopguard=off --global`; `microskills=envfacts`, the default |
| OpenAI (`chatgpt.com`, `auth.openai.com`), through the Codex CLI | The whole conversation of a session or subagent on a GPT model, files read included; the prompt and the pictures to change for an image; the question which models you have | When you use a GPT model or `gpt` draws. A Codex CLI already on this computer is asked for your models without a press, then once a day. | `disconnect` beside `gpt`; for pictures alone `image model: off` |
| Google (`generativelanguage.googleapis.com`), with your key | The same for Gemini, and a check of the key | When you use a Gemini model or Gemini draws. A key in `GEMINI_API_KEY` is used without a press. | `disconnect` beside `gemini (API key)`; for pictures alone `image model: off` |
| Google, through the Antigravity CLI | The task of a Gemini subagent on your Google plan, the instructions of your own agent file where it runs one, your CLAUDE.md and the files it reads; the question whether you are signed in and how much of the limit is left; from `antigravity.google`, the installer | When such a subagent runs. A CLI already on this computer is asked without a press whether it is signed in, at most once an hour. | `disconnect` beside `gemini (subscription)` |
| OSV (`api.osv.dev`) | Names and versions of npm and PyPI packages | Before Claude runs an install command, and when a skill or plugin holds npm packages (those again once a day) | `skill security check: off` |
| npm (`registry.npmjs.org`), jsDelivr (`data.jsdelivr.com`), PyPI (`pypi.org`) | Names of packages, and versions where a command or skill gives them | To find the version an install would bring, and to compare a skill's packages with the published ones | `skill security check: off` |
| npm | A download of the Codex CLI | When you press `Install Codex and connect`; that copy is then renewed once a week | Install the Codex CLI yourself; `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` stops the renewal |
| npm | A download of Pele, which draws diagrams | At the first diagram, after Claude tells you | Do not ask for diagrams |
| VirusTotal (`ai.virustotal.com`) | A skill's code, instructions and programs, up to 4 MB, without files that may hold keys | Only when you press `Check with VirusTotal`. The first press registers this computer under no name. | Do not press it |
| Anthropic's updater | What `claude update` sends | In the desktop app, once a day and when the app has a newer Claude Code | `cli update: off` |
| Google Forms (`docs.google.com`) | Counts of what TokenEconomizer did in a repository, your operating system, model names, kinds of project, TokenEconomizer's settings, and your answers; no repository names, paths or commands | Only when you send TokenEconomizer's feedback form (`te feedback`) or open its link. Nothing asks you to. | Do not send it |
| GitHub, through your `gh` | Pushes, pull requests, merges, replies and issues | When a playbook you use opens, watches or merges a PR, or files issues (GitLab through `glab`) | Do not ask for it |
| GitHub, and where `mise` gets Java | Downloads of the TLA+ and Lean tools and of Java | When the `statechart` skill checks a model with them | Do not ask for it |
| winget, Homebrew, your Linux distribution, `mise.run` | Downloads of Python or `mise` | When `/empstack:setup` or `create-formal-verification-skill` needs one and you say yes | Say no |
| `endoflife.date` | The question which Python releases are supported | When you run `/empstack:setup` | Do not run it |

In a session under data rules of your organization (HIPAA, zero data retention), empstack sends no conversation, picture, skill or package name to OpenAI, Google, OSV, npm, jsDelivr, PyPI or VirusTotal. It still asks OpenAI and Google which models you have, with your sign-in or key, and still renews the Codex CLI it installed.

What Claude looks up when you ask for research, and what your own MCP servers send, is not in this list.

## What spends on its own

These use money or your plan without you asking each time. Each runs under your Claude account, or on your ChatGPT plan, Google plan or Gemini key where such a model does the work.

| What | Model | About how often | How to turn it off |
| --- | --- | --- | --- |
| Subagents for your request | The one Claude picks, or the one a [model switch](#switches) names | As the work calls for; more in `swarm`, fewer in `focused` | `mode: solo`, or `subagent approval: on` to be asked first, both in a session that opened the `empstack` skill |
| [Skill security check](features.md#skill-security-check) | Opus at medium effort, or what its switch names | Once for each new or changed skill or plugin: about $0.055 for an ordinary small one, by estimate $0.22 to $0.27 for one the size of `docx`, `xlsx` or `pptx`, and $1.1 to $1.5 for a very large one; the plugin `superpowers` took $1.85 | `skill security check: off` |
| [Bug review](features.md#finish-checks) | A subagent on the model Claude picks, or the one `bug reviewer` names | Once for a request that leaves 20 or more new lines of code, at times a second time; about $0.35 on Sonnet | `bug review: off` |
| [Check of the memory](features.md#memory), only with `memory: on` | Opus at medium effort | Once in 7 days, or as `memory check` says, for each project you work in, and only if it changed; one that did not finish is tried again after 1, 2, 4 and 7 days. $1.30 to $2.40 for 56 facts, $5.42 for 715. The search for facts nobody needs took $1.27 for 689 and then looks only at new and changed ones, and at the others every 90 days | `memory check: off` |
| [Picking the facts a request needs](features.md#memory), only with `memory: on` | Sonnet at low effort | Once for each message you send and each subagent Claude starts, when the memory holds more than 10,000 characters: with 715 facts $0.15 for the first and $0.01 for each after it while their list is cached, an hour as measured on a Claude subscription. Also before each new command that more than three facts are tied to: about $0.005 with 17 facts. And once for each fact Claude saves: about $0.01 with 691 facts | `memory: off` |
| [Taking over Claude Code's memory](features.md#memory), only with `memory: on` | Opus at medium effort | Once for each project with such notes: $7.74 for 24 notes of 170 KB, two calls for a few short ones. What is left over is tried again after 1, 2, 4 and 7 days. Facts you write by hand without a topic are filed once a day at most, with one call over all of their lines | `memory: off` |
| `simplify` reminder | One subagent, unless Claude says why it is not needed | Once for a request that adds 100 or more lines of code | No switch |
| Turns sent back to finish a plan, to check files that use a name the edits changed, or to answer in your language; for a subagent also an empty report or a missing status line | The conversation's or the subagent's | Up to three times a request for the conversation's plan, once for each of the others | `/empstack:language off` for the language; no switch for the rest |
| [Loop guard](features.md#loop-guard), its judge | Haiku | Only in a turn of 8 to 20 tool calls or more (by how long turns usually run in the repository) with repeated failures or many errors; then every 5 to 20 calls while that goes on, and one more request to write the redirect | `/empstack:te-config set loopguard=off --global` |
| [Adaptive autocompact](features.md#adaptive-autocompact) | The conversation's | One summary each time Claude compacts before work that does not build on the chat | `adaptive autocompact: off` |
| [`claude fallback`](features.md#gpt-and-gemini-models) | A Claude model | Each step a GPT or Gemini model cannot answer | `claude fallback: off` |
| TokenEconomizer's fact writer | Haiku | Off by default. After `microskills=on`, once every 3 sessions | `/empstack:te-config set microskills=envfacts` |
| `/empstack:te-toolprune measure` | Haiku | Two requests each time you run it | Do not run it |

`/empstack:te-config set claude_paid_model=<model> --global` gives TokenEconomizer's judge and fact writer another model.

Everything else that runs by itself, such as `Totals`, tool pruning, skill pruning and the default repository facts, makes no model request.
