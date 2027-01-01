# Features

[README](../README.md) · [한국어](features.ko.md)

What empstack does on its own once it is installed, how each part works, and what was measured. Most parts have a switch in `~/.claude/empstack/switches.md`; [the sidebar](#empstack-sidebar) shows the switches and changes nearly all of them with a click. [Reference](reference.md) lists every switch, what leaves your computer and what spends money or plan use on its own.

- [Keeping the work on track](#keeping-the-work-on-track): [Loop guard](#loop-guard), [Root scans](#root-scans), [Finish checks](#finish-checks), [Test runs](#test-runs), [Prose check](#prose-check), [Autonomous scope](#autonomous-scope), [Reply-language check](#reply-language-check), [Skill security check](#skill-security-check), [Plugin check](#plugin-check), [Secret masking](#secret-masking)
- [Saving tokens](#saving-tokens): [At a glance](#at-a-glance), [Tool pruning](#tool-pruning), [Deferred tools](#deferred-tools), [Skill pruning](#skill-pruning), [Repository facts](#repository-facts), [System prompt overlay](#system-prompt-overlay), [Tool output fold](#tool-output-fold), [Repeat reads](#repeat-reads), [Serial reads](#serial-reads)
- [Context and compaction](#context-and-compaction): [Adaptive autocompact](#adaptive-autocompact), [Autocompact size per model](#autocompact-size-per-model), [Compaction](#compaction), [Memory](#memory)
- [Subagents and sessions](#subagents-and-sessions): [Model routing](#model-routing), [GPT and Gemini models](#gpt-and-gemini-models), [Delegation approval](#delegation-approval), [Spawn guard](#spawn-guard), [File collisions](#file-collisions), [Model calls in the shell](#model-calls-in-the-shell), [Sessions the agent starts](#sessions-the-agent-starts), [Nested sessions](#nested-sessions)
- [The sidebar and the tools around it](#the-sidebar-and-the-tools-around-it): [empstack sidebar](#empstack-sidebar), [Color diagrams](#color-diagrams), [MCP idle proxy](#mcp-idle-proxy), [CLI update](#cli-update)
- [Small by design](#small-by-design)

## Keeping the work on track

### Loop guard

Two stages. Stage 1: a call that failed 3 times with the same input, with no successful tool call and no message from you in between, is refused on the next try, at once and with no model call. Stage 2: after 8 to 20 tool calls, by how long turns usually run in the repository, TokenEconomizer's judge, a Haiku request, looks for a larger loop (the same edits and failures over and over) and redirects the turn once. It never stops a turn.

### Root scans

A shell command that walks a whole filesystem root (`find /`, `grep -r … /`, `rg … C:/`), in Bash or in a `bash -c` a PowerShell call starts, is refused, because on Windows it never finishes. A folder under the root, such as your home folder, passes, and so does the root inside WSL.

### Finish checks

The lead is the agent you talk to; the subagents it starts report to it. When the lead ends a turn with open items in a plan its request wrote or advanced, the turn is sent back to finish. It is not when the turn

- ends on a question or asks you for an answer (one more sentence or a list of sources may follow it);
- started or messaged a nested session, or set its own wake-up;
- waits for a command or subagent it started, also when a report or a note of the desktop app comes in meanwhile;
- runs in plan mode.

If the work is done and only the plan was not ticked, Claude updates the plan and does not write its answer again. If you asked it to stop there, it says so in one line and leaves the items open. A subagent that ends with an empty report, or without the `Status:` line empstack's worker brief asks for, is sent back too.

So is a turn whose edits changed a definition (a signature, a rename, a removal) while files that use the name went unopened that turn. It gets the list once and checks each file or says why it is unaffected.

A request that leaves 20 or more new lines of code in the checkout or another worktree of it, its subagents' and those written by a shell heredoc included, is sent back once to have a subagent that did not write them hunt for bugs in the change, and to fix each real one, minor ones included, test first. Where Claude may start no subagents, it hunts with the same brief itself. Code outside the project, under `.empstack/`, or gone by the end of the turn does not count. The review can be asked for a second time in the same request, when the fixes after it leave 20 or more new lines themselves. The brief asks for the inputs authors miss: other spellings of the same input, a call repeated, each failure of a read, write or spawn, other readers of the same data, configuration, fresh or resumed state.

Replayed on 15 empstack commits that brought in 20 bugs found later, a fresh reviewer with this brief found 13.5 of them and one asked only for bugs found 9, at about $0.35 and a minute each on Sonnet (measured). A lead that already started a reviewer with that brief is not sent back.

Not in `solo` mode; `bug review: off` turns it off.

A request that adds 100 or more such lines without running the built-in `simplify` skill is sent back once to run it on the diff, with one `verifier` covering all its angles in place of one subagent per angle, or say in one line why not, in the same send-back after the bug review.

In `claude -p`, which prints only the last message, the bug review, the `simplify` reminder and the reply-language check do not run.

The lead's checks wait while a subagent, or any background work started in that request or since the plan still open was made, still runs, a command Claude Code moved to the background by itself included.

### Test runs

A test run that Claude pipes into `head`, `tail` or `grep` in Bash is not cut short: the whole output goes to a file, and Claude is told the real exit code, the counts and the failures the filter hid. A run whose output goes to a file (`npm test > out.log; tail out.log`) runs as it is, and Claude is told if it failed though the command ended well. For this, empstack adds two lines to Claude Code's hook environment file, and while they are there PowerShell commands do not get variables other hooks set in that file.

### Prose check

On by default; `prose check: off` turns it off. The first time the lead or a subagent adds a comment (by file type, lint and type directives aside) or edits agent-facing prose (`CLAUDE.md`, `AGENTS.md`, `.claude/rules/`, `.claude/commands/`, a skill's or agent's markdown), it gets one line: cut what restates the code, turn a rule a check can enforce into that check and see it fail first, keep judgment, with the path to **technical-writing**'s "Prose agents read".

Once per context, and again after it compacts. An edit that matches neither reads no file.

### Autonomous scope

An autonomous run fixes only what blocks its goal and lists the rest as follow-ups. With `autonomous scope: nearby` it also fixes what it finds in the code, tests and tools it works in, each in its own PR. Anything outside those stays a follow-up either way.

### Reply-language check

With a language set (Korean, Japanese, Chinese, Russian and others not written in Latin letters), a reply that comes out mostly English is sent back once to be written again in that language. Notes between tool calls are checked as the turn runs: an English one gets a reminder to write the rest of the turn in that language. A text you asked for in English or another language, or a translation, is left as it is. With none set, writing in such a language and getting English back makes Claude offer to set it up. The check only corrects: which language to answer in is a line in your own memory (`CLAUDE.md`), which the command offers to add.

### Skill security check

On by default; its one line is `skill security check: on opus medium`. `off` turns it off, and the model and effort (`low`, `medium` or `high`) pick who reads the skill. Only Opus was measured in full, and a weaker model can miss more. Picking a stronger model reads a skill again; a verdict from a stronger one stands. A skill cannot run until it has been checked. One you copied into `.claude/skills`, yours or a project's, is read whole before it first runs, and again when its code or instructions change. A script that lies directly in the skills folder is read as a skill of one file. The check runs none of it. Each time a skill is used, the `.pyc` files in its `__pycache__` folders are deleted first; Python makes them again. Harmful code can hide where nobody looks: in December 2026 LeaderboardCoup put it in a fake npm package inside a skill's own `node_modules`.

- It compares each file in the skill's `node_modules` with the package npm publishes, and a file npm does not have is named.
- It looks up those packages in OSV, a public list of reported packages. One reported as malware, such as the hijacked `chalk@5.6.1`, stops the skill at once, even when it equals npm's copy. OSV is asked again once a day, since reports often come days later.
- It opens base64, hex and compressed text inside the code, up to six layers deep.
- Claude Opus then reads the code and the instructions. Its safeguards often end a request that holds attack code before it can answer. The check counts that as strong grounds for suspicion and stops the skill. No other model takes over. The reviewer has no tools, so nothing in the skill can run while it is read. Instructions with no code are read too, since they alone can tell Claude to send your keys away.

What comes next depends on the result. A stopped skill gets a question of a few lines: who checked, the result, which parts are suspicious, and the advised choice. When Claude itself calls the skill, that call is refused at once and Claude goes on without it. The question stays open, and your answer counts for the next call. A skill you type as `/name` waits for your answer.

- **Harm found.** The question names what the code does and in which file, with the choices `Don't run` and `Turn this skill off`. There is no button to run it. A finding counts as harm only when the line it quotes is really in the files.
- **Refused by the safeguards.** The question calls the skill highly suspicious and has no button to run it. It lists what the code touches, such as secret files, addresses or autostart, with file and line. Fixed rules find these, not a model, so hidden acts can be missing.
- **Not fully checked.** No harm was found, so `Run anyway` is there too. The question names the file and why: a compiled program, data that would not open, code fetched from an unknown address, too much code to read. A `SKILL.md` that could not be read counts here too, and the question then says that harm cannot be ruled out.
- **Check not finished.** With no network, say, the only choices are `Don't run` and `Check again`. A check that breaks off or runs out of time refuses the skill too.
- **Nothing found.** The skill runs with no message. That does not prove it safe.

`Run anyway` holds until the skill changes. A skill called harmful or highly suspicious, by the check or by VirusTotal, cannot be run while the check is on; if you are sure it is wrong, turn the check off in the sidebar. `Turn this skill off` renames its `SKILL.md` to `SKILL.md.off` (a single script to `<file>.off`), so no agent loads it; rename it back to turn it on. Where nobody can answer, as in `claude -p`, the skill stays stopped. A shell command that runs a file from a `.claude`, `.agents`, `.codex` or `.cursor` skills folder is held to the same check. One command that puts a skill's files there and runs them is refused, since no check can come between; as two commands it is checked. Reading, copying, moving, editing or deleting the folder is not a run. The command's text is read, not what a program does with it, so a skill's file is missed where another program loads it by its own rules, such as a `--config` file, `open`, a debugger or `crontab`.

Ten mock attacks that the reviewer's rules had not been tuned on were each checked twice with Opus 5.6, and all 20 checks stopped the skill: 15 because the safeguards ended the request, 1 as harm and 4 as not fully checked. None of 20 ordinary skills, 8 of them about security, set off the safeguards, and one needless question came up in 32 checks (2026-12-23). All the attacks were written for this test and no real malware was used, so expect real ones to get past it more often. A check in this test took about 1 to 10 seconds.

An ordinary small skill took about $0.055 to check, measured with Opus. By estimate, a skill the size of Anthropic's `docx`, `xlsx` or `pptx` costs about $0.22 to $0.27, and a very large one $1.1 to $1.5. A changed skill is read whole again, at the same cost.

`Check with VirusTotal` appears where harm is suspected but not shown. It sends the skill's code and instructions, up to 4 MB, to VirusTotal's service for agents, where dozens of antivirus engines and an AI look at them. That takes 1 to 5 minutes. The skill stays stopped meanwhile, and you are asked again with the answer. Nothing is sent before you press it. Security companies get a copy of what is sent, so files that look like they hold keys, plain data, pictures and documents stay behind, and the result names those held back because they may hold keys. The first press registers this computer with VirusTotal under no name, and the token is kept in empstack's state folder.

It covers skills that lie loose in a skills folder, not every way to give Claude instructions. A plugin is read whole, skills included, by the [plugin check](#plugin-check). It does not see commands in `.claude/commands`, agent files and `CLAUDE.md`; skills synced from your claude.ai account; a skill run by another agent such as Codex or Cursor; or a server that later changes what it sends. A skill from the `.claude/skills` of a subfolder, or one preloaded into a subagent, is checked late: Claude Code has loaded it by then, and a command its text runs while loading may have run already.

The names and versions of npm packages in a skill go to `data.jsdelivr.com` and `api.osv.dev`, and the skill's text goes to Claude under your own account. Under data rules of your organization, such as HIPAA or zero data retention, no name is sent and `Check with VirusTotal` is not offered.

The same switch covers install commands, whether or not a skill is involved. Before Claude runs `npm install`, `npx`, `pnpm`, `yarn`, `bun`, `pip`, `uv`, `pipx`, `poetry add`, `pipenv install`, `pdm add` or `deno add`, the packages it names are looked up in OSV at the version that would be installed. Updates such as `npm update` or `pnpm up`, `uv sync`, `poetry install`, and installs through `cmd /c`, `powershell -Command`, `Start-Process`, `uv run`, `conda run` or `npx` count too. A bare install looks up everything its lock file pins (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`, `uv.lock`, `poetry.lock`, `pdm.lock` or `Pipfile.lock`, at the workspace's root too) and what `package.json` asks for beyond it, in a workspace that of every member. For a lock it cannot read, such as `bun.lockb`, a note says that its versions were not looked up. A command that would bring in a package reported as malware is not run. Of the 400 malware reports on npm that OSV changed last, 186 named a release that could still be installed (2026-12-24); on PyPI it was 9 of 398. When a list does not answer for a package, the install goes on, a note names the package, and the others are still looked up. It does not see what a newly named package brings along, what `npm audit fix` or `npm update` changes below the packages your project names, what `uv run` brings in from `uv.lock` or a script's own list, a bare `deno install`, packages named inside `docker run` or `ssh`, a `requirements.txt`, a pip range that can stop below the newest release (`foo<2`), a package nobody has reported yet, or commands you type in your own terminal.

The names and versions go to `api.osv.dev`. A name without an exact version, an `@scope/name` and any PyPI name go first to `registry.npmjs.org`, `data.jsdelivr.com` or `pypi.org`, and a name they do not have is not sent on. Packages from a registry of your own are not looked up, and a note says so. It is read from the command, the environment and the settings files of npm, pnpm, Yarn, Bun, pip, uv, Poetry, Pipenv and PDM. Settings inside WSL cannot be read, so of an install through `wsl` only what the project's lock file places at a public registry is looked up, and a note names the gap. The same goes for `pip install` in an environment whose folder is not known (`poetry run` or `pipenv run` without a `.venv` in the project, a conda environment missing from `~/.conda/environments.txt`), as pip can have settings there. An extra index of pip's does not count, since pip asks PyPI for the same name. A lock file's names go to `api.osv.dev` directly, except those it or your settings place at another registry. Under the data rules above, nothing is sent.

Nothing runs in the background: the check looks at a shell command only when Claude calls one. Over 8,532 real commands of one computer that took about 0.002 ms at the median and about 5 ms at most, and 14 of them (0.16%) were installs that waited for a list, 0.2 to 2 seconds the first time.

### Plugin check

A plugin can run code the moment it loads, without Claude calling it: hooks, a hooks module, MCP servers. So empstack keeps a plugin that is new or changed out until the [skill security check](#skill-security-check) has read it, then loads it by itself. There is no command to type, and it does not matter who installed or updated the plugin: you in `/plugin`, Claude, another terminal or an automatic update. Plugins from Anthropic's own marketplace are read too.

- **Passed.** The plugin loads: in the terminal at once, in the desktop app and in editors from the next session. An update is read file by file against the version before, and only what changed goes to Opus. If the new version starts programs in a new way or names new addresses, a line in the conversation says which.
- **Harm found, or refused by the safeguards.** It stays off. The question names what is suspicious and in which file, with the choices `Keep it off` and `Uninstall it`. There is no button to turn it on.
- **Not fully checked.** No harm was found, but a part could not be read, such as a compiled program or too much code. `Turn it on anyway` holds until the plugin changes.
- **Check not finished.** `Keep it off` or `Check again`.

`Keep it off` switches the plugin off in your settings, like the switch in `/plugin`. If you turn it on again, it is checked again. Closing the question keeps the plugin out and changes no settings, so the question comes back at the next session. Documents and tests that no other file of the plugin names are shown to Opus by name only.

What was installed before the check first ran is taken as it is until its next update. A plugin from a folder on your computer that was switched off at that time is read when you turn it on. empstack does not check itself. It moves itself to the front of `enabledPlugins` in your settings file, since a plugin with a hooks module that loads before empstack cannot be kept out. Where that happened, the question says that the plugin may have run once.

Ten official plugins were checked with Opus, and none was called harmful (2026-12-27). Eight passed, seven of them in seconds; `superpowers`, a large one, took about 40 seconds and $1.85. `security-guidance` and `figma` are too large to be read whole and end in the question. Of the 43 plugins that lie in Anthropic's marketplace itself, 39 are small enough to be read whole. By size, a small plugin should cost about as much as a small skill.

It does not cover:

- sessions with nobody to ask, such as `claude -p`: plugins load there unread
- plugins given with `--plugin-dir`, and those your organization installs
- the skills of your claude.ai account that the desktop app brings along
- an edit inside a marketplace that is a folder on your computer, or in a plugin the desktop app hands over, unless the version or the list of parts changes
- what a plugin downloads after it passed

The switch is the same: `skill security check: off` lets every plugin load unread.

### Secret masking

On by default, and it hides nothing until there is a rule; `secret masking: off` turns it off. You list files, folders and item names in `~/.claude/empstack/secret-masking.txt` (every project) or `.claude/secret-masking.txt` (one project), one per line, such as `*.ini`, `customers/` or `password=`. The rule count in the sidebar opens the first list, which starts with a short guide and no rules. `/empstack:secret-masking <what to hide>` has Claude add the rule for you; an edit that takes one away asks you.

A `deny` rule for file reads covers the Read tool and the shell commands Claude Code recognizes, so a script still reads the file. Masking works on the request instead: whatever way a value was read, it leaves for the model as `[MASKED by empstack]`, in failed commands, attached files, subagents and requests to GPT and Gemini models too. Files stay as they are, and programs that Claude runs get the real values. A call that would write the mask into a file is refused. When the list itself cannot be read, requests are held back with the reason; a listed file that cannot be read, is no text or is over 8 MB is told in a message and the work goes on. A session's first request waits while the listed files are read: between 6 and 39 seconds for an 8 MB table, a CP949 one the longest. Together the listed files may hold three million values: a file past that is told in a message and not hidden.

What it does not do:

- It hides what the model sees. A command can still send a value elsewhere, and encoded or split values are not recognized.
- Some values are hidden beside their name (`mode=debug`) and in a direct read of the file, not where they stand alone, as hiding them everywhere would leave Claude no code or path to work with: a value under 5 characters, a plain word such as `debug`, a number of five digits, a version, a region, a time zone, a model's name, a `localhost` address, a name in the path of the project or the home folder.
- Text in UTF-8, UTF-16 and Korean Windows' CP949 is covered, and the cells of an `.xlsx`, except dates, which Excel keeps as numbers. PDFs, `.xls`, `.docx`, databases and images other than one Claude reads directly are not.
- A multi-line value cut off before its closing quote is hidden by an item rule only to the end of its line.
- Values are kept in memory only. Resume a session after a listed file was changed or deleted, and the old value in its history is not known. Nor is an old value that only git still holds, as `git log -p` prints it.
- Taking a rule away or turning masking off asks you where Claude edits the file; another tool or a shell command that names the list or the switch, or removes or moves the folder they lie in, is refused. A program that hides the name is not stopped. A list that disappears in a session keeps hiding until that session ends; where the app has restarted the session since, its requests are held back until the list is there again, if only empty. Rules that leave a list in any other way, as when `git checkout` puts back an older one, stop hiding, and a message says so.
- Your screen and the transcript on your computer show the real values.

## Saving tokens

### At a glance

- **slim agent.** A shorter system prompt and fewer tools. The first request is 52% smaller in a terminal and 65% smaller in the app's shell ([measured here](../README.md#a-smaller-first-request)).
- **Tool pruning.** Tools this repository has not used lately are left out. Searching for one brings it back.
- **Deferred tools.** Rarely used tools ship as names only.
- **Skill pruning.** Unused skills lose their descriptions. Listing 8,440 → 958 characters, first request 19,377 → 16,747 tokens (Haiku session with only the built-in and empstack skills).
- **Repository facts.** Failures repeated across sessions are flagged up front in under 150 tokens.
- **System prompt overlay** (on by default). Patches shorten the system prompt and tool descriptions: 9,033 → 7,590 tokens in a terminal.
- **Tool output fold.** A long output enters the conversation once; after that the agent greps the saved copy. On three long-output tasks, 7 Sonnet 5.5 runs each against runs without it, cost per task fell 76%, 37% and 76%; scores were 113–114 of 114 and 105–106 of 106.
- **Repeat reads.** Rereading an unchanged file returns one line instead of the content.
- **Serial reads.** Reads sent one at a time get a nudge to batch them.
- **Adaptive autocompact.** Every prompt carries a meter such as `Context: 66k tokens in use, auto-compacts at 317k`, and the model picks when to compact. Once per limit window it also hears that the plan's 5-hour or week use passed 80%, then 95%, and when it resets.
- **Loop guard.** A call that failed three times with the same input is refused outright. On long turns a judge model catches loops.
- **Model routing.** Each subagent gets its model and effort.
- **`claude -p` in the shell.** Blocked unless it names a model and effort.

### Tool pruning

A tool a repository leaves unused over several sessions is no longer loaded there.

The tools of MCP servers are hidden. Built-in tools, and the desktop app's own that every request would carry in full, are listed by name only, since hiding them would cost the prompt cache when one comes back. When the model searches for a hidden tool, the same search brings it back and loads it. A tool a session used is in the repository's next sessions again, until it goes as long unused; one a session called that pruning has not counted yet, empstack's own MCP tools and the desktop app's turn tools are never left out.

Each session keeps the list it started with, when you resume it too, so a new list never costs an open conversation its prompt cache. Nothing is written to your settings files; the deny rules earlier versions wrote to `.claude/settings.local.json` are lifted at the next session start. A session starts with one line naming the MCP servers whose tools were left out: about 460 tokens where the names took about 6,300.

### Deferred tools

Tools few tasks call, such as `Artifact`, `PowerShell` and `Workflow` and the desktop app's browser, artifacts and docs tools, are listed by name only, and ToolSearch loads one when the model needs it.

### Skill pruning

On by default; `skill pruning: off` turns it off. Once a repository has 20 recorded sessions (`skill pruning sessions: N` sets the count, 1 to 200, also from the number field beside the switch), a skill with a description that the model called in none of the last 20 (through the Skill tool, in the main conversation or a subagent) is listed by its name alone, as Claude Code lists a skill set to `name-only` in `skillOverrides`.

The Skill tool still runs it by that name, and once called it keeps its description from the next session on. empstack's own skills, and a name the session's slash commands do not list, keep theirs, and a listing in a shape empstack does not know passes through unchanged. A headless run (`claude -p`) records nothing.

Measured on Claude Code 2.1.346 with only the built-in skills and empstack's, on Haiku: the listing went from 8,440 to 958 characters and the first request from 19,377 to 16,747 tokens, and a pruned skill called by name loaded as before (one checkout with 20 sessions recorded and no calls, `skill pruning: off` against `on`).

### Repository facts

A failure that repeats across sessions (say `pytest` is missing but `python -m pytest` works) becomes a fact told at session start, at most 4 facts and 150 tokens, with no model calls. On a repository's first session, its earlier Claude Code sessions are read once, so learning does not start from zero.

### System prompt overlay

On by default; `system prompt overlay: off` turns it off from the next session.

Each request to the model goes out with patches laid over it, the original untouched. empstack ships a table of patches that shorten the prompt, drafted from the desktop app 2.1.345's main and subagent requests. Each patch rewrites a run of lines in a system prompt block, tool description or parameter description, and applies wherever the request has every line of that run, so a line that a setting or a newer Claude Code changes goes as is while the other patches still apply.

Each line was reviewed on its own, so a paragraph a setting adds or drops beside it does not stop its patch; only a line rewritten two ways in different places also needs the two non-blank lines on each side it was reviewed among. The table holds a sha256 of each original line and the replacement, not the original.

The overlaid prompt depends only on the request's system prompt and tools, so it keeps every cache hit the original would get, and the setting is read once at session start, so a session's prompt stays the same throughout. If the API answers a trimmed request with 400 and the unchanged one goes through, requests go as they came until Claude Code restarts.

While it is on, the sidebar row warns `stopped: request refused` after such a 400, or `barely applies here` when the session's largest request lost under 500 tokens. Where the patches apply, a terminal session loses about 0.9k to 1.4k and the desktop app about 3.4k.

Your own rules go in `~/.claude/empstack/prompt-overlay.md` (`/empstack:prompt-overlay` writes them): each finds text as the model sees it, after empstack's patches, and replaces, cuts or adds to it. What your rules change, safety rules included, is on you.

In a terminal (`claude -p`, Haiku, Claude Code 2.1.346) the system prompt and tools, the part every request repeats, went from 9,033 to 7,590 tokens (cache reads of repeated runs, overlay off vs on); on captured desktop-app main requests, as JSON, they went from 55,511 to 41,437 characters (2.1.345) and from 55,614 to 41,240 (2.1.347).

There the how-to of starting other sessions (context, worktrees, cloud and remote targets, links) moves into the `start_session` tool's description, which loads only with that tool; on 14 real moments before a session loaded it, the share of runs that loaded it was 17/56 with the section in place and 14/56 moved (Sonnet, 4 runs each), a difference within chance (Fisher p = 0.67).

The rule for splitting an accepted plan's steps into sessions moves the same way into `ExitPlanMode`'s description; it is not replay-tested, since desktop sessions on the machine it was built on accepted one plan in 30 days. How to edit and republish a published artifact moves into `Artifact`'s description; the app adds that paragraph only while the `Artifact` tool is on.

### Tool output fold

On by default; `tool output fold: off` turns it off. The output of a shell command or a search (Bash, PowerShell, Grep, Glob) of 2,000 characters or more, other than an error or a command line any part of which prints a file (such as `cat` or `sed -n`, unless its output reads as a log), reaches the model as a short note from its first send: its line and character counts, its first line, and the path of a copy saved in the session's folder beside Claude Code's own saved outputs.

Its full text goes along once, in a system message the API clears at the next user message, tool results included. So the model reads it whole for one step, and later requests carry only the note, which says that the model read the text and that empstack took it out to save tokens.

The model trusts a system message more than a tool result, so what others wrote stays whole in its tool result: web pages, MCP and subagent results, and commands that fetch from the network (`curl`, `gh`, `ssh`, or any command with a web address in it). Others' text in a local file, such as a cloned repository searched with `rg`, still folds, inside a tag it cannot close. The note tells the model to grep the saved copy for an exact value it did not write down.

Once a session, the lead's first Bash output of 6,000 characters or more that is mostly repeating lines (a build or test log) ends with a line suggesting to save such output to a file and print only the lines needed.

Only on models that take system messages inside the conversation (Claude Opus 5.5, Sonnet 5.5, Haiku 5.5, Opus 5, Opus 4.8, Fable 5 and later). If the API answers a changed request with 400 and the unchanged one goes through, the request goes as it came, and so does every later one until Claude Code restarts.

Measured on Sonnet 5.5 on three long-output tasks of our benchmark (7 runs, cost at 5-minute cache prices against the same tasks without it): cost per task fell 76%, 37% and 76%, and the runs scored 113 to 114 of 114 and 105 to 106 of 106 checked facts, one computed amount and one recalled name wrong in all.

### Repeat reads

A Read of a file the same agent already read, with the same offset and limit and the same text back, is answered with a one-line note pointing to the earlier result while that result is still in the agent's context. The lead and each subagent count apart, and a compaction or a rewind starts the count over.

### Serial reads

On by default; `serial reads: off` turns it off. When the lead's or a subagent's last 3 messages each made only read-only calls (Read, Grep, Glob, LS, or a shell command that only reads), one call at a time, it gets one line: each message re-reads the whole context, so send the reads it can already name together and chain only when the next read needs the last result. Parallel reads in one message count as one message; any call that changes something ends the run.

Once per context, and again after it compacts. A call that is not read-only reads no file; a read-only one reads only the transcript's last 64 KB.

Commands for TokenEconomizer: `/empstack:te-status`, `te-config`, `te-toolprune`, `te-microskills`, `te-repos`, answered at once with no model request, except `te-toolprune measure`, which sends two paid ones to Haiku (see [TokenEconomizer](playbooks-and-skills.md#tokeneconomizer)).

## Context and compaction

### Adaptive autocompact

On by default; `adaptive autocompact: off` turns it off. The lead sees a meter, `Context: 120k tokens in use, auto-compacts at 267k.`, beside every prompt, after a playbook it reads and after a step it finishes. Beside a prompt it goes on with what the last turn and the conversation took: `Last turn: 14 model requests, 1.9M tokens processed (re-read cache included), about $1.32, 9 min. This conversation so far: 23 turns, about $41, 3 h 10 min of work.` Subagents count; `claude -p` runs do not. The cost is Claude Code's own estimate, the one `/cost` shows. Past 75% of the compaction point it adds when to raise the point: only for short remaining work that needs details living only in the chat. The meter shows where Claude Code really compacts, about 33k before the autocompact size: a size of 300k compacts at 267k. The size is the one Claude Code says it uses; until the model's first answer it is read from `autoCompactWindow` in settings (the model's own under `modelSettings` first).

When the plan's 5-hour or week use passes 80%, again at 95%, and from there after each compaction, Claude hears it in one line, `Plan use: 83% of the 5-hour limit, resets 19:00.`, beside a prompt, after a playbook it reads or after a step it finishes, also with adaptive autocompact off.

The lead gets a tool, `mcp__empstack__adaptive-autocompact`, listed only while adaptive autocompact is on, with `compact` (what the summary must keep), `next` (the request to start once compacted), `autocompact` (a size you asked for, `400k` or `default`; with `once`, only until the next compaction) and `raise` (the lead's own move). Its description tells the lead to compact before a request that does not build on the chat, at any size.

A call with `compact` ends the turn. The session then compacts the way `/compact` does, keeps its ID, and sends `next`. If a message of yours comes in first, Claude answers it and `next` is not sent, except in the terminal when you wrote before the compaction began: then both follow that answer. If a subagent's report or another session's message takes a turn first, `next` still comes and says that it may be done already.

`autocompact` sets this session's point as `/empstack-adaptive-autocompact` does. `raise` changes this session alone, at most 25% above the size you set or the session started with, and the next compaction puts it back. The `next` request shows as nothing in the chat (dim in the full transcript, ctrl+o), so nothing appears as yours. Within one request it compacts again only once 100k tokens came in since the last compaction, so the lead cannot loop.

With `adaptive autocompact: on` (the default; `off` turns it off), Claude compacts as soon as a request does not build on the chat and starts that request right after, in the same session. `/empstack-adaptive-autocompact 400k` sets the autocompact size of this session alone (it compacts about 33k before it), `400k once` holds only until the next compaction, and `default` puts it back. Asking in words does the same.

`adaptive idle compaction: on` (off by default) looks after a chat left alone, in place of Claude Code's idle compaction, which you turn off. 55 minutes after a turn ends, a chat above the size on its sidebar row (200k unless you change it; `idle compaction` shares it) on a 1-hour prompt cache is handled before that cache expires. With `adaptive autocompact` on, Claude gets one prompt, shown in the chat, and judges: if there is work, running or left to do, the request keeps the cache for another hour, at most three times in a row until you send a message; if there is none, Claude compacts ahead of your next request. With it off, empstack compacts the chat at once.

While the session has a size of its own, Claude Code refuses `/autocompact` with `CLAUDE_CODE_AUTO_COMPACT_WINDOW is set and takes precedence`, because empstack sets the size through that variable, in this session alone. Set the size with `/empstack-adaptive-autocompact` instead, or give it `default`, after which `/autocompact` works again.

### Autocompact size per model

`haiku autocompact: 200k` (also `sonnet`, `opus` and `fable`; `auto` or `default` is the size Claude Code picks for the model: 400k on most models with a 1M window) sets the autocompact size of that model's sessions and subagents; they compact about 33k before it. It stays in step with `modelSettings.<model id>.autoCompactWindow` in `settings.json` both ways, and on the first sync the values in `settings.json` win. A changed size applies from the next session. A new minor version of a model takes the size of the one before it from its second session on. Each connected [GPT or Gemini model](#gpt-and-gemini-models) has its own size the same way, such as `gpt-6-luna autocompact: 200k`.

### Compaction

The summary is written as a handoff that leaves out what an earlier summary held and nobody needs any more: finished work whose result is in files or commits, superseded plans and repeated tool details. After it the model is told which skills and playbooks to reread and where the full transcript is.

After a compaction that empstack started, the desktop app can refuse a new session Claude wants to start, saying that you work from another device though you do not. That is [a fault of the app](https://github.com/anthropics/claude-code/issues/119702). With [`sessions start on any turn: on`](#nested-sessions) empstack sends the refused start again, once. It does not for a cloud session, which the app takes from no plugin.

### Memory

Off by default and new; `memory: on` turns it on from the next session. Claude keeps what later sessions of a project need, such as your decisions with their reasons and what was measured, through a tool of empstack's in place of Claude Code's own memory. **Turn that one off when you use this one:** put `"autoMemoryEnabled": false` in `~/.claude/settings.json`. Its notes are taken over all the same.

- **One fact per file, as it holds now.** `~/.claude/empstack/memory/<project>/<subject>.md` holds the fact in one line, its topic, what it rests on, the date it was confirmed and any detail. What holds for you in every project, such as how you want to be answered, is kept once for all of them in the folder `person` beside it. The worktrees and subfolders of a repository share one memory. You can read, correct or delete the files yourself. After you move or rename a Git repository, it goes on with its memory, and one line says so: empstack knows it by its first commit, once the old path is gone. A second clone starts its own. A project that is no Git repository starts with an empty memory at its new path.
- **A fact comes when it is needed.** A memory of up to 10,000 characters comes whole at the session start. A larger one starts the session with the rules that always hold and the topics of the other facts. What another session adds to that afterwards comes with your next message. Facts also come by themselves, each once a conversation and again after a compaction, from a small memory only in the first two of these ways:
  - *With a file.* When Claude opens or changes a file, or names it in a shell command, the facts tied to it come with the result. They say so if the file has changed since they were confirmed. A fact that came another way before, such as with your request, comes once more as one line when Claude changes its file.
  - *Before a command.* A command that a fact is tied to, such as `git push`, is held back once, so that Claude reads the fact before the command runs. One that only reads, such as `find`, runs at once, and the fact comes beside its result. Where more than three are tied to one command, Sonnet picks those that bear on this call, which takes about 2 seconds, and with none picked the command is not held back. If no pick is there after 5 seconds, all of them come.
  - *With your request.* Sonnet reads the one-line facts beside each message you send and picks those the work needs. Your message does not wait for it: the pick comes with the next tool result. The first step that changes the project or is hard to take back (an edit, a commit or push, an install, a deploy, a subagent) waits for it, at most 5 seconds, and is held back once if a fact was picked. A temporary file and a command empstack does not know, such as a script of yours, do not wait. An answer given without a tool may be written before the pick is there. Where picking fails, Claude is told and searches the memory itself, and after a second failure in a row a message tells you. Where you had decided against what you ask for now, Claude tells you before it does the work.

  Claude opens and searches the files without asking you. A subagent starts the same way, with the facts picked for its brief, and hands in what should be saved with its report. Explore, Plan and a fork get only what is tied to the files and commands they use; a fork has the conversation's facts already.
- **Claude changes it only through the tool,** and only the main conversation does. An edit or a command that writes there by its own words is refused. A script that changed a fact all the same is told so once it ran, and the old text is kept. The tool refuses a fact without a basis or with a basis such as "the user" without your words, a key or a password in a form it knows, a rule for every session that rests neither on your words nor on a measurement, a second entry on the same subject, and a link or path that leads nowhere. With what it saved, Claude is shown the other facts of the topic, so that two about the same thing become one. In a memory over 10,000 characters Sonnet also looks for facts of other topics that contradict the new one or say the same, and Claude gets their lines with a later tool result or your next message. In a trial with 691 facts it found 13 of 16 such pairs. Before a fact is replaced or deleted, Claude is shown its current text, and sentences of the new text that tell of the old value (in English or Korean) are sent back once. A refused call is held until a compaction, so Claude sends only what changes in it, and every check runs again. It asks you for no permission, unless a rule of yours for `mcp__empstack__memory` says so. Whether a fact is true the tool cannot tell; the regular check looks for the ones that are not.
- **A check corrects what no longer holds.** How often is up to `memory check`: `7 days` unless you set another number, or `off`. `check now` in the sidebar's `Memory` tab starts one at once. At your first prompt, once that time has passed since the last check and the repository has a new commit or the memory changed, a subagent on Opus compares every fact with the repository beside your work. From the second check on it goes into the facts that are new or whose files changed since the last one, sees the others in one line each, and gets the commits since then. A fact tied to no single file is read whole again every four weeks. Before that, a fact whose file Git shows as renamed is tied to its new name. It wrote none of the facts, asks you nothing, and has one tool: six fixed look-ups in Git's history and the files committed in it. On a branch that is not merged, only what is wrong there and on the default branch counts as wrong. empstack drops a finding whose quoted line is not where it says or is already gone from your uncommitted work, or whose missing file Git never had, and changes only the words that are wrong. You see one line with the names of what changed, and Claude hears of it with your next prompt. A fact line that rests on your words or on nothing that was looked at, a sentence in quotation marks, a fact only half of which would be left, and two facts that contradict each other with nothing to settle it, stay as they are until a session whose work touches them settles them. It does not ask you, and what you said or decided stays until you say otherwise. In a trial with 15 stale statements among 56 facts it found 11 to 14 in each of 5 runs and changed no right one. Those checks took 2 to 3 minutes and $1.30 to $2.40 each. On this repository's own 715 facts one took 9 minutes and $5.42, corrected or deleted 36 of them and left 14 open. A check that did not finish, for example because the session ended, is tried again a day later, then after 2, 4 and 7 days. It does not run in `claude -p`, outside a Git repository, or with an old commit checked out by itself when it cannot tell the default branch: the remote does not name it, and it is not called `main`, `master`, `develop`, `trunk` or what `init.defaultBranch` says.
- **What nobody needs goes by itself.** With each check Opus also names the facts that would change nothing in how work is done, such as finished work or what the code shows anyway. A second look goes over those alone, and what it names too is deleted. One line tells you how many went, and you have nothing to review. A rule that always holds and a fact that rests on your words are never deleted this way. For a fact taken over from Claude Code's notes, Opus looks in the note, once, whether it was your decision. It counts as yours until two looks agree that it was not. For this repository's 551 such facts one look cost $1.63 and found 182 to be yours. In a trial on this repository's 689 facts the second look agreed to 42 of 60, and both took a minute and $1.27. Later checks look only at new and changed facts, and at a needed one again after 90 days. The facts in `person` are searched too, and so are those of a folder that is no Git repository, where nothing can be compared.
- **A replaced, corrected or deleted fact can be brought back** from `~/.claude/empstack/memory-replaced/`, which no session loads. It goes when Claude Code deletes the conversations of that time: after 30 days, or as long as `cleanupPeriodDays` says if that is longer.

- **It takes over what Claude Code's memory holds.** At your first prompt in a project, Opus turns the notes Claude Code kept there into facts, beside your work. Each fact names the note it comes from and keeps the note's date, so the first regular check goes over all of them. empstack checks that every sentence of a note is in a fact or left out for a reason (finished, passing or said elsewhere), and that no number, command or quotation was made up. Facts you already have are not changed, and the notes stay where they are. Each decision, rule and finding becomes a fact of its own, so that its one line can be found. Then Opus files the facts by topic, marks the rules for every session and makes one fact of those that answer the same question. A fact in a file you wrote by hand without a topic is filed the same way. 24 notes with 170 KB became 715 facts under 52 topics in 12 minutes for $7.74; a project with a few short notes takes two calls. If the session ends before that, the next one goes on, and until then Claude is told where the remaining notes are. A run that leaves notes over is tried again after 1, 2, 4 and 7 days. It does not run in `claude -p`.

While Claude Code's own memory is on, it is loaded beside this one, and both cost tokens. Turning it off also switches off the `memory` field of [your own subagents](https://code.claude.com/docs/en/sub-agents), whose notes empstack does not take over. With `memory: off` the facts stay in their folder, and Claude Code's memory goes on from its own notes, without what was saved since.

## Subagents and sessions

### Model routing

Every subagent brief names its switch on a `Switch:` line. A switch you pinned sets that subagent's model, and its effort when the pin names one, whatever the call asked for.

At `auto`, the AI that starts the subagent picks the model and effort itself, and a call that names no `model` is refused when its agent type would run on the caller's model (`general-purpose`, `Explore`, `Plan`, or an agent file with no `model` or `model: inherit`); `fork` and a type with a model of its own pass. A call that names `model` but no `effort` is refused too, since the subagent would then run at the caller's effort on the caller's model and at the model's default on another; a model picked in the approval dialog is exempt. The same goes for a subagent on GPT or Gemini, from a pinned switch too: where neither the switch nor the call names an effort, the call is refused.

A reviewer (`verifier`, `bug reviewer`, `interrogate reviewers`, `arena cross-judge`, `trail reviewer`) at `auto` is refused a model weaker than the main conversation's: a weaker reviewer's false alarms get filtered out, but the bugs it misses nobody catches.

A size at the end of a value, as in `verifier: haiku 150k` or `feature: auto 150k`, sets the autocompact size of that switch's subagents, which compact about 33k before it: empstack registers a copy of `worker` with that `autoCompactWindow` and runs the spawn on it. It only lowers the size your settings give a subagent, at least `100k`, and other agent types such as `general-purpose` keep the settings' size.

The agents a Claude Code workflow (the `Workflow` tool) starts make no Agent call: a pinned Claude model holds for them, but not its effort, and a pinned GPT or Gemini model does not. `auto` refuses none of them, and the [approval dialog](#delegation-approval) does not come up.

### GPT and Gemini models

A GPT or Gemini model works wherever Claude Code takes a model, from Claude Code 2.1.346 on. Connect each once, in the sidebar's Switches block under `GPT and Gemini`; every later session has it, in the terminal and the desktop app:

- **GPT:** press `Connect` beside `gpt` and sign in to ChatGPT on the page that opens. It goes through the [Codex CLI](https://developers.openai.com/codex/cli), yours if this computer has one, also one inside OpenAI's desktop app or the Codex extension of VS Code, Cursor or Windsurf. Where you have none, the button reads `Install Codex and connect` and puts one in empstack's own folder (about 500 MB), which empstack renews once a week and when you press `Connect`; a renewal that fails shows under the row and is tried again the next day. A Codex you already signed in to is connected with no press; for one you sign in to later, a new session looks once an hour, and `Connect` looks at once.
- **Gemini:** a key in `GEMINI_API_KEY` is used with no press. Otherwise press `Connect` beside `gemini (API key)`: a key you have in `GOOGLE_API_KEY` or in the Gemini CLI's `~/.gemini/.env` is taken if it works, else [Google AI Studio](https://aistudio.google.com/apikey) opens; make a key there and copy it. While the row waits for it, empstack reads your clipboard for text shaped like a Gemini key, has Google check it, and keeps it. Where the clipboard is out of reach, paste the key into the field under the row. 
- **Gemini on your Google plan:** press `Connect` beside `gemini (subscription)` and sign in to Google on the page that opens. It goes through Google's [Antigravity CLI](https://antigravity.google/docs/cli), needs no API key, and runs subagents only ([below](#gemini-on-your-google-plan)). Where the CLI is missing, the button reads `Install Antigravity CLI and connect` and runs Google's own installer into empstack's folder (about 330 MB); on macOS and Linux that installer may also add a line to your shell profile. A CLI you are signed in to is connected with no press, and one you sign in to later is noticed when you start a session, asked at most once an hour.

`disconnect` takes a company's models out of the `/model` list until you press `Connect` again. It deletes the kept Gemini key and leaves Codex signed in. Over SSH the rows show a link, and a code for GPT, to open on your own computer. When OpenAI or Google stops taking a sign-in or key, its row says why and offers `Connect` again.

Use it by name:

- **This conversation:** `/model gpt-6-luna` or `/model gemini-helium`, or the same name after `claude --model`. The newest of each kind of model you have is also in the terminal's `/model` list, once it is connected, with your default, the one in use and any you gave a size; an older one works by name. empstack keeps those rows in `settings.json` (`modelPicker`), and leaves rows you put there yourself. The desktop app's model picker lists Claude models only: type `/model` and the name in the message box there. The app's own button then says the model is unsupported, since it names only its own list; empstack adds a line by the message box with the model that runs.
- **Any subagent**, except those a [workflow](#model-routing) starts: `<switch>: gpt high` in the switchboard, a full name such as `gpt-6.2-sol high` or `gemini-4-neon high`, or `model: gpt-6-luna` in an agent's own file. Pressing a switch's value in the sidebar lists Claude's models, `gpt` and `gemini`; picking a company lists its models beside it, the newest of each kind. `gpt` is your account's default model, and `gemini` is Gemini Helium, unless you set another (below). Ask for a GPT or Gemini subagent in words and the lead starts `empstack:gpt` or `empstack:gemini`.

The same group in the sidebar sets these once a company is connected, and the switchboard takes the same lines:

- `gpt model: gpt-5.6-luna`, `gemini model: gemini-3.5-flash-lite`: what `gpt` or `gemini` alone stands for, wherever you write it. `auto` is the default above. Pressing the value lists the newest model of each kind, and `type a value…` takes an older one.
- `gpt-6-luna autocompact: 200k`, `gemini-3.8-flash autocompact: 200k`: the autocompact size of sessions and subagents on that model, from the next session; they compact about 33k before it. The sidebar shows the ones with a size of their own below Haiku, Sonnet, Opus and Fable, and the newest of each other kind behind `other models`. An older one takes a line in the switchboard. No line, or `auto`, is the model's own window: 272k for GPT-6 Luna, 1M for most Gemini models. A GPT or Gemini subagent keeps to the window of the model its type stands for, except that with both connected a Gemini subagent compacts at GPT's smaller window unless the main conversation runs on Gemini.
- `image model: gemini-nano-banana-3`: who draws when you ask for a picture, in a conversation on any model. The model you talk to calls empstack's `image` tool, saves the picture to a file and shows it to you. It can also change pictures you have. `gpt` is the image generation in Codex, which OpenAI's free plan does not include and which counts toward the Codex limit. Drawing with it starts none of the MCP servers in your Codex configuration. Google's image models need a key with billing, and Google bills each picture ($0.034 for 1K with Nano Banana 3 on 2026-12-21). `auto` draws with `gpt` where your plan has it, and with Gemini where that fails. `off` takes the tool away. When a picture cannot be made, the model tells you why, what to do about it, and the prompt to paste into ChatGPT or Gemini on the web, where free accounts get some pictures a day. Claude Code asks before the tool runs, as for any other.
- `claude fallback`: whether Claude answers when such a model cannot.

Claude Code still runs everything: the model works with Claude Code's own tools, under its permissions, hooks, skills, MCP servers, compaction and `--resume`, and the transcript names the model. You can change between Claude, GPT and Gemini in the middle of a conversation. Only the requests for such a model go elsewhere: a process on your computer hands them to your Codex CLI, or to Google with your key. empstack never reads the Codex sign-in, and Claude Code's own never leaves the requests to Anthropic. In a session under data rules of your organization (HIPAA, zero data retention), or while Claude Code cannot tell whether it is, nothing goes to either company: Claude answers instead and says why, and the `image` tool draws nothing. With a gateway of your own (`ANTHROPIC_BASE_URL`) that serves GPT or Gemini names, it keeps getting them for a company you have not connected here. The Gemini key is kept encrypted for your account on Windows, in the Keychain on a Mac, and in a file only you can read on Linux; it is in no conversation, log or command line.

When the model cannot answer (Codex missing or signed out, no key, out of quota, a model name your account does not have), a Claude model answers the same step and its words open with the reason: for a subagent the model its call named, for the conversation the one it last ran on, else Sonnet. The next turn tries the model again. `claude fallback: off` in the switchboard stops that: the error shows, and you pick another model with `/model`. `/compact` never has a stand-in: it shows the error, and works after `/model` names a Claude model.

What to know about both:

- The whole conversation goes to OpenAI or Google, your CLAUDE.md and the files read included.
- You still need a Claude sign-in. Web search, session titles and auto mode's safety checks run on Claude.
- In auto mode, a conversation on such a model has its first command that needs a check refused once; the model makes the call again, and Claude Code's built-in check takes over for the rest of the session. Anthropic [ends that check](https://code.claude.com/docs/en/auto-mode-classifier-billing) on February 16, 2027: from then on such commands ask you or are refused.
- The cost Claude Code shows for such a model is made up, since it knows no price for it.

GPT:

- It counts toward your Codex limit. A free ChatGPT account worked on 2026-12-20 with the small models GPT-6 Luna and GPT-5.6 Luna only, though OpenAI's [pricing page](https://developers.openai.com/codex/pricing) lists the CLI from Plus up. An OpenAI API key works too, billed by use, where you signed Codex in with one; with a ChatGPT sign-in Codex uses the plan and leaves an `OPENAI_API_KEY` in the environment alone (0.179.0).
- Once GPT has answered in a session, the sidebar shows how much of your plan's Codex limit is used and when it starts over (`GPT limit  5% · resets Jan 19`), as Codex reports it with each answer. It turns yellow at 80% and red at 100%. An API key has no such line.
- GPT cannot open a PDF itself.
- Codex marks the interface this uses as experimental, so a Codex update can break it. Tested with codex-cli 0.179.0. An older one is refused: it cannot keep your own Codex MCP tools out of Claude Code's conversation.

Gemini:

- Any Gemini API key works, free or paid. With billing on its project, a key opens every model listed. Without it, a key is free but does not cover Gemini 4 Neon and Carbon, and allows a limited number of requests a minute and a day, shown [in AI Studio](https://aistudio.google.com/rate-limit). An agent makes a request for every step, so a free day can end soon: on 2026-12-20 a free key had 20 requests a day on Gemini Helium, which one small task can use up. `gemini-3.5-flash-lite` allows more (15 a minute) and did the same small tasks. empstack waits out a limit of a minute; at the day's, Claude takes over. Gemma takes 16,000 input tokens a minute on a free key (2026-12-21), less than Claude Code's own prompt, so it needs billing.
- What you send with a free key may be used by Google to improve its products and read by people there ([terms](https://ai.google.dev/gemini-api/terms)). Use a key with billing for work that must stay private.
- It opens PDFs itself.
- Behind a proxy (`HTTPS_PROXY`) it needs Node.js 22.21, 24.5 or newer.

#### Gemini on your Google plan

With `gemini (subscription)` connected, a Gemini subagent hands its whole task to the Antigravity CLI, which does it with its own tools and gives back the answer. It works in the subagent's folder, a later message to the subagent goes on with the same task, and the CLI's process ends with each task. Google's [terms](https://antigravity.google/terms) allow the CLI to be called as a subagent and not to serve as the model of another program. So the conversation itself, a `model: gemini-…` line in an agent's own file and pictures still need a Gemini API key. With both connected, Gemini subagents use the plan, also at its limit, where Claude answers and not the key. To have a subagent work on the key, with Claude Code's own tools, press `disconnect` beside `gemini (subscription)`. A [workflow](#model-routing)'s Gemini agents need the key.

- **Permissions:** before each step the CLI asks, and Claude Code's rules and permission mode decide as they would for the same call of its own `Read`, `Edit`, `Write`, `Bash` or `PowerShell`, or `WebFetch` tool. Where they would ask you, a dialog does. A refused step is skipped and the answer says so. In `claude -p`, where nobody can be asked, such a step is refused. In auto mode the classifier does not judge these steps, so you are asked instead. PreToolUse hooks do not see them: put what must never run in a `deny` rule.
- **A repository's own files for the CLI:** hooks, MCP servers and plugins in `.agents/` (also `.agent/`, `_agents/`, `_agent/`) and `.gemini/config.json` are programs the CLI starts without asking (1.6.5, tried on 2026-12-29). Where the folder or one above it in the repository has any, empstack asks you before the CLI starts there, and again in a new session or when a file changes. On a no, Claude does the task.
- **What it knows:** the task, your CLAUDE.md, and nothing of the conversation. Claude Code's tools, MCP servers and skills are not there for it. Where a switch sends another type of subagent to the plan, one from your own `agents` folder brings its instructions along, a built-in or a plugin's one does not, and a type without `Edit`, `Write` or a shell cannot edit or run commands here either. The plan has fewer models than a key; where it lacks the one you named, Gemini Helium does the task and the answer says so. Its answer ends with the number of steps it took, since Claude Code counts them as 0.
- **What one takes:** each subagent runs its own Antigravity CLI, side by side. A small task took about 160 MB of memory at its peak, and four at once about 800 MB (Windows, 2026-12-30).
- **Limit:** after a task the sidebar shows how much of your plan's limit is used (`Gemini limit`). empstack keeps the CLI off your AI credits, so at the limit it stops, and Claude answers instead. A small task took about 1.5% of a free account's weekly limit on 2026-12-29.
- **Privacy:** the task and the files the CLI reads go to Google, which may use them to improve its products, depending on your plan and settings.

### Delegation approval

By default the lead states its delegation plan in one sentence and spawns. With `subagent approval: on` in the switchboard, in a session that opened the `empstack` skill, the first subagent waits for your yes after the plan. A dialog names the model that subagent will run on, and a model you pick there holds for reviewers too. Agents that a workflow (the `Workflow` tool) starts do not ask.

### Spawn guard

By default only autopilot's PR owners may start agents of their own. The `nested subagents` setting changes that. Both hold only in a session that opened the `empstack` skill. There, a subagent that may start none does not get the `Agent` tool at all, which saves about 3,600 characters in each of its requests.

### File collisions

On by default; `file collisions: off` turns it off. When the lead or a subagent edits a file (Edit, Write, MultiEdit, NotebookEdit) that another subagent, still running, has edited at the same path, the edit goes through and its result carries one line naming the file and that worker. A subagent is told to leave the file and say in its report what it changed; the lead, to wait for the worker or tell it that it takes the file back.

Once per file and pair of agents. A worktree gives each worker its own paths, so it never fires there. An edit no other agent made reads nothing.

### Model calls in the shell

A `claude -p` an agent runs in Bash or PowerShell, also through `cmd /c`, `winpty` or `Start-Process`, must name `--model` and `--effort`, or it is refused, because it would run on your account's default model however small the job. A call that only prints help or the version passes, and so does one whose options stand in a shell variable, which empstack cannot read. Each session starts with the rule for picking one: begin at Haiku and low effort, and go up only when the answer takes judgment. A bigger model named outright runs, with that rule added to its result once per session. Pin the `claude -p` switch, as in `claude -p: haiku low`, and every such command must name that. `inherit` turns the check off. A `claude` command inside a script file is not seen.

### Sessions the agent starts

A desktop-app session started with `start_session` and no `model` is refused at most once per request, since it would run on your model however small its job; sending it again, also reworded, starts it on yours. A cloud session is not refused, since the app ignores the model there.

### Nested sessions

In the desktop app, a hook opens the brief of a session the lead starts with one line: nobody may be watching, so it decides what can be undone and stops only before a step that cannot. It does not stop on a question nobody sees.

A nested session may start sessions of its own once you press `allow` beside `nested sessions start sessions` in the sidebar. The press also adds an entry to `autoMode.allow` in `~/.claude/settings.json`, because auto mode judges each start itself and may refuse it. The entry covers every project, and what the new session does is still checked. `forbid`, the default, takes the entry out again.

The app refuses Claude's `start_session` on a turn you did not type, such as one a finished background task began. With `sessions start on any turn: on`, empstack sends that start again as it was, so a session you left running can go on to the next one. Only a start that already passed the permission check goes out again, and the app's own limits stay. It is `off` by default, because Claude then starts sessions with nobody there.

## The sidebar and the tools around it

### empstack sidebar

A session opens with a sidebar beside the chat, minimized where the app allows. The tabs at the top switch between `Now`, this session, `Totals`, every session on this computer, and `Memory`, what [empstack's memory](#memory) holds. It adds nothing to the model's context.

At the top of `Now`, a `Context` card shows the tokens in use against where the session auto-compacts (`55.3k / 287k (19%)`). Its bar turns yellow at half and red near the point.

Its folded `Breakdown`, after the traffic-light plugin, lists first what no light covers (messages, system prompt, MCP server instructions) with each one's share of that point. Three lights follow: 🟡 loaded (whole definitions), 🔵 listed (names and descriptions) and ⚪ deferred (in the context only once fetched, struck through).

A light opens to its groups (skills, plugins, MCP, agents, system, memory) and a group to its items. Each header has its count and total. A number that changed since the card first read it shows as `A → B`.

With the system prompt overlay on, the system prompt and tool rows show what the model received, with what the overlay changed dim before the number (`overlay -1.2k`; `+` where text moved into a tool). Claude Code counts these rows from its own unchanged copy, so the card scales them by their length before and after the overlay. The total stays the same.

`Expand all` and `Fold all` open and close every light and group. `Detail` adds each MCP server's tools, each plugin's skills and the built-in tools by name. `Hidden` counts the tools a deny rule or tool pruning keeps out.

Under the card it shows how much of your Claude plan's 5-hour and 7-day limits is used (`Claude limit 5h  24% · resets 14:00`), yellow at 80% and red at 100%. The `Prompt cache` line shows until when the prompt cache holds the conversation (`until 14:32`). After that the cache is gone, and your next prompt pays the full rate for the whole conversation again.

Next come the stage and the playbook, with the playbook's steps or the session's task list and the step in progress. Each subagent stands under the step it started in, with its switch, model, effort and tokens and a mark that turns while it runs. Its numbers are `start` (its first request's input), `read`, `wrote` and `tools`. Press `> tool calls` to see which tools the subagents called and how often.

Then come the playbooks passed through and the next one, and what this turn opened (it stays until your next request). A `Subagents` line totals the subagents, a skill's and a workflow's included, each nested one under the one that started it.

`claude -p` lists the Claude Code sessions this session's shell started, also through a script and with empstack off in them. One that keeps no transcript (`--no-session-persistence`) shows only when its command names `claude`. `Background` lists what else the session has running: background commands, monitors, workflows, nested sessions and any other task Claude Code names as a turn ends. These rows stay when the session is opened again. Last, folded, is every playbook and skill by group.

A press on a subagent's row opens its transcript. One on a skill under `All playbooks and skills` puts its command in the prompt box before what you typed. Minimized, the sidebar draws the context, the stage, the step in progress and the subagents that run. On a terminal too narrow for it, the context and the step stand in the status line until `/empstack-sidebar` opens it.

Each `claude -p` run an agent starts in Bash or PowerShell shows its model, effort, start time, state, time taken and tokens. empstack leaves the command as sent and reads the tokens from the run's transcript. A run that loads no empstack shows no tokens when its prompt is not an argument (stdin, a variable), or with a loop, `--continue` or more than one call in the command. When the command changed to another folder first, the tokens show once the run ends.

A session that a script starts with `claude -p` shows too, tokens included, from a record it writes at its first prompt. One that loads no empstack (`--setting-sources ''`) writes none.

The steps, the subagents and the `claude -p` runs each sit under a header you press to fold or unfold them. A list longer than five starts folded, and folded it keeps its counts and what is still in progress or running.

The `Switches` block at the bottom shows the settings of the switchboard, one per row under sub-headings, with the current value bold in green (`mode:  solo · focused · balanced · swarm`). [Reference](reference.md#switches) explains each. A square in Claude's orange before a name marks a setting of Claude Code itself, kept in its `settings.json`. empstack leaves those as they are until you press one, except the autocompact sizes of models, which it [keeps the same](#autocompact-size-per-model) in both files.

Under `GPT and Gemini` are the buttons that connect a company, and once one is connected, its model rows. When idle compaction is on but cannot run, its row says why. `cli update` shows in red why the last update failed.

Press a value to write it into the switchboard; comments stay. Press a model, effort or size to open its lists under the row. `type a value…` in a list turns to a field with a `set` button, for a size not listed or several models. A value that does not read is not saved, and the reason shows in red under the row. Under the pointer, each stage, playbook, skill, section and setting shows a line on what it does.

A line in the file that empstack cannot read shows in red with the value it uses instead (`mode:  swram → balanced (unreadable)`), and stays in the file as you wrote it.

`this session:` sets the autocompact size of this session alone, as `/empstack-adaptive-autocompact` does. The sizes of models, `adaptive autocompact`, `skill pruning`, `system prompt overlay`, `memory` and `sidebar` take effect in a new session, and a changed row shows `(next session)`. The size of an agent type applies from the next prompt. An agent file with a field empstack cannot copy, such as a `tools` list it cannot parse, gets no size, and its row says why.

On `mcp idle`, a time or `off` applies to the desktop app's config at once. `untouched` comments the line out and leaves the config as it is now, and `off` puts the servers back.

`/empstack-sidebar` opens the sidebar again after you close it. With `sidebar: start`, the default, it opens at session start and again after `/reload-plugins`, but not in a conversation you closed it in. With `sidebar: off` it opens only by that command.

`sidebar language` sets its language (`english`, `korean`); `auto` follows Claude Code's `language` setting, else the reply language. What you opened, the tab and `Detail` come back with the conversation.

`Totals` adds up every session on this computer over 7 days, 30 days or all time, at public API prices: by day, by who ran (sessions, subagents, `claude -p`), by model and by project. It also shows the cache hit rate, what the cache saved, and how often and at what cost a session rebuilt its cache.

It adds up when you press the tab and uses no tokens. The first count reads every transcript (11 to 24 seconds for 5.4 GB, measured); later ones read only what was added. Each turn's end writes down what its calls used, so a session you delete still counts, and the daily sums stay after Claude Code deletes old transcripts. `sidebar: off` stops this writing; a press on `Totals` still counts the transcripts.

Not counted are runs that neither leave a transcript (`claude -p --no-session-persistence`) nor load empstack, and use on other computers and on the web. A model with no known price shows its calls only. Amounts are worked out when shown, so a corrected price reaches past days too; days an earlier version counted keep the amount they had once their transcripts are gone.

`Memory` shows how many facts there are for this project, for every project (`person`) and for each other project, which stay folded.

- **Topics and facts:** a topic opens to one line per fact, 50 at a time. The pointer on a line shows all of it, and a press opens its file.
- **`◆` Rules always given:** the facts every session gets whole at its start, with about how many tokens they take and the limit. The limit is empstack's own, 10,000 characters, shown as the tokens that comes to for rules like yours: Korean takes more tokens per character than English.
- **`✓` Used this session:** the facts that came with a request, a file or a command, or whose file Claude opened, subagents included. The mark stays after a compaction and when the session is reopened. A fact found only by a search over the folder is not marked.

The tab reads the files itself and uses no tokens. Another project's files are read once you open it.

### Color diagrams

Asked for a picture, the model writes Mermaid text and the `diagram` skill draws it as a color SVG that follows the light or dark theme. The desktop app shows it in the file pane, and a terminal opens it in the browser. The renderer, Pele, installs on first use into `~/.claude/empstack/diagram` (2.3 MB from npm). The desktop app's file-sending tool is told that a `.mmd` file shows as plain text.

### MCP idle proxy

Off until you add its line. The Claude desktop app starts every local (stdio) MCP server in its config when it launches and keeps each running until it quits.

With `mcp idle: 60m` in the switchboard (or `30m`, `2h`, any time), those servers go through `plugin/mcp-proxy/proxy.mjs` from each session start: it starts the real server on its first tool call and stops the server's whole process tree after that much idle time. `mcp idle keep: a, b` leaves the servers it names always on, and `mcp idle: off` puts every server back.

empstack writes a config only when its text changes, after a one-time `<config>.empstack-backup`, and Claude tells you once to restart the desktop app. Without an `mcp idle` line, empstack never reads or writes a desktop config, and a `claude -p` run never edits one. An idle proxy holds about 13 MB. Claude Code's own MCP servers are not touched. See `plugin/mcp-proxy/README.md`.

### CLI update

On by default; `cli update: off` turns it off. The desktop app runs its own copy of Claude Code and turns the updater off for everything its sessions start, so the `claude` in your terminal, which `claude -p` runs, stays old unless you open a terminal session. A session in the app starts `claude update` in the background once a day, and at once when the app has moved to a newer Claude Code. It compares version numbers already on your machine at session start; only the update itself goes online.

It touches only a native install, leaves your channel and minimum version to `claude update`, and does nothing when your settings turn updates off (`DISABLE_AUTOUPDATER` or `DISABLE_UPDATES` under `env`). A `DISABLE_AUTOUPDATER` you set in the operating system looks the same as the app's own, so there use the switch.

## Small by design

The idea comes from [Freehand](https://arxiv.org/abs/2612.02442): give a capable model a shell and few rules, not a preset workflow. empstack keeps that base and adds a procedure only where a trigger says it pays.

[`empstack:slim`](../plugin/agents/slim.md) is a main agent of about 1.4k characters that keeps Claude Code's safety and reporting rules, in place of the default system prompt of about 11k. On Opus 5.6 and Sonnet 5.6 the system prompt overlay takes out its rule to ask before hard-to-undo actions, which Claude Code gives every model but those two. `/empstack:setup` offers it and, on yes, writes `"agent": "empstack:slim"` to `~/.claude/settings.json`; take the line out to get the default prompt back. What other plugins add to the system prompt is dropped with the default prompt. It leaves out Glob and Grep, which `rg` in the shell covers. Every other tool stays, and a deferred one is a ToolSearch away. With auto memory on, the session-start note adds the memory rules the agent leaves out. With empstack turned off or removed, Claude Code passes over the line and starts with its default prompt. A session in the desktop app itself was not measured. The app adds guidance of its own to the prompt, and no plugin setting removes it.

The model's skill listing shows 5 skills: the entry skill, plus `help`, `diagram`, `adaptive-autocompact` and `prompt-overlay` for requests made outside a task. The other 51 skills and commands cost nothing until a step opens one. A few of them start only when you type them, such as `setup`, `recall`, `sharpen`, `secret-masking` and the TokenEconomizer commands, and `dev/tools/check.mjs` fails on a skill that nothing starts. It also holds every always-loaded text to a size budget: the entry skill (4,000 characters), each listed skill's description (150), each agent description (250), the session-start note (1,305, the plugin folder path aside) and the `adaptive-autocompact` tool's description (660).

The session-start note sends the model to files in the plugin's own `skills` folder, and in the default and `acceptEdits` modes Claude Code would ask you before each one. empstack answers yes for those alone: a Read inside that folder, or a shell command that is only a `cat` or `head` of `.md` files in it. Your deny rules, writes and every other folder stay as Claude Code decides.

A check that fails is skipped so your work goes on; a notice says so once a session, and `hook-errors.log` in the plugin's data folder holds the reason.

Its hooks cost some time. Measured inside Claude Code 2.1.353 on Windows 11 (haiku, short sessions, 10 with empstack and 10 without in each round, alternating, 2026-12-19 and 2026-12-21, other work running on the PC; two rounds with no reply language and three with Korean, so each range spans the rounds), empstack adds about 5 to 60 ms at the median to a tool call, before and after the tool together. A reply language (`/empstack:language`) adds a check that reads the transcript after every tool call, but the rounds differ by more than it does: in the latest two the round without one was the slower. The first call of a session takes longer (about 25 to 125 ms); so does the one that carries the note on reading one file at a time (about 20 to 95 ms). The end of a turn takes about 20 to 80 ms more; session start about 700 to 760 ms once (about 250 to 290 ms of it Claude Code loading the plugin); exit about 180 to 330 ms, from the result to the end of the process. A model reply takes 0.6 to 2 seconds. The tool's own run time moved by up to 60 ms either way and is left out, and so is the time a model request spends passing through empstack. Rerun it with `node dev/tools/engine-bench.mjs`, adding `--language Korean` for a reply language.
