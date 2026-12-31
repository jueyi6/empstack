<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo-light.svg" alt="empstack" width="320">
  </picture>
</p>

<p align="center">
  <b>An engineering workflow for Claude Code, in one plugin.</b><br>
  It gives each task the playbook that fits, sends unfinished work back, and keeps the prompt small.
</p>

<p align="center">
  <a href="CHANGELOG.md"><img src="https://img.shields.io/github/v/tag/jueyi6/empstack?label=version&color=d4910a" alt="Version"></a>
  <a href="https://github.com/jueyi6/empstack/actions/workflows/check.yml"><img src="https://img.shields.io/github/actions/workflow/status/jueyi6/empstack/check.yml?branch=main&label=tests" alt="Tests on main"></a>
  <img src="https://img.shields.io/badge/Claude_Code-2.1.334%2B-d97757" alt="Claude Code 2.1.334 or newer">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

<p align="center">
  English · <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#use-gpt-and-gemini">GPT and Gemini</a> ·
  <a href="docs/features.md">Features</a> ·
  <a href="docs/playbooks-and-skills.md">Playbooks</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

```
/plugin marketplace add jueyi6/empstack
/plugin install empstack@empstack
```

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/sidebar-en-dark.gif">
    <img src="assets/sidebar-en-light.gif" width="540" alt="The empstack sidebar during a bug fix: the stage, the steps, each subagent with its model and tokens, and the playbook that comes next">
  </picture>
  <br>
  <sub>The top of the empstack sidebar, drawn from its code with a made-up task. The line above it is narration.</sub>
</p>

## What you get

- **A playbook for each kind of task.** Claude names the stage a task is at and opens the one of 17 playbooks that fits. A bug fix starts from a reproduction, and a UI or CLI change is proved by driving the real app.
- **Unfinished work goes back.** A turn that ends with open plan items is sent back to finish. A request that added 20 or more lines of code gets a bug hunt by an agent that did not write them, except in `solo` mode and in `claude -p`.
- **Loops stop early.** A call that failed three times with the same input is refused on the next try.
- **Prompts stay small.** The skill listing shows 5 of 56 skills, and the other 51 cost nothing until a step opens one. The [system prompt overlay](docs/features.md#system-prompt-overlay) shortens Claude Code's system prompt and tool descriptions in each request, and `/empstack:setup` offers a short main agent that replaces most of that prompt.
- **Long output is sent in full once.** After that, requests carry a short note and the path of a saved copy, which Claude searches when it needs a detail ([tool output fold](docs/features.md#tool-output-fold)).
- **Claude compacts when the subject changes.** It sees how full the context is. When a request does not build on the chat, it compacts first, keeps what is still needed and starts that request in the same session ([adaptive autocompact](docs/features.md#adaptive-autocompact)). With `adaptive idle compaction: on`, a large chat you left alone is looked after too: Claude keeps the prompt cache if there is work, and compacts ahead if there is none.
- **Each repository learns from its own sessions.** Tools it leaves unused are no longer loaded, and one comes back in the same session when the model searches for it. A failure that keeps repeating is told at session start.
- **Decisions carry over to later sessions, if you turn it on.** With `memory: on`, Claude saves what a project's later sessions need, one fact at a time with what it rests on, and gets a fact back when a request, a file or a command needs it. Once a week, or as often as you set, an agent that wrote none of them compares them with the repository ([memory](docs/features.md#memory), with what it costs). Turn Claude Code's own memory off when you use it: `"autoMemoryEnabled": false` in `~/.claude/settings.json`.
- **Each subagent runs on the model its job needs.** The agent that starts it picks the model and effort for that job, unless you pinned them.
- **Secrets you list are hidden from the model.** Their values are masked in each request, also when a script printed them, while your programs get the real ones. Nothing is hidden until you list it ([secret masking](docs/features.md#secret-masking), with its limits).
- **Skills, plugins and packages are checked before they run.** Claude Opus reads a skill you copied into a skills folder, and every new or updated plugin, before its first run, and packages Claude is about to install are looked up in a public list of reported malware ([skill security check](docs/features.md#skill-security-check) and [plugin check](docs/features.md#plugin-check), with what they miss).
- **GPT and Gemini too.** Connect ChatGPT or a Gemini key once in the sidebar, and their models run the conversation or any subagent inside Claude Code, with its tools and permissions. When one cannot answer, Claude takes over and says why.
- **You see all of it.** A sidebar shows the stage, the steps, every subagent with its tokens, and how full the context is. The switches are there too, nearly all of them one click from changing.

[Features](docs/features.md) explains each part, its switch and what was measured.

## Install

You need Claude Code 2.1.334 or newer, and:

- **Node.js 22.18 or newer, except 23.0 to 23.5,** for GPT and Gemini, pictures, the `Totals` tab, `mcp idle`, `/empstack:language`, diagrams and the PR watcher.
- **Git** for the checks that look at what a request changed. On Windows, install Git for Windows: its Git Bash also runs TokenEconomizer, the record of test runs and the daily `claude update`.
- **Python 3.10 or newer** for TokenEconomizer, which learns the tools a repository never uses and the failures it repeats. Without it everything else still works.

1. Uninstall these first if you have them: `mpstack`, `pstack`, Matt Pocock's skills, or the TokenEconomizer plugin. empstack carries its own copy of each, and two copies conflict.
2. In Claude Code, run:

   ```
   /plugin marketplace add jueyi6/empstack
   /plugin install empstack@empstack
   ```

3. Run `/empstack:setup` once. Skip it and every default applies: Claude Code's own system prompt stays, shortened by the [overlay](docs/features.md#system-prompt-overlay).

It works in Claude Code only, not in Cursor.

<details>
<summary>What setup does</summary>

- Checks Python and, when it is missing, older than 3.10 or past end of life, offers to install the current stable release (`winget`, `brew` or your distribution's package).
- Checks that Node.js can run the PR watcher (22.18 or newer, except 23.0 to 23.5).
- Writes the switchboard, `~/.claude/empstack/switches.md`, where you can pin the model and effort wherever empstack starts a subagent.
- Offers empstack's short main agent, [`empstack:slim`](docs/features.md#small-by-design).

</details>

<details>
<summary>Nothing seems to run, or your config folder is elsewhere</summary>

If `/empstack-sidebar` is not among a session's commands, Claude Code is not running empstack's hooks module: hooks are turned off with `disableAllHooks` or by a managed policy, or Claude Code is older than 2.1.334. None of empstack's hooks run then.

When you set `CLAUDE_CONFIG_DIR`, read each `~/.claude/` path in these docs as that folder. empstack then keeps its files in `$CLAUDE_CONFIG_DIR/empstack/`.

</details>

## How it works

Ask for engineering work as usual. A session-start note tells the model which file to open for which work: planning, a bug that reading the code cannot confirm, slow code, a refactor, or a fix that failed twice. For a PR, shipping, work that spans sessions, a long unattended run or other large work it opens the `empstack:empstack` skill, which points it to the playbook for the stage the task is at. Small, clear work goes ahead with none of them.

| Stage | When, and what happens |
| --- | --- |
| **Wayfind** | *The work is more than one session can hold and you do not know where to start.*<br>A map of decision tickets, resolved one per session by interview, prototype or research, until nothing is left to decide. |
| **Decide** | *What to build is still open.*<br>`grill` asks one round of questions at a time, each with a recommended answer, and looks up facts itself. A prototype settles a choice an experiment can decide, and an investigation answers how the code works. |
| **Decompose** | *What to build is settled and is to be split.*<br>Tickets with blocking edges and how each is verified, on your tracker or as local files. |
| **Build** | *There is a change to make.*<br>The playbook that matches (bug fix, refactoring, perf issue, and 4 more), followed through verification. |
| **Ship** | *There is a change to land.*<br>Opens the PR, watches it to green, lands a verified stack, or runs the whole queue on autopilot. |

Each playbook ends by naming the one that comes next. Autonomous run and Worktree cleanup work at any stage.

`/empstack:<name>` runs a skill by hand (for `adaptive-autocompact`, type `/empstack-adaptive-autocompact`), and `/empstack:help` answers questions about empstack. `/empstack:language <language>` turns on the [reply-language check](docs/features.md#reply-language-check). [Playbooks and skills](docs/playbooks-and-skills.md) lists them all.

## Use GPT and Gemini

Connect each once, under `Switches` → `GPT and Gemini` at the bottom of the sidebar (`/empstack-sidebar` opens it). Later sessions stay connected. A Codex you already signed in to, or a key in `GEMINI_API_KEY`, is connected with no press. This needs Claude Code 2.1.346 or newer.

| | What you need | How to connect |
| --- | --- | --- |
| **GPT** | A ChatGPT account. Use counts toward its Codex limit. | Press `Connect` beside `gpt` and sign in on the page that opens. Without the Codex CLI, the button is `Install Codex and connect` and installs it first (about 500 MB). |
| **Gemini on your Google plan**, for Gemini subagents only | A Google account, on a plan or free. Use counts toward its Antigravity limit, not credits. | Press `Connect` beside `gemini (subscription)` and sign in on the page that opens. Without Google's Antigravity CLI, the button is `Install Antigravity CLI and connect` and installs it first (about 330 MB). |
| **Gemini** | A Gemini API key, billed by Google beyond its free part. | Press `Connect` beside `gemini (API key)`, then make a key on the Google AI Studio page that opens and copy it; empstack picks it up from the clipboard. A working key already on this computer is used instead. |

Then name the model where you want it:

- **This conversation:** `/model gpt-6-luna` or, with an API key, `/model gemini-helium`. The terminal's `/model` list shows the newest of each kind; type the name for an older one, and in the desktop app. `/model sonnet` goes back to Claude.
- **One subagent:** ask in words, such as "have a GPT subagent review this change".
- **Every subagent of one kind:** set its switch in `~/.claude/empstack/switches.md`, such as `bug reviewer: gpt high`.

Before you start:

- You still need a Claude sign-in. When GPT or Gemini cannot answer, Claude does and says why; `claude fallback: off` shows the error instead.
- The whole conversation goes to OpenAI or Google, including the files read. Google may use what you send with a free key to improve its products, so use a key with billing for private work.
- A free Gemini key can reach its daily limit within one small task.

[GPT and Gemini models](docs/features.md#gpt-and-gemini-models) has the rest: default models, compaction, limits and how keys are kept.

## A smaller first request

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/tokens-en-dark.svg">
    <img src="assets/tokens-en-light.svg" width="480" alt="First request in an empty folder: prompt tokens of Claude Code alone and with empstack, from a terminal and from the desktop app's shell. The numbers are in the table below.">
  </picture>
</p>

This is what a request carries before your work starts, not the total cost of a task. Playbooks and subagents add tokens as they run. Every number in these docs comes with how it was measured.

<details>
<summary>How it was measured, and how to repeat it</summary>

| Prompt tokens of the first request in an empty folder | From a terminal | From the desktop app's shell |
| --- | ---: | ---: |
| Claude Code alone | 26,742 | 42,670 |
| Claude Code with empstack and `empstack:slim` | 12,856 (52% less) | 14,846 (65% less) |

Claude Code CLI 2.1.353, Haiku 5.5 at low effort, 2026-12-19, no user settings or MCP servers. Five runs of each, one at a time, gave the same count. Both columns are the CLI. A shell the desktop app opens sets `CLAUDE_CODE_ENTRYPOINT=claude-desktop`, and Claude Code then loads more tools, such as `Artifact`. A session in the app itself was not measured.

Clone this repository, then run both lines from an empty folder and add up `input_tokens`, `cache_creation_input_tokens` and `cache_read_input_tokens` under `usage`.

```sh
echo "Reply with the single word OK." | claude -p --model haiku --effort low --max-turns 1 --output-format json --setting-sources project,local --strict-mcp-config --no-session-persistence
echo "Reply with the single word OK." | claude -p --model haiku --effort low --max-turns 1 --output-format json --setting-sources project,local --strict-mcp-config --no-session-persistence --plugin-dir /path/to/empstack/plugin --settings '{"agent":"empstack:slim"}'
```

</details>

## Built on

- [pstack](https://github.com/cursor/plugins) by Lauren Tan does the work: the playbooks, principles, verification, review panels, PR handling.
- [Matt Pocock's skills](https://github.com/mattpocock/skills) do the planning: the interview, wayfinding (a map of decision tickets for work too big for one session), the spec, the tickets, the glossary and ADRs, cited research.
- [TokenEconomizer](https://github.com/microsoft/TokenEconomizer) by Microsoft cuts what each session costs: it learns which tools a repository never uses and stops loading them, and it redirects a turn stuck in a loop.
- empstack's own hooks keep the work honest and short: a loop guard, finish checks, compaction handoffs, model routing, and a git-ignored `.empstack/` folder for throwaway files.

## Docs

| Page | What is in it |
| --- | --- |
| [Features](docs/features.md) | Everything that runs on its own, its switches and its measurements. |
| [Reference](docs/reference.md) | Every switch, what leaves your computer, and what spends money or plan use on its own. |
| [Playbooks and skills](docs/playbooks-and-skills.md) | All 17 playbooks and 56 skills, and what starts each. |
| [Development](docs/development.md) | How empstack is built, the repository layout, tests, and porting from upstream. |
| [Changelog](CHANGELOG.md) | What each release changed. |

Found a bug or have an idea? [Open an issue](https://github.com/jueyi6/empstack/issues/new/choose). Report a security problem privately, as [SECURITY.md](SECURITY.md) says.

## Updating

Turn on auto-update for the empstack marketplace under `/plugin` → Marketplaces, and Claude Code fetches each release. To update by hand:

```sh
claude plugin marketplace update empstack
claude plugin update empstack@empstack
```

An update applies to new sessions.

<details>
<summary>Version numbers, and getting a fix before the next release</summary>

A release is a new `version` in `plugin/.claude-plugin/plugin.json`, and Claude Code updates the plugin only when it changes. The version is the pstack version empstack is ported from, such as `0.15.49`; a release of empstack's own changes on the same pstack version adds a number, `0.15.49.1`, `0.15.49.2`.

A fix that lands between releases goes to new installs at once. An existing install gets it with the next release, or sooner if you update the marketplace and reinstall. Without the first line, the old copy is installed again. `--keep-data` keeps the plugin's data folder: a kept Gemini key, the Codex empstack installed, usage totals and skill check results.

```sh
claude plugin marketplace update empstack
claude plugin uninstall empstack@empstack --keep-data
claude plugin install empstack@empstack
```

</details>

## Removing empstack

Some of what empstack set up stays after an uninstall, and part of it can only be undone while empstack is still installed. So before you uninstall:

1. If you ever used `mcp idle`, set it to `off` in the sidebar, wait until its row says `(restart the desktop app)`, and restart the Claude desktop app. This points your desktop MCP servers at themselves again. `untouched` does not: it leaves them pointing at a file in `~/.claude/empstack`, and once that folder is deleted none of them starts.
2. If GPT or Gemini is connected, go back to a Claude model with `/model sonnet`, then press `disconnect` beside each. This takes their rows out of the `/model` list and deletes a kept Gemini key.
3. If you saved autocompact sizes, set those rows to `auto`, or they stay in `~/.claude/settings.json` under `modelSettings`.
4. If you ever pressed `allow` beside `nested sessions start sessions`, press `forbid`. This takes empstack's sentence out of `autoMode.allow` in `~/.claude/settings.json`, which otherwise goes on telling auto mode to let Claude start sessions.
5. If setup made `empstack:slim` your main agent, remove the `"agent": "empstack:slim"` line from `~/.claude/settings.json`.

Then run:

```sh
claude plugin uninstall empstack@empstack
claude plugin marketplace remove empstack
```

After that you may delete:

- `~/.claude/empstack`: your switches, your overlay rules, your secret masking list, empstack's memory and the MCP proxy. Only after step 1. Without empstack nothing on that list is hidden any more.
- `~/.tokeneconomizer`: what TokenEconomizer learned about your repositories.
- `.empstack/` in your projects: throwaway files. Look for a plan you still want first.

A skill the security check turned off stays off until you rename its `SKILL.md.off` back to `SKILL.md`.

## Credits and license

pstack is © Lauren Tan, Matt Pocock's skills are © Matt Pocock, and TokenEconomizer is © Microsoft, all MIT. Their license texts are in [`plugin/licenses/`](plugin/licenses/). The merge, the rewrites, the hooks and the tools are © jueyi6, [MIT](LICENSE).
