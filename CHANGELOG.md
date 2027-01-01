# Changelog

## 0.15.51.44 (2027-01-02)

### Changed

- Memory: it is a file for each topic now, which Claude opens when its work touches it and keeps itself. No other model takes part: Sonnet no longer picks facts for each message, and Opus no longer checks and sorts them every 7 days, so the `memory check` switch and the `memory` tool are gone. Facts you have are put together by topic at the next start, each under its name and with the files and commands it was tied to, and the old files stay in `memory-replaced` for 30 days.
- Sidebar: the `Memory` tab lists the files of the memory with their size in tokens.
- Repo tooling: the task bench and the routing benches take `--clean`, which leaves your own `CLAUDE.md` and rules out of their sessions. They say which of the two they run with, and the task bench never judges runs with and without them together.

## 0.15.51.43 (2027-01-01)

### Fixed

- Setup: the switchboard it writes holds the settings you were asked about, the autocompact sizes and the model switches, no longer a copy of every other default. A default that empstack changes later now reaches you; before, the copied line kept the old one. A switchboard you already have stays as it is.
- Sidebar: a value picked for `memory check` or `skill pruning sessions` that had no line yet is written with the other settings, no longer at the end of the switchboard below the model switches.
- Memory: on Linux, a fact that the memory tool replaced just as a command began is no longer reported as changed past the tool. The file's time could lie some milliseconds before the command's.

### Changed

- Repo tooling: each switch that holds more than one of a few words, such as `memory check` or `skill pruning sessions`, is defined once, in one table that both the reader and the sidebar use.

## 0.15.51.42 (2027-01-01)

### Fixed

- System prompt overlay: the desktop app's reworded paragraphs on file links and on slash commands are shortened again, about 40 tokens off a request that carries the system prompt. The app's new rule on links after a `cd` stays in.

## 0.15.51.41 (2026-12-31)

### Changed

- Memory: Claude saves unasked only what would change how work is done, no longer all that a later session might need. The import of Claude Code's notes sorts out details by the same measure.
- Memory: a session and a subagent start with less text around the facts. A memory over 10,000 characters lists the topics of its other facts in one line, no longer their names or numbers, and a fact taken over from Claude Code's memory no longer says from which note, which its file still does.
- Memory: a command that more than three facts are tied to, such as `claude -p`, brings only those that Sonnet picks for that very command, and runs at once where none fits. It brought all of them, up to 17. The others can still come with another command, and all come where no pick is there within 5 seconds.
- Memory: a call that the tool refuses is held, so Claude sends only its name and what changes, not the whole fact again. It is still shown the old text or the topic's facts first, and every check runs again.
- Repo tooling: the module test is faster: it runs as six files, not three, and its tests no longer sit out 80 ms of rereads of an empty switchboard or, in one, 10 s for a lock to go stale.
- Memory: the import of Claude Code's notes leaves out a line unless work would go worse without it. When in doubt it kept them.
- Memory: fewer calls are held back for a fact. A command that only reads runs at once, with the facts tied to it beside its result. What is picked for a request holds back only a change of the project and what is hard to take back, such as a push, an install or a subagent, no longer a temporary file or any command that is not known to read.
- Memory: a fact that came with a request or a command comes once more, as one line, when Claude changes the file it is tied to.
- Memory: where the facts for a request could not be picked, as at a usage limit, Claude is told in one line and looks in the memory itself. When it fails twice in a row, a message tells you.
- Memory: a fact is saved at the first call. Claude is shown the other facts of its topic with the answer, no longer by a refusal that had to be sent again.
- `ps`, `tasklist`, `<program> --version` and `git tag --sort=…` count as reads.

### Added

- Repo tooling: `dev/tools/memory-cost.mjs <folder>` shows from transcripts how often each fact of the memory was given, the tokens it took, and what sending held calls again cost.
- Sidebar: a `Memory` tab shows how many facts empstack's memory holds for this project, for every project (`person`) and for each other project, by topic. It marks the rules always given and the facts this session used, and a press on a fact opens its file. It uses no tokens.
- `memory check: 7 days` sets how often empstack's memory is checked, or `off`, and `check now` in the `Memory` tab starts a check. Each one also deletes facts that nobody needs: those that two separate looks of Opus both name, never a rule that always holds or a fact that rests on your words. One line says how many went, and their text can be brought back for 30 days.
- Memory: a fact taken over from Claude Code's notes keeps whether it was your decision, also when it is rewritten, so the check neither corrects its line nor deletes it by itself. The name of the note counted as a look at the code, which took that protection away. For facts already taken over, Opus looks in the notes at the next check, twice where it finds no word of yours (a look cost $1.63 for 551 facts).
- Memory: the tool and the import refuse a fact that holds a key or a password in a form empstack knows, and ask for where it is kept instead. A new rule for every session has to rest on your words or on a measurement, and a fact that rests on a web page alone says so when it is given.
- Memory: once a fact is saved, Sonnet looks beside the work for facts of other topics that contradict it or say the same, and Claude makes one of them. It cost about $0.01 a fact in a memory of 691.
- Memory: what a check leaves open, a session settles when its work touches it. Claude no longer asks you about it, and what you said or decided stays until you say otherwise.

### Fixed

- Memory: a fact can name a file that is only on another branch or in another worktree. It was refused as if nothing were there.
- Memory: the search for facts nobody needs also covers those of every project (`person`) and of folders that are no Git repository, which no check reached, and looks at a needed fact again after 90 days.
- Memory: a fact follows its file to the new name when Git shows that it was renamed. Its tie led nowhere, so it no longer came with the file.
- Memory: from the second check on, a fact tied to no single file is read whole only when it is new or changed, and every four weeks. All of them were read again each time, which was most of the memory.
- Memory: an import of Claude Code's notes that ended with its session at the wrong moment leaves no fact twice.
- Memory: a `perl` command without `-i` counts as one that only prints. It was refused where it named a file of the memory.
- Memory: a Git repository that was moved or renamed goes on with its memory. It started with an empty one, and nothing said so.
- Memory: a command that only names the memory's folder, such as one that copies it or writes a script about it, is no longer refused. What a command did change there is found once it ran: Claude is told, and the old text is kept.
- Memory: `basis` takes up to 1,500 characters, as `detail` does; it had no limit. One that says there was no word of the user, such as `사용자 지시 없이`, is no longer refused for naming them.
- Memory: a file you wrote by hand without a `fact` line is known by its first line, so it can be picked for a request.
- A shell command that only reads, such as `rg -l … | xargs -d '\n' rg …` or a `while read -r f` loop, counts as a read: it was refused where it named the memory's folder. `xargs -I % rm %`, `echo "it's $(rm x) it's"` and an `awk` or `sed` script that writes a file or runs a command no longer count as one.
- Repo tests: the test that a silent Antigravity task keeps sending something no longer fails on a busy computer; it counted real 10 ms ticks in an 80 ms window.
- `find -exec grep …` and a `case` statement that only read count as reads. `sort -uo f f`, `uniq in out`, `xxd in out`, and `sed -f` and `awk -f`, whose script may write, no longer do, nor do `fd -Hx rm` and a command that a substitution names, such as `$(cat commands.txt)`.
- On Windows a press on the rule count of `secret masking` opens the list: `explorer.exe` was named without its folder, and Claude Code starts a program there only by its absolute path.

## 0.15.51.39 (2026-12-30)

### Changed

- With both `gemini (subscription)` and a Gemini API key connected, a switch such as `feature: gemini high` runs its subagents on your Google plan, not on the key. At the plan's limit Claude takes over, so a key with billing is not charged unnoticed. Gemini as the conversation's own model, a workflow's Gemini agents and pictures still use the key.
- Memory: your message no longer waits, up to 5 seconds, for the facts picked for it. They come with the next tool result, and the main conversation's first edit, changing command or subagent waits for them, at most 5 seconds, and is held back once if there are any, so that Claude reads them first. An answer given without a tool, or a change after a longer wait, may come before they are there.
- `secret masking`: in a project of very many folders the smaller ones are gone into first.
- Hooks load faster: the regular expressions of the loop guard are built when one is first needed.
- Subagents start faster in a long session: its transcript is read once and then only what was added, not three times for each spawn.
- `npx <tool>` starts faster where the project already has the tool: the install check no longer reads the registry settings for it.
- With the system prompt overlay on, the first requests of agents started together share one reading of the prompt.
- Every tool call starts about 15 ms sooner: with `secret masking` on, its lists are read only for a call that they could stop, and whether a call failed before is remembered.
- In Git Bash, a test run into a pipe starts about 0.1 s sooner (0.13 s of empstack's own time became 0.04 s).
- A message in a long conversation is sent about 0.1 s sooner: with `adaptive autocompact: on` the conversation is counted at the end of a turn, and before a message only where that count no longer holds, as after a compaction or a slash command.
- The end of a turn takes less time in a long session: the last megabyte of its transcript is read, and all of it only where the request leans on what came before.
- A session starts sooner where the PATH is long: the folders are asked for Codex and Node at once, and the repository's skill records are not waited for.
- `skill check`: with many plugins a session starts sooner, as the switchboard is read once for all of them and not once for each.
- A message is sent without waiting for settings that only the sidebar shows.
- `skill check`: a script of a skill in a skills folder starts sooner, as the skill's files are read eight at a time (31 files: about 65 to 20 ms).
- Reading an unchanged file again no longer goes through all of a long conversation where the first reading is near (about 80 to 3 ms).
- With many MCP tools a request goes out sooner: tool pruning asks once which session it is in, not once for each tool.

### Fixed

- A subagent on GPT or Gemini for which neither the call nor its switch names an effort is refused, as one on Claude is. It ran at an effort nobody had chosen.

## 0.15.51.38 (2026-12-30)

### Added

- Gemini on your Google plan, with no API key and no credits: press `Connect` beside `gemini (subscription)` in the sidebar, and Gemini subagents hand their task to Google's Antigravity CLI, those of a switch such as `bug reviewer: gemini high` too where you have no API key. A type that may not edit or run commands may not there either. Claude Code's permission rules decide each of its steps, and a dialog asks you where they would. The sidebar shows how much of the plan's limit is used.
- Memory (off by default, `memory: on` from the next session): Claude keeps what later sessions of a project need in empstack's memory instead of Claude Code's, which you turn off (`"autoMemoryEnabled": false`), one fact per file with its basis and the date it was confirmed. Every session, and every subagent but Explore and Plan, starts with all of it while it is small (up to 10,000 characters), then with the rules that always hold and the names of the other facts by topic, or in a very large memory their number. Claude reads and searches the files without asking you. What you ask Claude to remember, and how you want it to work or answer from now on, is saved in the same turn. A tool makes each change. Each fact is filed under a topic, and Claude sees what a topic holds before it adds to it, so that one about the same thing takes the old one's place. A fact says what it is about (every session, files or commands), and what holds for you in every project is kept once for all of them. When Claude or a subagent opens a file or is about to run a command that a fact is tied to, empstack puts the fact beside it, once a conversation, and says so where the file has changed since the fact was confirmed. For the rest, Sonnet reads the facts' lines beside each message you send and each subagent's brief, and those it picks are put with it; where you had decided against what you ask for now, Claude tells you before it does the work. Facts without a topic (taken over from Claude Code's memory, or in a file you wrote by hand) are put in order beside your work: Opus files them, marks the rules for every session and makes one of two about the same thing. The tool refuses a fact without a basis, a second entry on one subject and links or paths that lead nowhere, and shows Claude the current text before a fact is replaced or deleted, and sends back once what tells of the old value. Old values stay outside what sessions load, as long as Claude Code keeps transcripts (30 days at least), to undo a wrong change.
- Taking over Claude Code's own memory: at your first prompt in a project with `memory: on`, Opus turns the notes Claude Code kept there into facts beside your work (24 notes of 170 KB in 12 minutes for $7.74), one for each decision, rule or finding. Every sentence of a note is in a fact or left out for a reason, and no number, command or quotation is made up. The notes stay as they are, and a session that ends leaves the rest to the next one.
- Weekly check of that memory: beside your work, a subagent that wrote none of the facts (Opus at medium effort, $1.30 to $2.40 for 56 facts, $5.42 for 715) looks for statements that the repository or another fact shows to be wrong, and empstack corrects them. It has no shell, only a tool with six fixed look-ups in Git. A finding counts only if the line it quotes is really there and your uncommitted work has not taken it out, or if the file it says is gone was once in Git. A fact line that rests on your words, and a sentence in quotation marks, are not changed; Claude asks you. From the second check on it goes into the facts whose files changed since the last one and those tied to no file, and gets the commits since then. You see one line that names what changed, and the old text is kept like any replaced fact. A fact saved while it writes its corrections waits about a second for it, not for all of them.
- `adaptive idle compaction` (off by default) looks after a chat left alone: 55 idle minutes in a chat above the idle compaction size bring empstack in before the 1-hour prompt cache expires. With `adaptive autocompact` on, Claude judges: if there is work, running or left to do, the request keeps the cache, at most three times in a row; if there is none, Claude compacts ahead of your next request. With it off, empstack compacts the chat at once. Its row in the sidebar shows and sets that size. `/empstack:setup` asks about it and, on `on`, turns Claude Code's idle compaction off.

### Fixed

- When GPT or Gemini refused a request at once, Claude Code sent it again and the refused work ran a second time before Claude took over; now it runs once.
- A subagent whose brief only mentions the file `worker.md` is no longer sent back for a `Status:` line it was never asked for, which made it write its whole report twice.
- A slash command such as `/cost`, which never reaches Claude, no longer uses up what empstack tells Claude only once: that a session it started did not get the higher model or effort, or that the desktop app needs a restart. That now comes with your next prompt.
- A prompt that another plugin's hook blocks no longer takes along what empstack tells Claude only once, nor stops the request Claude had queued before a compaction. Both were lost with it. What was to be told comes with your next prompt. The request goes out as the compaction ends, or your next prompt tells Claude that it did not.

## 0.15.51.36 (2026-12-27)

### Added

- Plugin check: a plugin that is new or changed is kept out, hooks, module and MCP servers included, until the skill security check has read it. Then it loads by itself, in the terminal at once and elsewhere from the next session. A harmful one stays off, with a button to uninstall it, and an update shows Opus only what changed and names new addresses. What is installed now is taken as it is until its next update. empstack moves itself to the front of `enabledPlugins`, so that no other plugin loads before it. `claude -p`, `--plugin-dir` and your organization's plugins are not covered. The switch is `skill security check`.

### Fixed

- The README names the features it left out: the system prompt overlay, tool output fold, adaptive autocompact, secret masking and the skill and package check. It also says that Node 23.0 to 23.5 do not run the PR watcher, that the overlay shortens the system prompt without `/empstack:setup` too, that `adaptive-autocompact` has a command of its own, and where the bug review does not run.

## 0.15.51.35 (2026-12-27)

### Fixed

- `watch-pr` no longer calls a PR READY in the gap between two CI jobs where one waits for the other, or a minute into a commit whose CI is slow to start although the PR had CI before. READY now comes a minute after the last change of the checks, and after five minutes where an earlier commit of the PR had checks, passed or not, and the new one shows none. Where a bot's check is all the new commit shows, it is still a minute.
- The steps for removing empstack say to press `forbid` beside `nested sessions start sessions` first. Without it, the sentence that lets auto mode start sessions stays in `settings.json`. They also say that secret masking ends with empstack.
- The docs, setup and the note at session start say that `subagent approval` and `nested subagents` hold only in a session that opened the `empstack` skill, and that `mode` is read with it.
- The loop guard counts a red suite fixed test by test as progress for mocha too when only the end of its output is shown (`| tail`). The count of failures is cut off there, so it now goes by the number of the last failure in the list.
- The loop guard no longer calls test-first work stuck when the new test runs alone while it is red (`npx jest src/b.test.js | tail`) and the whole suite once it is green (`npx jest`). The pass of the whole suite, or of a folder that holds the test, now ends, after an edit, the failures of its part, also where the two differ in options such as `--reporter dot`, `--tb short` or `-n 4`. A run with `--coverage` counts as its own, since it also fails below its threshold. After about 20 such bugs in one turn it was redirected.
- The loop guard notices the loop of trying a change, seeing the same test fail, taking the change back with `git checkout`, `git restore` (a file, `.` or a folder written `src/`) or `git reset --hard`, seeing green and trying again. `git stash` does not count as taking it back. Each green run wiped the count, so twenty rounds passed unseen.
- The install check, the `claude -p` check and the root-scan guard see the command behind a variable set from a substitution (`PATH="$(pwd)/bin:$PATH" npm install x`), and behind `watch`, `flock`, `tmux`, `screen`, `xvfb-run` and `env -S`. It ran as if it were not there. The root-scan guard lets a walk inside WSL pass, as WSL has no registry under its root.
- The install check looks up packages that another program installs: `uv run`, `poetry run`, `pipenv run` or `conda run` with `pip install x`, `mise x node@20 -- npm i x`, `npx npm i x`, `npx pnpm add x`, `npx yarn add x` and `Start-Process npm.cmd -ArgumentList 'i','x'`. Nobody looked them up, and nothing said so. An install through `wsl` is looked up by the project's lock; for packages named on the command a note says that they were not, since a private registry set inside WSL cannot be read. The same goes for `pip install` in an environment whose folder cannot be found, such as Poetry's own, unless the command or `PIP_INDEX_URL` names the registry. One of conda's is found by its name (`conda activate web`, `source ~/miniconda3/bin/activate web`), and pip's settings there are read.
- The install check knows Pipenv, PDM and Deno's npm packages: `pipenv install x`, `pdm add x`, `deno add x`, and a bare `pipenv install` or `pdm install` by its lock file. None of these was looked up. A registry of your own in a `Pipfile`, its lock, PDM's settings or an `.npmrc` keeps its names in, as with the others. Settings of pip, uv, pnpm and PDM are found under `XDG_CONFIG_HOME` too.
- The install check follows `cd "$(git rev-parse --show-toplevel)/web" && npm ci` to that folder, reads the packages of a list (`PKGS=(a b); npm install "${PKGS[@]}"`), and goes through the folders a loop names (`for d in web api; do (cd $d && npm ci); done`). It judged the first by the session's own project, passed over the second and only said of the third that it was not looked up. For a folder that another command prints, a note says that its versions were not looked up.
- Skill security check: a skill's file is checked too when a command finds it first (`D=$(find ~/.claude/skills -name a.js | head -1); node "$D"`), starts it through `tmux`, `watch`, `flock`, `xvfb-run`, `env -S`, `wsl`, `Invoke-Item`, `rundll32` or `mshta`, writes the folder as a pattern (`.claude/ski*/x`), or hands it to Git (`git -c core.hooksPath=`). It ran unread. Of the skills that `find` searches, only those that hold such a file are reviewed, and looking files over still starts no review.
- Secret masking: Claude can no longer take your masking list or `switches.md` away with the folder around it (`rm -rf ~/.claude/empstack`, `mv`, `cd ~/.claude/empstack && rm *`, a loop or a pipe over its files), nor overwrite them with `sed 'w file'` or `git diff --output=file`. Only a command that named the list itself was refused. Reading that folder, copying it, removing other files in it, a cleanup that spares it (`Remove-Item * -Exclude .claude`) and a command that only names the list work as before.
- The hint about reading one file at a time no longer counts `git diff --output=`, `yq -i`, `tree -o` and `fd -x` as reading.
- TokenEconomizer: model calls paused because `claude -p` was not signed in resume by themselves. The pause ends an hour after the last refused call, also when the clock was set back since, so signing in is enough; `/empstack:te-config set` is no longer needed, and the notice no longer asks for it.
- `Connect` for GPT no longer says that npm's registry did not answer, and leaves Codex as it is, when npm itself takes over 10 seconds to start on a busy computer. The 10 seconds now count from npm's request; a connection that hangs in its TLS handshake ends after 60.
- Repo tooling: a test file run by hand (`node --test <file>`) deletes the temporary folders it made, and `check.mjs` fails when a test leaves any. One file left up to 198, and a developer's temp folder held 41,000 of them, 16.7 GB.
- A test run that Claude pipes into `tee`, `grep` or another filter shows its output while it runs, about a second behind. It showed nothing until the end, so a slow run in the background looked hung.
- In a command that also pipes a test run, `command -v pytest`, `type -p` and `which` give the path of the installed program. They gave the bare name, so `[ -x "$(command -v pytest)" ]` said an installed pytest was missing.
- Code that Claude writes with a shell heredoc gets its bug review in more spellings: `cat >| file`, `/bin/cat >`, a path with `$PWD` or a variable the same command set, or one quoted in part. It counted as no code.
- The bug review and `simplify` are asked for by what a request left in its files. Lines taken back with `git checkout`, `git stash`, `sed -i` or a script started a review of an empty diff. A heredoc whose command then failed, such as a write with its failing test in one call, counted as no code, and one over a file that was there counted every line of it.
- Code in the project gets its bug review when the shell ended the request in another folder, such as one under `/tmp`, and so does code in a worktree beside the checkout, also when the session opened the checkout through a link. Both ended with no review.
- Claude waits for your answer, in place of being sent back to its plan, after more questions: options under headings or bold names, a list after "Which one do you want:", a request with a block of code and two paragraphs under it, a question in Japanese, and "Should I use `foo?`". One that Claude goes on to answer itself ("does the cache evict? Let me check that next.") sends it back.

### From upstream

- pstack 0.15.51, TokenEconomizer `7cdeb264` and Claude Code 2.1.358: nothing new to take.
- Matt Pocock's skills: a generic noun that would mean two things in one context is named with the concept that owns it (**Message Action**, not **Action**) → `domain-modeling`. Comments on a GitLab merge request use `glab mr note create`, since `glab mr note --message` is deprecated → `setup-tracker`.

## 0.15.51.32 (2026-12-26)

### Fixed

- Secret masking hides what files in subfolders hold. A rule such as `customers/`, `*.ini` or `.env` reached only the files directly in the folder the session started in, so a script that printed a value from `api/.env` showed it to the model. In a session that starts in a folder of a repository, listed files above it, up to the repository's own folder, count too.
- A listed file with a long unbroken line, such as a picture written into JSON or SVG, no longer stops the session: 100 KB took over half a minute and grew with the square. A request that secret masking runs out of time on is held back with the reason. It went out unmasked before, as Claude Code skips a hook past its time.
- Secret masking hides a private key that a listed file keeps on one line with `\n`, as `.env` files and service-account JSON do, when a program prints it line by line. Each line went to the model.
- Secret masking hides the cells of an `.xlsx`, and Korean text in a CSV that Excel saved on Korean Windows (CP949) or in a UTF-16 file. Names and addresses in them went to the model with no word. A listed file that cannot be hidden, such as `.xls` or `.docx`, is now told in a message, once for each kind, and so is one whose folder cannot be opened.
- Secret masking covers listed files up to 8 MB, as the docs say. Files over 4 MB, and tables that held more than 200,000 values, were not hidden at all. Together they may hold three million values. On the first request of a session an 8 MB table took between 6 and 39 seconds, a CP949 one the longest, and one of 60,000 rows about 8.
- Secret masking: a shell command or another tool can no longer turn it off in `switches.md` unasked, and a list that is deleted, moved or stashed away in a session keeps hiding until that session ends, with a message.
- Secret masking: values of a rule you take away show again from the next request. They stayed hidden until Claude Code was restarted.
- Secret masking: a secret pasted into the list as `password=hunter2…`, or alone, is hidden. It was taken for the name of a file, so the sidebar counted one rule and nothing was hidden.
- Secret masking: a listed file past the limit on values is read once and told. Every request that followed a command naming it read it all again, about 16 seconds for an 8 MB table.
- Secret masking also hides: numbers an `.xlsx` holds in another form than programs print, Japanese names with a reading, comments and keys inside a sentence of a cell; quoted cells of a CSV that hold a comma; files that Git Bash and PowerShell 5.1 both wrote to, and UTF-16 as `cat` prints it. Each went to the model with no word. Shift-JIS and Windows-1252 text that also reads as CP949 is told.
- Secret masking: more secrets pasted alone into the list are hidden: a JWT, an AWS or base64 key, a password with a symbol, a number, a line of an `.npmrc`, also in a project of too many folders to look through. A listed folder that is a link is looked through. More MCP tools, `cp` and `sed` are refused where they would change the list or the switch.
- Secret masking: once a list is gone, a session that the desktop app restarted holds its requests back until the list is there again. They went out unmasked. A list saved as UTF-16, as PowerShell 5.1 does, counts, and a message says when rules leave a list.
- The plan reminder comes again when a reply only holds "…주세요" ("Restart the app. I go on with step 3") or quotes one from a label, and when it asks and answers its own "why". Such a turn ended with steps open. "알려 주시면", "정해 주시면", "선택 부탁드려요" and "로그인해 주세요. 끝나면 이어서 진행합니다" count as asking you.
- The reply-language check stays on when a prompt only contains "영어", "번역", "English" or "translate": a complaint about English answers, "영어로 쓰지 마", an English course, a `ko.json`, pasted CSS. A prompt that asks for a text in another language still turns it off. So it does when a subagent's report comes in before the answer.
- The bug review and `simplify` count code in a file that `mv`, `git mv` or `Move-Item` then moved, and in one a subagent created and the lead added to. Both counted as no code, so the request ended without a review.
- Code written before a subagent's report came in, the subagents' and the lead's own, gets the bug review and `simplify`, and a plan with open steps its reminder. A report opened a request of its own, so work split among background subagents ended with no check. Code a subagent wrote while the reviewer was already at work counts too. What an earlier check of the same request already covered is not asked for again.
- Claude hears again that a test run failed when the command itself ends well: with a runner that only a virtual environment has (`source .venv/bin/activate && pytest | tail`), with the output in a file (`npm test > out.log; tail out.log`), and with "kill" inside a word, such as `Skill.test.ts` or `--kill-after=5`.
- The loop guard notices a command with `| tail` behind it that keeps failing the same way, for docker, vite, webpack, eslint, maven, gradle, cmake, make, psql, pip, npm, curl, Java, PHP and Ruby too. It counted no failure there, so twenty repeats passed unseen.
- The loop guard counts fixing a red suite, or one kind of compiler error, step by step as progress: fewer failures left than ever before clears the ones before. And tests that pass in one folder no longer clear the failures of the same command in another (`cd packages/a && npm test`).
- Learned facts keep only the host of an address in a command. A package index that takes its token as a part of the path left the token in every new session.
- Skill security check: `python -mpip install` and `python -Impip install` are looked up when no other package manager stands on the line. They ran unread.
- Skill security check: a skill with a `.venv` or many Python caches in its folder runs without asking again after "Run anyway". Python's own cache counted towards the limit of 3,000 files and was then deleted, so the next use read other files, took the skill for a new one and paid for its review again.
- Skill security check: the names of private packages stay private too when the registry is set by `NPM_CONFIG_REGISTRY` or `PIP_INDEX_URL` on the command, by `npm config set`, or in `bunfig.toml`, `.yarnrc`, `pnpm-workspace.yaml`, a virtual environment's `pip.conf`, or the settings of uv and Poetry, and by a `.yarnrc.yml` with Windows line ends. They went to `api.osv.dev` or `pypi.org`. A registry set for one package manager no longer keeps another's packages from being looked up.
- Skill security check: in a workspace of several packages, a package newly written into any `package.json` is looked up before a bare `npm install`, `pnpm install` or `yarn` brings it, as is a changed version written as `^2`, `2.x`, `>=2` or for Yarn and pnpm as a tag. They were installed with no lookup and no note. The names of the workspace's own packages stay in.
- Skill security check: a skill's file is checked again before it runs when it was copied by a pattern (`cp <skill>/* .`), started with `Start-Process`, or run inside a heredoc, a shell function, `parallel` or a PowerShell list. And a tool that goes over several skills, such as a linter or a validator in a loop, no longer starts a paid review of each: it reads them and runs none.
- Skill security check: `npm install ui -w web`, `npm update ui` and `yarn workspace web add ui` no longer ask a public registry for a `ui` that lies in the same workspace.
- Skill security check: where two registries are set, the names of private packages go by the one that the package manager itself takes, such as the last line of an `.npmrc`, `bunfig.toml` before `.npmrc`, or an index of uv besides its default one. The public one of the two got them. Settings in `pip config --user set`, `npm c set`, `poetry source add` and `--userconfig` count too, and an `.npmrc` above the project or beside `npm install -g` no longer keeps a public package from being looked up.
- TokenEconomizer: with `microskills=on`, what is kept of past sessions holds only the host of an address too, since a package index can take its token in the path. What was kept before is cleaned once.
- Skill security check: a PowerShell function with a `param(...)` block that holds attributes, and `xcopy` or `robocopy` of a skill into the current folder, are followed to what they run.
- The skill check also stops a skill's script that a substitution prints (`node "$(ls …)" --flag`), that comes out of an archive or a `git clone` made in the same command, or that `trap`, `coproc`, an alias or `awk -f` starts. A run behind `node --watch` or `python -Wignore` that only hands a skill to a tool of your own is no longer held as the skill's own.
- Skill security check: private package names stay private too when the registry is set by `npm login --scope`, `aws codeartifact login`, `yarn config set npmScopes --json`, `--globalconfig`, `--reg=`, `pip install -i<url>` or `-Ui <url>`, and with `--no-index`, which asks nobody. So do those of a uv workspace's own members (`uv add ui`). An emptied variable (`npm_config_registry= npm i x`) no longer keeps a public package from being looked up.
- Totals corrects the days that an earlier version counted twice and at old prices, because it was opened during a session's first turn. They kept the wrong amount for good. And a session still running an older empstack no longer replaces the history of `Totals` with only what is on disk now.
- Sidebar: `claude -p` and `Background` rows stay for a session opened again days later; they went after two days. A subagent that another one started stands indented only right under that one: with the list folded, or under another step, it stood under whichever row was above it. And a nested session that finished while this session was closed shows as done, not as stopped.
- `Connect` for GPT goes on with the Codex empstack installed when npm's registry does not answer within 10 seconds, and downloads nothing when that Codex is the newest. On a network that swallows the request it could wait up to about ten minutes before the sign-in.
- The red `cli update` line goes once no update runs any more: after a move to an npm, Homebrew or winget install, with updates turned off in Claude Code's settings, or with the program gone. It stayed for good, with an error about an install that was no longer used.
- The worktree cleanup no longer calls a worktree `safe` while a rebase, `git am` or merge that stopped there holds edits in its git folder: such a row says `+unfinished` and is shown to the person first.
- For maintainers: a release does not land with a commit on top of the one that set its version. CI cannot run the module test, and `prepare`, which insists on it, never saw such a commit.
- For maintainers: `hook-bench`, `bench-reach` and their test, run by hand from `git rebase -x` or a git hook, leave the real repository alone. They committed into it and renamed its git user.
- Secret masking: a listed `.env`, settings file or code file no longer hides what any code holds, wherever it stands: a five-digit number, a version, a region, a time zone, a `localhost` address, an import line, or a name in the path of your project or home folder. Such a value is hidden beside its name. Claude could neither read nor edit those lines, and with a `DB_USER` like your account name it could open no file. An item rule such as `password=` leaves `password: string` and `req.body.password` alone.
- Secret masking also hides a listed value that a program prints in another form: Korean as `\uae40` in JSON, a password as `%40` in an address or the other way round, a long key that a PowerShell table cuts with `...`, a coloured one, `--password=…`; and a short value of a CSV beside its column's name, or beside `db_password` where the file says `dbPassword`.
- Secret masking: Claude can commit your project's `secret-masking.txt`, and search and edit files that hold the words `[MASKED by empstack]` themselves. Both were refused. The question before a rule goes, and every message, come in the language of the sidebar.
- Skill security check: a CSV, `.ini`, web page or Makefile that Korean Windows wrote is read as text and no longer stops the skill. `Send to VirusTotal` keeps back files with keys written the ways of an `.env` or `.ini`, a `Bearer` line, and tokens of SendGrid, DigitalOcean, Telegram and Google. And Claude names the button as your sidebar's language shows it.
- The loop guard lets a call that failed three times run again only after a message of yours, as the docs say. A subagent's report, a note on a pull request and another session's message did it too. Nor does a subagent's Korean report count as you writing Korean.
- The checks at the end of a turn stay quick after a command that wrote C++ in a heredoc: 100 KB of `<<` lines took seconds. A heredoc with `\EOF` or an end word with a hyphen counts as written code too.
- An English answer with an open step gets one clear note: write it again in your language. It was also told not to write the answer again.
- When two of empstack's checks fail at once, the log holds both. One entry was lost, so the message could name a failure the file did not show.
- The guard on `claude -p` calls with no model also sees `claude -p "$PROMPT" --allowedTools Read Grep`. An option with several values made it take the prompt for hidden options.
- The guards on `claude -p` and on installs, and the skill check, look into a script that a command writes with a heredoc and then runs, on one line or two.
- `nested sessions start sessions: forbid` holds also when `settings.json` has a comment or a stray comma, and leaves that file as it is where there is nothing to take out.
- Past 95% of the plan's 5-hour or week limit, Claude hears it again after a compaction. It was told once, and the summary could leave it out while the window ran on for days.
- `watch-pr` says at once that GitHub refuses it (HTTP 401 or 403), as in a Claude Code cloud session. It tried again for 12 minutes first. Its help says that READY needs a `--timeout` over 60 seconds.
- The sidebar shows the tokens of a `claude -p` run whose prompt is very long, holds a variable or follows a redirection, and no longer shows a run as ended while it goes on or the runs of the conversation before a `/clear`.
- Long command output folds on the next minor versions of Sonnet and Haiku too; a model the API refuses it on falls back to plain requests, as before.
- The subagent approval box names the model and effort an agent file sets for itself, where it said "your model".
- With a `config.json` that cannot be read, `te-microskills`, `te-config set` and `te doctor` say that TokenEconomizer is off for it, and `te-microskills` no longer advises the setting that makes paid calls.
- The finish check no longer sends Claude back to a plan that waits on a command started for it after you type a word such as "go on" meanwhile.
- The loop guard sees a file that a PowerShell or Bash script writes on the line after a `)`, as after `$c = $c.Replace(…)`.
- The comments empstack writes beside the autocompact sizes in `switches.md` say that Claude Code compacts about 33k before the size, and the docs say what follows a compaction you wrote before, and that `skill pruning sessions` counts from the next session.
- Secret masking no longer takes half a minute for a request that holds one long line with very many items of a rule, such as a file of JSON records.

## 0.15.51.31 (2026-12-25)

### Added

- `secret masking`: files, folders and items you list in `secret-masking.txt` reach the model as `[MASKED by empstack]`, however they were read: the Read tool, a shell command, a script, a failed command, a subagent. The rule count in the sidebar opens the list. `/empstack:secret-masking <what to hide>` has Claude add the rule; taking one away asks you.
- Sidebar: a Background group lists what else the session has running: background commands, monitors, workflows, nested sessions, and any other task Claude Code names as a turn ends, each with its start, time taken and how it ended. It stays when the session is opened again.

### Changed

- `nested sessions start sessions` is now `forbid` by default, and pressing `allow` in the sidebar also tells Claude Code's auto mode to allow it, with one entry in `autoMode.allow`. Auto mode used to refuse such a start although the switch said `allow`. `forbid` takes the entry out, and nothing is written without a press. If your switchboard already says `allow`, press it once more; `/empstack:setup` recommends it.

### Fixed

- Sidebar: a Claude Code session that this session's script starts has a `claude -p` row also when empstack is off in it, and the rows of `claude -p` runs stay when the session is opened again.
- Sidebar: every subagent the session started has a row. A skill that runs in a subagent had none, a workflow's agent stayed "running" after it ended, and opening a session again dropped nested subagents, workflow agents and all token counts. A nested subagent now stands indented under the one that started it.
- For maintainers: the sidebar's code for running work type-checks against the released Claude Code again, which the install check in CI requires.
- For maintainers: a run of the MCP proxy's tests no longer leaves a `node` process behind.
- For maintainers: the `/update-empstack` runbook describes the entry skill as it is now, and says that upstream ports, not empstack itself, stay Claude only.
- **arena** picks a judge at least as strong as the main model. It used to suggest weaker ones, which a hook refuses.
- With `subagent approval: off`, the subagent rules no longer also tell Claude to stop and ask before it raises a model or adds a step. That holds for `on` alone, as `/empstack:setup` says.
- The note on a refused search of the whole disk no longer points at Glob and Grep, which `empstack:slim` does not have.
- `/empstack:te-toolprune` says once, not twice, that `measure` sends two paid requests.
- An unattended Wayfinder run leaves a ticket that is the user's to decide open and lists it in the final report. Two rules disagreed on this.
- The Shipping playbook merges by the method the repo's docs name or its settings allow, and squashes when they leave it open. It always squashed before, which fails where squash merging is off.
- **correct** keeps only the rules nothing enforces yet in the agent instruction file, in line with **technical-writing**.
- The review-bot rules no longer say that some findings "have been real every time", a claim with no record behind it.
- For maintainers: `/update-empstack` audits the shipped prompts with Claude Code's `prompt-audit` when a new Claude model is out.

## 0.15.51.30 (2026-12-25)

### Added

- `sidebar language` (auto, english, korean) in the sidebar and `switches.md`: a Korean sidebar no longer needs the reply-language check, and a change shows at once. auto follows Claude Code's own `language` setting.
- Sidebar: `days kept, desktop app` shows and sets how long chats of the desktop app are kept (`desktopSessionCleanupPeriodDays`), beside `days kept`, which alone never clears them. 0, the default, is no limit.
- Sidebar: when the daily `claude update` for the terminal fails, the `cli update` row says so in red with the update's last line, until one works. It failed unseen.
- Claude hears once per limit window, in one short line, that the plan's 5-hour or week use passed 80%, with the number and the time it resets. The line tells it, at your prompt or as a step of its plan is done, and asks nothing of it; before, only the sidebar showed the number.
- Skill security check: more ways to install are looked up: `cmd /c npm i`, `powershell -Command "npm i"` and `iex`, updates (`npm update`, `npm audit fix`, `pnpm up`, `yarn upgrade`, `yarn up`, `bun update`), `uv sync` and `poetry install` with their own lock files, `pipx upgrade` and `inject`, `uv tool upgrade` and `python -m uv`. `popd` and `Pop-Location` lead back to the right project, and an install in a folder named only by a variable gets a note instead of a look at the wrong project.
- docs: a new reference page lists every switch, everything that leaves the computer, and everything that spends money or plan use on its own.
- Forms for reporting a bug or an idea on GitHub, and `SECURITY.md`, which says how to report a security problem privately.
- Repo tooling: every day the newest Claude Code is checked for changes that break empstack: a call it no longer has, a tool or parameter that is gone, or a system prompt overlay that lost over 30% of its saving. Such breaks were found only after users had them.
- Repo tooling: when a pull request's checks pass only on a rerun, the rerun workflow's summary names the jobs and tests that had failed. A test that fails by chance left no trace.

### Changed

- "Do only step 1 today" or "stop here" no longer pushes Claude past that point: the reminder about open plan steps now lets it say in one line that you asked it to stop, with the steps left open. In plan mode the reminder does not come.
- When the work is done and only the plan was not ticked, the reminder about open plan steps has Claude update the plan alone. Claude wrote its whole answer a second time, or a line on housekeeping stood below it.
- The bug hunt after 20 or more new lines says that Claude does it alone when it may start no subagents. Under instructions that forbid them it spent its last message on why no hunt had run.
- The bug hunt and the `simplify` reminder now count code that Claude wrote with a shell heredoc (`cat > file <<EOF`), and edits anywhere in the checkout when the shell stands in a subfolder. A large change made that way ended with no review. Files changed by `sed` or a script still do not count.
- When one of empstack's checks fails, it is still skipped so your work goes on, but a short notice now says so once a session and names the file with the reason, `hook-errors.log`. Before, a failure was logged only with `EMPSTACK_DEBUG=1`, so checks could be off with everything looking well.
- Before a panel, a fan-out or an unattended run, Claude now says how many agents it expects and roughly what they cost. A panel seats five at most unless you ask for more, and an unattended run stops and reports at a limit you gave.
- Asking how a PR stands now gets one status check. Claude pushes fixes and answers reviewers only when you ask it to get the PR green.
- Wayfinder shows you the map and ticket titles and waits for your yes before it files them on a tracker others can see.
- `recall`, `interrogate`, `blast-radius` and the decision log's closing note write their headings in the language of the reply.
- The shipping, babysit and PR steps and the worktree audit use `gh` alone. They no longer look for `origin`, the command line of Cursor's own forge.
- Adaptive autocompact: a request that runs for hours may be compacted by Claude again once 100k tokens came in since the last compaction. It could do so once per request, so an unattended run carried its full context on until Claude Code compacted in the middle of a turn. Two in a row stay refused.
- In a session that compacts many times, the summary no longer has to carry everything the one before it held: finished work whose result is in files or commits, superseded plans and repeated tool details may go. Each summary came out longer than the last, and slower to write.
- The terminal's `/model` list takes only the newest GPT and Gemini model of each kind, as the sidebar does: 11 rows where both companies gave 27. The company's default, the model you use, the one a `gpt model` or `gemini model` line names and any with an autocompact size stay. `/model` and an older name still works.
- Sidebar: the lists you opened, the tab, its period and `Detail` come back with the conversation when the desktop app restarts it. They went back to their defaults each time.
- Sidebar: the `mcp idle` tip says that `off` puts the desktop app's MCP servers back, while `untouched` leaves them as they are now.
- The PR watcher's answers name the commit they are about, so one on an older commit can be told from one on the newest. Unresolved review threads come with their comment id and link. A red check that GitHub does not require for the merge is marked as such, and while a merge queue or auto-merge has the PR, it no longer ends the watch of a stack.
- `watch-pr --help` says that the PR list of `--stack-prs` needs quotes in PowerShell.
- TokenEconomizer no longer tells you at a session's start that it added a map or learned facts, or read earlier sessions. Those notices asked for nothing. `/empstack:te-status` and `/empstack:te-microskills` still show it.
- docs: README says how to remove empstack, what Node.js, Git and Python are each needed for, and how to get a fix before the next release (the marketplace is updated first; without that the old version was installed again).
- Claude hears of your plan's 5-hour or week limit a second time at 95%, so that in a long session it does not start as many subagents as ever with the limit nearly gone.
- A subagent that may not start agents of its own no longer gets the `Agent` tool in a session that uses the empstack skill. Its every call there was refused, and the tool's text took about 3,600 characters of each request.
- A text given to a script file, as in `bash commit.sh <<'EOF'`, is no longer read as shell commands. A commit message that named `claude -p` was refused as a call with no model.
- docs: the features page says what a skill check costs, which ways of giving Claude instructions it does not see or sees late, why `/autocompact` or a new session can be refused, that agents a Workflow starts get no approval dialog and no pinned model, that `empstack:slim` drops what other plugins add to the system prompt, and that the bug review can come a second time. Its sidebar section is the same in both languages, and small errors in the README, features and development pages are fixed.
- docs: the README's sidebar pictures show today's sidebar: the `Now` and `Totals` tabs, one line a subagent with its tool calls folded, and Opus 5.6.
- Repo tooling: CI fails when empstack calls something the released Claude Code no longer has. `claude plugin validate` printed it as a warning that nothing read, so a misspelled or removed call would have reached users.
- Repo tooling: the workflows take GitHub's actions by commit instead of by a tag that can move, and a check run that ships nothing can no longer push a waiting release out of the queue.
- Repo tooling: `routing/descriptions.mjs` shows the score of the skills in the model's listing on a line of its own, as empstack starts every other skill by path. `bench-reach.mjs` prints the 90th percentile beside each median, and the two trees take turns instead of one running after the other.
- For maintainers: tests now hold much that could break with every test green: the GPT and Gemini bridges, the Totals programs, the real hooks module in plain Node (so CI runs it without `claude`), the PR watcher's rules, the worktree audit, the test-run recorder with every runner it names, the MCP idle proxy, and the TLA+ and Lean halves of `statechart`. Set `LEAN_SYSROOT` to compare the recorded Lean facts with your own Lean.

### Fixed

- Skill security check: a check that broke off or ran out of its time let the skill run unread, with nothing on screen. It now refuses the skill and says the check did not finish. A second call for a skill still being read waits for the same review, and packed text in a skill is opened up to 20 MB in all.
- Skill security check: a command that runs a skill's file is checked however it names the file: by a variable, a loop, braces, a pattern or a substitution, with `//` or a default such as `${CLAUDE_CONFIG_DIR:-$HOME/.claude}` in the path, in a config folder of your own, by its bare name after `cd`, or through `PATH`, `NODE_OPTIONS` and `PYTHONPATH`. So is one behind `FOO=1`, `timeout 60`, `setsid`, `doas` or `cmd /c`, one behind an option such as `python -E`, one run by `find -exec`, `cargo`, `go test`, `dotnet`, `gradle`, `mvn`, `just`, `pip install <folder>` and others, and in PowerShell one named with `Join-Path`, by a loop, `Import-Module` or `Start-Job`. Each skill a command runs is checked, not the first alone, and after a `cd` to a folder that only the shell knows (`cd "$(git rev-parse --show-toplevel)"`) the skill is looked for from the folder the command starts in. These ran unread. Where nobody can tell which skill `$1` is, Claude is asked to write the name out.
- Skill security check: a command that puts files into a skill and runs them in one go, such as `git clone <url> ~/.claude/skills/x && ~/.claude/skills/x/setup`, is refused with the advice to do the two in turn. The check read the skill before the new files were there, or found no folder and let the command go.
- Skill security check: deleting, copying, moving, editing or reading a skill's folder no longer counts as running the skill. `rm -r .claude/skills/x && npm run build` was refused as a whole, and an edit of your own skill cost a review. A command that runs a file or a package script from the folder is still stopped until the skill is read, now also through `eval`, `iex`, `pytest`, a loop, or a copy or unpacked archive of the same command.
- Skill security check: a command that only reads, lists or edits a skill's files no longer counts as running it: a version question, a syntax check (`node --check`, `bash -n`), `find <skill> -exec grep …`, inline Python or Node code, `[IO.File]::ReadAllText(…)`, or a list of its files in a variable. They cost a review, or were refused.
- Skill security check: an unattended run no longer stands still at the check's question. When Claude itself calls a skill that needs your answer, that call is refused at once and Claude goes on without the skill. The question stays open, and your answer counts for the next call. A skill you type as `/name` still waits for you.
- Skill security check: a script that lies in the skills folder itself, such as `~/.claude/skills/build.py`, could never run: the check took the file for a skill's folder and failed each time. It is now read as a skill of one file, and runs once nothing was found in it. `Turn this skill off` renames that file.
- Skill security check: a skill's `SKILL.md` and its own files are read before copies in `.claude/worktrees`, `node_modules` and other dot folders. In a skill with many copies the check could reach its limit before the skill itself and still say that no harm was found. Where `SKILL.md` could not be read, the box now says so.
- Skill security check: an answer of the reviewer's that came without its lists of findings, or a harm it named without a quote, counted as nothing found, and the skill ran. The first now counts as a check that did not finish, the second as a part to look at.
- Skill security check: a Python skill that had run before was stopped at its first check with "Don't run", over the `__pycache__` files Python itself had left there. Those files are now deleted each time the skill is used, and Python makes them again. Another file put into `__pycache__`, or a `.pyc` elsewhere in the skill, now counts as a change: a skill that had passed ran it unread.
- Skill security check: `Check with VirusTotal` uploaded files that held GitLab, Hugging Face, npm or Stripe keys, a Slack hook, a web token, a written-out password or an address with one. Such files now stay behind, and the result names each file that was not sent.
- Skill security check: under data rules of your organization, such as HIPAA or zero data retention, no package name goes to the lists and `Check with VirusTotal` is not offered. The same rule already kept a session from GPT and Gemini. The question, or a note at an install, says why.
- Skill security check: the names of private packages stay private. An `@company/package` at an exact version went to OSV; now npm, which the install asks anyway, is asked first, and a name it does not have goes no further. An install from another registry, by `--registry`, `--index-url`, `.npmrc`, `.yarnrc.yml` or pip's settings, is not looked up at all, and a note says so. A package from a company's registry inside a skill is read as the skill's own code instead.
- Skill security check: an answer typed into the box in your own words, such as "I wrote it, just run it", reached Claude as "The person chose not to run it". Claude now gets your words, and how to ask you again.
- Skill security check: the reviewer was not told that a skill's own `.git` folder is left unread, saw only the first part of a gzip text made of several, and got file names as bare text that could pass for instructions. All three are closed.
- Skill security check: a script saved in an older encoding, such as a `.bat` in Windows' Korean code page, or holding one stray control character was called "not text" and never read. The reviewer now reads it.
- Skill security check: a link from a skill into its own `.git` folder, which is not read, and a script that begins with the first bytes of a picture (`GIF89a=1;`) are named as unread. The skill passed as clean.
- Skill security check: a bare `pnpm install`, `yarn`, `bun install` or an `npm ci` inside a workspace is now looked up at the versions its lock file pins. Before, only a `package-lock.json` beside the project was read, and any other project was judged by the newest releases: a pinned bad release went through once a clean one was out, and a clean one was stopped while a bad one was newest. It reads `pnpm-lock.yaml` (6 and 9), `yarn.lock` (classic and Berry), `bun.lock` and every `package-lock.json`. For a lock it cannot read, such as `bun.lockb`, a note says that its versions were not looked up.
- Skill security check: a version you changed in `package.json` is looked up before `npm install` brings it. Only the version the lock file still held was. `poetry -C <folder> add`, `python -mpip install` and `uvx --prerelease allow <package>` are read right too.
- Skill security check: a package is looked up also where a variable, a loop or braces name it (`P=evil; npm i $P`), through `eval`, with `bun a`, behind `setsid` or `doas`, or where an output redirection touches its name (`npm i evil>log`). It was installed unasked.
- Skill security check: one package that could not be looked up no longer lets every install through unchecked for 10 minutes. The others in the command and the commands after it are looked up as usual, and the note names what had no answer. `pip install aiohttp`, `uv` or `grpcio` set it off, since PyPI's page on them is 5 to 13 MB; the check now reads a list of about 10 KB.
- Skill security check: a skill with many npm packages no longer waits minutes on a network that swallows requests. A list that gives no answer within 8 seconds is not asked for the rest, and the note that the skill is being read shows before npm is asked.
- Skill security check: in the Korean box, VirusTotal's English explanation stood in the middle of a Korean sentence. It is now quoted as VirusTotal's own English text, and left out when the verdict already says all is well.
- A turn that waits for a command Claude Code moved to the background by itself is no longer sent back with "Your plan still has open items": a build past the time limit, one moved with Ctrl+B, a workflow. The same holds when a subagent's report or a note of the desktop app comes in while it runs.
- A turn that ends by asking you is no longer sent back to go on with its plan when the question is followed by its options, another sentence or a list of sources, is a request such as "…알려 주세요" or "let me know", or is in Japanese or Chinese, which puts no space after it. Only a reply whose very last character was `?` counted.
- Tasks left from a request you stopped with Esc no longer come back as open work after a later, unrelated request. With the terminal's TaskCreate list, Claude was told to continue them. They count again once a request takes one of them up.
- A message you type while Claude finishes its answer to the one before gets the checks at the end of its turn: open plan steps, uses of changed names, the bug hunt, `simplify` and the reply language. It counted as part of the request before it, whose reminders had been given already.
- Code that is gone again when the turn ends, such as a deleted probe script or debug lines taken back out, no longer starts a bug hunt or a `simplify` run.
- A code file that Claude wrote, deleted and wrote again counts once toward the bug hunt and the `simplify` reminder. Its lines counted at each write, so a small change could ask for a review.
- With a reply language set, an English mail, pull request text or translation you asked for is no longer sent back to be written again in your language.
- `claude -p` no longer gets a bug hunt, a `simplify` run or a rewrite in your reply language after its answer. Each cost a scripted call extra, and the call printed what Claude said last in place of the answer. A reminder about open plan steps still comes, and now asks for the whole answer again.
- A subagent that answers through a structured result is no longer told that its final message is empty.
- A `/clear` while empstack compacts no longer starts the old chat's task in the new one.
- Asked to compact and wait, Claude no longer sets off the next task by itself.
- Terminal: a message you type while Claude is starting its own compaction no longer cancels it. Your message is answered first, then the chat compacts and the task Claude had lined up follows, with a word that it may be done already. That task came right after your answer as if new, in the full chat.
- Desktop app: a message that comes in while Claude's own `/compact` still waits no longer leads to two compactions in a row, the second with nothing told to keep. A second call changes the waiting one, and a request your message overtook stays in the summary.
- A request that Claude carries over a compaction says that it may be done already when a subagent's report or another session's message took a turn before it. Claude did the job in that turn and then got the same request as if it were new.
- Your auto-compact size carries over to a new minor version of a model from the first session that runs it, before an empstack update names it: with `opus autocompact: 350k`, Opus 5.7 would have gone back to 400k. It holds from the session after that one, since Claude Code reads sizes as a session starts.
- The context meter and the sidebar's Context card show where a session with no auto-compact size really compacts. They said 967k on every 1M model, while Claude Code compacts most at 367k, so the half-full note and the hint to raise the size came after the compaction, or never. The size now comes from Claude Code itself once the model has answered, and also follows `/autocompact` used mid-session.
- An agent file whose tools stand on one line with a rule in parentheses, such as `tools: Read, Bash(git log:*)`, now takes the auto-compact size you set for it. The sidebar said that `tools` does not read.
- Sidebar: the tips on autocompact sizes say that Claude Code compacts about 33k before the size. They called the size the place where it compacts, so a size of 133k beside a meter at 100k looked wrong.
- In the desktop app, "This conversation so far" beside each prompt goes on from where it was after the app restarts an idle session. It began again from nothing each time, and the first prompt after a restart had no "Last turn".
- A new session no longer waits up to 15 minutes before its first request because an earlier session with the same brief died while it was raising the model.
- A desktop-app session started without a `model` is held back at most once per request. The same start in slightly other words was refused again, brief and all. A cloud session is not held back, since the app ignores the model there.
- The Agent tool's own text now asks Claude to name a subagent's model and effort. It used to tell Claude never to pick an effort, so empstack refused about one start in seven and Claude wrote the whole brief again.
- With `subagent approval: on`, a reviewer subagent starts on the model you pick in the dialog. After `All on Haiku` or `All on Sonnet` every reviewer was refused as weaker than the main model, whatever model Claude named.
- A model you pick in the `subagent approval` dialog now holds over the switchboard. With a switch pinned to another model, or to GPT or Gemini, `All on Haiku` was asked, answered and then ignored.
- A switch pinned to GPT or Gemini no longer moves a workflow's agents there, as `/empstack:setup` has said all along.
- A model's autocompact size typed in the sidebar holds when it is the first thing you ever set there. With no `switches.md` yet, the new file went straight back to `auto`.
- The reply-language check no longer sends an answer in your language back because the short notes before it were in English. The rewrite only said the same answer again.
- The `subagent approval` dialog names the model and effort the first subagent will run on. Where a switch pins one, such as `default: sonnet low`, it named the model Claude had asked for.
- A switchboard line set to `inherit` no longer has `empstack:gpt` or `empstack:gemini` run on Claude without a word, so a GPT opinion you ask for is GPT's. These two types stay on their company's model; every other subagent under `inherit` runs on the main conversation's model as before.
- `claude -p --help` and other calls that only print something are no longer refused for naming no model, nor is a call whose options stand in a shell variable, as in `claude -p $FLAGS "hi"`. The whole command was refused with a reason that was not true.
- `claude -p` is also seen behind `cmd /c`, `winpty` and `Start-Process`: such a call has to name a model and effort too, and a big model gets the note on picking a smaller one. They ran on the big default model without a word.
- `/model GPT-6-Luna`, typed with capitals as empstack itself writes the name, reaches GPT. The request went to Anthropic, which does not know the model. The same holds for Gemini.
- Gemini: a connection that drops in the middle of an answer no longer hands the rest of the turn, or a subagent's whole job, to Claude. The answer is asked for once more, and Claude takes over only when that fails too. The reason then says that the connection to Google dropped, where it said "aborted".
- The Codex that empstack installed is renewed by `Connect` too, and the old one goes on where that fails. A weekly renewal that failed now says so under the `gpt` row and is tried again the next day; it was silent, and the next try came a week later. A Codex you installed yourself is left alone, as before.
- ChatGPT: where the only Codex is the one in an editor's extension or OpenAI's desktop app, the newest copy is used. An older one could be, when an update had left it behind.
- Drawing with GPT no longer starts the MCP servers of your own Codex configuration. They slowed the start and could be called outside Claude Code's permissions.
- The `image` tool saves to and reads from the right place when Claude names a file `~/Desktop/cat.png`, or `/c/Users/...` as Git Bash writes it on Windows. It said the picture was saved, into a folder named `~` inside the project or into `C:\c\Users`.
- `Stop` while a picture is being drawn ends the drawing. It went on in the background, up to five minutes, and could still save the file and use up your plan or cost you money.
- A test run cut by a filter such as `| tail` is noted again in every Bash call. Claude Code hands some commands to a bash it started ahead of time, and there the note with the real result was often missing.
- `switches.md`, `settings.json` and `hub.json` are now replaced whole, one session at a time, so a full disk or a crash leaves none of them half written. A switchboard that suddenly reads as empty is left alone.
- Sidebar: a model size that does not read, such as `opus autocompact: 80k` or `20만`, stays in `switches.md` as you wrote it and shows red with the size in force. It was silently replaced by the size in `settings.json`.
- Sidebar: a plan limit that starts over within a day shows the hour, also when that is after midnight. At 22:30 the 5-hour limit said only `resets Dec 25`; it now says `resets 02:00`. A limit for one model or budget, such as a 7-day Opus limit or a gateway's spend limit, says which it is.
- Sidebar totals: a corrected price now reaches the days already counted. Costs of Opus and Sonnet 5.6 counted before 0.15.51.26 stayed at the older, higher prices for good. The next time you open Totals it counts the transcripts still on this computer again, once, which can take a few minutes; days whose transcripts are partly gone keep the amounts they had.
- Sidebar totals: a Claude version empstack has no price for yet shows under `no price known`, not at the price of the version before it.
- Sidebar totals: requests of one session with the same token counts, such as the first ones of subagents started side by side on one brief, count each, not once. And a session's requests no longer count twice when you open Totals before its first turn has ended.
- Totals failed with `ENOENT` when another session's count deleted an old file at the same moment. It now shows the totals.
- Sidebar: in a narrow terminal the switch names take at most half the width, and a longer name stands above its value. The column was 34 cells wide whatever the width, and Hangul names were counted at half their size.
- A playbook or skill that Claude reads through the shell (`cat`, `sed -n`, `Get-Content`) now counts as opened, as one read with the Read tool does: the sidebar shows its stage and steps, and after a compaction Claude is told to read it again. A search over the file or a look at its first lines does not count.
- Sidebar: a follow-up message to a finished subagent keeps its row. The name, the tool count and the tokens went back to the start, and the count began again. The message itself now reaches a worker as Claude wrote it; empstack tried to put the worker rules before it, which Claude Code refuses.
- Sidebar: "This turn" keeps the playbooks and skills it lists until your next request. It emptied in the middle of a turn when a background command or subagent finished, or when you typed something while Claude was working.
- Sidebar: a `claude -p` run whose command changed to another folder first shows its tokens when it ends. It showed none, as Claude Code gives no time for the folder its transcript is in.
- Sidebar: a background `claude -p` run stays "running" while its command waits for input or a monitor reports something, and one Claude Code stopped reads "stopped". Any notice about it turned the row to "completed".
- `mcp idle`: a server that once failed to list its tools, for instance for want of a key, no longer stays without tools in every later session. The failure was kept as its list, and only a tool call would have started it again.
- `mcp idle`: a full disk no longer leaves the Claude desktop app's config half written: it is replaced whole.
- `mcp idle`: a `claude -p` run no longer edits the desktop app's MCP configs, nor puts the line asking for a desktop app restart in its answer.
- The system prompt overlay no longer carries seven passages of the desktop app's own prompt. It now moves the lines it finds in the live prompt, as its other entries always did.
- `kill $!` ends a server that Claude started in the background with `node`, `npm`, `python` and the like. It ended only empstack's wrapper around the program, and the server went on holding its port. Those names are wrapped now only in a command that pipes a test run, so `command -v node` prints the path again.
- A test run in the background prints as it goes. Its output used to stay empty until the run ended, so a slow suite looked hung and a watch run never printed. `2>file` after a test command now gets the errors too.
- A command under `set -u` can run a bare `yarn` again: it stopped with `$1: unbound variable` and installed nothing. A test run into a pipe now runs under noclobber (`set -C`, also from your shell profile), where it never started, and under `set -e` it shows its output in every shell.
- `command -v python3` in Claude's shell no longer finds a program that is not installed (`pnpm`, `cargo`, `timeout` and the other wrapped runners too), so Claude picks the one that is there. A `node` function of your own profile, such as a lazy nvm's, keeps working.
- On Windows without Git Bash a session starts with no hook error from empstack. A session resumed, cleared or compacted many times no longer piles up copies of the same two set-up lines before each command, and one resumed after a plugin update prints no "No such file" line.
- Tool output fold: Claude says less often that it answered without seeing an output it had read. The full text goes once and is then taken out, and the note left behind now says that Claude read it and that empstack took it out to save tokens. In long Haiku 5.5 sessions the false claim fell from 8 of 15 to 4 of 24. A folded output that Claude had not answered when another message followed it now goes along whole.
- Tool output fold: a short file with long lines, such as a few records of JSON, stays whole when a command prints it. Under 14 lines any text passed for a log. And what `cmd /c "gh issue view 1"` prints now counts as text from outside.
- Tool output fold: a file that a command prints after doing something else (`date; cat notes.md`, `ls docs; sed -n 1,200p a.md`, `find … | xargs cat`) stays whole, as the docs say. Only the first program of a command was looked at, so Claude lost such a file after one step and read it again. Output that `tail` or `head` only shortens still folds, and so does a script's that the same command wrote with `cat > file`.
- The root-scan guard no longer refuses a search of a normal folder whose path begins with `$(...)`, such as `grep -rn x "$(dirname $F)/.."`. It took the text behind the parenthesis for the root of the disk.
- A command refused after failing three times runs again once you send a message. After you started Docker or signed in, "try again" used to be refused until some other call had succeeded.
- The loop guard and the learned facts know Korean error messages of Windows, PowerShell and compilers, and the `python3` that only points to the Microsoft Store.
- The loop guard no longer calls a turn stuck when it fixes one bug after another with a failing test first. It took different failures for the same one, kept counting after the test passed, and read printed code with the word "error" in it as a failure.
- The loop guard tells the failing tests of jest, vitest, mocha and PHPUnit apart by name, and counts rspec's `5 examples, 2 failures` as a failed run where the exit status is unknown. Fixing a red suite test by test counted as one failure that kept coming back.
- Loop guard: files changed from PowerShell (`Set-Content`, `Add-Content`, `Out-File`, `[IO.File]::WriteAllText`), `py -3 -c`, `C:\...\python.exe -c`, `node -e`, `find -exec sed -i` or `xargs sed -i` now count as edits. A turn that edited this way looked as if it had changed nothing.
- The loop guard's judge now runs in the session itself, so it also works where `claude` is not on PATH or not signed in in the shell, such as with the desktop app alone. Before, it stayed silent there without a word.
- Loop guard: with `loopguard_aggr=aggressive`, a judge call that failed or gave no verdict no longer interrupts Claude with a redirect. It counted as "could not tell".
- TokenEconomizer: a value typed into a command, such as `PAYMENTS_API_KEY=…` or a password in a URL, is no longer kept in a learned fact, given to later sessions, or written to the loop guard's action log. The variable's name stays. What earlier versions stored under `~/.tokeneconomizer` is cleaned once, at the first session start, also with TokenEconomizer switched off, and `te-microskills forget` now takes the fact's text out of the file. The same holds for a key searched for with Grep, as in a check for a leaked one.
- TokenEconomizer: learned facts about the outside world no longer outlive it. "No git remote, no branches or tags" is not learned any more, and a stored one goes. A host whose connections were refused leaves its fact as soon as a fetch, `git push` or `gh` command reaches it, or after five sessions with no new refusal, and the fact now says that one try can tell. `localhost` and private addresses are never in it.
- TokenEconomizer: a `config.json` that is not valid JSON, such as one with a stray comma, no longer brings back what it had switched off. TokenEconomizer is off until the file reads again, and says so once. One non-UTF-8 character, as in a file saved in cp949, no longer costs the file's other settings.
- TokenEconomizer: the notice about paused model calls, and `te doctor`, no longer suggest `microskills=on`, which turns on paid learning. They say how to sign in, and name a setting that is already on.
- TokenEconomizer: the hooks and the Python part now hold off each other while they write what the loop guard learned about a repository's turns. Each used a lock the other did not see, so one write could undo the other.
- TokenEconomizer: the import of earlier sessions no longer takes a deleted project's sessions for this one's when Claude Code files both under one folder name, as it does for two Korean names of the same length.
- TokenEconomizer: agents that a `Workflow` run starts are read too. A tool only they used was pruned as unused, and their tokens were missing from `te-status`.
- TokenEconomizer: a session log it cannot read is left out, and `te doctor` names it. One such log ended all later learning in the repository, with nothing said.
- TokenEconomizer: a forked session counts only what was said after the fork. Its copied history counted again as unused tools, tokens and failures, so one failure could become a fact.
- TokenEconomizer: with `microskills=on`, the masked commands and outputs it keeps of your last sessions are deleted when you switch paid learning, or TokenEconomizer, off. They stayed on the disk for good.
- TokenEconomizer: when a learning run was killed on Windows, a full copy of the conversation stayed in the temp folder. The next session start deletes such copies once they are an hour old.
- TokenEconomizer: with `microskills=on`, a pattern the model writes that matches any text, such as `.`, no longer proves a fact, and one that would search for ever is stopped after 3 seconds and refused. It could keep a learning run busy without end.
- With `microskills=on`, the model that proposes facts is shown a session's commands without the repository's own path again. A folder with letters and digits in its long name was masked first, so `npm run build` read `cd /home/me/… && npm run build`.
- `/empstack:te-toolprune restore` takes a server's name (`restore github`) or a pattern, which the session's note names, and says so when nothing matches. `apply` refuses a protected tool such as `Bash`.
- `/empstack:te-microskills forget` takes an id copied from its list: ids that hold spaces are printed in quotes.
- TokenEconomizer: `SendMessage` and `SendUserFile` stay protected from pruning when you replace the protect list, and its messages name the `/empstack:te-…` commands you can run instead of `te …`.
- `/empstack:te-toolprune measure`: the command's text now says that it sends two small paid requests.
- `te feedback` no longer opens the browser at a Google Forms address that already carries the summary. It prints the link and says what opening it sends.
- TokenEconomizer: session files that are folded, or whose log is gone, are deleted after 30 days, and so is the Python bytecode of plugin versions that are no longer installed. Both stayed forever.
- Tool pruning: an MCP tool now counts as unused only in sessions that had it. A server you turn on for some sessions lost its tools after a few sessions without it.
- Tool pruning: a session without ToolSearch, as under `ENABLE_TOOL_SEARCH=false`, keeps all its tools. A pruned one could not come back there.
- The PR watcher says `READY` only when GitHub would take the merge. It said so for a PR that GitHub reports as `BLOCKED`, for instance by a required check that never ran, and seconds after a push when only a quick bot had answered. It now waits, names `BLOCKED` when the time runs out, and watches a commit for a minute before it calls it ready, so a PR that is green already takes that minute too. A PR with no checks is still ready, and the text says that there were none. The status table shows the block, and a merge conflict that a draft or a missing approval used to hide.
- Watching a stack land ends within minutes when the next PR is in no merge queue and has no auto-merge, for instance after the queue threw it out, and says that nobody will merge it. It waited an hour for the queue, and then again. A PR that is already merged reads `MERGED` in the readable output instead of `READY`, and the advice for a closed or draft PR no longer speaks of a queue.
- The PR watcher with an old `gh` that has no `gh pr checks --json`: a check that passed on its re-run is no longer reported as failed because of the run before it.
- The PR watcher writes a `WAITING` line only when what it waits for changes. An hour of a long build put the same line in Claude's context 60 times.
- Asking the PR watcher for the status once (`--status-only`) always answers at once. With GitHub's rate limit used up it waited up to an hour; it now says that the limit is used up and when to ask again.
- Worktree cleanup no longer calls a worktree `safe` to delete when it holds edits that git was told to ignore in a tracked file (`skip-worktree`, `assume-unchanged`), such as your own settings. It shows them as `+hidden`.
- `statechart`: an arrow whose label ends in brackets of your own, such as `play [once loaded]`, keeps the condition from the other region: `play [once loaded, when on]`. The chart dropped it without a word and showed a step the model forbids, such as playing with no network.
- `statechart`: a model with a value spelled `undefined` or `NaN` gets its chart and report. The command refused it and blamed a view the person never wrote.
- `statechart`: a relative path in `TLA2TOOLS` or `JAVA` works. It failed with a message that blamed the spec. A jar that is not there, or a Java that does not start, is now named.
- `statechart`: on Windows with a Korean code page and Java 11 to 17, Korean values of a TLA+ model no longer turn into `�`, which merged different states into one. The TLC that empstack installs reads no Korean in a spec at all; the skill now tells Claude to keep the spec in ASCII and write Korean in the view.
- `statechart`: a mistake in the view file no longer throws away a finished TLA+ check. The command still exits 2 and draws no chart, but writes `report.md` and `tlc.out`, which say which rules broke and how. Before, minutes of checking ended in one line about the view.
- `statechart`: a long TLA+ check prints TLC's state count once a minute, so slow and never-ending look different, and the last count stays on screen when you stop it. It showed nothing until it ended.
- `statechart`: when a Lean file's `import` fails, for example because Mathlib is not built, the command now prints that import error. It used to say the theorem was not found, with no candidates.
- `statechart`: a Lean proof a little over the 40-box limit now folds just enough of its steps to fit. It folded its largest part whole, so a 41-box proof came out as 3 boxes.
- `statechart`: a Lean that elan installed is found even when elan's default is another version or not set. On Windows the command said to install the right Lean with elan, and gave the same error again once you had.
- `statechart`: the `.mmd` files of a Lean proof write Korean labels, ℕ, ℤ and ℝ as they are, not as number codes such as `#8469;`. The drawn chart looks the same.
- A step that hands Claude to a skill only you can type, such as `why` from `no-comments` or `arena` from `interrogate`, now names the skill's file to read. Claude Code refuses to call such a skill, so the step could be skipped.
- Three steps now work as written: `automate-me` dates a skill by its file, not by `git log` in a folder that is no repository; `recall` and the decision-log audit take this session's transcript by its id, not the newest file; review-thread ids come from the watcher's JSON.
- The GitHub tracker notes now create the `wayfinder:*` labels first. A repository without them would refuse the first map issue.
- Skills no longer point at things that are gone: an "Autonomy" section, a "Skipped in Claude Code" message, a "new task" phrase, and a lead who always typed `/empstack:empstack`.
- `help` and `reflect` say "skill folder" again where a rename had left the made-up words "skill pruninger".
- `/empstack:help` no longer says `prompt-overlay` starts only when you type it, and lists `recall` and `sharpen` among the skills that do.
- `/empstack:setup` run again no longer drops the switch of a subagent type you made, such as `doc-writer: sonnet low`. It removes only switches empstack itself shipped and retired.
- `setup`, `sharpen`, `adaptive-autocompact` and `prompt-overlay` load in tools that read a skill's header as strict YAML: their descriptions held an unquoted colon, which such a reader refuses. `check.mjs` now reports such a line.
- The 0.15.51.17 entry said the prompt overlay rewrites the `model` and `effort` texts of `start_session`; it takes both out. The plan for a public bench that never ran left the repository.
- Repo tooling: a release no longer goes out when the one test that loads the hooks module could not run. `release.mjs prepare` printed `skipped` and committed; it now stops.
- Repo tooling: turning a release's PR into a draft holds it. The draft landed as soon as its checks passed.
- Repo tooling: GitHub takes a release's `main` and tag together or not at all. When only the tag failed, `main` had moved, and a second run said the release had landed and left it without a tag.
- Repo tooling: Ctrl+C while `release.mjs prepare` runs its check puts the version and the changelog back. They stayed changed, and the next `prepare` refused the working tree.
- Repo tooling: `engine-drift.mjs` read no type errors at all in a terminal where Claude Code prints `>` instead of `❯`. It now reads any mark, and stops when it cannot read an error Claude Code printed.
- Repo tooling: a `check.mjs` stopped with Ctrl+C ends the tests it started and deletes its temporary folders, and the next one deletes those of a check that was killed. Until now both stayed behind.
- Repo tooling: a `check.mjs` that is stopped during the module test ends `claude plugin test` with it and leaves no folder, and checks in two checkouts no longer write the same log.
- Repo tooling: tests run from a git hook, or from `git rebase -x` in a linked worktree, no longer commit into the repository they run in, change its user name or add a remote to it. `check.mjs` also keeps your commit signing, proxy and `TE_*` settings from the tests, which failed with any of them set.
- Repo tooling: a test no longer writes Python bytecode into `plugin/te`, which made two others fail now and then in a fresh checkout.
- Repo tooling: `tool-cost.mjs` measures `plugin/hooks/tools.ts` again. It said 0 tokens saved, because it copied the file without what it imports and Claude Code left it out in silence. It now stops when the copy cannot load.
- Repo tooling: `hook-bench.mjs` times the end of a turn over a 3 MB transcript. It named a transcript that exists nowhere, so a change that made every turn end six times slower passed as "no median regressed".
- Repo tooling: `subagent-routing.mjs` takes its prices from the Totals tab instead of its own older table, which priced Opus 5.6 a third too high. It now counts the agents of a workflow, counts what a forked session copied once, and prints `no price` for a model without one, where a GPT or Gemini subagent stood as $0.000 and pulled the medians down.
- Repo tooling: `session-overhead.mjs` books the context meter, the repository map, the finish check and every other text of empstack's as its own, by the same names as `cue-report.mjs`, and counts the worker rules in a subagent's brief. Most of it stood under "not empstack's". Lines a fork or a resume copied count once, and the table by workflow tier, which no longer exists, is gone.
- Repo tooling: `cue-report.mjs --entry cli` shows terminal sessions alone; it took every `claude -p` run too. `--days` and `--transcripts` leave out what an old session showed before the window, a text looks unused only after 5 sessions, and the first line names the filters and the kinds of session.
- Repo tooling: `shadow-replay.mjs` leaves a failed run out of every share, where two failed runs counted as agreeing, tries it again at the next `run`, and prints how many points stand behind the shares. It also starts Claude Code where npm installed it on Windows, and ends a run that hangs.
- Repo tooling: `task-bench.mjs` calls no winner before 10 complete pairs of one setup; it named one from a single task. `--model` takes an exact id, each run and probe goes by the model that answered, and `run` refuses to start where the probe left fewer than 10 tasks, as it did 5 of node-semver's, and names the `--count` for `pick`.
- Repo tooling: `port-review.mjs` adds a file's tokens once, however many ledger blocks name it, and leaves code out of the sum. "Copy choices" of `request-report.mjs` keeps the choices of every capture, by its name, where a row two captures share kept the last one's. `live-check.mjs` fails when a file of the plugin folder is gone. `fold-recovery`, `engine-bench`, `shadow-replay` and `task-bench` refuse a number option written in letters, which ran nothing and exited 0.
- For maintainers: `node dev/tools/te-drift.mjs --test` passes again. It knows the tests that empstack's own changes break on purpose, each with why.

## 0.15.51.29 (2026-12-25)

### Fixed

- Switchboard and `settings.json`: a change made in one session no longer undoes one another session saves at the same moment, and a switchboard read while another session is writing it is no longer replaced with defaults. The sidebar and the autocompact sync now save only if the file is still as they read it, and otherwise read it again.
- Worktree cleanup: on Windows, a worktree with paths over 260 characters, such as a deep `node_modules`, is now removed whole. Git stopped at `Filename too long`, leaving the folder behind but no longer listed as a worktree. A worktree a program still runs in, such as a dev server, is now left whole; its files were deleted in part.
- After a compaction, Claude is no longer told to read again a skill whose text it still has. Claude Code puts back the skills loaded with the Skill tool, and empstack's note listed them as gone. Skills and playbooks opened as files are still listed.
- `mcp idle`: a setting the Claude desktop app saves to its config file while empstack is changing it is no longer lost.
- Agents that run tests at the same time each hear of their own run. When a filter such as `| tail` cut a test's output, the note with the real result could go to another agent, which was then told of failures that were not its own.
- An autocompact size set for one session no longer reaches a `claude -p` that session starts in Bash. It was meant for that session alone.
- For maintainers: `events.test.mjs` no longer fails now and then on a file TokenEconomizer makes for a moment to see whether it can write.

## 0.15.51.28 (2026-12-24)

### Added

- Skill security check: npm packages inside a skill are looked up in OSV, a public list of reported packages. One reported as malware stops the skill, even when it equals the copy npm published, which the check used to skip unread. OSV is asked again once a day. Package names and versions go to `api.osv.dev`.
- Skill security check: a command of Claude's that would install an npm or PyPI package reported as malware is not run, skill or no skill. It covers `npm`, `npx`, `pnpm`, `yarn`, `bun`, `pip`, `uv`, `pipx` and `poetry`, and a bare `npm install` looks up the project's lock file. Names without an exact version are looked up at `registry.npmjs.org`, `data.jsdelivr.com` or `pypi.org` first. When a list does not answer, the install goes on with a note.

### Fixed

- Skill security check: a long shell command no longer holds up its own call. The search for a skill's files grew with the square of the command's length: 64 ms at 16,000 characters, 10 to 25 seconds at 256,000. A skill's file run on a line of its own after another command is now seen too.

## 0.15.51.27 (2026-12-23)

### Added

- Skill security check: a skill copied into a `.claude/skills` folder cannot run until it has been read, and is read again when its code or instructions change. Its `node_modules` is compared with what npm publishes, packed text is opened, and Opus reads the code and the instructions with no tools. When it finds harm, or a part it could not check, you see who checked, the result, which parts are suspicious and what is advised, and choose `Don't run` or `Turn this skill off`. `Run anyway` is there only when no harm was found and some part could not be checked. A skill Opus's safeguards refuse to read is called highly suspicious, and you see what its code touches. `Check with VirusTotal` sends the skill there for a second opinion, only when you press it, and asks you again with the answer. Otherwise the skill runs with no message. `skill security check: on opus medium` is its one line: `off` turns it off, and the model and effort pick who reads. npm package names and versions go to `data.jsdelivr.com`, and a skill you send for a second opinion to `ai.virustotal.com`; the plugin's manifest now names both. ([details](docs/features.md#skill-security-check))
- `sessions start on any turn: on` lets a session you left running start the next one. The desktop app refuses Claude's `start_session` on a turn you did not type, such as one a finished background task began, and also while it wrongly takes you to be on another device, which a `/compact` run by a plugin can cause (anthropics/claude-code#119702). empstack then sends the same start again, once, and only when it had already passed the permission check. Off by default.

### Changed

- Sidebar: models, efforts and sizes are picked from lists. A press on the value opens them under its row, and `type a value…` still takes any other. They were typed.
- Sidebar: of the GPT and Gemini models, only the newest of each kind is listed, and those with no autocompact size fold into `other models`. Every version had its own row, 27 with both connected. An older model you use or gave a size stays.
- Sidebar: a subagent's calls by tool show only after a press on `> tool calls` beside the Subagents header. They then list every tool, not the first eight, and an MCP tool goes without its server's name.
- `empstack:slim` no longer tells Opus 5.6 and Sonnet 5.6 to ask before hard-to-undo or outward actions, as Claude Code 2.1.354's own prompt no longer does for those two. Other models still get the sentence, as does everyone with `system prompt overlay: off`. Looking at a target before deleting it, and committing or pushing only when asked, stay for all.
- Skill fold is now called skill pruning, since it drops what the repository has not used, as tool pruning does. The switchboard lines are `skill pruning` and `skill pruning sessions`; old `skill fold` lines are still read and get the new name.

### Fixed

- Repo tooling: landing a release deletes every `release/*` branch whose commits it took in. It deleted its own alone, so releases that landed together left the earlier branches on GitHub.

## 0.15.51.26 (2026-12-22)

### Changed

- The `claude` in your terminal follows the desktop app within a session start: when the app has moved to a newer Claude Code, the next session there starts `claude update` at once, once for each version. It waited for the daily check, so a version out just after one left the terminal behind for up to a day or more.

### Fixed

- Your auto-compact sizes for Opus and Sonnet hold on 5.6, which Claude Code 2.1.354 runs under those names. They were kept for 5.5 alone, so a 5.6 session fell back to the general size. The first session start copies each size to the new model unless you gave it one, and a size set in the switchboard now goes to 5.6 and 5.5, for an account or cloud still on 5.5.
- Costs of Opus 5.6 and Sonnet 5.6 are counted at their own prices. Opus 5.6 went by Opus 5's, 1.25 times the output price and 2.5 times the cache-read price, and Sonnet 5.6's cache reads counted double, in the usage totals and in TokenEconomizer's cache share.
- Long command output folds on Sonnet 5.6 as on 5.5. The list of models that take it named 5.5 alone.
- System prompt overlay: the shortened texts of `Agent`'s `isolation` and `SendUserFile`'s `display` apply again in the desktop app, whose originals Claude Code 2.1.354 reworded.

## 0.15.51.25 (2026-12-22)

### Added

- The sidebar shows how much of the Claude plan's 5-hour and 7-day limits is used and when each starts over, beside the GPT limit, and until when the prompt cache holds the conversation.
- Minimized in the desktop app, the sidebar draws what reads at a glance: the context, the stage, the step in progress and the subagents that run. On a terminal too narrow for the sidebar, the context and the step stand in the status line.
- Three presses in the sidebar: a subagent's row opens its transcript, a skill's row puts its command in the prompt box before what you typed, and `copy` takes the sign-in code of GPT to the clipboard.
- `/empstack:te-status`, `te-config`, `te-repos`, `te-toolprune` and `te-microskills` answer at once, with no model request. Claude used to run the program and repeat its output.
- The plugin's manifest names the hosts it can reach, so Claude Code can show them before you install: Google AI Studio for Gemini, ChatGPT and its sign-in through the Codex CLI, and the form `te feedback` sends to when you say so.

### Changed

- The context line Claude gets beside each prompt is a sentence, `Context: 153k tokens in use, auto-compacts at 317k.`, in place of `ctx 153k/317k`, and it goes on with what the last turn and the conversation took: turns, model requests, tokens, cost and working time, subagents included. Claude can now report those instead of guessing. Three fresh Haiku runs of three took the 317k of the old line for the model's whole window; all three read the new one as the compaction point.
- When Claude compacts the chat with the `adaptive-autocompact` tool, the call ends the turn. Claude used to answer once more just to end it, with the whole conversation read again: 70 times in 30 days of one person's sessions, 256k tokens each at the median.
- Subagents no longer get the `adaptive-autocompact` tool, which refused them anyway. Each of their requests is 322 tokens shorter.
- The notice that a turn still looks stuck stays in the chat as a line of its own. It was a toast, gone in four seconds, and Claude was told to copy it word for word into two messages; that is left for `claude -p`, which prints Claude's words alone.
- A subagent's report no longer waits for the sidebar to read the list of subagents.
- With `mcp idle` on and only fnm's per-shell node on the PATH, a session start no longer runs node to find the install behind it.
- The hooks module type-checks against Claude Code's own declarations but for thirteen judged places: process handles have their type and five libraries a declaration file. An update that breaks a call shows sooner.

### Fixed

- The finish check leaves a turn alone that scheduled its own wake-up (`CronCreate`, `ScheduleWakeup`, `/loop`) and ends with its plan open. It read running background work only, so it told Claude to go on with a plan that waits for the clock.
- Nothing of a session goes to OpenAI or Google while data rules of the organization (HIPAA, zero data retention) apply to it, or while Claude Code cannot tell yet: Claude answers in place of a GPT or Gemini model and says why, and the `image` tool draws nothing. Requests went out whatever the rules said.
- Sessions that start at the same moment, as when the desktop app opens again, start the daily `claude update` and the weekly renewal of empstack's own Codex once between them. Each used to start its own, two installs into one folder at once.
- The request Claude carries over an adaptive compaction is sent also when a report of the desktop app, on a session it started or a pull request it watches, comes in first. empstack took the report for the person speaking, dropped the request and told Claude so.
- A sidebar you closed stays closed in that conversation until `/empstack-sidebar`. The desktop app ends an idle session's process and starts it again at the next prompt, which opened the sidebar anew.
- The `image` tool keeps to your deny rules: a picture `Read(...)` denies is not sent to OpenAI or Google, and nothing is saved where `Edit(...)` is denied. Its own process read and wrote the files past them.
- From the first prompt after a `/rewind`, the sidebar shows the plan and subagents of the conversation as it is now. It kept those of the turns taken back.
- A GPT or Gemini subagent auto-compacts at its own model's window. Under a Gemini conversation a GPT one took Gemini's 1M for its own, and compacted only once GPT refused it as too long.
- With `EMPSTACK_DEBUG=1`, a TokenEconomizer job that fails, as with no Python installed, is in `hook-errors.log` with its reason. It failed without a trace.
- While a subagent or a command runs, the conversation's own rows are no longer redrawn twice a second with the sidebar's running mark. In a terminal with 4 prompts that was 76 needless redraws in 10 seconds, and it grew with the conversation.
- In a session with no saved GPT or Gemini models, the first request could go out without the `adaptive-autocompact` tool (about 1 start in 30): the `image` tool registered while that request was being sent and replaced the plugin's tool server. `image` now registers before the first prompt goes on or once its request is done.

## 0.15.51.24 (2026-12-22)

### Changed

- For maintainers: a check run on GitHub that failed or was cancelled runs its unfinished jobs again by itself, four times at most, while its commit is still its branch's last one. The `rerun` workflow did so only when every such job had found no runner, so one test that failed by chance beside a macOS job with no runner left the release waiting for a person.

### Fixed

- On Claude Code, a pruned list is written at once also while another session of the repository is writing its log. empstack took that session's later time for one to wait out, left a process waiting for a moment, and wrote the list only then.
- For maintainers: the test that a pruned list is written with no process left waiting no longer fails by chance on a fast machine. It left the import of earlier sessions running beside it, and no session folds while that runs.

## 0.15.51.23 (2026-12-21)

### Added

- The sidebar has two tabs, Now and Totals. Totals adds up every session on this computer for 7 days, 30 days or all: cost at API list prices by day, by who ran (sessions, subagents, `claude -p`), by model and by project, and cache hits, what the cache saved and what rebuilding it cost. It adds up when you press the tab and uses no tokens. The first count reads every transcript (11 to 24 seconds for 5.4 GB here), later ones only what was added. Each turn's end, in a `claude -p` run too, writes down what its calls used, from inside the plugin with no program started, so a session you delete still counts, and daily sums stay after Claude Code deletes old transcripts.
- For maintainers: `plugin/skills/empstack/scripts/callers.mjs` lists the uses of a JavaScript or TypeScript function through its imports. No playbook calls it: in 9 edit tasks that named it, the agent never used it.

### Changed

- Tool pruning works in each session by itself and no longer writes deny rules to `.claude/settings.local.json`; the ones it wrote are lifted at the next session start. A session keeps the list it started with, so a new list costs no open or resumed conversation its prompt cache: a resumed session rewrote 41 tokens where a new deny rule for an always-loaded tool rewrote 35,745 (Haiku 5.5, Claude Code 2.1.353). No Python process waits up to a day for a quiet moment any more. A search for a hidden tool brings it back and loads it at once, with no second search, no program started and no 2-second wait. Built-in tools on the list, and the desktop app's that every request would carry in full, are listed by name instead of removed, since bringing a removed one back rewrites the whole cache.

### Fixed

- An MCP server's instructions, held while its tools are pruned, come back with the tools after the plugin was reloaded in between. Claude Code sent the line that stands in for them again, and empstack kept that line as the instructions.
- For maintainers: the macOS install smoke runs inside the macOS `check` job, so a pull request waits for one scarce hosted macOS runner, not two.
- For maintainers: `engine-bench.mjs` times a session's exit to the end of the process. It stopped at the debug log's last line, which without empstack comes about half a second before the process ends, so the docs gave an exit cost of 750 to 900 ms; it is about 180 to 330. The tool call figures take in two new rounds.

## 0.15.51.22 (2026-12-21)

### Added

- The sidebar has a `prompt suggestions` row, on or off, for the gray guess at your next message that Claude Code makes with one more request after each reply. empstack leaves the setting as it is: only a press writes `promptSuggestionEnabled`.
- GPT models work in Claude Code wherever a Claude model does: `/model gpt-6-luna` for the conversation (typed, in the desktop app, where a line by the message box names the model), `<switch>: gpt high` in the switchboard or a new `empstack:gpt` subagent for the rest. They run on Claude Code's own tools and permissions, through your own ChatGPT sign-in and the Codex CLI, 0.179.0 or newer; an older one would let your own Codex MCP tools run outside those permissions, so it is refused. When GPT cannot answer, or a switch names a model your account does not have, a Claude model does and says why; `claude fallback: off` shows the error instead. The end-of-request bug review has its own `bug reviewer` switch; without that line the `verifier` one still applies.
- Gemini models work the same way, with your own Gemini API key: `/model gemini-helium`, `<switch>: gemini high`, or the new `empstack:gemini` subagent. A limit of a minute is waited out for up to 75 seconds, a dropped connection is tried again, and at the day's limit of a model Claude takes over.
- GPT and Gemini are connected once, with a press in the sidebar's new `GPT and Gemini` group, and stay connected in every later session. `gpt` opens the ChatGPT sign-in, and installs the Codex CLI first where this computer has none, not even inside OpenAI's desktop app or an editor's Codex extension. `gemini` takes a key you already have for Google's libraries or the Gemini CLI, else opens Google AI Studio and takes the key you copy there: Google checks it, and it is kept encrypted on Windows, in the Keychain on a Mac and in a file only you can read on Linux. `disconnect` undoes it in every open session, and a sign-in or key that stops working asks for a new one there.
- Once connected, the same group sets these, and the switchboard takes the same lines: `gpt model` and `gemini model` say which model the bare name means. `claude fallback` sits with them.
- Every GPT and Gemini model you have has its own row in the sidebar below Haiku, Sonnet, Opus and Fable, with the size its sessions and subagents compact at (`gpt-6-luna autocompact: 200k`), kept in step with `settings.json`. Pressing a switch's value lists all models, Claude's included, and a pick keeps the effort beside it. Google's Gemma 4 and Gemini Robotics ER are in the lists too.
- Any model can draw: a new `image` tool makes or edits a picture with the image generation in your Codex or with one of Google's image models, saves it to a file and shows it to you. The sidebar's `image model` says which. `auto` tries the ChatGPT plan first, then Gemini. It needs a paid ChatGPT plan or a Gemini key with billing. Whatever stops a picture, the answer says how to get past it, and gives the prompt to paste into ChatGPT or Gemini on the web.
- The lists of GPT and Gemini models are renewed once a day at a session's start, so a new model shows up without a new connection.
- In the desktop app, the sidebar has a switch for the app's own "Auto-archive after PR merge or close". It is the app's setting, so it covers every session, and the app may ask you to confirm the change.
- The terminal's `/model` list names every GPT and Gemini model you have, also before you have set empstack up.
- On a GPT model, `/context` and the sidebar's parts count tokens the way GPT does, on your computer. Those counts went to Anthropic under the GPT name and failed, and the stand-in numbers ran about a third too high.
- The sidebar shows how much of your ChatGPT plan's Codex limit is used and when it starts over, once GPT has answered in the session.

### Changed

- The sidebar's explanations of the switches are shorter: each says only what the setting does.
- The README, in English and Korean, says how to connect GPT and Gemini, how to pick their models, and what to know first.
- A session ends about 0.1 s sooner on Windows. empstack starts the session's fold in the background and no longer waits for the shell that starts it to exit. From the turn's end to the end of that work took a median 321 ms, against 437 ms, in 14 interleaved `claude -p` sessions per side of over 20 s each, and all 28 were folded. An exit without empstack takes about 0.8 s here, which this does not change.
- For maintainers: the hooks module is split by job. `plugin/hooks/module.tsx` goes from 1,830 lines to about 320, and the sidebar's drawing, the switchboard, Claude Code's settings, running agents and sessions, changed spawns, the desktop app's config and the skill records each have a file, which alone changes the values it keeps. Nothing a user sees changes.
- For maintainers: a release deletes its `release/<version>` branch once GitHub shows its PR merged. Before, one stayed behind after every release.

### Fixed

- Connecting Gemini on a Mac gives up on a locked Keychain after 15 seconds and keeps the key in a file, instead of waiting for a prompt nobody can answer. The CI `check` job also stops after 20 minutes.

- The sidebar shows GPT and Gemini as connected, with their models, from the start of a session. It was drawn before they were known and kept saying `Connect` until something else redrew it.
- The sidebar no longer shows a killed `claude -p` run as running for the rest of the session. After Claude stopped a background command itself, which sends no end notice, empstack took that command for running still and never closed a run that had died without one.
- For maintainers: `dev/tools/live-check.mjs` no longer ends in `EPERM` after its checks pass. Its sessions started TokenEconomizer's import of earlier sessions, which holds the scratch folder open while it runs: about 4 s, and over a minute when the disk was busy. The sessions of `dev/tools` now run with that import off.
- For maintainers: `check.mjs` no longer fails on a busy machine because a passing module test took over 5 s; a test may now take 30 s before it counts as hung. The Node tests also stop overwriting the log a real module test run left.

## 0.15.51.21 (2026-12-19)

### Changed

- The session-start note names the file to open for a plan, a big unclear job, a bug reading cannot confirm, slow code, a refactor and a fix that failed twice, in place of sending all of them through the entry skill. On Sonnet a one-sentence planning request opened **grill** in 12 of 12 sessions, against 3 of 12, and a small clear fix still opened nothing in 12 of 12. On Opus a plan, a bug, slow code and a refactor opened their file in 12 of 12. The note is about 700 characters longer.
- The note also carries two of the entry skill's rules, which any work needs: push back, and lead with what changes, with evidence. The entry skill's Contract is gone, and its rule for unattended runs is now `references/unattended.md`.
- For maintainers: `dev/tools/routing/invoke.mjs` counts a skill file the model opens, by Read or in the shell, not only a Skill call.
- The entry skill has the model say which playbook it takes, or why it takes none, before its first tool call, and read the one it takes next. Before, it could pass over the playbooks without a word.

### Fixed

- In the default and `acceptEdits` modes, Claude Code no longer asks before the model reads empstack's own skill files. empstack allows a Read inside its `skills` folder, and a shell command that is only a `cat` or `head` of `.md` files there; deny rules, writes and other folders are as before.
- For maintainers: `check.mjs` no longer fails now and then on a busy machine in the tests that give a pruned tool back. Their stand-in for the plugin's io stopped `te toolprune restore` after 4 seconds, and now gives it 60; the plugin's own limit is unchanged.

### Removed

- For maintainers: the system prompt overlay's planning notes and a two-task bench result left the repository. Nothing in it read them.

## 0.15.51.20 (2026-12-19)

### Changed

- The README shows the first request's tokens as a picture, in light and dark. The table is under "How it was measured", and `check.mjs` fails when the two differ.
- The README's token table is measured again on Claude Code 2.1.353: a first request carries 52% fewer tokens in a terminal and 65% fewer in a shell the desktop app opens (45% and 61% on 2.1.346).

### Fixed

- For maintainers: the eval suite's test for a missing `claude` passes on Linux and macOS, where 0.15.51.19 stopped in CI and was never released.

## 0.15.51.19 (2026-12-19)

### Added

- The desktop app's sessions keep the terminal `claude` up to date. The app turns the updater off for what its sessions start, so `claude -p` kept running an old Claude Code for anyone who works only in the app. Once a day a session starts `claude update` in the background, for a native install whose updates you have not turned off. `cli update: off`, or its row under `Claude desktop app` in the sidebar, stops it.
- For maintainers: a usage ledger, kept only once you make the `ledger` folder in the plugin's data folder. After each turn empstack writes which of its own texts the session and its subagents were shown and which the model then followed, to `ledger/<session>.jsonl` in the plugin's data folder. It reads the session's transcript once the answer is out, sends nothing anywhere, holds no text of the conversation, and is kept 180 days. `plugin/hooks/lib/cues.mjs` names each text and the act that counts as following it.
- For maintainers: `node dev/tools/cue-report.mjs` shows, per text empstack puts in front of the model, how often it was shown and followed and what it cost, and names the ones that look unused. `--transcripts 14` judges the last 14 days of transcripts instead of the ledger.
- The `claude -p` group shows every session this session's shells start, however they are launched: a `node drive.cjs` that runs `claude -p`, its forks and theirs. Each session names a folder in `EMPSTACK_CHILD_RECORDS` for the processes it starts; a session started with another's there writes a record at its first prompt (session id, transcript, folder, model, start, the prompt's first 200 characters) and its end at session end. The parent reads the folder after each shell call, every 2 s while a shell call or task runs, at each prompt and at each turn's end; a record joins the row its command already made (same session, else same prompt) or becomes a row of its own, with tokens from the transcript it names. Limits: a session that loads no empstack (`--setting-sources ''`) writes no record, nor shows effort; records from before the parent session started are ignored; a child left without an end once no shell call runs shows as stopped. Session start removes record folders untouched for two days.
- For maintainers: an eval suite. `node dev/tools/plugin-eval.mjs` runs the six cases in `dev/evals/` through `claude plugin eval` on Haiku with free graders, `--broken` shows each case failing on a deliberately broken plugin, and `--ablation` runs them without empstack too. `check.mjs` checks for free that every broken variant still applies.
- For maintainers: `node dev/tools/te-drift.mjs --merge <old> <new>` merges TokenEconomizer's own change into `plugin/te/`, keeps empstack's lines and names the files left to do by hand.
- Two TokenEconomizer settings, both off. `microskills_repo_scope` learns a command's facts in the repository it ran in, for sessions that work across several. `loopguard_single_pass` asks for the stuck verdict and the redirect in one model call in place of two.

### Changed

- The docs give what the hooks cost in time as measured on Claude Code 2.1.353, with and without a reply language. The earlier 15 ms per tool call came from sessions with none.
- The README is a short landing page in English and Korean: what empstack does, how to install it and a picture of the sidebar, in light and dark. The reference moved to `docs/`: every feature with its switch and measurements, all playbooks and skills, and the repository layout. The "Early version" note is gone. Where the two languages or the sidebar's description had drifted from the code, they now match it. For maintainers: `python dev/readme-art/render.py` redraws the pictures from the sidebar's own code, and `check.mjs` also checks the playbook and principle counts.
- `empstack:slim` now tells the model to look back over its own work and to call it done only when no better way comes to mind. In replays of four real sessions that had called work done with a bug a reviewer then found, its next step went to that bug in 30 of 40 tries, against 18 of 40 with the old line; most of the gain came from one session (10 of 10 against 0 of 10).
- A shell call answers without waiting for the sidebar to read which `claude` sessions it started; the sidebar draws them a moment later.
- A check that goes on reading the transcript where it stopped no longer asks for its size first, which spares each tool call one file call.
- Tool calls wait less for empstack after they end. The reply language check keeps its place in the transcript in memory, and saving it and giving `.empstack/` its `.gitignore` happen after the answer, so a call waits for one round of file reads where it waited for four.
- For maintainers: `engine-bench.mjs` takes `--language` to measure with a reply language set, and times a second Bash call. The first one is the third read in a row, so it carries a once-a-session note and read slower than Bash calls are.
- For maintainers: `check.mjs` runs the module test as three files side by side, with the same 235 tests. On 8 cores the whole check took 132 s instead of 166 s (median of 3, interleaved).
- A session starts a little sooner: its setup, the link to runs it starts and the repository's skill records are read side by side instead of one after another. Measured on Claude Code 2.1.353 on Windows (haiku, 12 sessions a side, interleaved): the median `session.start` went from 137 to 119 ms. The time to the first model request did not measurably change.
- The note on a test run your filter cut no longer names the saved output when every test passed: in 14 days of sessions the model opened it 0 times in 141. A failed run, or one whose counts empstack cannot read, still names it.
- `recall` and `sharpen` start only when you type `/empstack:recall` or `/empstack:sharpen`: they left the model's skill listing, which now shows five skills.
- The `claude -p` group says each thing once: its notes are `model · effort`'s auto and custom lines, its heading's tip names what it sets, and its switch's tip says what it refuses (a command with no `--model` and `--effort`, and under custom one naming another value).
- A setting Claude Code applies from `settings.json` is marked by a square in Claude's color before its name, in place of a name in that color; the legend line takes the same square.
- The loop guard redirects on an unsure verdict only once the turn has run past the length usual for that repository, as TokenEconomizer now does.
- Wayfinder: a research ticket always leads to a grilling ticket where you discuss what it found, and the map is done only once Not yet specified is empty. With no ready ticket left, it asks you how to turn those lines into tickets.
- For maintainers: `live-check.mjs --base` starts the session it compares with under `empstack:slim` too. Without it, the memory rules only that agent gets counted as growth of the session-start note.
- For maintainers: the engine record is Claude Code 2.1.353. What changed in it needed no change here.

### Fixed

- Tool pruning costs nothing in auto mode again. Claude Code now shows Claude every deny rule of the settings there, the ones tool pruning writes among them, so each pruned tool was named again: about 5,700 tokens in a session's first request with 295 rules, and in each subagent's. empstack takes its own rules out of that list; your own rules stay in it, and Claude Code still applies them all.
- Text in a tool or test output can no longer pass for instructions by closing the tag around it: the tool output fold and the test-run note escape their own tag inside the output, and the note now puts the output in one. A web page could close the fold's tag and have the rest read as a system message.
- The tool output fold leaves what others wrote in its tool result: web pages, MCP and subagent results, and shell commands that fetch from the network (`curl`, `gh`, `ssh`, or any command with a web address in it). It moved them into a system message, which the model trusts above your own words. Only output made on this machine (Bash, PowerShell, Grep, Glob) folds now; over this project's transcripts that is 82% of the characters that would have folded before.
- A message typed while an adaptive compaction runs no longer brings up a "hook blocked a prompt" notice: the request it overtook is not sent at all.
- For maintainers: `dev/tools/routing/invoke.mjs` no longer expects `recall` to start from a plain request; it starts only when typed.
- The loop guard knows more test runs: `uvx` and `pipx run`, Gradle's Android test tasks and Bazel's summary. A listing or dry run (`--no-run`, `--dry-run`, `go test -list`) no longer counts as one, and `gsed -i` counts as an edit.
- Learned facts also come from Maven, Gradle, `cargo nextest`, `rails test`, `hatch test`, PHPUnit and CTest runs, and each is kept to one short line, since repository text can shape it.
- TokenEconomizer's token counts price a session that used several models model by model, not all of it as the one it used most.
- `statechart` on Windows: the folder it ran in could not be deleted for a moment after it finished (`EPERM`), since its cleanup process was still closing. It now waits for that process to end.

### From upstream

- TokenEconomizer `7cdeb264`: its feedback form is not asked for, since you installed empstack; support for other agents arrives unused.

## 0.15.51.18 (2026-12-19)

### Changed

- The adaptive autocompact tool's description says the size it moves is this session's, in place of a trailing "this session only".
- Sidebar: the idle compaction tip lists every condition it needs to fire, and the adaptive autocompact tip says Claude decides when to compact.
- Your own system prompt overlay rules no longer need `/empstack:prompt-overlay`: ask in the chat what the overlay is, which rules it holds, or to change, cut or add a line of the system prompt or a tool description, and Claude loads the skill, shows the rules or writes one. The `system prompt overlay` tip says only what it does.
- The `claude -p` switch has its own sidebar group, `non-interactive mode (claude -p)` / `비대화형 모드 (claude -p)`, apart from `model · effort`: a shell `claude` is a process of its own and inherits no model, so its lines name only `auto` and a pin such as `haiku low`.
- The `model · effort` group says what each value means, one line each, in place of `auto · inherit · custom`: auto, the AI picks per call; inherit, the caller's model and effort; custom, what you write, such as `haiku low`.
- The sidebar's switches set apart what Claude Code applies from `settings.json` (`auto-compact`, `idle compaction`, the per-model sizes, `prompt cache`, `days kept`): their names are in Claude's color, under a legend line `Claude Code's own settings (settings.json)` / `Claude Code 자체 설정 (settings.json)`; the switchboard's own rows stay dim.
- `sidebar` takes `start` or `off`: `empstack`, which waited for the first skill or playbook, is gone and reads as `start`, rewritten in place with its setup comment.
- The sidebar names Claude Code's `idleCompaction` switch `idle compaction` / `유휴 압축` (was `idle summary` / `유휴 요약`), its own name.
- `nested subagents` lists `on` first and `off` last, as every on/off switch does: the sidebar shows `on · autopilot · off`, and the switchboard's comment line is reworded in place to match.
- The sidebar keeps subagents, sessions and `claude -p` apart: the group of model and effort switches is `model · effort` (was `subagent model · effort`), since it holds `claude -p` too, and the prompt cache rows are `sessions` / `세션` and `subagents` (was `main` / `메인`), since the session row covers nested sessions as well. Its tips call a `claude -p` call non-interactive mode, Claude Code's name for it, and the glossary adds **Non-interactive run**.

## 0.15.51.17 (2026-12-19)

### Added

- Starting a session above your own model or effort: the desktop app's `start_session` drops a `model` or `effort` higher than the starting session's. empstack now raises the new session with `set_session_model`, then `set_session_effort` (the app weighs an effort against the session's model; it asks you to approve a more expensive model as before), and the new session's first prompt waits, unchanged, until that raise is done and the session runs on the raised model, up to 15 minutes. The first request runs on the raised model and effort with the brief as written; the starter writes the brief once and gets no extra message, and its answer comes back before the raise is done. A model named loosely (`sonnet`) goes as the app's picker id once an answer has listed the picker. Each start keeps its own record, so starts of one brief (one refused, or each on another model) keep apart. With the prompt overlay on, `start_session`'s `model` and `effort` texts, which say "anything higher is ignored", are taken out and the app's "did not apply" sentence comes out of the answer; a raise the app refuses, or one done after the first request, is told at the starter's next prompt. Tool pruning no longer hides `get_session`, `set_session_model` or `set_session_effort`, which the raise calls.

### Changed

- Glossary: the session the user talks to is the **Top-level session** (was Main session), and one another session started is a **Nested session** (was Linked session), matching the desktop app's words; the README and the sessions guidance follow.
- New switch `nested sessions start sessions` (`allow` by default, `forbid`), in the sidebar's own `nested sessions` group apart from subagent delegation: with `forbid`, a hook refuses `start_session` in a session another session started and tells it to use `claude -p` for a one-off answer, or to ask the session that started it for work that needs its own session. Auto mode's classifier blocked about half of such nested starts and none from a user-typed turn; briefing the session not to start sessions made it run `claude -p` instead of asking.
- A session an empstack lead starts gets its "Nobody may be watching this session" paragraph beside its first prompt instead of in the lead's `start_session` call. Rewriting the call made auto mode give no verdict and the lead send the whole brief again.

- Sidebar: a subagent's numbers read `start · read · wrote · tools` (Korean `시작 · 읽음 · 씀 · 도구`) instead of `work` and `output`, which said little to a reader who does not know how the context grows. The Subagents tip says what each means.

### Fixed

- A session another session started lost its report when a finish check sent its turn back: the app passes on only the last message, and that became a short closing line pointing to the report above. The check now tells such a session to end with its whole report again.
- A `claude -p` call in Bash or PowerShell runs as sent: empstack no longer adds `--session-id`, which made auto mode give no verdict ("a hook changed this call's input after auto mode reviewed it"), so each such call cost a resend and a model that did not resend the same input failed. The run's card finds its transcript by the call's prompt and start time instead, and shows no tokens where the prompt is not an argument.
- Tool output fold: the save-then-view note on a long Bash output said the output "stays in every later request", while the stub around it says the full text goes once and the API clears it at the user's next message. It now says the output rides along in every request until the user's next message. On a 5-suite fix task, Sonnet 5.5 cost the same with either wording (4 runs each, mean $0.098 old, $0.094 new, all passing).
- Sidebar: past 20 subagents or `claude -p` runs, the oldest finished ones dropped out of the header's count and token total, so a long run read "Subagents 20" whatever it had spawned. The sidebar now keeps 1000 and counts any it lets go. Under a step it shows the running subagents and the two newest finished, and folds the older ones into one `earlier N · tokens` row that opens on a press.
- Tool pruning: a ToolSearch that loads one tool of an MCP server now brings back that server's pruned tools too. A session that loaded `start_session` could not see `set_session_model`, so it told the user no tool could raise a started session's model and asked them to change it by hand.

## 0.15.51.16 (2026-12-18)

### Added

- `CLAUDE.md` holds the repo's commit rules (one commit per change; a behavior change sees its new test fail first), which lived only in one machine's agent memory.

### Changed

- For maintainers: a release no longer waits on a macOS runner that never comes. In four recent releases the check job on macOS with Node 24 waited 15 minutes for a hosted runner ("not acquired by Runner", macOS arm64 capacity) and was cancelled until rerun by hand. CI drops that one cell (Node 24 still runs on Linux and Windows, macOS on Node 22.18.0), and a `rerun` workflow reruns a check run whose only trouble is a job no runner picked up, at most twice; a job that ran and failed is left alone.
- The slim agent asks, before a measured number or a difference between runs is reported, for what drove it in the run data, or for the cause to be called unknown. Replayed at a real point where Opus had reported a 36% cost gap with no analysis (Opus 5.5 high), it looked at the run data first in 4 of 6 replays against 0 of 12 without the line; at a second point, two models' equal cost called a coincidence, it changed nothing (0 of 4 each).
- For maintainers: the module test fails if a Read, Bash, Grep or Edit call starts a process, beyond the one TokenEconomizer upkeep a session starts, so the hooks stay in the engine on the path every tool call takes.
- Public bench plan: no pair is dropped for looping or running long, since dropping them after the fact is how a subset gets a cheaper interval; runs that cost 3× their pair are reported per side.
- Public bench plan: each on run records how often each empstack mechanism fired (folds, hook notes, refusals), and the runner copies the session transcript and `tool-results` folder out, so a stop can name which mechanism to improve.
- System prompt overlay: in the desktop app, the rule for splitting an accepted plan's steps into sessions moves into `ExitPlanMode`'s description, read once that tool loads. Captured app main requests lose 2,614 more characters (about 650 tokens) until then, and the system prompt stays the same before and after the load, so the cache holds.
- System prompt overlay: in the desktop app, how to edit and republish a published artifact moves into `Artifact`'s description. The 2.1.347 main capture loses 674 more characters until that tool loads; the system prompt stays the same before and after.

### Fixed

- Adaptive autocompact: a message you send while it compacts is no longer followed by the request Claude queued before it. The app queues your message ahead of that request, so the request came after Claude's answer to you and could read as your reply (a queued "yes — go on" right after Claude asked you a question). Now your message takes the turn: the request goes with it as a note for Claude and is not sent on its own. The tool's `next` input also asks for the task and any question of yours still unanswered, not your "yes".
- Tool output fold: a shell command that prints a file (`cat`, `head`, `tail`, `sed -n`, `Get-Content`) stays whole, as a Read does, unless its output reads as a log. A stub shows the text for one request only, so a model that read several files before answering had lost the first ones and grepped them back: on a three-document task (Sonnet 5.5 low, 6 runs each) fold took 7.3 turns against 4.0 and saved nothing ($0.108 against $0.105).
- System prompt overlay: a patch from the line review now applies wherever its line is, not only beside the two lines on each side it was reviewed among, so a paragraph that a setting adds or drops next to it no longer stops it. Dropping or adding one paragraph of the 2.1.347 app prompt cost 1.9 or 1.4 of 107 patches on average and now costs 0.14 or 0. In this machine's sessions, where empstack leaves out `Artifact` and the app drops that tool's paragraph, the WebSearch rewrite now applies. A line rewritten two ways in different places keeps its neighbours; none is today. The table shrinks from 60,836 to 45,764 bytes.
- The context card's breakdown showed the system prompt and tools at their size before the system prompt overlay, and messages smaller by what the overlay took off, since Claude Code counts them from its own unrewritten copy and leaves the difference in messages. With the overlay on, those rows now show what the model received, each with `overlay -1.2k` (or `+` where moved text landed) dim before the number, and messages get the difference back; the rows still add up to the total.
- After `/reload-plugins` in the desktop app, the sidebar warned `barely applies here` and the context card showed the system prompt and tools unrewritten. The app sends the system prompt only in a thread's first request, and the reloaded overlay judged from later requests that carry the billing header alone. It now counts only requests with system prompt text and keeps what it saw across a reload, and the card takes its `A → B` start values only once the overlay has sent a system prompt.
- README's token-saving list called the system prompt overlay off by default; it is on.

## 0.15.51.15 (2026-12-18)

### Added

- `dev/tools/overlay-drift.mjs`, run by `release.mjs prepare`: sends one `claude -p` request (overlay off) to a server on 127.0.0.1 that keeps it, then prints how many tokens the shipped table takes off this machine's Claude Code and which Claude Code the table was reviewed on (`captured` in the table, now without the build suffix), with a warning under 500. It never stops a release.

### Changed

- The session-start note says how to work is the model's choice and that `empstack:empstack` is the better one for its listed tasks, and it no longer lists spawning agents: the entry skill has no spawn procedure, and the spawn rules reach the lead from a hook at its first spawn. The README no longer says every task gets a playbook. Measured on Opus 5.5 under the desktop app's prompt, opening the entry skill changed no graded outcome on six task types, so nothing pushes a session into it.
- A system prompt overlay patch applies only where the two non-blank lines on each side of its line read as they did in review (`around` in the table, recorded from the reviewed captures by `overlay-table.mjs --lines … --capture …`). Before, a line matched anywhere, so in a newer or customised Claude Code a shortened line could sit beside reworded text no review read. Output on the reviewed captures is unchanged; over 2.1.345 → 2.1.347 the check would have kept 97% (main) and 95% (subagent) of what the 2.1.345 patches saved.
- The sidebar's system prompt overlay row shows only on and off, with a yellow warning while the switch is on but the overlay is not working: `stopped: request refused` after a 400, or `barely applies here` when the session's largest request lost under 500 tokens. The matched-patch count (`102/143`) and the own-rules count (`yours 2/3`) are gone; a count that never reaches its total told nobody whether the overlay worked.
- The system prompt overlay is on by default; `system prompt overlay: off` turns it off from the next session. Replayed real sessions showed no behaviour change beyond noise, and a 400 still sends the request unchanged. The setup switchboard template lists it.
- The system prompt overlay moves the desktop app's how-to for starting other sessions (context, worktrees, cloud and remote targets, session links, cloud notes; about 3,000 characters) out of the system prompt into the `start_session` tool's description, where the tool is loaded; the when-to rules stay. Replayed on 14 real moments before a session was started, loading the tool went 17/56 → 14/56, within chance (p = 0.67). The table builder takes `moveTo` in a line review.
- Sidebar: `empstack checks` is now `empstack specials`, and `idle compaction` is `idle summary`, since Claude Code writes a summary while idle and compacts nothing. Every hover tip is rewritten short and plain.

## 0.15.51.14 (2026-12-17)

### Added (dev)

- `dev/tools/overlay-table.mjs --stale <capture.json>...` lists the overlay patches that match none of the captures, the ones an engine rewording left behind. Captures must be taken with the overlay off.
- `dev/tools/overlay-table.mjs --lines` refuses a patch on the billing header, one that loses a guard sentence the review did not mark `reworded`, and one on a line of empstack's own agents (`plugin/agents/*.md`) with no covering line: empstack's text is changed at its source.
- `dev/tools/check.mjs` prints a verdict for `node --test` and the module test instead of their whole output (1263 lines down to 3 on a pass): the counts, and for a failure each failure with its cause and the log's path (`dev/tools/quiet-run.mjs`).
- `dev/tools/hook-bench.mjs` times the hooks module on an event that also has a command, instead of taking the command for a module that moved.
- `dev/tools/fold-recovery.mjs` counts, from real transcripts, how often the model reads back a tool output the fold took out, partly or whole, by output size and by tool.
- `dev/tools/task-bench.mjs probe` asks the run's model for each fix with no tools and no code; `run` leaves out a task whose answer holds half or more of the fix's added lines, and refuses a task with no probe on its model. Each run also records its context: the prompt tokens of the main session's last and largest API call.
- `dev/probes/request-capture`, a plugin to install only while capturing, saves the system prompt and tool list of each distinct model request, as the API receives them, to `<project>/.request-captures/`. `dev/tools/request-report.mjs` turns those files into one HTML page of system sections and tools sorted by estimated tokens, with their full text and checkboxes to pick cuts.
- `dev/probes/request-replay`, loaded with `--plugin-dir` for `claude -p` runs, sends each request with the system prompt and tools from `<cwd>/.request-replay.json` (a capture) and its `messages` if given, else drops the first message's `<system-reminder>` blocks and opens it with the file's `prelude`; run with `--tools ""`, the engine has no tool to run, so a run shows how a model acts on an edited app prompt without touching files.
- `dev/tools/overlay-table.mjs` builds `plugin/hooks/lib/prompt-overlay.json`, the system prompt overlay's patches, from reviewed captures and the drafts picked for them (`.request-captures/review/` and its `drafts/`). The system prompt splitter it shares with the report is now lossless: its sections joined with newlines give the block back byte for byte. With `--lines <folder>` it builds from a line-by-line review instead (`units.json` and `tags.json`): one patch per changed line, a line cut as said elsewhere applying only where that line is present, empstack's own tools left to their source.
- `dev/tools/shadow-replay.mjs` tests the system prompt overlay on real conversations: `points` picks decision points from desktop-app sessions (`--next` keeps those followed by a matching tool call), `run` replays them through `dev/probes/request-replay` under the captured request and the same with an overlay table laid over it, `compare` scores the first responses by mechanical features, agreement within an arm (the noise floor) against between arms.

### Added

- A `start_session` call with no `model` is refused once with a nudge toward a cheaper model for mechanical work; the same call sent again starts the session on the caller's model.
- Your own system prompt overlay rules: `~/.claude/empstack/prompt-overlay.md` holds find-and-replace rules (a `find:` fence, then a `replace:` fence) laid over the system prompt and tool descriptions after empstack's table, read once per session; `/empstack:prompt-overlay` writes them. The sidebar row adds `yours applied/total`, and a rule the file gets wrong is reported, not applied.
- The sidebar's `system prompt overlay` row shows how many of the table's patches matched, as `102/143`: the session's fullest request against the whole table.
- Test runs keep their whole output and real exit code behind a filter. A SessionStart command, the plugin's only one because only a command can write the environment script, makes the session's shell source `hooks/test-runs.sh` (one shell running builtins: +28 ms per session start in hook-bench on Windows). Its functions wrap `node --test`, `npm test`, `pytest`, `bun test`, `go test`, `cargo test` and `npx vitest`/`jest`, also under `timeout`, so they write their output to a file and then print it: a `| head`, `| tail` or `| grep` after them no longer stops the run or hides its exit code. After the call the model gets the real exit code and counts, and for a failure the failing tests from the file, without Node's own stack frames. In 2400 test runs from past sessions, 91% were piped into such a filter; of the 403 that failed, the filter hid the exit code in all and the failure itself in 47%.

### Removed

- The `bulk reads` check is gone. It counted every read-only output toward 100k characters and told the lead those outputs stay until compaction, but `tool output fold` now folds large non-Read outputs after one turn, and what stays (file reads the lead goes on to edit) is no work to hand to an agent. Its effect was never measured. A leftover `bulk reads:` line in the switchboard is ignored.

### Changed

- The system prompt overlay table also matches desktop app 2.1.347, whose Glob, Grep `glob` and `output_mode`, and Read wording changed: 149 patches, the 2.1.345 ones kept. On a 2.1.347 capture it applies 100 patches to the main request and 98 to a subagent's (was 99 and 92); 2.1.345 output is unchanged.
- README: the system prompt overlay's savings, measured: 9,033 → 7,590 tokens of system prompt and tools in a terminal (cache reads, Haiku, Claude Code 2.1.346), 55,538 → 46,903 characters on a captured app request.
- The slim agent's prompt opens with checking the result, keeps text short in one line and says a denied call is not retried as is. These were overlay patches on slim; they now live in `plugin/agents/slim.md`, and the overlay table drops them (146 → 143 patches).
- `principle-test-behavior-not-implementation`: a script written to run tests prints its verdict, one line on a pass and each failure with its cause on a fail, with the whole output in a log.
- Adaptive autocompact's size line is now a meter, `ctx 120k/267k` (tokens in use / where the chat auto-compacts), beside every prompt instead of only the first, a size change or past 75%. The tool's and the skill's results keep the full line.
- `empstack:slim` says to cut long search output with `head`, not any long output.
- Sidebar tips: `this session` now says its auto-compact point applies ahead of the others, and `idle compaction` lists every condition it needs: the switch on, no DISABLE_COMPACT or DISABLE_AUTO_COMPACT, auto-compact on, a 1h main prompt cache, 54 minutes with no messages, and context at or above the number beside it.

### Added

- System prompt overlay, off by default (`system prompt overlay: on` turns it on from the next session; the sidebar has it under empstack checks): each request goes out with patches laid over it, the original untouched; each patch in empstack's table, which shortens the prompt, rewrites a run of lines in a system prompt block, tool description or parameter description, and applies only where the request has every line of the run, so a line a setting or a newer Claude Code changes goes as is while the other patches still apply. The table, drafted from the desktop app 2.1.345's main and subagent requests, holds a sha256 of each original line and the replacement. The overlaid prompt depends only on the request's system prompt and tools, so it keeps every cache hit the original would get. A trimmed request the API refuses with 400 is sent again as it came, and if that one goes through, so is every later one.
- The sidebar's `claude -p` runs show tokens, as its subagents do: each row the run's latest request (input, cache reads and writes, output), the runs header their total. empstack adds `--session-id <new id>` at the end of a `claude -p` call in Bash or PowerShell that names no session (after the last option, so a `Bash(claude -p:*)` permission rule still matches), then reads that session's transcript every 2 seconds while the run goes and once when it ends. A call that names its session with `--session-id` or `--resume` is left as it is and read by that id; a loop, `xargs`, `--continue`, `--no-session-persistence` or two calls in one command are left as they are and show no tokens, since a second start of one session id fails.
- The sidebar's `skill fold` switch has a number field beside it: how many recent sessions it looks back over before folding a skill nobody called (`skill fold sessions: N` in the switchboard, 1 to 200, 20 by default). Records kept per repository grow to twice that count. A new count takes effect at the next session.
- CI installs the plugin as a new user does on Linux, Windows and macOS: `dev/tools/install-smoke.mjs` clones HEAD, adds it as a marketplace and installs it into an empty config folder under a path with a space and Hangul, then checks the plugin is enabled at plugin.json's version, every tracked file under `plugin/` reached the installed copy, and `claude plugin validate` passes on the marketplace and the installed copy. No API key is needed, so the hooks module itself does not run there.
- Tool output fold, on by default (`tool output fold: off` turns it off): a tool result of 2,000 characters or more, other than a file read or an error, reaches the model as a short note naming a saved copy, and its full text goes along once in a system message the API clears at the next user message, so later requests carry only the note. Once a session the lead's first long, mostly repeating Bash output ends with a line suggesting to save such output to a file. Only on models that take system messages inside the conversation; a 400 to a changed request that the unchanged one passes sends requests as they came until Claude Code restarts. On Sonnet 5.5, three long-output benchmark tasks cost 37 to 76% less per task (7 runs).
- The sidebar lists the `claude -p` runs this session starts from Bash or PowerShell, its subagents' included, in the foreground or the background: the model and effort of each call, its start time, a mark for running, done, failed or stopped, the time it took, and the call's description. A background run ends when its task's notification is queued, which is when the task ends. A run that a script starts (`node run.mjs` spawning claude) does not show, nor does one from before the sidebar loaded. Nothing is added to the model's context.

### Changed

- The sidebar's steps, subagents and `claude -p` runs fold under a header you press. A list longer than five starts folded, and folded it keeps its counts and only the step in progress or what is still running.
- A subagent that checks work (`verifier`, `interrogate reviewers`, `arena cross-judge`, `trail reviewer`) at `auto` is refused a model weaker than the main conversation's. A weaker reviewer's false alarms get filtered out, but the bugs it misses nobody catches. A pinned switch still runs as pinned.
- The send-back for a request of 100 or more lines that never ran `simplify` now asks for one `verifier` covering all its angles, in place of one subagent per angle, so the diff is read once.
- For maintainers: a release lands on its own. Once every check on a `release/<version>` PR from this repository passes, `.github/workflows/ship.yml` fast-forwards `main` to the PR's head and tags it `v<version>` (`release.mjs land`), or comments on the PR why it could not. `release.mjs pr` now brings the installed plugin to the release commit before it pushes. GitHub takes no workflow change from a workflow's token, so a release that changes `.github/workflows`, this one included, still ships with `release.mjs ship`.

### Removed

- The sidebar's Context card no longer has a `Compact` button; `/compact` does the same.
- The notice "TokenEconomizer removed N tool(s) this repository's sessions have not used lately" is gone. It asked nothing of the person, since the model is told which tools are out and gets them back with ToolSearch, and it came again whenever an MCP server's tool count changed. The sidebar's `Hidden` still counts them, and `toolprune: propose` still says when a list waits for `/empstack:te-toolprune apply`.
- Auto prune and adaptive prune, both added in 0.15.51.13 behind default-off switches, are gone, and the adaptive-autocompact tool no longer takes `prune`. On 97 recorded auto-compactions of main conversations, auto prune's cut of old tool results over 5,000 characters freed a median 6% of the context and never enough to skip the summary; on 195 of subagents, 14% and never enough. Adaptive prune cut results deep in the conversation, and the prompt cache is written again from the first changed message on: in a desktop-app test, the request after cutting a 123k-token conversation read 18k tokens from cache and wrote 55k, about 20 requests of savings to earn back. A leftover `auto prune:` or `adaptive prune:` line in the switchboard is ignored.

### Fixed

- **In the terminal, empstack's compaction (the `adaptive-autocompact` tool) no longer adds a `/compact` you did not type.** empstack asked `$.session.info()` whether a person is at the prompt, which it never says, so the interactive CLI took the headless path: a queued `/compact` whose command rows stay in the conversation, and a compaction a hook vetoes still sent the next request. It now takes that from the session start, and the terminal compacts through `$.session.compact`.
- Once the last subagent ended, the sidebar's half-second timer kept running and threw an error at every tick. It now stops.
- A switch pinned in the switchboard now sets the model of the agents a Claude Code workflow (the `Workflow` tool) starts. They make no Agent call, so the pin never reached them: they ran on the model the script named, or else the lead's. Their effort stays the script's: Claude Code 2.1.346 takes a model from the spawn hook but not an effort.

### From upstream

- pstack 0.15.51 and Claude Code 2.1.346: nothing new.
- Matt Pocock's skills: the setup skill renames a legacy `CONTEXT.md` only when it is a glossary: not taken, `setup-tracker` has no such rename.
- TokenEconomizer: a feedback ask that continues a finished turn once so the person rates TokenEconomizer for its maintainers' form: not taken, empstack users did not choose TokenEconomizer and the ask costs a turn. Finding the package after a Grok Build install: not taken, empstack runs only in Claude Code.

## 0.15.51.13 (2026-12-15)

### Added

- The sidebar's subagents take the traffic-light plugin's form under the step each started in: its tokens beside its switch, model and effort, a mark that turns while it runs, `start` (its first request's input, measured from its transcript), `work`, `output` and its tool calls, then the tools it called with their counts. The Subagents line totals their tokens and shows whenever one has run. While one runs the engine's agent list is read every 2 s; nothing is added to the model's context.
- Skill fold: once a repository has 20 recorded sessions, a skill the model called in none of the last 20 is listed by its name alone, as `skillOverrides: name-only` lists it, and the Skill tool still runs it. empstack's own skills keep their descriptions; `skill fold: off` in the switchboard turns it off. On Claude Code 2.1.346 with only the built-in skills and empstack's, the first request went from 19,377 to 16,747 tokens.
- Adaptive prune, off by default: with `adaptive prune: on`, the adaptive-autocompact tool also takes `prune`, a list of `{ call, keep }` naming tool results by text in their call's input. As the turn ends those results become one-line stubs, their calls kept, and the rest of the conversation stays word for word with no summary, or is summarized with them cut when `compact` is also given. Not yet measured on long tasks.
- Auto prune, off by default: with `auto prune: on`, the main conversation's auto-compaction first replaces each tool result over 5,000 characters outside the newest 10 with a stub that keeps its first 300 characters; a subagent's report is never cut. When that leaves the conversation at most half the autocompact point (4 characters a token, an estimate), it stands with no summary; otherwise the summarizer reads the cut conversation. Not yet measured on long tasks.
- For maintainers: `node dev/tools/release.mjs` runs a release in three steps. `prepare` dates the `## Unreleased` entry, sets the next version, runs `check.mjs` and commits. `pr` pushes that commit to `release/<version>` and opens a PR to `main`. `ship`, once the PR's checks pass, brings the installed plugin to the same commit, fast-forwards `main`, tags it `v<version>`, and confirms that local `main`, GitHub's `main`, the tag and the installed copy match. It never force-pushes. No GitHub Release is made: Claude Code installs from `main`, and its docs give Releases no part in that.
- For maintainers: `node dev/tools/engine-drift.mjs` treats Claude Code as an upstream. It runs one CLI and one desktop-entrypoint session with a probe plugin, lists each tool, prompt section and attachment that changed since `dev/ENGINE.json` recorded the engine, marks the ones empstack's hooks defer, rewrite or hold, and type-checks `plugin/hooks` against the engine's own declarations through `claude plugin validate`. On Claude Code 2.1.346 three runs recorded the same items, and its only findings were the two `isInteractive` errors in `compaction.ts`.

### Changed

- The main agent `empstack:lean` is now `empstack:slim`, a name that no longer reads like the Lean language statechart runs. Claude Code starts with its default prompt, without a warning, when `agent` names an agent that is not loaded, so an `"agent": "empstack:lean"` line in your settings now does that: run `/empstack:setup` again or change the line to `"empstack:slim"`.
- The sidebar opens at session start by default (`sidebar: start`). A switchboard that sets `sidebar: empstack`, or the older `on`, still waits for the first skill or playbook.

## 0.15.51.12 (2026-12-15)

### Changed

- **empstack no longer sets the main agent itself: `/empstack:setup` offers `empstack:lean` and, on yes, writes `"agent": "empstack:lean"` to your `~/.claude/settings.json`.** Claude Code 2.1.323 deprecated a plugin's `agent` setting and warns about it at startup. After this update a session starts with Claude Code's default prompt until you run setup and say yes. With the line in place the first request is the same as before (16,356 tokens both ways, Haiku, Claude Code 2.1.346, from a shell the desktop app opened). With empstack turned off, Claude Code passes over the line: the request matched one with no `agent` setting. The session-start note's memory rules now come only with `empstack:lean`, and a leftover `"agent": ""` does nothing; setup's `default` answer removes it. Live check g and the task bench's `on` side pass the line with `--settings`.
- **empstack's subagent is now `empstack:worker`, no longer `empstack:poteto-agent`.** The old name came from pstack, whose agent reads the whole entry skill; empstack's reads `worker.md` alone. A `poteto-agent autocompact` line in `switches.md` still sizes it and is renamed `worker autocompact` at the next session start. An agent of your own named `worker` keeps its type and its model's size: the `worker` line and the sized copies stay empstack's, and the sidebar's `worker` row says so.

### Added

- **The sidebar opens on a Context card: the tokens in use against where the session auto-compacts, a bar that turns yellow at half and red near that point, and a Compact button that compacts the conversation now.** Claude Code's desktop app moved its own usage display under the message box. The card's folded Breakdown ports the traffic-light plugin: the categories no light covers, then the 🟡 loaded, 🔵 listed and ⚪ deferred lights, each opening to groups and items with counts, totals in the light's color and `A → B` for a number that moved since the first reading; `Expand all`, `Fold all` and `Detail`, which adds each server's tools, each plugin's skills and the built-in tools by name. It also counts the tools a deny rule hides. It reads the breakdown only while open, once each time the engine measures the context (a local count of about 100 ms on Claude Code 2.1.346), and the transcript for built-in tool names only while Detail is on.
- **An MCP server whose every tool tool pruning (or any deny rule) hides no longer sends its instructions with every request: they shrink to one line and come back with its tools.** Claude Code sends a server's instructions once a session, at the first request, and not again when a deny rule is lifted (measured, 2.1.346), so empstack keeps the held text in the session's state folder and hands it over with the next prompt, or with the ToolSearch or MCP call, once a tool of that server is listed again, once per conversation. A held block ends at the next `## ` line, so a heading inside a server's instructions, which could open another server's, stays as it was. In a real session the restored instructions reached the model and its tool call worked.

### Fixed

- **A session started with no built-in tools (`--tools ""`) no longer logs an error at start.** Claude Code takes no plugin tool there, so empstack no longer offers its `adaptive-autocompact` tool in such a session. Check c of `dev/tools/live-check.mjs`, whose MCP session runs that way, passes again.

## 0.15.51.11 (2026-12-14)

### Added

- **The README's Use section draws how a request moves: no procedure unless one is needed, then Wayfind, Decide and Decompose when they apply, then Build and Ship.** The picture is `assets/workflow.svg`, drawn from `assets/workflow.mmd` by the `diagram` skill, and follows the reader's light or dark setting.
- **A request that added 20 or more lines of code is sent back once, before it ends, to have a subagent that did not write them hunt for bugs, then fix each real one, minor ones included, test first.** Of 180 fix commits in empstack's last two weeks, 47 fixed a bug an earlier commit brought in although it had tests: they covered the inputs its author thought of. Replayed on 15 such commits with 20 known bugs, a fresh reviewer given the brief the check hands over (other spellings of an input, repeated calls, each failure of a read or spawn, other readers of the same data, configuration, fresh or resumed state) found 13.5 and one asked only for bugs found 9; a judge found none of the sampled findings false. A request that also owes `simplify` gets both in one send-back, the review first. A request whose lead already started a reviewer with that brief is not sent back. Not in `solo` mode; `bug review: off` in the switchboard or the sidebar turns it off.
- **`dev/tools/task-bench.mjs` runs real bug fixes from another project in Claude Code alone and with empstack, and reads the result by rules written before any run, in `dev/tools/task-bench.md`.** Each task is graded by its fix commit's tests and the rest of the suite. Both sides run without user settings or MCP servers, after one warm-up session each. The first spec takes its tasks from `npm/node-semver`.

### Changed

- **statechart ships its chart colors as `references/chart.css`, which the agent hands to the renderer, in place of the 7.6k-character `references/render.md` it read and copied into a file before each render.** A test checks that the file colors every class a TLA+ or Lean chart can carry.
- **`references/subagents.md`, `review-bot-triage.md` and `worker-contract.md` are cut the same way, from 24,396 to 21,201 characters (13% less).** The seven seed patterns for dismissing review-bot comments keep every dismiss and do-not-dismiss condition and drop their example signals.
- **The other skills are cut the same way, from 175,102 to 156,244 characters over 50 files (11% less).** Commands, numbers, gates against weakening a check, and every `Switch:` line stay. technical-writing's style rules are left as they were.
- **The playbooks are cut to their core and guardrails, from 23 playbooks of 69,961 characters to 17 of 30,762 (56% less).** Each was read sentence by sentence: what a current model does unasked, what another file already says, and the `**Reply:**` lines are gone, while steps, numbers, traps, stop rules and approval gates stay. Playbooks whose work runs from trivial to large (Refactoring, Autonomous run, Worktree cleanup, Authoring a skill or agent) are condition → action rules that apply only when their condition holds. Feature and Interview are gone, since `references/build.md`'s defaults and `grill` cover them. Autopilot-stack is part of Autopilot-full, which merges only when you ask it to land the PRs. Runtime forensics and Trace forensics are part of Investigation. Session pickup is gone: a handoff note that names its files runs as well without it. Worktree cleanup no longer audits simulators or fans out a `transcript reader` subagent, so that switch is gone. The README's step pointers follow the new numbering.
- **The session-start note no longer makes `empstack:empstack` the first tool call of every engineering task.** The model works each task its own way and opens the skill when it needs a procedure: a bug that reading the code cannot confirm, a refactor, slow code, a fix that failed twice, a design choice or a plan, work that spans sessions, spawning agents, opening a PR or shipping, or a long unattended run. The note with no switchboard went from 626 to 495 characters.
- **The `workflow` switch and the guided tier are gone: every model works the way lite did, solving the task its own way and using a procedure only when its trigger holds.** The Contract still binds every model. The switch no longer shows in the sidebar or the session-start note, and a leftover `workflow:` line in `switches.md` is ignored without a warning.
- **Installing empstack now runs the main session as its own short agent, `empstack:lean`, in place of Claude Code's default system prompt.** The agent keeps the safety and reporting rules in about 1.4k characters and leaves out Glob and Grep, which the shell's `rg` covers. Every other tool stays, MCP tools included, and a deferred one is a ToolSearch away. On one Windows machine (`claude -p`, Haiku, Claude Code 2.1.346, first request of a session) the request went from 23.0k to 18.5k tokens: the system prompt from 11.1k to 1.8k characters, the tools sent up front from 22.8k to 18.7k. `"agent": ""` in your own settings brings the default prompt back. Check g of `dev/tools/live-check.mjs` confirms a fresh install runs the agent.
- **With auto memory on, the session-start note now carries the memory rules the short agent leaves out, about 520 characters in place of Claude Code's memory section (about 930 tokens).** Claude Code still loads `MEMORY.md` and its path under the agent; the note adds where to save and how. With auto memory off, or with your own `agent` setting, it adds nothing.
- **The entry skill a session loads is down from 9,365 to 2,584 characters.** It keeps the Contract, the playbooks by stage, and three triggers for a principle or a reference; a playbook's file follows from its title. A model follows a procedure only when its condition holds. The build defaults and principles moved word for word to `references/build.md`, and the delegation-plan rule to `references/subagents.md`, which a hook hands the lead with its first subagent. `dev/tools/check.mjs` holds it to 4,000 characters, and the README now says so.
- **The README's token table is measured again with the short system prompt: a first request carries 45% fewer tokens in the CLI and 61% fewer in a shell the desktop app opens.** Small by design now says what the prompt keeps and how to get the default one back.
- **Small by design names [Freehand](https://arxiv.org/abs/2612.02442) as the source of the short-prompt idea.**
- **The README's opening no longer says empstack spends fewer tokens doing the work; it says every number comes with how it was measured.** The token table covers only the first request, not a whole task.
- **A `poteto-agent` worker starts by reading `worker.md` alone, no longer the lead's Principles list in `SKILL.md`.** In local transcripts since 2026-11-29, 109 subagents read `SKILL.md`; 14 then opened a principle and none named one, while that file rode along in their later calls as 17.1M tokens, 44% of the rule text subagents carried. A kickoff that names a principle still sends the worker to its skill.
- **A session the lead starts in the desktop app is no longer refused when its brief lacks the worker.md line; a hook opens the brief with one line instead.** The line says nobody may be watching, so the session makes each choice it can undo and stops only before one it cannot. worker.md's other rules, on spawning agents, commits and PR bodies, were written for subagents, and such a session runs empstack as a lead of its own. A call with no brief, such as an offer or a card the person approved, is left as it was.
- **In an empstack session a hook puts the worker rules above each worker's brief, so the lead no longer writes `Read <path>/worker.md before anything else.` as its first line.** A `general-purpose`, `Explore` or `poteto-agent` spawn gets `worker.md`, with the Answer section of `worker-contract.md` for `Explore` and a reading switch such as `explorer`, or its Review section for `verifier` and `trail reviewer`. An `arena runners` seat gets none, so eval candidates now keep that switch line. In local transcripts since 2026-11-29, 113 of 206 `general-purpose` subagents had no such line and got no worker rules, and of the 93 that had it, 29 opened `worker-contract.md`. A brief that still opens with the old line loses it.
- **The lead's first subagent after the entry skill, or after a compaction, is no longer refused until the lead reads `references/subagents.md`: the spawn goes ahead, and the hook hands the lead the file's text with it.** In local transcripts the refusal fired 140 times in 35 sessions, each time a refused call and a brief written again, once for every spawn of a parallel batch. A spawn another check refuses, such as one with no `model` or one waiting for approval, carries the text in its reason. Spawns sent at once share one copy, and a lead that already read the file gets none.

### Fixed

- **statechart's Lean runs no longer stop at a `lean` of another version on `PATH`.** The lookup passes it over for the pinned `mise` install, as its docs said, and names it in the error only when nothing else is found.
- **Running `/empstack:setup` again no longer turns `prose check`, `serial reads`, `bulk reads`, `file collisions` or `bug review` back on.** Setup asks about none of them, and it kept only the settings it listed by name; it now keeps every setting it does not ask about as the switchboard sets it.
- **In a git worktree or a subfolder of a repository, the session-start note now names the memory folder Claude Code loads, the one named after the repository's main checkout.** It named the folder next to the session's transcript, so what the short agent saved there never came back. An `autoMemoryDirectory` setting, `~` included, now wins as it does in Claude Code, and one that is not absolute is ignored as Claude Code ignores it. A project folder Claude Code did not name after the working folder, such as one `CLAUDE_CODE_PROJECT_DIR_NAME` names, keeps its own memory folder.
- **`CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` set in the shell now keeps the memory rules out of the session-start note.** The hook passed the variable's pending read, not its value, so only the setting in `settings.json` `env` turned the note off.
- **A turn that ends on a question, or that started or messaged a linked session, is no longer sent back for its open plan items.** It waits for the person's answer or for that session, so the send-back only produced a "waiting" message that buried the question. In 126 plan send-backs over the last 30 days of local transcripts, about 32 followed a question and 20 followed handing work to a linked session.
- **The note on comments and agent prose no longer fires on a scratch file under the system's temp folder (Windows `AppData\Local\Temp`, `/tmp`, macOS `/var/folders`) or `.empstack/`.** A project's own `temp/` or `tmp/` folder still gets it. It fires once per context, so a scratch script used up the one note before the project's code got it: 29 of 132 notes in the last 30 days of local transcripts went to files under Temp.

## 0.15.51.10 (2026-12-13)

### Added

- **`sidebar` picks when the sidebar opens: `start` at session start and again after `/reload-plugins`, `empstack` at the first empstack skill or playbook, or `off`.** `empstack` is the default and what an older `on` reads as. The sidebar's own row sets it.

### Changed

- **At `auto`, a subagent spawn that names `model` but no `effort` is refused.** Measured on Claude Code 2.1.346, such a spawn runs at the caller's effort when the model is the caller's and at the model's own default when it is not, so the effort was never the one anyone chose. A model picked in the approval dialog is exempt.

### Fixed

- **The MCP proxy stops its server and the server's children when the proxy itself crashes.** Before, a crash on Windows ended the server at once and left any child the server had started detached running, holding its folder so it could not be deleted.
- **A subagent spawn refused for more than one reason names every reason at once.** Before, only the first showed, so fixing it and calling again met the next one.

## 0.15.51.9 (2026-12-13)

### Added

- **The README says what empstack's hooks cost in time, and `dev/tools/engine-bench.mjs` measures it.** The tool runs `claude -p` sessions with and without empstack and reads Claude Code's debug log for each hooks-module event and the gaps around each tool call. On Windows the hooks add about 15 ms per tool call, 15 ms per turn end, 450 ms at session start and 270 ms at exit. `--base <ref>` runs empstack at another commit on the other side, so a change's before and after share one machine state.

### Changed

- **empstack's hooks take less time: about 15 ms per tool call instead of about 50, and the first request goes out about 75 ms sooner.** The config, state and TokenEconomizer folders are worked out once per session instead of at every event. The check for a TokenEconomizer tool rule to lift reads Claude Code's merged settings once and walks the folders only when a rule names the tool. Session start no longer waits for the 40-odd skill and playbook reads behind the sidebar.

### Fixed

- **The entry skill no longer tells Claude to read `adaptive-autocompact` instead of calling it.** That skill works only through the Skill tool, so a request such as "compact at 400k" read from the file ended in a false "the hooks module did not load" and set nothing.
- **The subagent guidance no longer says to drop `model` when the Agent tool rejects a value.** Under `auto` a hook refuses a spawn with no `model` and a pin is written back, so following it blocked every spawn of that switch. Claude now tries another model the tool accepts, and tells you when your pin is the value rejected.
- **`/empstack:language` takes a language named in two words, such as "Simplified Chinese".** It read only the first word, so it refused the name and listed the supported languages.
- **`diagram.mjs --install` says why it failed.** On macOS and Linux a missing npm ended it with exit 1 and no message.
- **Subagents look for empstack and old transcripts under `CLAUDE_CONFIG_DIR` when it is set.** The poteto agent and the recall skill named `~/.claude` only.
- **watch-pr no longer waits forever on a check that failed to start.** A STARTUP_FAILURE or STALE check, which gh reports as pending, now counts as failed like it does on the GraphQL path.
- **watch-pr now ends after an hour unless told otherwise.** The default --timeout is 3600 seconds instead of off, and the Shipping and Babysit playbooks pass it, so an unattended run reports a timeout instead of waiting for ever.
- **watch-pr no longer calls a branch that is behind its base ready.** It exits 6 with `BLOCKER: behind-base` for such a PR, in single, stack and queued-stack modes, and the status table marks it.
- **watch-pr rejects an --interval or --timeout longer than a timer can hold.** A value above 2147483 seconds used to fire after a millisecond and poll GitHub in a tight loop. It now exits 64 with a usage error.
- **watch-pr exits at once when --timeout ends the run while it is still finding the PR or stack.** It used to stay alive until a hung gh call gave up, up to 3 minutes, which delayed the completion notice.
- **watch-pr no longer follows the wrong PR when given --owner and --repo without --pr.** It used the PR number of the current folder's branch in the other repository. It now exits 64 asking for --pr or --stack-prs.
- **A stray `null` line from an MCP server no longer kills the idle proxy.** The proxy now skips any line that is not a JSON message object, so calls in flight keep their answers.
- **MCP servers behind the idle proxy now show a changed tool list without an app restart.** The proxy declares `listChanged` for the tools, prompts and resources a server offers, so Claude Code acts on the list-changed notice the proxy sends after a restart.
- **An idle time over 597 hours no longer stops the MCP server after every call.** The proxy caps its timer at 24 days, the longest Node can wait.
- **`wrap.mjs --dry-run` no longer prints MCP servers' tokens.** The diff shows each `env` key with `<hidden>` in place of its value.
- **The idle proxy no longer writes an MCP server's arguments to its cache or its log.** A key passed as an argument stays in the config file only.
- **The MCP idle proxy keeps a server's last answer when the server exits right after sending it.** It ended waiting calls on the process exit, which can come before the answer has been read, and now waits up to two seconds for the output to end.
- **A switchboard that cannot be read is no longer wiped by a sidebar press.** When switches.md was locked or refused for a moment, as on Windows while an editor or sync tool holds it, a press in the sidebar wrote its one change over an empty switchboard and every other line was lost. The press now says the file cannot be read and writes nothing, and the autocompact sync waits while hub.json cannot be read instead of putting settings.json's size over a line edited by hand.
- **Two quick presses in the sidebar both stick.** A second press made while the first was still writing read the old file, and its write undid the first one. Edits now run one after another.
- **The lead's `raise` no longer lowers where a session auto-compacts.** A raise is meant to go at most 25% above the person's point, but one asking for less than that point moved it down, even below the context already in use. A raise now lands between the person's point and that most.
- **A size on the `claude -p` switch no longer adds an unused agent type.** The switch pins `claude` commands in the shell, which run no subagent, yet a size written there registered a copy of poteto-agent at that size that no spawn used.
- **A subagent can no longer move where the main session auto-compacts through the adaptive-autocompact skill.** The context tool already refused subagents, but the skill set the session's point for whoever called it. A subagent's call of that skill is now refused.
- **A sidebar setting another settings file holds says so instead of snapping back.** A prompt cache time, auto-compact, idle compaction or days kept set in a project, local, `--settings` or managed settings file outranks `~/.claude/settings.json`, so a press there showed the new value until the next prompt put the old one back, and left a value in settings.json that never took. The press now writes nothing and names the file that holds the setting.
- **A background shell or Monitor from an earlier request no longer turns off the finish checks.** A turn ended with any background task running was let through unchecked, so a dev server started once kept the plan, reach and simplify checks off for the rest of the session. A running subagent, or a shell or Monitor started in the same request, still holds them, since Claude is woken again when it ends.
- **The reply-language check no longer spends itself on a "waiting for the agent" note.** It asked once per request for a rewrite, and a lead that ended a turn on a short note while a background agent ran got that note rewritten instead of the report that came later. A turn that waits on background work is no longer judged.
- **A plan the user interrupted is no longer sent back on every later request.** The finish check asked Claude to continue the open items of the last plan in the session, so after an Esc and an unrelated question it told Claude to resume the stopped work. Only a plan the current request wrote or advanced is checked now.
- **A plan written after an adaptive compaction is still checked when an automatic compaction follows in the same request.** The finish check took the second compaction for the adaptive one and dropped the plan made between the two, so a turn could end with open items.
- **The simplify check counts only code that edits added.** It counted failed and refused Edit and Write calls, and every line of a Write over an existing file, so a one-line change by Write or a retried Write could pass 100 lines and send the turn back. Lines kept from the old text no longer count, as 0.15.51.8 promised.
- **Throwaway code under `.empstack/` no longer counts toward the simplify check.** A prototype the prototype playbook wrote there sent the turn back to simplify code meant to be thrown away.
- **A request whose subagent ran `simplify` is not sent back to run it.** The check counted the code subagents wrote but not their `simplify` runs, and missed a reply that wrote "Simplify" with a capital S.
- **A subagent report whose Status line is in backticks, or sits under a one-line greeting, is no longer sent back.** The docs show the line as `Status: done`, and comment-sicko opens with a greeting, so both shapes the docs lead to cost the subagent a round trip.
- **The subagent approval answer no longer outlives its request.** When a prompt line carried no id, the first dialog answer applied to every later spawn in the session; each prompt now asks for its own.
- **A Python `__init__` edit no longer sends the turn back to open every other class.** The reach check ignores dunder method names, which every class defines.
- **Searching for `"/"` with `grep -A`, `rg -C`, `rg -g` or `rg -e` is no longer refused as a root walk.** The guard now reads option values and -e patterns as what they are, and still stops a search that really starts at `/`.
- **A model picked in the subagent approval dialog is no longer refused as missing.** With the auto model switch, choosing All on Haiku or Sonnet in the dialog was overruled by a second check that did not see the choice yet.
- **A subagent dialog that gives no answer no longer lets the spawn through.** The spawn now waits for the person's typed yes, as it does when the dialog cannot open.
- **The one-read-at-a-time note no longer fires at a model that already batches its reads.** A message that sent several reads together now resets the count instead of adding to it.
- **Two agents editing one Windows file by different path spellings now get the collision note.** C:\x, /c/x, /mnt/c/x and a UNC path in other letter case count as the same file.
- **A heredoc in a CRLF command no longer hides the commands after it from the guards.** The closing tag is now found when its line ends in a carriage return.
- **More ways to start a `claude` call without a model are now caught.** `claude --model x "prompt"`, `bunx ... claude-code -p`, `find -exec claude -p` and `powershell -Command "claude -p ..."` get the same model and effort check as `claude -p`.
- **A `claude -p` inside a PowerShell `<# #>` comment is no longer refused.** The model-call check skips block comments and still reads the code around quoted marks.
- **A root-wide `find /` started from the PowerShell tool through bash is now stopped.** The guard reads the script a PowerShell call gives to a Git Bash shell and leaves PowerShell's own commands alone.
- **statechart reads TLC states that hold record keys with spaces or non-ASCII letters, and model values like 2PC.** These used to stop a full run with "cannot read TLA+ value" and exit 2.
- **`statechart` accepts a Lean file named `.LEAN`.** The extension is matched without regard to case, as `.tla` already was.
- **`statechart` runs a spec saved as `Spec.TLA`.** The module name now drops the extension whatever its case.
- **`statechart SPEC.tla --view FILE` says plainly when FILE is missing.** The check ran only for Lean files; a TLA+ run ended on a Node module error.
- **`statechart --out .` and `--out ""` are refused up front.** The output folder can no longer be the folder you run the command in, or one that holds it.
- **`statechart` no longer installs a JDK when JAVA names one.** Set JAVA and mise fetches only the TLC jar.
- **The worktree cleanup audit no longer calls a worktree safe when removing it would delete work.** It now counts untracked files, ignored files such as `.env` (build output like `node_modules` excepted), submodule commits and unreadable or locked worktrees, and the playbook removes `safe` worktrees without `--force`.
- **An agent file's tool list followed by a comment with brackets is read right.** `tools: [Read, Grep] # not [Bash]` gave the copy a tool named `Grep]`; the list now ends at its own closing bracket.
- **A TokenEconomizer session document that failed to save is saved again.** A refused write used to drop the turn's counted calls, so the turn was learned as having none; they now stay counted for the next write.
- **A TokenEconomizer session document that could not be read is no longer written over.** A failed read used to start the session afresh and the next save replaced its earlier turns; the document now stays as it was and is read again at the next event.
- **A resumed session keeps its own compaction digest.** Opening a session over 30 days old used to delete its digest at session start; the digest the next compaction adds to now stays.
- **Compaction digests and session state last as long as the days Claude Code keeps transcripts.** A `cleanupPeriodDays` over 30 used to leave empstack deleting its digests at 30 days while the transcript could still be resumed; it now follows the setting, and never goes under 30 days.
- **The daily clean-up of empstack's state runs again after the clock went back.** A marker dated in the future used to stop it until the clock caught up.
- **A failed lookup of the plugin's data folder or the shell no longer sticks for the whole session.** One failed read used to send every later session note to the temporary folder and switch te off; both are now asked for again at the next event.
- **The repeat-failure guard no longer depends on the clock going forward.** After a clock set back, a success could stay unseen and the same call stay blocked, or fresh failures go uncounted; the guard now orders them by a counter.
- **A PYTHONPATH of yours no longer lets a repository's own modules run inside TokenEconomizer.** A `shlex.py` at the checkout's root ran when a hook started te with `.` or an empty entry on PYTHONPATH; the launcher now ignores PYTHONPATH, PYTHONHOME and the user site.
- **A compaction digest is no longer cut short when a write fails.** Adding a summary used to write over the whole file, so a failed write lost the session's earlier summaries; it now replaces the file in one step.
- **A long session's compaction digest goes on in a second file instead of stopping at 4 MiB.** Past that size the engine could no longer read the file and later summaries were dropped; they now continue in `<session>.2.md`.
- **Two Claude Code windows starting at the same moment no longer share a temporary file name.** A file empstack replaces is written through a temporary file whose name now has a random part, so one window cannot move the other's half-written text into place.
- **A note empstack gives once a session is no longer given again when the session is resumed.** The record of the note is kept in a file in the session's folder, not only in memory, so a resumed session or a second process finds it.
- **A TokenEconomizer process left running after a session no longer keeps the repository's folder in use.** It starts in the temp folder instead, so the folder can be moved or removed on Windows.
- **Tools TokenEconomizer pruned that are called together are restored one at a time.** The restores no longer write the settings file at the same moment, and each is told it is for Claude Code.
- **`te config set` and `unset` no longer wipe a config.json they cannot parse.** A file with a BOM (PowerShell 5 writes one), a stray comma or a read that failed for a moment was replaced by the one key being set, and the protect list, micro-skills and thresholds went with it. A BOM is now read as nothing, and a file that does not parse stops the command with a message and stays as it was.
- **Two tool restores at once no longer leave a tool denied for good.** TokenEconomizer's writers of the deny list in `.claude/settings.local.json` shared one temporary file and took no lock, so overlapping restores failed, or lost one tool's rule lift and left a deny rule nothing could remove. They now take a lock and each write through a file of their own.
- **A failed write of TokenEconomizer's deny list no longer leaves debris or a false record.** On Windows a settings.local.json another program held for a moment made the write fail at once, leave a copy of your whole settings file as `.te.tmp` in the repository and mark the tool as pruned. The write now retries, cleans up after itself and records the rule only once it is in.
- **A tool restore no longer fails now and then because another TokenEconomizer process removed a file.** When it was given no `--host`, `te` read the modified time of every file in the repository's state folder, and a temporary file removed in between stopped it before it restored anything. A file that is gone is now skipped.
- **A `.claude/settings.local.json` that has a BOM no longer keeps TokenEconomizer's tool restore from working.** A file saved by PowerShell 5 starts with a BOM, which `te` took for invalid JSON and refused to edit, so a pruned tool stayed denied. The BOM is now read as nothing.
- **A background TokenEconomizer process no longer keeps a repository folder from being moved or removed on Windows.** Its fold, judge and tool-pruning waiter, which can run for a day, started with the repository as their working directory, so `git worktree remove` or a rename failed with "permission denied" while one ran. They now start in their own state folder.
- **A history import that cannot start no longer stops TokenEconomizer from learning in that repository.** Where Windows blocks both breakaway from the job and WMI, the import was marked running and never started, so every session fold waited on it for good. The import is now marked stopped with the reason, folds go on, and `te history import` in a terminal still reads the history.
- **A hung `claude -p` side call on Windows now ends at its timeout.** With claude installed through npm, the timeout killed only the cmd.exe wrapper and TokenEconomizer's judge or proposer call kept waiting for the real process. The call now starts the real process, so the timeout ends it.
- **The loop guard no longer asks its judge twice for one stuck turn.** A judge job is two model calls of up to three minutes each, but the hooks asked again after five minutes, so a slow job got a second one and the same verdict was paid for twice. They now wait six and a half minutes.
- **The hooks and `te config` now read a number in config.json the same way.** A threshold written as `"2.0"` or `"1_0"`, or a `loopguard_nudges` of `"2.0"`, meant one thing to the Python and another to the hooks, so the loop guard ran on settings `te config show` did not list. Both now follow Python's `float()` and `int()`.
- **A `tool_roles` pattern with many `*` no longer freezes the loop guard's hooks.** A pattern such as `*a*a*a*a*a*a*a*a*a*a*b` could take tens of seconds to say no, once per tool call. The glob is now matched in time proportional to the lengths of name and pattern.
- **`/te-status`, `/te-config` and the other `te-*` commands now find your repository on Windows.** They passed Git Bash's `/c/Users/...` form of the folder, which Python read as `C:\c\Users\...`, so they reported a repository that does not exist and kept settings and state for it. They now pass the `C:/Users/...` form.
- **`te` on Windows keeps a `!` in a folder name or argument.** The `te.cmd` launcher dropped exclamation marks from what it was given, so a repository such as `C:\work\hello!` was looked up under another name. Its arguments now reach `te` as typed.
- **The hooks read a TokenEconomizer config.json or a settings.local.json saved with a byte order mark.** Such a file read as no settings at all, so the loop guard ran on defaults and a pruned tool was not given back when Claude called it.
- **The README lists every hook empstack runs and says how to tell its hooks module is off.** Root-scan refusals and the bulk-reads note were missing, the prompt saving read "about half" where the CLI saves 30%, and the sidebar rows were listed in another order.

## 0.15.51.8 (2026-12-13)

### Added

- **A request that reads a lot is told to hand the rest to an agent.** Everything a read returns stays in context and is re-read every turn until compaction. Once the read-only calls of one request return over 100k characters, empstack tells the lead once per context to hand the reads still ahead to an Explore or general-purpose agent. Image and PDF reads do not count. Subagents never get it, and neither does a lead in `mode: solo`. `bulk reads: off` in the switchboard turns it off. The 100k mark is where 3.4% of requests with reads in 603 local transcripts land.
- **A turn that wrote much code without `simplify` is sent back once.** When a request's Edit and Write calls, its subagents' included, add 100 or more lines of code inside the project (lines kept from the old text do not count) and the built-in `simplify` skill never ran, the finish check asks the lead to run it on the diff or say in one line why not. A reply that already names `simplify` ends the turn. Docs, config and scratch files outside the project do not count. In 2,319 local Opus and Fable requests, 6.4% crossed 100 lines and 3 of those 149 ran `simplify`.
- **The empstack skill sizes the reading before the first call, in every workflow.** A few named files the lead reads itself, and a whole area or many files goes to agents. The guidance on what reading costs sat in a file opened only before a first subagent, so a lead that chose to read everything itself never saw it.

### Changed

- **The entry skill's "Non-negotiables" are now "Defaults".** A model that works lite may skip them and name the skip in its reply, so the old name promised more than the skill asks. The playbooks, figure-it-out and the READMEs that point to the heading follow it.

## 0.15.51.7 (2026-12-13)

### Fixed

- **The loop guard no longer shows Claude a refusal in place of its redirect.** The model call that writes the redirect for a turn that looks stuck was not told who asks or why. One took the prompt for a stranger's attempt to steer someone's agent off its task, and its "I'm not going to write that redirect ..." went into the conversation as a tool result's context. The prompt now says the text is TokenEconomizer's feedback in the user's own session, and asks for it between `<redirect>` tags. Any other reply is dropped, and the guard shows its built-in redirect with the turn's counts.
- **A `tool_roles` glob with a backwards range no longer stops the loop guard.** A pattern such as `[z-a]` raised an error at every tool call since 0.15.51.6, so the guard counted nothing. It now matches what TokenEconomizer's Python matches, `[]]` included.
- **A wayfinder map's decisions land under their own heading.** The tracker docs `setup-tracker` writes said to append a decision to the map, which could put it at the end, under Out of scope. They now name the `## Decisions so far` heading. From mattpocock/skills @ 8497ce43. A repo set up earlier keeps the old sentence in its `docs/agents/issue-tracker.md`, since a rerun of `/empstack:setup-tracker` only adds missing sections. Edit that line by hand.
- **`grill` does not end on facts it left unchecked.** The interview is over only once every fact the repo or tools can answer is looked up. From mattpocock/skills @ 1fffdf0c.

## 0.15.51.6 (2026-12-13)

### Added

- **A `claude` command an agent runs in the shell names its model and effort, as a subagent does.** An Agent call with no `model` was refused, but `claude -p` in Bash went through and ran on the account's default model, so a one-line check could run on Sonnet. Bash and PowerShell calls that start a model now need `--model` and `--effort`. The refusal, the session-start note and the subagent reference give one rule for picking them: start at Haiku and low effort, and go up only when the answer takes judgment. A bigger model named outright runs, with the rule added to its result once per session. The rule makes the session-start note 626 characters instead of 440, and its budget 689. In 10 sessions with it, on Opus and Sonnet, the first `claude` command named both flags every time: Haiku low for the 7 easy jobs, Sonnet for 2 code reviews and for 1 job about Sonnet. In the same 10 without it, every first command was refused. The new `claude -p` switch pins them (`claude -p: haiku low`), and `inherit` turns the check off. A pinned `default` does not cover it. The sidebar's Switches block shows it without a line in the switchboard.

### Changed

- **The idle compaction tip no longer says "While the session is open".**
- **empstack's hooks run inside Claude Code instead of starting Node and Python at every event.** A prompt, a turn end, a compaction, a subagent's end and a session's start and end each started `node guard.mjs`, the Python `te-hook`, or both, and waited for them. The hooks module answers all of them now, and `plugin/hooks/hooks.json` registers no command. Median wait in four pairs of live `claude -p` sessions, old and new in turn, on a Windows laptop in use (Claude Code 2.1.345):

  | Event | Before | After |
  | --- | --- | --- |
  | Session start | 791 ms | 82 ms |
  | A prompt | 300 ms | 67 ms |
  | Turn end | 344 ms | 54 ms |
  | Subagent end | 181 ms | 29 ms |
  | Compaction, before and after it | 167 and 161 ms | 42 and 36 ms |
  | Session end | 678 ms | 213 ms |

  The first session ever in a repository started in 0.1 s instead of 2.8 s. TokenEconomizer still learns from a finished session in Python, in the background, and `te` and the `/empstack:te-*` skills read the same files as before, so nothing learned is lost.
- **empstack needs Claude Code 2.1.334 or newer.** The hooks module replaces a state file in one step with `$.fs.rename`, which came with that version.

### Fixed

- **The worktree audit no longer marks a worktree `safe` when its commits exist nowhere else.** Any PR row made a clean worktree `safe`, a closed PR's included, and so did a merged PR whose branch got more commits after the merge. Now `safe` needs HEAD in the base, or a merged PR whose head commit is HEAD, as a squash merge leaves it (or, from a CLI that names no head commit, HEAD pushed). Everything else clean goes to `review`.
- **The root-scan guard reads `\` line ends, comments and more wrappers.** A `find` whose arguments went on after a `\` at the line's end was refused whatever folder it searched. `bash -lc 'find /'`, `sudo -u me find /` and a walk after a comment with an apostrophe went unrefused.
- **The root-scan guard lets a walk held to the root's own entries run, and stops more spellings of a root.** `find / -maxdepth 1`, `find / -prune`, `tree -L 1 /` and `fd`/`rg` with `--max-depth 1` (or `-L1`, `-d1`) never enter `/proc/registry`, yet were refused, and so was a heredoc that only quoted `find / ...` on a line of its own, as a note or commit message does. A heredoc's body is now read as a command only when a shell on its line runs it (`bash <<'EOF'`, `cat <<'EOF' | bash`), and a shell's here-string (`bash <<< "..."`) is read as well. The other way round, `find /*`, `/.`, `//c`, `C:/.`, `/c/Users/..`, `~/../..`, `$HOME/../..` and `/cygdrive/c` walked a root unrefused; each path is now resolved before the check, the home folder counted two folders below a root. A command that `find -exec` runs on each entry is checked as well, so `find / -maxdepth 1 -exec du -sh {} \;` is refused. `/proc/cpuinfo` and other single files under `/proc` are no longer taken for a root; `/proc` and `/proc/registry*` still are.
- **An adaptive compaction that fails still sends the Lead's next request, and tells Claude it failed.** The request was dropped with the error unseen, so the turn ended with nothing to answer. The request it carried on (or else the next prompt) now says the conversation was not compacted and why. A compaction a hook vetoes still drops the request, and the error goes to `hook-errors.log` under `EMPSTACK_DEBUG=1`. In a headless session a `/compact` that failed no longer leaves its instructions to the next `/compact` the person runs.
- **mcp idle routes every Claude desktop app config it can write when one of them cannot be.** A write that failed stopped the loop, so later configs stayed as they were and the restart line never came, even for configs written before it.
- **The PR watcher waits out a rate limit or a slow `gh` while it finds the PR and its stack, as it does once watching.** Either one in those first reads ended the run at once with exit 7. Any other failure there, such as a folder with no remote or a branch with no PR, still ends it at once with exit 7. `--timeout` counts from the start, so the first reads and the watch share it.
- **The PR watcher refuses `--owner` without `--repo`, and the other way round (exit 64).** The missing half came from the current folder's repository, so the watch could read a PR of another repository.
- **The PR watcher waits for a reviewer's approval when the base branch requires one.** It reported READY (exit 0) on green checks with the approval still missing, though the Babysit playbook calls an approval a wait. It now keeps polling, and with `--timeout` ends in TIMEOUT (exit 5). A PR whose base has no review rule is READY as before.
- **A Lean chart replayed from saved facts says so in its report.** With `STATECHART_LEAN_REPLAY` set, `report.md` said "Clean." with nothing to tell it from a proof Lean had just checked; it now names the facts file and says Lean did not run.
- **Every path a playbook names is read from the playbook's own folder.** The Babysit, Shipping and Worktree cleanup playbooks gave `scripts/...` from the skill's root while their neighbours gave `../references/...` from their own folder, so an agent could look for `playbooks/scripts/`. The Opening a PR playbook allows a PR body of 40 lines at most, as `worker.md` does; it said "under 40 lines".
- **Review bot triage gives each finding one action and says how to carry it out.** A race or migration finding was both a `fix` and "ask by default", a pattern could dismiss a security finding that `ask` kept for the person, and nothing named the call that resolves a thread, though the PR watcher waits on every unresolved one. Now `ask` leaves the thread unresolved and puts it to the person while the other threads go on, no learned pattern settles a high-risk or migration-like finding, and the reference gives the `gh api graphql` call that resolves a bot's thread; a person's thread is theirs to resolve. A person's word in a thread counts only from someone with write access, and learned patterns are kept under `CLAUDE_CONFIG_DIR` when it is set.
- **The adaptive-autocompact tool's `raise` says so when Claude Code refuses the new window.** It answered with the unchanged size as if the raise had worked; it now answers `Not changed:` and the reason, as `autocompact` does.
- **statechart keeps a theorem's own name in its default folder, finds the config of a spec spelled `.TLA`, and stops a run without a console window.** Any name outside ASCII became `_`, so `정리` and `증명` both went to `_-proof`. A `Spec.TLA` took the spec itself for its config and its output folder. An interrupted run on Windows flashed a console window for `taskkill`.
- **`how` says where new code of the kind asked about belongs, as its description promises, and `teach` draws a spatial idea with an image tool only when the session has one, else as an ASCII sketch.** Claude Code has no image-generation tool of its own.
- **The READMEs count 54 skills, list every sidebar setting, and name `dev/tools/session-overhead.mjs`.** Two Korean sidebar tips read correctly.
- **A press in the sidebar that writes settings.json keeps the file's byte order mark, line endings and indent.** A settings.json saved with a BOM could not be changed from the pane at all, and any other was rewritten with two-space indents and LF endings.
- **statechart (Lean) reports a `sorry` from another module of the package with its module**, as in `unproven gap (sorry) in Other.helper (module Other, 10:5)`. Its line number no longer lands on a proof step of the charted file at the same line and column, which could draw that step as `Proven`.
- **statechart (Lean) counts a file's errors against a theorem Lean gives no source range**, instead of dropping them and reporting `Clean.`
- **statechart's default output folder keeps primes, `!` and combining accents from the theorem name**, so `foo'` and `foo''` no longer both write to `foo_-proof`. Its SKILL.md now says that charting a Lean file runs its `#eval`, `run_cmd` and macros and the package's initializers.
- For maintainers: `dev/tools/hook-bench.mjs` times the module's checks beside the commands of an older tree, and `dev/tools/te-drift.mjs` knows the TokenEconomizer files that run as JavaScript here (`ported` in `dev/UPSTREAM.json`). `dev/tools/tool-cost.mjs` given any argument, `--help` included, prints what it does and exits; it started about 30 paid sessions. `check.mjs` now fails on a backticked path that is not there from the file naming it, on a PR body rule in `worker.md` that differs from the Opening a PR playbook, on a README skill count the skill folder does not give, and on a runnable `dev/tools` script missing from either README layout table. The English README names the update ledger, `te-drift.mjs --upstream` and the routing smoke test, as the Korean one does.

### Changed

- **The README opens with the pane, a token comparison you can repeat, and what has been tested.** The old figure, about 39,800 to 18,000, compared empstack with and without deferred tools. The table compares Claude Code alone with empstack on Haiku, from a terminal (27,360 against 19,100) and from a shell of the desktop app (44,580 against 21,590), where Claude Code loads more tools.
- **A subagent starts without waiting for a process.** The worker-contract line a `poteto-agent`, `general-purpose` or `Explore` subagent starts with came from `guard.mjs`, the only command hook on SubagentStart, so every spawn waited for Node to start. The hooks module adds the same line now, and SubagentStart runs no command: 86 to 120 ms (medians of two 15-run `dev/tools/hook-bench.mjs` runs on Windows) to none. In a headless session, an `Explore` subagent got the line byte for byte as before, after a settings hook's line as before.

## 0.15.51.5 (2026-12-08)

### Fixed

- **A new install reads the repository's earlier Claude Code sessions at its first session start every time.** TokenEconomizer's import waited on a config line empstack's other hook wrote in parallel, so a start that read the config first skipped it, and once a session was folded the history was never read; `history_import` is now on in TokenEconomizer's own defaults.
- **A ToolSearch for a tool that tool pruning took out finds it the first time when it names the tool.** The hook lifted the rule only after a search missed and said to search again, but Claude Code reads a changed deny list about a second later, so the second search missed too and the tool came only with the next result. A `select:<name>` search now lifts the rule and waits 2 s before it runs, and a search by words that misses waits after the lift and names the `select:` that loads the tool.
- **Tool pruning no longer keeps a tool for good after one use, and never takes one a session is using.** A tool used once stayed loaded forever, and a tool a hook gave back to a session that only searched for it was kept forever too. Now a use only starts its idle count over, a hook's restore is not kept (`te toolprune restore` by the person still is), and the deny list is written without any tool a session called that the counts have not seen: a session not folded yet, or a resumed one after its fold. empstack's own MCP tools and the desktop app's turn tools are never pruned. On Claude Code a changed deny list reaches running sessions at once, and a call of a removed tool then fails before any hook with "do not call it again", so a running session's next prompt now names the tools taken from it and says a ToolSearch gives them back.
- **TokenEconomizer's session-start facts keep to their cap of 4 facts and 150 tokens.** `microskills_max_facts` and `microskills_max_tokens` bound only the free environment layer, so with `microskills=envfacts+distiller` the model-proposed facts came in whole: 10 in this repository. They now share the cap, best-supported first, and `te microskills` marks INJECTED only the facts the block holds.
- **A TokenEconomizer fact that names a path the repository moved away from retires on its own.** After the move into `plugin/` and `dev/`, facts naming `tools/check.mjs`, `skills/<name>/SKILL.md`, `hooks/lib` and `hooks/test/` stayed active: their detectors still matched the new paths, and nothing contradicted them. Each fold now retires a fact naming a path the checkout lacks and its git history has.
- **A subagent no longer waits for a second read of `references/subagents.md`** when the lead read it with `cat` in Bash or `Get-Content` in PowerShell, as auto mode invites. The first-spawn check counted only the Read tool, so the spawn was refused and the file read again.
- **The pane's steps go on after a mid-plan wrap-up.** A wrap-up rewrote every step to done, so the next turn's `advance` moved nothing and the pane, and the open-plan check, stayed "all done". The app keeps each step's status through a wrap-up; replayed over 1,731 real plan calls, the pane now matches the app's answer in every one (21 differed).
- **A `/clear` or a `/resume` starts the sidebar and the compaction window over.** The process goes on under a new conversation with no session start, so the sidebar kept the old conversation's stage, steps and subagents, and a window the Lead had raised stayed raised. The sidebar now rebuilds at the next prompt from the conversation in place, the window goes back to the base as after a compaction, and the new conversation's first prompt gets the size line again.
- **The root-scan guard sees a root walk inside the usual shell shapes.** It read only plain commands, so `cat $(find / ...)`, backticks, a subshell or `{ ...; }` group, a `for`/`while`/`if` body, `!`, `env`, `bash -c '...'`, `find -L /` and `rg --files C:/` all ran the walk it exists to stop.
- **The finish check's reach list catches a rename that also edits the export list.** Renaming a function and its `export { }` or `module.exports` entry in the same turn hid the old name, since the check read only the file as the edits left it, so its callers went unlisted.
- **A subagent spawned right after a message lands in the running turn keeps its type.** Claude Code runs a newly registered agent type only from the next turn, but a message delivered into the running turn (another session's, or one typed while it worked) readied the autocompact copies a switchboard change had just made, so that turn's spawns went to a copy it could not run yet.
- **A subagent's finish check waits only on work that will wake it.** A background agent that ended its turn while its own command ran was asked for its report at once, so it reported done before the command finished; it now gets the check when that work wakes it. A foreground agent, which nothing wakes again, and an agent whose sibling was still running now get their plan check instead of skipping it. A report handed back through `SubagentHandback` is read even when the same message also has text.
- **The reply-language check no longer counts quoted English.** A reply that quoted an English message or error in a `>` blockquote or in double quotes could fall under 25% and be sent back to be rewritten, though the note itself says to keep quoted text as it is.
- **The MCP proxy starts a server whose command name has a dot.** On Windows a bare command such as `srv.v2` was tried only as written, never as `srv.v2.cmd`, so the server failed with `spawn srv.v2 ENOENT` where cmd.exe would have found it.
- **statechart's scripts pass `tsc` again.** `run.ts` failed with two TS2322 errors: the TLC exit class widened to `number` in the result, where `CheckResult` wants `0 | 1 | 2`. CI's `typecheck` job now checks `skills/statechart/scripts/` too.
- **statechart's Lean trust pass no longer copies every doubt into each lemma above it.** On a 20,000-lemma chain with a sorry in each lemma it kept 200 million entries and took 117 s; it now keeps each lemma's doubt kinds and gathers the doubts only for the target and the lemmas the proof script names, in 4.5 s, most of it the doubt paths `report.md` lists. Every output stays the same.

- **Workflow by model tier** (`workflow: auto`) now reaches Opus and Fable. No hook input names the model (Claude Code 2.1.332: SessionStart, UserPromptSubmit and Stop), so every session got the guided note. The tier now has one criterion, the model's own judgment of whether it is stronger than Sonnet, and nothing reads a model name to pick one. The entry skill's new first section, **How closely you follow this**, says the Contract binds every model, a model stronger than Sonnet works lite and any other guided, unless the person set `workflow`. **session-overhead** reports a session as tier `auto` unless its note names the workflow.
- For maintainers: `dev/tools/upstream.mjs` counts the upstream commits that touch each pin's folder. It counted the whole repository's, so pstack, whose `cursor/plugins` is mostly other plugins, showed 48 new commits when none touched it.

### Changed

- **Under `toolprune: auto`, a deny list that rests on sessions from before the plugin is written like any other.** The import of a repository's earlier Claude Code sessions counted them, but `auto` wrote only what the plugin's own sessions were enough evidence for, so a new install pruned nothing until those piled up or the person ran `te toolprune apply`. Now the first session the plugin folds holds the whole list, and it is written once the repository has been idle `toolprune_quiet_minutes` (or after a day), without the tools a session is still using. A list already waiting for `toolprune apply` is held at the next fold.
- **The `adaptive-autocompact` tool's `autocompact` is the size you asked for.** Asked to compact this session at 350k, Claude called the tool in 8 of 8 probe runs, and the tool capped the size at 25% above your point and undid it at the next compaction. `autocompact` now sets this session's point as the skill and `/empstack-adaptive-autocompact` do, and `once: true` (`500k once` for the skill and the command) holds it only until the next compaction, with no cap. Claude's own move is the new `raise` argument, capped and undone as before, and the near-compaction note names it. The result line says which of the two was set. In the same probe (Opus 5.5 and Haiku 5.5, Korean and English), all 24 lasting, unclear and this-time-only requests now set what was asked. The tool's description goes from 601 to 660 characters, and the old `window` input is gone.
- **`/empstack:te-microskills forget ID` retires a wrong fact**, and `unforget ID` brings it back. The command passed no arguments, though `te microskills` takes both.
- **The first comment or agent-facing prose an agent writes gets one reminder line.** A PostToolUse check reads the lines an Edit, Write or MultiEdit adds. When they hold a comment, judged by file type with lint and type directives left out, or the file is agent-facing prose (`CLAUDE.md`, `AGENTS.md`, `.claude/rules/`, `.claude/commands/`, a skill's or agent's markdown), the agent is told to cut what restates the code, turn a rule a check can enforce into that check and see it fail first, and keep judgment, with the path to **technical-writing**'s "Prose agents read". It fires once for the lead and once for each subagent, and again after that context compacts. `prose check: off` in the switchboard, or its row in the sidebar, turns it off.
- **An agent that reads one file per message is told once to batch its reads.** When the lead's or a subagent's last 3 messages each made only read-only calls (Read, Grep, Glob, LS, or a Bash or PowerShell command that only reads), a PostToolUse check adds one line: each message re-reads the whole context (its size from the message's usage), so send the reads it can already name together and chain only when the next read needs the last result. In local transcripts, read-only messages averaged 1.1 to 1.3 calls and 89% of main sessions had runs of 3 or more. Parallel reads in one message count once, plan tools neither count nor reset, and any other call resets the run, as does a new prompt to the lead. A subagent's run goes on across the lead's prompts, which never reach the subagent. Once per context and compaction, keyed like the prose check. The run lives in the hooks module's memory: a call that is not read-only touches no file, and a read-only one reads the transcript's last 64 KB to find its message's id, which no hook input carries. `serial reads: off` turns it off; the sidebar shows the row under prose check.
- **An agent that edits a file another running subagent edited gets one warning.** In 70 real sessions, 3 had two running subagents edit the same file, and in one the harness refused 8 edits because another worker had changed the file first, though `references/subagents.md` says workers that edit at the same time never touch the same file and two of those sessions had read it. Before an Edit, Write, MultiEdit or NotebookEdit runs, a check looks for other subagents that edited the same path and are still running by the engine's agent list. The edit goes through, and its result carries one line naming the file and the worker: a subagent is told to leave the file and say in its report what it changed, the lead to wait for the worker or tell it with SendMessage that it takes the file back. Once per file and pair of agents. A subagent that stopped no longer counts, and one woken again counts again. A worktree gives each worker its own paths, so it never fires there. Subagents' edits are kept in the hooks module's memory, and an edit no other agent made reads no agent list. `file collisions: off` turns it off; the sidebar shows the row under serial reads.
- **no-prose's sorting of agent prose moved to technical-writing.** "Prose agents read" in **technical-writing** sorts each sentence a task writes or changes in agent-facing docs, rules, skills and code comments: cut what restates code, turn what a check can enforce into a check that fails first, keep judgment calls and guardrails, and keep always-loaded files short. **no-prose** keeps the repo-wide audit and points to that section. Its Ablate runs only when you ask, states the runs and their cost first, and starts with 2 runs each of the full and minimal instructions, adding the domain-only arm and more runs only near the threshold. The Eval playbook's pre-registering, blinding and transcript audit are no longer restated there.
- **At `auto`, a subagent no longer runs on the lead's model only because the call named none.** An Agent call with no `model` is refused when its type would inherit the lead's model and effort: `general-purpose`, `Explore`, `Plan`, `claude`, or an agent file with no `model` or `model: inherit`, `poteto-agent` included. The refusal states that and asks for `model` and `effort` on each spawn; it names no model, so the choice stays with the AI. `fork`, a type with a model of its own, and a type empstack cannot find pass. With no switchboard file every switch reads as `auto`, so the refusal applies there too. A `/empstack:recall` run had spawned six `general-purpose` readers with no model, all on the lead's Opus.
- **The session-start note holds only what the model needs before it invokes the entry skill**, the same text at every workflow: 440 characters, down from 931. When to compact moved into the description of the `adaptive-autocompact` tool, which exists only while adaptive autocompact is on (601 characters, up from 383). Where the unattended-run rule lives now comes only with a prompt that types an empstack skill other than the entry, which runs without the entry skill's Contract. Under `lite` every model now invokes the entry skill as its first tool call, not before its first edit, since the Contract also governs what comes before an edit (subagents, replies, outside actions).
- **lite leaves the rest to the model.** It no longer says to skip naming a stage, the task list and naming principles: the model uses a stage, playbook, principle or the task list where it judges one helps.
- **The session-start note names only `workflow` and `subagent approval: on`** among the switches. `mode` and `autonomous scope` are read from the switchboard where they apply (before the delegation plan, and in an Autonomous run).
- **The finish check's reach list runs on every workflow.** On `lite` it was left to the model, by the name of the model that answered last.
- **Stop no longer waits on the virus scanner once per tool call.** The hooks module saved each call TokenEconomizer had nothing to say about to its queue as a file of its own, and on Windows the first read of each new file waits on the scanner, 5 to 20 ms. The calls now wait in the module until TokenEconomizer's next hook and reach the queue as one file, 64 calls at most. Stop with 50 calls queued went from 488 to 303 ms, with 250 from 1,387 to 358 ms (`dev/tools/hook-bench.mjs`, each tree queuing through its own module). A module reload, a crash or a failed write loses the calls still waiting, up to 64, from the loop guard's count.
- **sharpen** starts when you ask in words for a prompt to be sharpened or deepened before you send it ("다듬어줘", "make this prompt deeper"); it started only when typed. It joins the model's skill listing, which grows from 655 to 802 characters.
- **reframe** is offered first by the Interview and Wayfinder playbooks when you describe what to build in everyday words, in a field with its own established terms, such as a game system, a graphics technique or a domain new to you. It started only when typed.
- **reflect** is offered when a skill lacked a step or had one that misled, as **correct** is for a mistake agents keep repeating. It started only when typed. The entry skill grows from 9,392 to 9,458 characters.
- **automate-me** writes the few rules you pick for every session to a short rules file, `~/.claude/rules/<name>.md`, which loads in every session without your typing anything. The rest stay in the `my-mode` skill, which runs when you type `/my-mode`. You pick which lines go where when it asks its questions. Before, everything went to `my-mode`, so a user who never typed `/my-mode` never got their own rules.
- **arena** is offered when several designs could work and no single run settles which. The entry skill named it only as "Bakeoff". The entry skill goes from 9,458 to 9,488 characters, with the swarm pointer gone.
- **blast-radius** is offered from the verify step of the Feature, Bug fix and Refactoring playbooks, in place of the entry skill's "a small diff you don't trust yet". That step now says what the change does differently that a caller or reader could notice, has you check what no name links beyond the turn-end list of files that use a changed name, and sends a difference that reaches a reader no test covers (persisted data, another process or language, a library's behavior, timing) to blast-radius. The entry skill goes from 9,488 to 9,435 characters.
- **Boundary Discipline covers what two parts of your own system both read or write**, such as a file path, a stored format, a field mapping or an environment variable. It gets one definition both import, or, where the two cannot share code (two languages, or a runtime that cannot import the other's modules), a test that runs the real writer and the real reader together. The entry skill names it in the principle's trigger and goes from 9,435 to 9,470 characters.
- **setup-tracker offers multi-context domain docs when the repo has several bounded contexts**, not when it has monorepo files such as `pnpm-workspace.yaml`. **domain-modeling** names its single context a bounded context. From mattpocock/skills @ 9169c92c; its grilling and wayfinder changes were already in empstack.

### Added

- **The sidebar switches auto-compact and idle compaction on and off, says why idle compaction cannot fire, and sets the context it needs.** Under **autocompact**, `auto-compact` and `idle compaction` write `autoCompactEnabled` and `idleCompaction` to `settings.json` at a press, with no warning; the desktop app's settings have no idle compaction toggle. While idle compaction is on but a setting keeps it from firing, its row ends with the first one Claude Code (2.1.335) would stop at: `(inactive: DISABLE_COMPACT)` or `DISABLE_AUTO_COMPACT`, `auto-compact off`, or `main cache not 1h`. A context still under the floor is not shown, since it changes every turn. The floor, 200k, sits beside the switch: type a size of 100k or more (Claude Code never goes lower), and it goes into `settings.json`'s `env` as `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS`; `default` takes it out.
- **The sidebar shows how many days Claude Code keeps this computer's transcripts** (`cleanupPeriodDays`, 30 when unset) under **transcripts**. Click the number and type any whole number of days from 1 to 9007199254740991; it goes to `settings.json`. Claude Code refuses 0. Past about 100 million days its cutoff date falls out of range, and it deletes nothing.

### Removed

- **Skills that only asked the model for what a plain request gets** are gone, with their `/empstack:<name>` commands. The README lists where each went.
  - **bro** → ask in words for the last reply again in plain words.
  - **in-your-own-words** → ask in words for your goal restated before work starts. **interrogate** still states the intent first, in its own words.
- **ketchup** and **ketchup-video** are gone, with their `/empstack:` commands. Claude Code's `/recap` gives a one-line recap of the session, and shows one when you come back after being away. After an unattended run, the final report lists what waits on you, as the entry skill's Unattended runs says. The skill listing shrinks from 802 to 700 characters.
- **swarm** is gone, with `/empstack:swarm`. Leads ran parallel workers in 28 of 65 measured sessions but read swarm in only 3, to edit it, while they read `references/subagents.md` in 21. Its rules a model misses on its own moved there, under **Parallel workers**: a race declares its selection rule before spawning, a worker that verifies or measures commits gets the exact SHAs and the method and records both, and a worker with no result is a gap, never a pass. A parallel worker's brief still carries `Switch: swarm workers`, so a pin on that switch keeps working. The entry skill drops its pointer to swarm.
- **tdd** is gone, with `/empstack:tdd`. The Bug fix playbook was read in 7 real sessions and its step 5 pointed to tdd, yet tdd was never read. Step 5 now holds the two rules nothing else gave: run the new test before the fix and confirm it fails for the bug's reason, else correct the test or the repro first; and change an existing test or weaken its assertions only when the intended behavior really changed, never to match a wrong implementation.
- **The principle experience-first is gone**, with `/empstack:principle-experience-first`. Real sessions read it 0 to 2 times, and its rules were said elsewhere: cutting features and shipping less are the Laziness Protocol's "Skip it" rung, settling a choice of feel with a prototype is the entry skill's and the Prototype playbook's, and treating whoever consumes the work as the user is what the model does unasked. The README lists where its rules went. The entry skill goes from 9,498 to 9,395 characters.
- **The principle laziness-protocol is gone**, with `/empstack:principle-laziness-protocol`. In 18 `claude -p` runs of one small task, making a todo CLI persist (Opus 5.5 low 12, Sonnet 5.5 low 6), no run over-engineered, with or without it: no new dependency, no abstraction layer. Its entry line alone changed nothing. With the full leaf appended, Opus kept its tests off the real data file 3/3, against 1/3 with nothing and 0/3 with the entry line; Sonnet did 3/3 either way. Real sessions read the leaf in 2 of the 39 that loaded the entry skill, and Claude Code's own rules against premature abstraction are absent from the lean system prompt Opus, Sonnet and Haiku 5.5 get. Its rule to find every caller and reader before the edit and update them all joins the verify line the Feature, Bug fix and Refactoring playbooks share. The README lists where the rest went. The entry skill goes from 9,395 to 9,221 characters.
- **The Pause safely playbook is gone.** Of 67 real sessions, none read it in full, named it in a reply or asked for it; the two that said 일시정지 meant pausing a game. No other playbook pointed to it. Claude Code keeps every session's transcript, and `--resume` or the session list continues the same conversation, so its resume note mostly repeated what already persists. Keeping an unattended run going is in the entry skill's Contract under Unattended runs, and stopping an autopilot run is step 7 of Autopilot-full. What is left, a `wip:` commit and a note before you stop, is a one-line request. Session pickup now looks for a decision trail in `.empstack/`, a transcript or a branch. The README lists where its parts went. The entry skill goes from 9,221 to 9,207 characters.

## 0.15.51.4 (2026-12-08)

### Changed

- **Skipping a step is reported.** The reply names each skipped step from a playbook the session follows, and each Non-negotiable skipped where it applied, with the rule that allowed it or "my own call" and the reason. The skip conditions that were left to judgment now say when they apply:
  - **Authoring a skill or agent** uses `skill-creator` when you create a skill or change its sections, files or frontmatter. An edit to lines inside a section skips it.
  - The same playbook wants test cases when the change alters what an agent does, in place of "if structural, skip if subjective".
  - The built-in `simplify` runs before committing code. A prose-only diff gets **unslop** instead.
- **reflect** no longer drops a lesson because its skill already states it. When the agent skipped a rule the skill states, the lesson goes to the backlog for a check, or the rule moves into the step where the agent needed it. Before reflect adds a line to `empstack-learnings.md` or `CLAUDE.md`, it merges the lesson into a line on the same step and proposes removing lines a skill now states. Both come from Microsoft's SkillOpt: a skipped rule and a missing rule need different fixes, and in its ablations merging accumulated notes won back 9.7 and 15.0 points for a small model.
- **build-the-lever** applies when a tool costs less than the work by hand, or the result needs a proof someone can rerun. "Any non-trivial work", "the bar is triviality, not repetition" and "no script in the diff means you didn't apply it" are gone: they asked for a tool on every task and graded the artifact instead of the result.
- **prove-it-works**: sizing a live run of Claude moves to the Authoring a skill or agent playbook, which adds that a behavior depending on which model runs, such as the workflow tier, needs that model.
- **Principles**: six merged into three, so each taste has one home and the triggers stop overlapping. The README lists where each old name went.
  - **laziness-protocol** takes in **subtract-before-you-add**: remove dead weight first, then the smallest change.
  - **model-the-domain** takes in **foundational-thinking** and **type-system-discipline**: name the data shape first, put the rules in a structure, let the type checker reject what can't happen. The setup order moves to **sequence-verifiable-units**.
  - New **converge-on-the-target** takes in **redesign-from-first-principles**, **outcome-oriented-execution** and **migrate-callers-then-delete-legacy-apis**. It applies when a change fits only through a special case or compatibility layer, and says how it meets the Laziness Protocol (the smallest change that reads as if the requirement had always been there) and Sequence (only checks declared up front may be red mid-wave).
- **Principles**: four moved to where the rest of their kind lives, and their `/empstack:principle-<name>` commands are gone. The README lists where each went.
  - **exhaust-the-design-space** → the Prototype playbook. A choice with no precedent in the codebase, or one that turns on feel, gets competing variants side by side. The fixed "2 or 3" is gone.
  - **guard-the-context-window** → `references/subagents.md`, which says what reading here and a subagent each cost. It is harness knowledge, so every tier reads the same text.
  - **never-block-on-the-human** → Autonomy in the Contract, which gains its reason: a wrong call the person can undo costs less than a wait.
  - **encode-lessons-in-structure** → a Non-negotiable. The same correction or brief reminder a second time goes into a check or script, and a mistake agents keep repeating gets **correct**. **correct** asks each rule that stays text for an example of the failure it prevents.

## 0.15.51.3 (2026-12-08)

### Added

- **Workflow by model tier** (`workflow: auto`, the default). Haiku and Sonnet keep the guided workflow: read the stage's playbook first and follow its steps. Opus and Fable get a lite session-start note: the entry skill's new Contract section (approval gates, worker kickoff, autonomy, reply rules, unattended runs, precedence) still binds, and its playbooks and principles are a catalog they read when a task matches. On lite the finish check leaves an edit's reach to the model. What empstack says about the context (size lines, the checkpoint hint, when to compact or raise the compaction point) is the same at every tier: it is about the harness, not how a task is solved. `workflow: guided` or `workflow: lite` sets it for every model. A model empstack cannot place stays guided.
- **session-overhead** (`dev/tools/session-overhead.mjs`) splits main sessions by tier and counts forced turns: each Stop or SubagentStop hook that sent text back, with its first API call's tokens.

### Changed

- **Adaptive autocompact**: the line past 75% names the tool that raises the compaction point.
- **Bug fix**: a fix that rewrites how input is read is also run on inputs beyond the repro and compared with the old code.

## 0.15.51.2 (2026-12-06)

### Added

- The size line carries "Context is half full. Saving a checkpoint is recommended." once per compaction cycle, at 50% of where Claude Code compacts.
- The sidebar title shows the plugin version, and a **prompt cache** block shows how long Claude Code keeps the cache for the main chat and for subagents. Click `5m` or `1h` to write `promptCacheTtl` or `subagentPromptCacheTtl` to `settings.json` (a matching entry in `settings.json`'s `env` block moves with it). Unset, the rows show Claude Code's own default: 1h for the main chat, 5m for subagents; a time the shell's environment sets is shown and not editable.
- New switches `upstream reader` and `upstream port` for an empstack update, and Switch lines on the `feature` and `swarm workers` workers and on the `verifier`.
- `skills/empstack/references/panels.md` holds how a panel is seated.

### Changed

- The install is smaller and nothing changes at runtime. What Claude Code installs now sits in `plugin/`, and the marketplace `source` is `./plugin`. The maintainer files (`dev/tools/`, `dev/tests/`, `dev/UPSTREAM.json`) and the `update-empstack` runbook stay in the repo. `update-empstack` is a project skill in `.claude/skills/`, so `/update-empstack` runs only in a session opened in this repo and no longer appears as an installed skill. An existing local install reads the repo root as the plugin folder, so add the marketplace again and reinstall.
- **reframe** names the `research` switch for its web-fetch agent.
- The sidebar draws again once session start has loaded its state, so a reload no longer leaves it empty until the first prompt. The prompt cache rows show Claude Code's own default (main 1h, subagents 5m) with no `default` button, and re-read `settings.json` at each prompt.
- Models are set only in the switchboard. The default models by kind of work table is gone, and every switch ships as `auto`: the AI that starts the subagent picks the model and effort.
- Renamed: the `session-autocompact` skill and `/empstack-session-autocompact` → `adaptive-autocompact` and `/empstack-adaptive-autocompact` (the old command still works), and the `mcp__empstack__context` tool → `mcp__empstack__adaptive-autocompact`.
- `/update-empstack` works from a ledger in `.empstack/update/` and ports by meaning. `tools/port.mjs` is gone.
- Skill wording is tighter across the plugin, and nine descriptions (`architect`, `automate-me`, `no-comments`, `figure-it-out`, `reframe`, `setup-tracker`, `no-prose`, `guard-the-context-window`, `subtract-before-you-add`) match what the skills do in `README.md`, `README.ko.md` and the tips.
- **blast-radius**: "Proof ladder" is now "Proof levels".
- The "Authoring a skill or agent" playbook lists five rules for writing steps.

## 0.15.51.1 (2026-12-05)

### Fixed

- A Bash command that walks a whole filesystem or drive root (`find /`, `grep -r x /`, `ls -R /`, `du /`, `rg x /`, `find /c`) is refused before it runs. On Windows, Git Bash's `/` includes the registry, so such a walk never ends, and a stopped call left it running until RAM filled.
- Model sizes set under an alias key such as `opus` in `modelSettings` show and apply as Claude Code applies them.
- `mcp idle` keeps a node that still exists, so a reboot or a second session no longer rewrites the desktop config, and it leaves other MCP proxies alone.
- Without Python 3.10+, tool calls no longer leave their output queued on disk.
- On Linux and macOS, the hook remembers the Python `TE_PYTHON` names, as it already did on Windows.

## 0.15.51 (2026-12-04)

Ported pstack 0.15.51, mattpocock/skills 1.3.2 @ e4d08bbd and TokenEconomizer 0.1.0 @ 7993da53.

### Added

- **`/empstack:no-prose`** audits a repo's agent-facing docs, rules and skills: it moves rules that code, lints or tests can enforce out of the prose, and keeps only the text that wins a blinded with-and-without comparison.
- **Adaptive autocompact** (`adaptive autocompact: on`, the default). Claude compacts when a new request doesn't build on the chat, and it can move this session's autocompact point a little. `adaptive autocompact: off` turns it off.
- **`/empstack-session-autocompact`** shows or sets where this session alone auto-compacts.
- **Autocompact sizes in the switchboard.** `<model> autocompact` lines stay in step with `settings.json`. `<agent type> autocompact` lines and a size on a switch (`verifier: haiku 150k`) set where subagents compact, your own agent types included.
- **`mcp idle`** stops the Claude desktop app's idle MCP servers and starts them again on the next call. `mcp idle keep` names the servers that stay on.
- **Sidebar Switches block.** It shows every setting and size, and you edit them in place: click an option, or click a size and apply. Under the pointer, each stage, playbook, skill, section and setting shows what it does, and a value you can change underlines.
- The "Authoring a skill or agent" playbook also covers making your own subagent type.

### Changed

- The Eval playbook preregisters its checks and threshold, runs a control arm and repeat trials, grades with deterministic checks before the judge, and cancels the judge's order bias.
- statechart's instructions are tighter, with open-goal proof outcomes and the named colors.
- domain-modeling says what to do when a decision changes: write a new ADR and delete the old one. setup-tracker's GitHub ready query is one `gh api` call.
- TokenEconomizer recognizes more test runs (Windows spellings, `py`, npm/pnpm/yarn options, PHPUnit, CTest, cached Go runs, wrapped shells), learns from the calls a subagent made, and runs its background process on a safe `sys.path`.
- Versions: empstack follows the pstack version, and a release of empstack's own changes on the same pstack version adds a number (`0.15.51.1`).
- Renamed: `approval` → `subagent approval`, `side fixes` → `autonomous scope` (`all` → `nearby`), `pane` → `sidebar`, `/empstack-panel` → `/empstack-sidebar`. Old names still work, and the switchboard is renamed in place once.
- Tool calls are about 3x faster (median 641 → 177 ms): PostToolUse and PreToolUse no longer start a process.
- Setup is shorter: it says "subagent" everywhere, no longer offers the verification skills, and ends with an optional autocompact tour.
- After adaptive autocompact compacts, only the request it carries on is sent, and it shows as nothing in the chat.
- The sidebar shows an autocompact size that is not set as `default` (`기본값` in Korean), and its size fields take `default` as well as `auto`.
- For maintainers: TokenEconomizer is ported by meaning, each change in `te/` marked `# empstack:`, and the `UPSTREAM.json` patch list is gone.

### Fixed

- On Windows, error-like tool calls never reached TokenEconomizer, so its loop guard and tool restore didn't run.
- A turn with hundreds of tool calls was split at Stop and recorded as interrupted.
- MCP idle proxy:
  - It crashed on large messages (screenshots).
  - A bare `npx` failed to start.
  - Arguments to `.cmd` launchers were mangled.
  - A cancelled request kept the server from ever idling out.
- Sized subagent copies:
  - Sized copies of `poteto-agent` lost the worker contract.
  - A copy silently dropped `isolation`, `background`, `hooks` and `mcpServers`.
- Agent files with a BOM or unusual frontmatter could produce a wrong copy.
- The switchboard parser crashed on a line named `constructor`.
- A `settings.json` with a BOM stopped the switchboard migration.
- CRLF switchboards got mixed line endings.
- The hooks module never found the switchboard or `language.json`.

## Before 0.15.51: the development log

The dated sections below come from before each release had its own entry, and were written for the maintainer. From 2026-11-30 (tag `v0.15.49`) to the 0.15.51 port every commit carried version 0.15.49, so the version does not tell which of them an install holds; earlier commits had no version. Paths and names are as they were then: files at the repository root moved into `plugin/` and `dev/` in 0.15.51.2, and the pane became the sidebar in 0.15.51. A later release can replace a rule stated here, such as the version rule, which 0.15.51 replaced.

## 2026-12-01: a tool that tool pruning left out comes back when it is called or searched, and a session starts knowing what was left out

- TokenEconomizer's tool pruning writes bare-name `permissions.deny` rules into a repository's `.claude/settings.local.json`. On Claude Code 2.1.330 such a rule takes an MCP tool out of the deferred tool list, but it leaves a built-in deferred tool such as `ListPlugins` or `CronCreate` listed and only refuses the call, with "Permission to use ListPlugins has been denied." and no cause. In this repository 24 of 275 rules were of that kind. They saved no token and blocked the tool.
- empstack's hook gave a pruned tool back only when a ToolSearch missed it. `ListPlugins` stayed listed, so the search found it, the hook did nothing, and the call was refused. Now a call of a pruned tool is refused once, with "[empstack] The user did not decline this. TokenEconomizer's tool pruning had denied ListPlugins in this repository, because its earlier sessions did not use it. The rule is lifted now: call ListPlugins again." Claude Code runs PreToolUse before it applies a deny rule and reads the settings file again mid-session, so in a live session the second call went through. Only rules TokenEconomizer recorded writing are lifted. A rule the person wrote stays. The handler loads `child_process` only when it lifts a rule, because PreToolUse loads the handler on every tool call.
- TokenEconomizer's fold now protects a non-MCP tool that any session listed as deferred, so pruning never proposes it. A rule it already wrote for one goes at the next fold, through the path that gives back a tool protected later. The names are kept in the repository's state, so a CLI session, which lists fewer built-in tools, does not propose them again.
- A new session, `/clear` and a compaction now start with one line that names what pruning left out, a built-in tool by name and an MCP server with its tool count, and says a ToolSearch with the server's name gives the tools back. Without it, the model could not know a hidden MCP tool exists. Measured with `claude -p` 2.1.332 and the haiku tokenizer, this repository's 250 pruned MCP tool names cost 6,293 prompt tokens a request, and the line costs about 455.
- The TokenEconomizer changes are five `UPSTREAM.json` patches. `guard.mjs` on PreToolUse took as long with the new handler as without it, in A/B runs three rounds each.
- Checks. New cases in `hooks/test/te.test.mjs` cover a call of a pruned tool, a call under a rule the person wrote, a desktop session's fold followed by a CLI session's, and the session-start line on startup, compaction and resume. The cases for the call, the folds and the line failed on the code before their fix, and the fold case also fails when the listed names are not kept between folds.

## 2026-11-30: statechart stops on a missing spec, keeps Inv and INV apart, and charts large Lean proofs

- A TLA+ run whose spec file is missing now stops at once with "Cannot find the TLA+ spec X.tla." and exit 2, as a missing config does. It went on to look for TLC, and on a machine with TLC it would have handed SANY a file that does not exist.
- Rules whose names differ only in letter case, such as `Inv` and `INV`, no longer share one counterexample file on Windows or a default macOS disk. On this machine's NTFS disk, both traces went to `tlc-Inv.out` and the second overwrote the first. The later rule now gets `tlc-INV-2.out`, and the report names each rule's own file.
- Lean charts of deep or large lemma graphs no longer overflow the stack, which happened past about 3,700 lemmas in a chain. The taint and lemma-reduction passes no longer search the graph once per decl or keep a reach set per lemma. On a 10,000-decl chain, marking took 32 s and now takes under 0.1 s. Reducing 10,000 lemmas in layers 100 wide took 26 s and 1.6 GB and now takes 0.1 s and 102 MB, and 20,000 lemmas, which ran out of a 4 GB heap, take 0.3 s. Output is unchanged: the old and new passes gave the same result on 20,000 random fact sets, 3,000 random graphs for the reduction and 3,000 graphs with hidden decls.
- Removed code nothing used: four exports, the AbortSignal plumbing in `lean/run.ts`, and the `STATECHART_LEAN_EXTRACT_CMD` hook, which no file set and no doc named. The TLA+ and Lean pipelines now share one copy of their helpers. Their `list` had drifted, and TLA+ reports now write "a, b, and c" as Lean reports did.
- Checks. `tools/check.mjs` now runs statechart's tests, which it left out, and `package.json` drops the unused `fast-check`. New tests in `skills/statechart/scripts/test/` cover the missing spec, the trace file names, a 5,000-lemma chain, the shared `list`, and a hash of the Lean output over 500 random graphs, taken before the change. Each new test failed on the code before its fix.

## 2026-11-30: TokenEconomizer counts a turn another Stop hook sent back, and its hook starts no Python it does not need

- Tool calls made after another Stop hook sends the model back, as empstack's language and finish checks do, now count in the turn they continue. TE closed the turn at the first Stop and skipped the Stop after the block, so those calls sat in an open turn. The next prompt recorded it as a second, interrupted turn under the same prompt, and a session that ended there never closed it. Now a call under the prompt of the turn just closed opens that turn again, and the next Stop closes it. The turn's length feeds TE's turn-length envelope once. In a desktop app session's transcript, each wake from a background task came with a new prompt id, so such a wake stays a turn of its own.
- With `TE_DISABLE` set, `te-hook` answers `{}` itself instead of starting Python, under the rule TE reads the variable by: `1`, `true`, `yes` or `on`, in any case, with spaces trimmed. A call took a median of 340 to 390 ms on Windows and now takes 60 to 85 ms.
- `te-hook` in a plugin folder that has lost `te_bootstrap.py` answers `{}` with exit 0. It ran Python on the missing file, which exits 2, and Claude Code reads exit 2 as a blocking hook error.
- All three changes are `UPSTREAM.json` patches.
- The 25 KB hex case in `hooks/test/language.test.mjs` now measures CPU time instead of wall time. With the new te-hook tests beside it in `tools/check.mjs`, it failed four runs out of four at 473 to 636 ms against its 200 ms limit. It takes 31 ms of CPU, and 4,860 ms with the path regex's fix removed.
- Checks. Three new cases in `hooks/test/te.test.mjs` drive the real `te-hook`. One runs a prompt, three calls, a Stop, two calls and a Stop after a block, and expects one turn of five calls. One tries the values `TE_DISABLE` counts as set and not set against a stand-in Python. One runs `te-hook` with no bootstrap beside it. Each fails on the code before its fix.

## 2026-11-30: the pane keeps a renamed step's subagents and a typed skill; diagram reports a missing PNG

- A subagent showed under the step that was in progress when it started, matched by the step's text. A `TaskUpdate` that renamed the step left the subagent under no step. A rename now moves the step's subagents with it.
- After `/reload-plugins` or in a resumed session, the pane rebuilt itself from the conversation's tool uses alone. A skill the person ran by typing its command, such as `/empstack:ketchup`, runs no tool, so the catalog left it unmarked. The replay now also reads the command name a typed skill leaves in the person's message. What only a subagent read is still left out: reading each subagent's conversation would slow the session start, which the engine waits on.
- `diagram.mjs --png` took a PNG left by an earlier run as the new one, so a browser that failed still printed the PNG's path and the old picture was checked. It now deletes the PNG before the browser runs, and says the browser wrote no PNG.
- Checks. New cases in `hooks/test/panel.test.mjs` rename a step under a running subagent and replay typed commands from empstack and another plugin; both fail on the old code. A new case in `skills/diagram/scripts/diagram.test.mjs` leaves a PNG in place and runs node as the browser, which writes nothing; it printed the old PNG's path before the change.

## 2026-11-30: a store save on Windows waits up to a second for a busy file

- On Windows, renaming a save onto its file fails with EPERM while another process renames onto it, as the hooks of parallel tool calls do. The store tried ten times, about 90 ms in all, and then threw. The language check now saves on every tool call, so parallel calls could lose a save. Windows CI failed once this way (run 46408479245) and passed on rerun. The store now tries for up to a second. In a stress run of one doc, 32 processes saving 50 times each lost 10 to 16 saves in three runs before and none after, and 64 processes lost 87 to 107 before and none after. Pauses with random jitter, tried alongside, lost as many saves as before, so they are not in the change.
- Checks. The parallel-save case in `hooks/test/store.test.mjs` now runs 32 processes saving 50 times each. It failed three times out of three on the old code and passes on the new.

## 2026-11-30: `pane: off` keeps the empstack pane closed until you open it

- The pane opened by itself on the first skill or playbook a session opened. A new switchboard setting, `pane`, turns that off: with `pane: off` in `~/.claude/empstack/switches.md`, only `/empstack-panel` opens it. `on` is the default, and a value it does not know reads as `on`. The module reads the board at session start, so a change applies to the next session or after `/reload-plugins`. `/empstack:setup` writes the line and keeps the value an existing board has.
- The switchboard parser moved from `hooks/lib/switches.mjs` to a new Node-free `hooks/lib/switchboard.mjs`, so the hooks module reads the board with the same code as the hooks. `switches.mjs` keeps the file reading and passes the parser on, so its importers are unchanged.
- The 32 MB case in `hooks/test/language.test.mjs` asserted that two tool calls took under 200 ms. In full `tools/check.mjs` runs, where test files run side by side, it measured 228 to 283 ms and failed, while the same calls alone took 21 ms. It now puts one English note too far back to read before a Korean note at the end. Read whole, the turn would add up to English and get a reminder; read from the end, it gets none. The case passes with the 1 MB read cap and fails without it, with no clock.
- Checks. `hooks/test/switches.test.mjs` reads `pane: off` and a value it does not know. `hooks/test/module.test.tsx` counts the pane's opens: a playbook read opens it by default, and with `pane: off` only the command does. That case fails on the old module.

## 2026-11-30: the empstack pane keeps the session's workflow across a reload and a resume

- The pane kept what it saw in the hooks module's own variables. `/reload-plugins` loads the module again, and a resumed session starts a new one, so the pane came back empty until the next playbook read and task-list call. Now a module that starts fresh reads the main conversation from `$.session.messages()` and puts its tool uses through the steps the live hooks take, in order: the skill and playbook reads, the task-list calls and the subagents. A subagent takes its status, model and effort from `$.agent.list()`. One the engine no longer lists shows as done, or failed when its call failed. No turn is open after the replay, since both happen between turns.
- The replay reads only the main conversation's tool uses. What only a subagent read and a skill run by slash command are not among them, so the catalog leaves them unmarked until they open again. A compaction does not start the module again, so it changes nothing here.
- Checks. `hooks/test/panel.test.mjs` replays reads, a task list, listed and unlisted subagents, and a `TaskCreate` whose id is in its stored result. `hooks/test/module.test.tsx` starts a module on a conversation, which fails on the old module.

## 2026-11-30: the reply-language check also catches English notes between tool calls

- With a language set, only the Stop check looked at the reply's language, once the turn had ended. Notes written between tool calls showed in English until then. Now each tool call also judges the notes written since the last verdict, once they hold 30 letters. A verdict of English adds a reminder to the tool result: write the rest of the turn in the language, and do not repeat what is already shown. The next reminder waits until a note comes back in the language, and a new turn starts over. Subagent notes are not judged. The Stop check is unchanged.
- A note counts as English below 10% of the language's letters, not the 25% a whole reply needs. A short note in the language that names a few tools in Latin letters can fall between the two. In a replay of 80 real session transcripts, 110 of 680 note verdicts in Korean turns were English at 10% and at 15%. At 25%, one Korean note full of tool names joined them. The replay would have sent 54 reminders over the 6,303 tool calls in those turns, at most 4 in one turn, and it does not count the model following them.
- There is no new setting. The note check runs whenever `/empstack:language` has set a language, and `/empstack:language off` turns off both checks.
- Each tool call reads only the transcript lines added since the last one, at most the last 1 MB. On a 200 MB transcript, the check took 13 ms on its first call and 7 ms on later ones. In interleaved runs, `guard.mjs` on PostToolUse had a median of 98 to 103 ms on main and 103 to 114 ms with this change.
- Checks. New cases in `hooks/test/language.test.mjs` cover the reminder and when it comes back, short notes that add up, a subagent, a failed tool call, parallel tool calls, a replaced transcript, and a 32 MB transcript. Six fail without the hook entries in `guard.mjs`. The parallel case fails without the claim that lets one hook speak. The 32 MB case takes 517 ms against its 200 ms limit when the read is not capped.

## 2026-11-30: the empstack pane shows the workflow

- The pane now shows the workflow a session is in instead of a list. On top are the stage and playbook, and the five stages with the current one lit. Then come the session's task list, each step checked, in progress or waiting, from the desktop app's `update_plan` or Claude Code's `TaskCreate`, `TaskUpdate` and `TodoWrite`. With no task list, the playbook's numbered steps show instead. A subagent shows under the step that was in progress when it started. A Flow line names the playbooks the session moved through and what the current one's **Next:** line names: a playbook, a stage or a skill. Below are what this turn opened and, folded into one line, every playbook and skill.
- Only the marks carry color, from the person's theme: green ✓ for done, yellow ● for in progress, red ✗ for a failed subagent, and dim for waiting. The current stage and this turn's line are yellow too. A done row's text reads dim beside its green mark.
- One reducer, `hooks/lib/plan.mjs`, reads the task list for the pane and for the finish check's `planState`. The two had differed on the wrap-up, on `TodoWrite` beside CLI tasks, and on a `TaskCreate` with no id; both now follow the finish check. `nextLine` moved to `hooks/lib/stages.mjs`, which `tools/playbook-graph.mjs` and the pane share. The pane reads every playbook's steps, its first numbered list, at session start.
- Checks. `hooks/test/panel.test.mjs` checks every playbook's steps and that every name on every Next line shows. `hooks/test/module.test.tsx` runs the pane in Claude Code's engine for a playbook's steps, the task list with a subagent under its step, each mark's color, and stage names in Korean. The `TaskCreate` and `TaskUpdate` inputs and results in the tests come from a headless session. In the desktop app, `update_plan` calls reached the pane and showed their steps as ✓ ● ○.

## 2026-11-30: watch-pr reads a PR's threads and checks at once

- Each poll read a PR's review threads and then its checks, one `gh` call after the other. It now starts both together. Against `cli/cli` PR 15183, the two reads took 1.7 to 2.2 seconds in turn and 1.1 to 1.6 seconds together, about half a second saved per PR per poll.
- The review-thread query asked for the first 10 comments of each thread, and watch-pr used only the first. It now asks for one.
- Checks. A new case in `watch-pr/policy.test.ts` lets neither read finish until both have started. It timed out on the old code and passes now. The one-comment query read the 4 open threads of `cli/cli` PR 14927 from GitHub.

## 2026-11-30: `watch-pr --stack` prints its status table only when it changes

- `--stack` printed the whole `STATUS` table on every poll, every check of every PR, even when nothing had moved. The review measured 51 KB a poll for five PRs with 30 checks, about 3 MB an hour, all of it in the agent's context. The table now prints on the first poll and then only when a row changes. `WAITING` still prints every poll.
- Checks. A new case in `watch-pr/policy.test.ts` watches a two-PR stack through three pending polls and one passing poll. The old code printed four tables, and the new code prints two.

## 2026-11-30: `watch-pr --stack` finds the stack in a repository with more than 300 open PRs

- `--stack` and `--queued-stack` read at most 300 open PRs, the newest first. In a busier repository, an older PR in the stack was not among them, and the watch went on with the PRs it found, often one, without a word. watch-pr now reads every open PR. `gh` stops at the last page, so a small repository costs the same call as before. That one call may now run for up to 180 seconds.
- Checks. A new case in `watch-pr/github.test.ts` puts a two-PR stack under 299 newer PRs, behind a fake `gh` that stops at `--limit`. The old code found one PR, and the new code finds both. With `gh` against GitHub, `kubernetes/kubernetes` returned 300 PRs in 4.4 seconds at the old limit and all 1,383 in 9.7 seconds now. `cli/cli` returned its 58 in about one second either way.

## 2026-11-30: watch-pr watches PRs on GitHub Enterprise

- watch-pr took only `github.com` PR links. On a GitHub Enterprise host it exited 7 with "could not infer owner/repo from PR URL", and it sent every `gh` call to `github.com`. It now keeps the host from the PR link `gh pr view` gives, passes `--repo HOST/OWNER/REPO` and `gh api graphql --hostname HOST`, and links the status table to that host. Calls for a `github.com` PR are the same as before.
- With `--owner`, `--repo` and `--pr` all given, watch-pr asks `gh` nothing about the repository, so `gh` uses its own default host. On GitHub Enterprise, set `GH_HOST` or leave out `--owner` and `--repo`.
- Checks. A new case in `watch-pr/cli.test.ts` runs `--status-only` against a fake `gh` that answers only for `ghe.example.com`. The old code exited 7, and the new code prints the row with its `ghe.example.com` link. `gh 2.103.3` lists `--repo [HOST/]OWNER/REPO` for `pr view`, `pr checks` and `pr list`, and `--hostname` for `api`.

## 2026-11-30: watch-pr finds the right repository in a fork clone

- Given `--pr` or `--stack-prs` without `--owner` and `--repo`, watch-pr took the repository from the `origin` remote. In a clone of your fork, `origin` is the fork, so watch-pr read the fork's PR of that number, or none. It now asks `gh pr view`, which takes the `upstream` remote or the repository `gh repo set-default` names, as other `gh` commands do. With one remote, the answer is the same as before.
- Checks. A new case in `watch-pr/github.test.ts` gives a fork as `origin` and the upstream PR from `gh`. The old code returned the fork, and the new code returns the upstream repository. In a scratch clone with `origin` at `octocat/Hello-World` and `upstream` at `cli/cli`, `gh pr view 1 --json number,url` answered `https://github.com/cli/cli/pull/1`.

## 2026-11-30: watch-pr runs from PowerShell and cmd.exe

- The playbooks run `scripts/watch-pr/watch-pr`, a file with no extension that only a POSIX shell runs, through its `#!/usr/bin/env node` line. In PowerShell the path named the file itself, which Windows does not know how to run. `watch-pr.cmd` now sits beside it and runs `node` on the launcher. Given the same path, PowerShell and cmd.exe pick `watch-pr.cmd`, so the playbooks' command works there unchanged. Git Bash, macOS and Linux still run the launcher itself.
- Checks. A new Windows-only case in `watch-pr/cli.test.ts` runs `watch-pr.cmd --help` through cmd.exe. It fails without the file and passes with it. By hand, `& './watch-pr' --stack-prs '1,2' --pretty` in PowerShell and the same command in cmd.exe reached the option check and exited 64, so the arguments and the exit code pass through.

## 2026-11-30: watch-pr waits out a GitHub rate limit

- A GitHub rate limit counted as a failed read. After five in a row, about 12 minutes, watch-pr exited 7 and said to rearm, which hit the same limit. A `gh` answer that names a rate limit is now a `rate-limited` failure. watch-pr retries it every 300 seconds, the longest backoff, and does not count it toward `--max-query-errors`. `--timeout` still ends the watch.
- `--interval` still takes any value above zero.
- Checks. A new case in `watch-pr/policy.test.ts` has `gh` report a rate limit six times and then answer. The old code exited 7, and the new code reports `READY` after six `RETRY` lines of 300 seconds.

## 2026-11-30: watch-pr reports READY for a PR with no checks

- A PR in a repository with no CI never reached READY. watch-pr took "no checks" for a failed read, retried for about 12 minutes, and then exited 7 with advice to check the PR context and GitHub login. `--status-only` did the same before printing anything.
- watch-pr now waits with `WAITING` reason `no-checks` while a PR's head commit shows no checks. A push can show none for a few seconds before GitHub attaches its checks. Once 60 seconds pass with none, the PR counts as clean and the watch goes on as usual. `--status-only` shows `no checks` in the CI column and exits 0. The `checks-unavailable` query failure is gone, since nothing raises it now.
- Checks. New cases in `watch-pr/policy.test.ts` cover single mode, `--queued-stack` and `--status-only`. On the old code they got `RETRY` and exit 7. Now single mode reports `READY` after 60 seconds, and the queued frontier moves from `no-checks` to the merge-queue wait.

## 2026-11-30: `watch-pr --stack` ends on two PRs that name each other as base

- When one open PR merged `a` into `b` and another merged `b` into `a`, `watch-pr --stack` and `--queued-stack` walked down the stack forever and never printed a verdict. The walk now stops at a PR it already took, and the stack holds both PRs once.
- Checks. A new case in `watch-pr/github.test.ts` runs the stack order in a child process with a 2-second limit. The old code ran out the limit, and the new code returns both PRs.

## 2026-11-30: watch-pr names a timed-out or cancelled check as such

- When `gh pr checks` could not answer and watch-pr read checks through GraphQL, a check run that ended `TIMED_OUT` or `CANCELLED` showed as `FAILURE` in the `failing-checks` blocker. That reads as a test to fix when the run wants a rerun. It now shows the conclusion GitHub gave, as the `gh pr checks` path already did. The check still counts as failed.
- Checks. The rollup mapping test in `watch-pr/github.test.ts` now expects `TIMED_OUT` and `CANCELLED`. It fails on the old code and passes now.

## 2026-11-30: the READMEs say where empstack's files go under `CLAUDE_CONFIG_DIR`

- Both READMEs named only `~/.claude/empstack/` for the switchboard, the language setting and the diagram renderer, though empstack has used `$CLAUDE_CONFIG_DIR/empstack/` when that is set. They now say so below the setup step.
- Checks. `hooks/lib/switches.mjs`, `hooks/lib/language.mjs` and `skills/diagram/scripts/diagram.mjs` build the folder with `claudeDir()`, and `skills/setup/SKILL.md` names the same folder.

## 2026-11-30: CI runs on macOS and checks the shell scripts

- `.github/workflows/check.yml` runs `tools/check.mjs` on macOS as well as Ubuntu and Windows, so the BSD `stat` and `date` branch of `worktree-audit.sh` runs under its new test. One OS failing no longer cancels the others.
- A `shellcheck` job checks every tracked `sh` and `bash` script outside `te/`. It skips SC2016, which flags the JavaScript the scripts pass to `node -e` in single quotes.
- A pull request runs once instead of twice: pushes run CI only on `main`, and the Actions tab can start a run on any branch. The workflow's token can only read the repository.
- Both READMEs say where CI runs.
- Checks. The workflow parses as YAML. ShellCheck 0.11.0 passes the three scripts with SC2016 skipped and still flags an unquoted variable. Not run: the workflow on GitHub, so the macOS job and the runner's ShellCheck version are unproven.

## 2026-11-30: `tools/vendor-tokeneconomizer.mjs` patches a CRLF bundle

- A bundle built from a checkout with CRLF line endings, as `core.autocrlf=true` gives on Windows, failed every `UPSTREAM.json` patch with "the patch's from text must appear once; update UPSTREAM.json", though the patch was right. A patched file is now read with LF endings, as git stores `te/`, and written that way.
- Checks. A new `tools/vendor-tokeneconomizer.test.mjs` vendors a CRLF bundle into a copy of the script's folder. It fails on the old script with that message and passes now. Not run: a real upstream bundle.

## 2026-11-30: `tools/port.mjs` refuses an output folder inside the checkout

- The port writes upstream text over the files in its output folder. Given the checkout, or a folder in it, it overwrote committed skills. It now stops with a message before it writes anything.
- Checks. A new `tools/port.test.mjs` ports a small upstream pair into a folder inside the checkout. The old script wrote it and exited 0. The new one exits 1, writes nothing, and still ports into a folder outside.

## 2026-11-30: the routing benchmarks run with an npm-installed claude on Windows

- `tools/routing/` started `claude` with Node's `spawn`, which on Windows finds only `claude.exe`, never the `claude.cmd` an npm install leaves. Every session failed with ENOENT. On Windows, `claude` now goes through `cmd.exe` with each argument quoted, and the judge's system prompt, which holds line breaks that `cmd.exe` cannot pass, goes in a file through `--system-prompt-file`. `tools/check.mjs` and `tools/tool-cost.mjs` call `claude` the same way.
- A session still running after 10 minutes is killed with its child processes. Before, one hung session stopped the run.
- `invoke.mjs` counted a session that never finished as one that started no skill, so a signed-out `claude` passed the `none` case. It is now a failed run, and the script exits 1 when any run fails or misses.
- Each session runs with `TE_DISABLE=1`. TokenEconomizer, which runs in a session with this checkout as its plugin, no longer records every throwaway folder as a project.
- `items(ref)` reads the descriptions at a ref with one `git cat-file --batch` instead of one `git show` per file: 0.3 to 0.6 s instead of 5.3 to 8.4 s for 72 files on Windows, with the same result. It reads frontmatter with `tools/frontmatter.mjs`, the reader `tools/check.mjs` uses, so a block-scalar description no longer reads as `>`.
- Checks. A new `tools/routing/lib.test.mjs` puts a fake `claude` on PATH, a `.cmd` file on Windows, with no real `claude` reachable. It checks that arguments with spaces, Korean letters, an empty string and a trailing backslash arrive whole, that the system prompt arrives with its line breaks, that a hung session ends at its timeout, and that `invoke.mjs` fails on a signed-out `claude`. All four fail on the old code and pass now. `tools/frontmatter.test.mjs` covers the shared reader. Not run: the paid benchmarks themselves.

## 2026-11-30: Worktree cleanup shows PR states without jq

- `worktree-audit.sh` read the PR list with `jq`, which Git for Windows does not ship, so on Windows the PR column was always `-`. A worktree whose branch had an open PR then went to `review` instead of `hold-open-pr`, and one with a merged PR could not reach `safe`. The script now reads the list with node, which it already needs.
- Checks. A new `skills/empstack/scripts/worktree-audit.test.mjs` runs the script on a scratch repo whose paths hold a space and Korean letters, with a fake `gh` and a `jq` that fails. It fails on the old script, where every PR cell is `-`, and passes now. The same test shows that untracked files go to `review` and that the last chat is read from `CLAUDE_CONFIG_DIR`, two earlier fixes that had no test.

## 2026-11-30: `tools/check.mjs` reports a broken tree instead of crashing

- A file in `agents/` that is not `.md`, such as the `.DS_Store` macOS writes, and a renamed file that `SWITCHES` names stopped the check with an ENOENT stack trace. The first is now skipped, and the second is reported as a problem with the file's name.
- The check runs every `*.test.mjs` and `*.test.ts` in the tree, found with `git ls-files`, a new untracked one too. Before, it ran four folders, so a test put anywhere else never ran. `te/` and `skills/statechart/` stay out, since their tests are upstream's.
- `--lint-only` skips the tests.
- Checks. A new `tools/check.test.mjs` runs the check on a copy of the tree with a renamed switch file, a skill without a description and `agents/.DS_Store`. It fails on the old check, which crashed on the last, and passes now. The old check already reported a skill without a description. `node tools/check.mjs` runs 264 tests, the 263 it ran before and the new one.

## 2026-11-30: each tool call waits less on the repeat-failure guard

- Before each tool call, the repeat-failure guard hashed the call and loaded `node:crypto` to do it, even in a session with no failure on record. It now checks for a recorded failure first, and `hooks/lib/identity.mjs` loads `node:crypto` only when it hashes.
- Checks. Importing `hooks/handlers/repeat.mjs` and running its PreToolUse in 30 fresh processes took a median 26.8 ms before and 14.8 ms after. The repeat, identity, reread and finish tests pass as before.

## 2026-11-30: restoring a pruned tool opens no window on Windows

- When a ToolSearch misses a tool that tool pruning left out, empstack runs `te toolprune restore` through `sh`. That `sh` now starts with `windowsHide`, as the finish check's `git` calls do, so Windows opens no console window for it.
- A missing `sh` still gets no note. Without `sh`, te-hook never runs, so TokenEconomizer wrote no deny rule to restore, and a note would misreport the person's own rule.
- Checks. The te tests pass as before. No test covers `windowsHide`, and nobody watched for the window by eye.

## 2026-11-30: old session state is removed

- empstack's hooks keep each session's state in a folder under `sessions/` in the plugin's data folder, and nothing ever removed one. Here it reached 18 folders and 680 KB in two days. At session start, a session folder that no hook has written to for 30 days is now removed, the age at which Claude Code deletes a transcript by default. The starting session's own folder stays, and so do the compaction digests that the recall skill reads.
- Checks. A new test in `hooks/test/store.test.mjs` backdates three session folders and runs SessionStart. It fails on the old `hooks/handlers/entry.mjs`, which leaves the 31-day-old folder, and passes now. A save onto an existing file moves the folder's mtime on Windows, checked by hand.

## 2026-11-30: parallel tool calls on Windows no longer drop hook state

- The hooks of parallel tool calls save the same state file at once. On Windows, a rename onto a file that another process is renaming onto fails with `EPERM`, so a save was lost and its `.<name>.json.<pid>.tmp` file stayed in the session folder. A real session folder here held four of them. A save now tries the rename up to 10 times, about 90 ms at most, and removes its temp file when the write fails anyway.
- Checks. A new test in `hooks/test/store.test.mjs` runs 16 processes that save one file 25 times each. It failed 3 of 3 runs on the old `hooks/lib/store.mjs` with `EPERM` and passed 5 of 5 now.

## 2026-11-30: a session brief may quote the worker.md path

- In an empstack session, `start_session` was refused when the brief's first line quoted the worker.md path, as in `Read "C:/My Docs/.../worker.md" before anything else.`. A path with spaces is often quoted, and the refusal asked for the line the brief already had. A path in double quotes, single quotes or backticks now passes.
- Checks. Three quoted forms in `hooks/test/delegate.test.mjs` fail on the old `hooks/handlers/delegate.mjs` and pass now.

## 2026-11-30: the finish check fits its timeout on long transcripts

- To learn whether a turn named a file that uses a renamed name, the finish check scanned the turn's whole text at least once per file, and up to seven times when a longer path held the file's path. On a 5.7 MB transcript with 2,000 such files the Stop hook took 19 to 26 s. Its timeout is 5 s, and past it the check did nothing. It now scans the text once per distinct last three characters of those paths, such as `mjs`, and looks up the paths that end at each place they occur. The Stop hook on that input now takes 0.9 to 1.6 s, of which `git grep` takes 0.3 to 0.4 s.
- What counts as seen stays the same: a path named whole, by its relative, absolute or Git Bash form, with letter case ignored on Windows.
- `tools/bench-reach.mjs` builds that input in a folder whose path has spaces and Korean letters. It times the hooks in the tree and the hooks at a git revision (`--base`, default `main`) on it, and exits 1 when their answers differ.
- Checks. `hooks/test/reach.test.mjs` compares the new lookup with the per-path check on 5,000 random texts made of paths with spaces, Korean letters, `./`, longer paths and suffixes. Each of six broken copies of the lookup fails it. A new case reads a caller at `화면 모음/my app.mjs` by each path form, and lists it when only a longer path or a suffix names it. On an 18 MB transcript, past the 16 MB the hooks read, the Stop hook took 80 s before and 1.8 s now, with the same answer.

## 2026-11-30: an empstack pane in the app

- The first skill or playbook a session opens puts an empstack pane beside the chat, as a widget where the desktop app has them. It shows the stage and playbook the task is at (the last playbook the main session read), what this turn opened, what the session opened, the subagents it started, and all 24 playbooks and 70 skills in groups that fold. A subagent is listed by the switch its brief names (else its description), with its type, model and effort, running ones first, up to 20. A subagent's reads count as opened but leave the stage alone. `/empstack-panel` opens it again. Its words follow `~/.claude/empstack/language.json`: Korean, else English.
- The plugin's hooks module is now `hooks/module.tsx`. It registers `hooks/tools.ts` as before, and the pane's logic is in `hooks/panel.ts`. The entry skill's stage catalog is parsed in `hooks/lib/stages.mjs`, which `tools/playbook-graph.mjs` uses too. A brief's `Switch:` line is read by `hooks/lib/switch-line.mjs` and a language name by `hooks/lib/language-names.mjs`, the code the switch and language hooks use, moved out of `switches.mjs` and `language.mjs` because the hooks module has no Node. So the pane reads `한국어` in `language.json` as Korean, as the reply-language check does.
- Not in it: what a resumed session opened before it resumed.
- Checks. `hooks/test/panel.test.mjs` covers the catalog, the path forms a Read can name (backslashes, Git Bash's `/c/`, `..`), the stage, the turn and the subagent list. `hooks/test/module.test.tsx` runs the module in Claude Code's engine on the terminal and desktop surfaces, and `tools/check.mjs` runs it through `claude plugin test` when `claude` is on PATH. Timed in node, the catalog takes about 25 µs per session start, a Read's path check about 2 µs and a drawing about 10 µs, before the engine's own cost per hook. A command a hooks module registers, as `/empstack-panel` is, did not appear in the model's skill listing in a session that had one.

## 2026-11-30: empstack's version moves only with pstack's

- The version stays the pstack version empstack is ported from, and no longer takes a `+N` for empstack's own releases. A fix that lands between pstack versions goes to new installs at once and to existing installs with the next pstack version.
- `tools/check.mjs` now fails on any version but pstack's from `UPSTREAM.json`. Both READMEs and `skills/update-empstack/SKILL.md` say so, and the READMEs show how to get a fix sooner: `claude plugin uninstall empstack@empstack --keep-data`, then `claude plugin install empstack@empstack`.
- Checks. In a separate `CLAUDE_CONFIG_DIR`, `claude plugin update` left a plugin on its old commit when the version stayed. An uninstall and install moved it to the new commit at the same version. A plain uninstall deleted the plugin's data folder, and `--keep-data` kept it.

## 2026-11-30: the finish check knows Git Bash paths

- The finish check listed a caller as unopened when the turn had read it through a Git Bash path, such as `cat "/c/Users/.../src/app.mjs"`. Git Bash writes `C:/x` as `/c/x`, and the Bash tool in Claude Code on Windows runs Git Bash. That form now counts as seen.
- Checks. A Git Bash case in `hooks/test/reach.test.mjs` fails on 0.15.49 and passes now.

## 2026-11-30: empstack has a version, 0.15.49

- `.claude-plugin/plugin.json` gains `version`, as pstack's does. The version is the pstack version empstack is ported from, now `0.15.49`. A later empstack release on the same port adds `+1`, `+2` and so on. A port of a new pstack version starts again at that version.
- Claude Code updates a plugin only when its version changes, so a push without a new version reaches nobody. Before, the plugin had no version and each commit was a release. Both READMEs and `skills/update-empstack/SKILL.md` now say so.
- `tools/check.mjs` fails when the version is not pstack's version from `UPSTREAM.json`, with or without a `+N`.
- Checks. In a separate `CLAUDE_CONFIG_DIR`, a plugin with a version stayed on its first commit after a second commit with the same version ("already at the latest version"). It updated after the version changed, to a higher, lower or four-part version alike. The check fails on `1.0.0` and `0.15.490` and passes `0.15.49` and `0.15.49+2`.

## 2026-11-30: a broken TokenEconomizer config stays, and the finish check reads paths whole

- At session start, a TokenEconomizer `config.json` that did not parse was replaced by empstack's defaults, and the person's settings in it were lost. It now stays as it is, and the defaults wait for a session that finds it parsing.
- The finish check's list of unopened callers dropped a file whose path was the tail of one the turn had read: reading `other/src/app.mjs` hid `src/app.mjs`. A path now counts as seen only when the transcript names it whole, absolute or after a character no path holds or `./`. On Windows, letter case no longer matters, so a file read as `SRC/App.mjs` counts as seen.
- `tools/check.mjs` read a block-scalar `description: >` as empty and passed it under the budget. Its frontmatter reader now takes a block scalar's indented lines, strips quotes for skills and agents alike, and fails on any line it cannot read. All 72 frontmatter blocks in the tree read as before.
- Checks. New tests in `hooks/test/te.test.mjs` and `hooks/test/reach.test.mjs` fail on the old code and pass now. The Windows case test runs only on Windows. A listed skill with a 207-character block-scalar description passed the old check and fails the new one, and a stray indented line now fails too. Checking a file the transcript never names still costs one text scan, as before.

## 2026-11-30: the SendUserFile note reaches the model

- `hooks/tools.ts` added its `.mmd` note only when SendUserFile's description named Mermaid. Claude Code 2.1.330 and 2.1.332 name Mermaid only in the `display` parameter, which `tool.describe` does not pass to a hook, so the note never showed. The note is about the file pane, not the wording, so it now always goes on.
- Checks. The test now starts from the description's real first sentence. It fails on the old module and passes now. Both binaries hold "Mermaid" once, in the parameter. A `.mmd` file sent with the render display still showed as plain text in the desktop app. The note shows from the next session, when Claude Code loads the module again.

## 2026-11-30: hook input keeps its Korean, and `EMPSTACK_DEBUG=1` logs hook failures

- `hooks/guard.mjs` decoded each 64 KB stdin chunk on its own, so a Korean character split across two chunks became U+FFFD. An Agent brief past 64 KB came back from model routing with those characters broken. guard.mjs now reads stdin with `json()` from `node:stream/consumers`.
- With `EMPSTACK_DEBUG=1`, guard.mjs appends each failure it swallows to `hook-errors.log` in the state folder, with the event, the handler and the stack. A failure still prints nothing, so a broken handler never blocks a tool call.
- Checks. A new test in `hooks/test/route.test.mjs` sends a 240 KB Korean brief through routing. It fails on the old guard.mjs and passes now. With the old guard.mjs, the new debug test in `hooks/test/guard.test.mjs` fails too. On PreToolUse, 40 interleaved runs gave a median of 59.9 ms before and 57.0 ms after. `node tools/check.mjs` passes 253 of 254, with the perf test skipped.

## 2026-11-30: the READMEs open with what empstack changes

- `README.md` and `README.ko.md` gain a "What you get" section above Install: the playbooks, the prompt size, what each repository learns, the loop guard, the finish checks, model routing, compaction and the CI checks, each with its number. The numbers match the tree: 24 playbooks, 5 of 70 skills listed, about 39,800 to 18,000 prompt tokens per CLI request, and `gate_min_turns` 18. The GitHub description no longer calls the project mpstack.

## 2026-11-30: `te doctor` finds rtk's hook under `CLAUDE_CONFIG_DIR`

- `te doctor` looked for rtk's PreToolUse hook only in `~/.claude/settings.json`. With `CLAUDE_CONFIG_DIR` set, it missed the hook in the settings Claude Code reads, and could name a stale file instead. A new `UPSTREAM.json` patch has it read the `settings.json` beside `trace.claude_projects_dir()`.
- `tools/check.mjs` runs its hand-built `~/.claude` lint over `te/` too, so an upstream release that brings the pattern back fails the check until it is patched.
- Checks. With `CLAUDE_CONFIG_DIR` pointing at a settings file that registers rtk, `te doctor` printed no rtk line before and names that file now. Without the variable it still finds `~/.claude/settings.json`. A new test in `hooks/test/te.test.mjs` fails on the old `cli.py`, which names a stale `~/.claude/settings.json`, and passes now. With the old `cli.py` put back, the lint flags its line 606 and nothing else in `te/`. The 9 patches rebuild `te/` from the upstream bundle byte for byte, and `node tools/check.mjs` passes 250 of 251. Left as it is: `te_bootstrap.py` reads `~/.claude/plugins` in a fallback empstack never reaches, since `te/lib` always ships beside it.

## 2026-11-30: TokenEconomizer moves from `vendor/tokeneconomizer/` to `te/`

- The folder is renamed with its layout kept: `te/scripts/` and `te/lib/tokeneconomizer/`. `hooks/hooks.json`, `hooks/handlers/te.mjs`, the `te-*` skills, `skills/setup/SKILL.md`, `UPSTREAM.json`, `tools/vendor-tokeneconomizer.mjs`, `tools/check.mjs` and both READMEs name the new path. The tool name and the `vendor` key in `UPSTREAM.json` stay, since "vendor" there means copying upstream code in.
- TokenEconomizer rewrites `bin/te` and `bin/te.json` in its state folder at session start, so the launcher the slash commands fall back to follows the move. A session that was open during the move still runs the old te-hook path until it restarts.
- Checks. te-hook gave byte-identical output on SessionStart, UserPromptSubmit, PreToolUse and PostToolUse events before and after the move, `te doctor` still reports `python 3.14.7 ok`, and git keeps `te/scripts/te` and `te/scripts/te-hook` executable.

## 2026-11-30: checks for code that leans on the default environment

- A whole-repository review found bugs that every diff review had missed: code that built `~/.claude` by hand and ignored `CLAUDE_CONFIG_DIR`, a `git grep` parser that broke under the user's `grep.lineNumber`, and Windows rename and drive-root cases. Reviews read only the change, and the review rules treated an unusual setting as an input nobody sends.
- `hooks/lib/home.mjs` exports `claudeDir()`: `CLAUDE_CONFIG_DIR` when set, else `~/.claude`. The switchboard, the language setting and the diagram renderer use it, so with `CLAUDE_CONFIG_DIR` set they live under `<that folder>/empstack/`. `tools/check.mjs` fails on code that builds the folder any other way: Node `homedir(), ".claude"`, shell `$HOME/.claude` outside `${CLAUDE_CONFIG_DIR:-$HOME/.claude}`, and Python `expanduser("~/.claude`.
- `tools/check.mjs` runs the tests in a hostile environment: home and Claude config folders whose paths hold a space and Korean letters, and git with `color.ui=always`, `grep.lineNumber`, `grep.column`, `diff.noprefix` and `log.decorate=full`. CI runs the same check on Ubuntu and Windows.
- `skills/empstack/references/worker-contract.md` tells a reviewer that a setting or platform real users have counts as ordinary use, with the Windows rename case as the example.
- Checks. The lint flags the four places the review found in `cf1c23b`, before these fixes, and none now. With the old `hooks/lib/reach.mjs` put back, the hostile run fails 10 tests. The current tree passes 249 of 250, with the perf test skipped.

## 2026-11-30: fixes from a whole-repository review

- Language check: a path regex was quadratic on a long run of letters with no slash, so 25 KB of pasted hex took 10.9 s against the 5 s hook timeout. It now takes 40 ms and treats backslash paths as paths. A Stop after a message from another session judged every reply since the last typed prompt and asked a Korean reply to be rewritten. It now judges only the turn that just ended.
- `hooks/lib/reach.mjs` passes `--no-line-number --no-column --no-color` to `git grep`.
- watch-pr waits while GitHub reports `mergeable: UNKNOWN` instead of calling the PR ready. A hung `gh` call ends at `--timeout`, and each call ends after 30 s. A missing `gh` or `git` gives the exit-7 JSON verdict instead of a stack trace. `gh` exit 4 and "Could not resolve to a" end the run at once instead of retrying for 12 minutes.
- `worktree-audit.sh` calls a worktree `safe` only when it is clean, so untracked scratch and `.empstack/` files go to `review`. It reads transcripts from `CLAUDE_CONFIG_DIR` when set.
- `tools/upstream.mjs` diffs the two trees when GitHub's compare API hits its 300-file cap, and takes the head commit from `commits/HEAD`.
- statechart writes into an existing empty `--out` folder on Windows, and fails with a message on a missing drive instead of looping.
- TokenEconomizer, through new `UPSTREAM.json` patches: a Windows spawn file no longer holds credentials, and a later spawn removes stale ones, at most once every 10 minutes. Bytecode is cached under the state folder, a subagent's PostToolUse returns before any import, and the hooks pass `--host claude`. A repository's `toolprune_protect` adds to the global list instead of replacing it.
- Checks. Each fix has a repro that failed before and passes after. `node tools/check.mjs` passes, and watch-pr passes 65 of 65. Not checked: the watch-pr type check (no TypeScript installed), and macOS.

## 2026-11-30: `auto` leaves the model to the agent that spawns

- At `auto`, the agent that starts a subagent picks its model and effort. The ladder in `skills/empstack/references/subagents.md` is a starting point, not a rule. The fixed panel row, the cross-judge's fixed model, the trail reviewer's must-differ rule, "fable or haiku only when named" and setup's advice to mix models in a panel pin are gone. `eval.md` keeps different models, since comparing them is that experiment's point.

## 2026-11-30: workers leave git alone in a shared checkout

- In `balanced` mode the lead hands each unit of implementation to a worker, and a worker without a worktree of its own edits the lead's checkout. Nothing told it to leave git alone there, so a `git add -A`, a commit or a stash could take the lead's uncommitted work, or another worker's, with it. `skills/empstack/worker.md` now says: outside a worktree of your own, never stage, commit, stash, reset or switch branches unless the kickoff says so, and name the changed files in the report.
- `skills/empstack/references/subagents.md` adds that workers editing at the same time never touch the same file. Each file gets one owner, or each worker gets its own checkout.
- Checks. `node tools/check.mjs` passes. Text only: no hook enforces either rule yet.

## 2026-11-30: a session the lead starts no longer stops on a question

- A linked session the lead started finished its work, then ended its turn with a question in the app's closing box ("Fix Decomposition's Next line and delete the waiver?") and waited. The lead saw only the first 400 characters of its turn-end note, which leave the box out, so nobody answered. Its brief had no `Read .../worker.md` first line, because the rules for briefs covered only subagents, and it asked the session to report a broken rule rather than fix it. So the session followed the app's own rule, which asks the person for a go-ahead to fix.
- `skills/empstack/references/subagents.md` gains **Sessions you start**. A session the lead starts runs under `worker.md`, which says to make any choice that can be undone and never to call a tool that shows a person a question. Its brief holds back no reversible change and asks for any call the lead keeps under Open. When its note arrives, the lead reads the session's last message whole and answers what it left open before reporting.
- `hooks/handlers/delegate.mjs` refuses `start_session` in an empstack session when the brief's first line is not the worker kickoff. A call with no brief, such as an offer or a card the person approved, passes.
- Checks. `node tools/check.mjs` passes with 222 tests, 221 passing and one skipped. In this repository's own session, a real `start_session` call with a bare brief was refused with the new message. Not checked live: how a session briefed this way ends its turn.

## 2026-11-30: the finish check names callers a turn never opened

- An agent that changes a definition often stops without looking at the files that use it, and **blast-radius** runs only when it distrusts its own diff. The finish check now catches the plain case. An edit can change a definition line: a signature, a rename, a removal, or the value of a top-level constant. If files that use that name went unopened that turn, the agent is sent back once with the list. It checks each file or says why it is unaffected.
- `hooks/lib/reach.mjs` reads the turn's successful Edit, MultiEdit and Write calls. A Write is compared with the text it replaced, which Claude Code records beside the result, and a Write that creates a file is skipped. One table holds the definition forms for JavaScript and TypeScript, Python, Go and Rust, and the file's extension picks the language. A JavaScript name defined without `export` counts only when the file exports it another way (`export { }`, `module.exports`), since no other file can use it, and a same-named function elsewhere is unrelated. One `git grep` per repository and language finds the users, in files of that language only, so a JavaScript `ENTRY` never matches a Python `ENTRY`. A file counts as opened when its path appears in any tool input or result of the turn, so a Read, a Grep hit or a grep in Bash all count. A name used by more than 15 unopened files is reported as a count. The repository is the nearest folder holding `.git`, so finding it starts no git process. All git calls share a 3 s budget inside the hook's 5 s timeout, and a git failure reports nothing.
- It runs at the main session's Stop on the lines since the prompt that opened the finish check's cycle, and at a subagent's stop on its whole transcript. It goes once per turn per agent, inside the finish check's existing limit of 8 continuations.
- Checks. `node tools/check.mjs` passes. A headless Claude Code session in a scratch repository renamed `foo` in `a.mjs` and tried to stop. The hook sent it back with `b.mjs`, and it found both broken lines. On a 7.1 MB transcript the Stop hook took 102 ms median, against 99 ms before. A turn that renames a name and writes a tracked file took 261 ms. Run on this change's own session, an earlier draft listed four unrelated `textOf` functions after a private `textOf` moved between files, which led to the `export` rule. In a linked session, a message from another session opened a new cycle while the check still read every edit since the first typed prompt, and it listed a Python file for a JavaScript name. Replayed through the fixed hook, that Stop sends nothing.
- Not covered: edits made through Bash, and breakage grep cannot see, such as wire formats, database columns or timing. That remains **blast-radius**'s job.

## 2026-11-30: a repeat Read of unchanged text costs one line

- A new PostToolUse handler, `hooks/handlers/reread.mjs`, answers some Reads with a one-line note. It does so when a Read returns the same text as an earlier Read of the same file with the same offset and limit. The note points the model to the earlier result, and the text is not sent again. Before, Claude Code sent the whole text every time.
- The note goes out only when the earlier result is still in that agent's context. The handler walks the agent's transcript up from the current call and needs the earlier result above it, at full length, with no compaction boundary in between. The lead and each subagent count apart, and a compaction or a rewind starts the count over. The handler never points to a Read that stopped short of its range, such as one cut at the default line limit. It also leaves files under 2,000 characters alone.
- Parallel Reads of one file in one reply both get the text. Each Read is its own fact in the store, and a sibling's result is never above another call in the transcript, so neither can point to the other.
- If the earlier result is gone, the note tells the model to Read with a different offset or limit. In the lab runs no model needed to.
- `hooks/lib/result.mjs` gains a `toolOutput` field, which PostToolUse prints as `updatedToolOutput`. Claude Code keeps the original output when a rewrite does not match the tool's output shape. So the note keeps the shape of the Read result and replaces only `content`. TokenEconomizer's PostToolUse hook does not rewrite output, so the two do not clash. `hooks/lib/transcript.mjs` gains `linesAbove`, the walk up the transcript, and `agentFile`, the path of a subagent's own transcript.
- Measured on Claude Code 2.1.332. The task asked four questions about a 42 KB log and read the whole file before each one. With the plugin at `07056fe`, two runs took 320,399 and 320,360 input tokens and cost $0.913 and $0.914. With this change they took 196,848 and 196,195 input tokens and cost $0.416 and $0.405. That is 39% fewer input tokens and 55% lower cost. Each skipped reread saves about 20,600 cache-write tokens, and about as many cache-read tokens over the turns after it. Every run answered all four questions correctly, and no run went around the note with Bash or Grep. After a `/compact`, the next Read got the whole file.
- A first Read adds about 60 ms to the hook run. On a repeat, the handler also reads the transcript tail, which took 119 to 274 ms on a 763 MB transcript.
- Checks. `node tools/check.mjs` passes, with 207 tests passing and one skipped.

## 2026-11-30: tools/check.mjs checks every path through the playbooks

- `tools/check.mjs` used to check one fact about the **Next:** lines: following them from Wayfinder reaches Shipping. `tools/playbook-graph.mjs` now builds the whole graph, from the stage step in the entry skill through the 24 playbooks and **figure-it-out**, and checks every path. A step waits on the person when the words after its name bring in the person, the user or the operator, as in "when the user asks for the fix" or "on the operator's go".
- Each rule reports one kind of problem:
  - `reach`. A playbook or **figure-it-out** that neither the stage step nor any Next line leads to.
  - `stop`. A Next line with no way on. It names nothing, does not say `none`, and does not hand back to the playbook that sent the run, as Prototype and Session pickup do.
  - `loop`. Next lines that lead only to each other, so a run that takes every step without waiting never ends, hands back or waits on the person.
  - `land`. A playbook outside Any stage from which no chain of Next lines reaches Shipping or Autopilot-full, even when the person says yes at every wait.
  - `ask`. A step that starts work nobody asked for and does not wait. The gated steps go into Babysit or Shipping, or out of Investigation, Runtime forensics, Trace forensics or Decomposition. Each gate cites the playbook sentence that sets it, such as "Opening a PR does not start a babysit."
  - `cite`. A gate whose sentence is no longer in its file.
  - `catalog` and `next` keep the old checks on the stage list and on the names in a Next line. A Next line may now name a skill only when that skill ends with a Next line of its own.
- It found one problem, now fixed. Decomposition's step 9 says "Building starts on the operator's go.", but its Next line went on to a Build playbook or Autopilot-stack without waiting. The Next line now ends "on the operator's go".
- Prototype started from the entry skill went on to Feature without asking, though it only set out to settle a choice. Its step 6 and its Next line now go to Feature only when the person asks to build it, as Investigation's do, and a gate checks it.
- Checks. `node tools/check.mjs` passes with 209 tests, 208 passing and one skipped. Each of the 11 tests in `tools/playbook-graph.test.mjs` changes the real tree's text in one place and checks that the rule reports a node where the real tree passes. With each rule's report turned off in turn, only that rule's tests failed.

## 2026-11-30: the Laziness Protocol says how to find the smallest change

- The **principle-laziness-protocol** leaf had two rules. It now starts with an order to check before writing new code. First, skip what nobody asked for. Then reuse what the codebase has, then the standard library or platform, then an installed dependency, then one plain line. Only after that comes new code.
- It also adds four rules. A small diff still updates every caller, test, fixture, and config it breaks. The codebase keeps its layers. A tie between two changes of the same size goes to the one that handles the edge cases. Some things are never cut to save lines: validation at untrusted input, error handling that prevents data loss, security, accessibility, and what the user asked for.
- A last line says the leaf only sizes the option you build. **exhaust-the-design-space** still decides how many options to try while a design is open.
- The leaf loads only when a task applies it, so no session pays for it up front. The entry skill and the leaf's description are unchanged.
- Checks. `node tools/check.mjs` passes, with 197 tests passing and one skipped.

## 2026-11-30: balanced by default, setup written for a first install

- The delegation mode now defaults to `balanced`: the lead hands each well-scoped piece of implementation to a worker and reviews its diff. It was `focused`. The session-start note names the mode only when it is not `balanced`, so a switchboard without a `mode` line now runs `balanced`.
- `grandchildren` is now `nested subagents`, the term Claude Code's docs use for subagents a subagent starts. Its values and default (`autopilot`) are unchanged. `/empstack:setup` turns an old `grandchildren` line into the new one. `GLOSSARY.md` says **Nested subagent**, and `tools/check.mjs` forbids "grandchild" where it forbade "nested subagent".
- `/empstack:setup` assumes the person has just installed empstack. It explains subagents, the switchboard, switches, models and effort before the first question, and each question says what the choice changes, what it costs and which answer it recommends. It asks the four settings in one dialog and the models in a second, shows all 24 switches only to someone who wants to pin one, and explains what the two verification skills are for before it offers them. Each line of the switchboard it writes has a comment saying what that switch's subagents do.
- Checks. `node tools/check.mjs` passes, with 197 tests passing and one skipped.

## 2026-11-30: setup installs the stable Python

- `/empstack:setup` used to install Python 3.13 when none was found. It now looks up the stable release on endoflife.date (3.15 today) and offers it when Python is missing, older than 3.10, or past end of life.
- On Windows the TokenEconomizer launcher runs the first Python on PATH without checking its version, so a new Python installed beside an old one never ran. A second `UPSTREAM.json` patch makes `te_bootstrap.py` rerun itself under `py -3` when it starts on a Python older than 3.10 and `py -3` is new enough. A Python that is new enough pays nothing. `TE_PYTHON` still runs as named.
- Checks. A Python 3.9.25 first on PATH, installed only in a scratch folder, made `te doctor` report `python 3.14.7 ok`. With the rerun turned off, it reported `needs Python >= 3.10 (this is 3.9.25)`, as before. `te_bootstrap.py` still compiles under 3.9. Putting the version check in the launcher instead would have cost 61 to 84 ms on every hook call, against 463 ms for one hook run.

## 2026-11-30: files that contradicted each other now agree

An audit of the entry skill, the playbooks, the delegation rules, the hooks, help and both READMEs found about 45 places where two files told an agent opposite things or pointed at something missing.

- Typing `/empstack:empstack` now turns on the delegation gates, as the Skill call does. Before, the `subagents.md` read, `approval: on` and the `grandchildren` rule let every spawn through.
- Next lines that started a babysit, a merge or a fix nobody asked for now wait for the person: Opening a PR, Babysit, **figure-it-out**, Investigation and both forensics playbooks.
- Prototype hands its decision back to the playbook that sent it there instead of starting Feature. Session pickup checks inherited claims of done before it routes the rest. Pause safely always writes its resume note to `.empstack/<slug>-resume.md`, and Session pickup looks there.
- Feature and `references/subagents.md` agree on when to delegate, and Feature starts no subagent under `solo`. Autopilot's owners and verifiers run in every mode but `solo`, and each owner brief names the playbook steps it follows.
- `references/tickets.md` keeps the ticket form's Verification boxes and review gate, and lets Autopilot-stack stack a blocked ticket on its blocker's PR.
- `worker.md` lets a worker post the PR comments its kickoff calls for, blocks on a doc line the change made wrong, and stops for a security, privacy or data risk it cannot judge, as `worker-contract.md` says.
- help lists `diagram` and sends a plan request to Decide. Both READMEs describe the loop guard and pins as the hooks behave, and the English README gains the early-version note and the Claude Code only line.
- `tools/check.mjs` forbids six more terms that `GLOSSARY.md` says to avoid.
- TokenEconomizer is MIT now, so empstack patches its vendored copy instead of working around it. `UPSTREAM.json` lists each patch, `tools/vendor-tokeneconomizer.mjs` applies the list after it copies, and `tools/check.mjs` fails when one is missing. The first patch makes TokenEconomizer's notes name `/empstack:te-toolprune` and the other `te-` commands, where they named `/tokeneconomizer:toolprune`, which empstack does not have.
- Checks. `node tools/check.mjs` passes, with 197 tests passing and one skipped. The entry skill is 9,391 characters.

## 2026-11-30: pstack 0.15.49, statechart reads Lean 4 proofs

Upstreams: pstack 0.15.48 → 0.15.49 (`cursor/plugins` @ 4d5593ed), Matt Pocock's skills 1.3.2 (`mattpocock/skills` @ bbadaa63 → 255351f0, no release). TokenEconomizer is unchanged at 0.1.0.

- **statechart** also charts Lean 4 proofs. `statechart FILE.lean THEOREM` elaborates the file with Lean v4.34.1 and writes `lemmas.mmd` (the lemmas the theorem rests on), `proof.mmd` (the proof tree in plain English), `report.md` and `facts.json`. It exits 1 on a `sorry`, a failing step, an open goal, native computation or a custom axiom. A `--view` module gives the charts plain-English labels, and it cannot hide a gap. TLA+ models run as before.
- The 22 new files under `skills/statechart/scripts/lean/` and the changed `statechart.ts` and `worker.ts` match upstream except for line endings. `references/render.md` adds colors for the Lean chart classes and still renders through **diagram**'s script. The skill says operator where it said reader, as upstream now does.
- The skill's description and its `help` row name Lean 4 proofs.
- Matt's `to-tickets` made the ticket's Parent section optional. `playbooks/decomposition.md` already writes the Parent line only when there is one, so only the pin moved.
- Left out: the Lean test corpus and tests (`skills/statechart/scripts/test/` stays skipped, so the skill drops upstream's sentence about them), and pstack's README and guide page lines.
- Checks. Five test corpus cases (`Clean`, `WithSorry`, `NativeDecide`, `CustomAxiom`, `Mutual`) replayed through `STATECHART_LEAN_REPLAY` on Node 24 on Windows gave upstream's expected exit codes and the same `lemmas.mmd`, `proof.mmd` and `report.md`. **diagram**'s script rendered the `WithSorry` charts with the new colors. No Lean toolchain was installed, so no live elaboration ran. Matching 144 requests to descriptions gave a median of 98.6% against 99.3% at `HEAD`. Every miss was on an item whose description did not change, and both statechart requests matched in every run. The smoke test gave 9 of 9. The checks cost about $1.03.

## 2026-11-30: one track of playbooks

- The entry skill used to name one of three routes. Two of them sent work to Matt Pocock's skills and one to pstack's playbooks. Its first step now names the stage a task is at and the playbook it takes, from one catalog: Wayfind, Decide, Decompose, Build and Ship, plus Any stage for Session pickup, Pause safely, Autonomous run and Worktree cleanup. In Korean the stages are 지도, 결정, 분해, 구현 and 출하. The entry skill went from 9,428 to 9,338 characters.
- `wayfinder` is now `playbooks/wayfinder.md`. The entry skill's Interview section is now `playbooks/interview.md`, which runs **grill**. The Multi-phase plan playbook, `to-spec` and `to-tickets` became `playbooks/decomposition.md`, which publishes tickets on the tracker, or one `.scratch` file per ticket when there is no remote. Each ticket has blocking edges, a Proof line, and unit, live and perf boxes. A spec is an optional step for work someone else builds. The three sources had 10,439 characters and the playbook has 6,138. `/empstack:wayfinder`, `/empstack:to-spec` and `/empstack:to-tickets` are gone.
- Every playbook, and **figure-it-out**, ends with a **Next:** line that names what follows it. `tools/check.mjs` fails a playbook that sits under no stage or under two, a missing Next line, a Next line that names no playbook, stage or skill, and a chain from Wayfinder that no longer reaches Shipping.
- Wayfinder, grill, the tracker seeds and Babysit use plain words in place of figurative ones: ready ticket for frontier, unstated question for fog, goal for destination, user and agent ticket for HITL and AFK, decision list for design tree. `GLOSSARY.md` defines each one, with the old word to avoid. A map already open on a tracker keeps its old headings (Destination, fog), and the playbook reads it as written.
- After a compaction the model is told to reread the playbooks it had open, not only the skills.
- For maintainers, a take value in `UPSTREAM.json` that ends in `.md` names the one file an upstream `SKILL.md` lands in. `tools/port.mjs` reads its renames, skips and take map from `UPSTREAM.json` instead of a copy. `tools/routing/entry.mjs` compares the first file each task opens. The new `tools/routing/smoke.mjs` runs three tasks in real sessions and records the file each opens first.
- Checks, all on sonnet. The smoke test gave 9 of 9 after every step. Against the entry skill before the stage step, the judge opened the same first file on 40 of 40 tasks, with skill overlap 0.69 against 0.61 for the unchanged file judged again. In a scratch repo with no remote, two sessions asked to break a two-part feature into tickets waited for approval and then wrote the ticket files. Matching 144 requests to 72 descriptions scored a median of 100.0%, the same as before the change with 75 items. Real sessions started the listed skills 16 of 16 times. The proof runs cost about $7.

## 2026-11-30: diagrams as color pictures

- A new listed skill, `diagram`, turns Mermaid text into a color SVG with `skills/diagram/scripts/diagram.mjs`. Nodes take colors from `class` lines (gray, purple, teal, coral, pink, blue, green, amber, red), and every color has a light and a dark value, so the picture follows the viewer's theme. With `--png` the script also screenshots the SVG with a local Chrome or Edge, and the skill has the model look at that before showing the picture. The desktop app shows the SVG in its file pane, and a terminal opens it in the browser.
- The renderer is Pele, which needs no browser. When it is missing, the script exits with the command that installs it, and `--install` puts `pele@1.9.0` (2.3 MB, no dependencies) in `~/.claude/empstack/diagram`, or `EMPSTACK_DIAGRAM_HOME`.
- In real sessions, a Korean and an English request for a picture started `diagram` 4 of 4 times, and the other listed skills kept their 12 of 12. Matching the 150 requests to descriptions stayed at a median of 100%.
- **statechart** renders its charts with the same script, and **ketchup** and **teach** draw their diagrams with the skill.
- In the desktop app, `SendUserFile` says its render display shows Mermaid, but the file pane previews only `.md`, `.html`, `.svg`, `.jsx` and `.tsx` files, so a `.mmd` file shows as plain text. `hooks/tools.ts` adds that to the description and points at the `diagram` skill. Once the description no longer names Mermaid, the module leaves it alone.
- `hooks/defer-tools.ts` became `hooks/tools.ts`, the one module for every change empstack makes to the tools. Claude Code loads one hooks module per plugin and refuses the whole plugin over a second, so `tools/check.mjs` now fails when `hooks/hooks.json` names more than one.

## 2026-11-30: empstack defers tools few tasks call

- A hooks module, `hooks/tools.ts`, lists rarely called tools by name only, and ToolSearch loads one when the model needs it. A one-turn CLI session with empstack went from 39,723 prompt tokens to 18,347, 54% less on every request. It needs Claude Code 2.1.287 or newer, which runs hooks modules.
- It replaces the separate `defer-tools` plugin, so uninstall that one if you have it. Its list carries over and adds `Artifact`, the CLI's built-in artifact tool, which at 12,616 tokens was the largest tool in the request. The rest of the CLI saving is `PowerShell` 3,870, `Workflow` 2,064, `ScheduleWakeup` 1,686, `ReportFindings` 906 and `ListAgents` 642. The desktop app's browser, artifacts, docs and session tools stay deferred as before. They could not be measured from the CLI.
- The plugin's note naming the deferred tools is gone. Claude Code already lists every deferred tool by name, and in 3 of 3 sessions each with and without the note the model loaded `PowerShell` through ToolSearch and ran it.
- `node tools/tool-cost.mjs` measures what each tool's schema costs per request and what the module saves, so the list can follow Claude Code's updates. On 2.1.332 only the core tools (`Task`, `Bash`, `Grep`, `Read`, `Skill`, `Edit`, `Glob`, `Write`) are still loaded in full, and Claude Code defers the other 16 itself.

## 2026-11-29: the routing benchmarks are in tools/routing

- The benchmarks that held the description cut now live in the repo, so a port can rerun them. Each judges the working tree with a signed-in `claude` CLI, sonnet by default, and writes nothing to the repo.
- `node tools/routing/descriptions.mjs --base HEAD` has a judge match the 148 requests in `requests.jsonl` to one of the 74 items from their descriptions alone, for the working tree and for the descriptions at `HEAD`. It prints the median accuracy and every miss.
- `node tools/routing/entry.mjs` has a judge read the entry skill and name, for 40 tasks, the route, the first playbook and the skills it would read. The file at `HEAD` is judged twice, so the report shows how far an unchanged file drifts next to how far the working tree's file does.
- `node tools/routing/invoke.mjs` runs real Claude Code sessions with the checkout as the plugin and checks that questions start `help` and `recall`, an engineering task starts `empstack`, and a plain question starts none.
- `tools/check.mjs` fails when a skill or agent has fewer than two requests in `requests.jsonl` or a request names an item that does not exist, so a newly ported skill joins the benchmark. **update-empstack** says when to run each one.
- First runs from the repo, 3 per set. Descriptions: 99.3% for the working tree and for `f6546a5`, the commit before the cut. Entry skill against `bb417e1`, before the new skill routes: the working tree kept all 40 routes and playbooks, and its skill overlap fell to 0.75 against 0.83 for the unchanged file, because the new routes name more skills. Real sessions: 12 of 12. The three cost $1.41 together.

## 2026-11-29: shorter descriptions, same routing

- The 72 skill and 2 agent descriptions are 4,920 characters, down from 13,699 (64% shorter). Each still says what the item does and the case that picks it over its nearest neighbor. The four in the model's listing are 59 to 90 characters, and the two agents 63 and 85.
- A routing benchmark held the cut. A judge matched 148 requests, written from the skill bodies, to one of the 74 items from the descriptions alone, with the names hidden. The original set scored a median of 98.6% over 5 runs and the new one 99.3%. With names shown, as in the real listing, both scored 100%. Empty descriptions scored 1.4% and the first five words of each 94.6%, so the benchmark tells them apart. A shorter set, about 25% of the original, was not tried, since the hidden descriptions cost no tokens and the last cut already left little to remove.
- In real Claude Code sessions, questions for `help` and `recall` and an engineering task for `empstack` invoked the right skill 10 times out of 10 with both the old and the new descriptions, and a plain question invoked none.
- The entry skill's body and the session-start note are unchanged. A draft 2.2% shorter kept every route and playbook on 40 tasks but changed which skills and principles the reader named, so it was dropped.

## 2026-11-29: every skill has something that starts it

- 21 of the 72 skills had no route from the entry skill, so they ran only when someone typed `/empstack:<name>`. Nine of them had no reason to wait for that. Twelve stay manual because only the person can want what they do: `setup`, `language`, the five `te-*` commands, `update-empstack`, `sharpen`, `reframe`, `ketchup-video` and `reflect`.
- `help`, `recall` and `ketchup` are now in the model's skill listing, because they answer plain questions asked outside an empstack run ("which skill does X", "where did I leave off", "catch me up"). Their descriptions are 150 characters or less, the budget the entry skill already had. The listing grows by those three lines.
- The entry skill runs **blast-radius** on a small diff you don't trust yet, and offers **create-verification-skill** when a UI or CLI change has no `verify-*` skill, **maintain-verification-skill** when that skill no longer matches the app, and **correct** when the operator corrects a mistake agents keep repeating.
- Investigation runs **how**, and **teach** for a person who wants to understand a change or subsystem. Bug fix offers **create-formal-verification-skill** for a race, retry, or state-machine bug that tests rarely reach, and runs **maintain-formal-verification-skill** when a formal check covers the code and still passed. Refactoring runs it on code a formal check covers.
- The entry skill says not to call the Skill tool for a hidden skill. Claude Code answers that call by saying the skill is reserved for the person and must not be followed by other means, though empstack hides most skills only to save tokens. Reading the file works, and a test session opened **blast-radius** that way.
- `tools/check.mjs` fails on a skill that nothing starts. Each skill is `LISTED`, `MANUAL`, or named by a skill the model already runs, and links from `help` do not count. A skill newly ported from upstream needs one of the three before the check passes.

## 2026-11-29: empstack needs Node 22.18 or later

- One Node floor for all of empstack: 22.18, the oldest Node that runs watch-pr's TypeScript. The hooks were also tested on Node 20, which reached end of life on 2026-04-30. CI now runs `tools/check.mjs` on Node 22.18.0 only, on Ubuntu and Windows.
- The READMEs, **help** and **setup** state the one floor instead of a separate one for the PR watcher. `tools/check.mjs` always runs the watch-pr tests and no longer skips them on a Node that cannot run TypeScript.

## 2026-11-29: CI type-checks watch-pr

- A new `typecheck` job in CI runs `npm ci` and `npm run typecheck` in `skills/empstack/scripts/` once, on Ubuntu with Node 22.18.0. Node runs watch-pr's TypeScript without checking types, so until now a type error only showed up when someone ran `tsc` by hand.
- `skills/empstack/scripts/package-lock.json` pins the TypeScript and `@types/node` that job uses, as upstream's `bun.lock` did. **update-empstack** says to refresh it when `package.json` changes.

## 2026-11-29: the fork-identity test runs on Windows

- `GhGitHubReader` takes the function that runs `gh` and `git` as an optional constructor argument, and still spawns them when none is given. The fork-identity test hands it a fake in process instead of putting a fake `gh` shell script on `PATH`, so it runs on Windows too and nothing is skipped.

## 2026-11-29: the approval denial names the right file

- With `approval: on`, the hook that holds the first spawn told the model to show the plan `references/subagents.md` asks for, but that file does not say what a plan holds. It now names **Approval** in the entry skill by its full path, and a test reads the named file and finds the rule there.

## 2026-11-29: watch-pr runs on Node

- The PR watcher used by Babysit and Shipping runs on Node 22.18 or later, which runs its TypeScript as is, so Bun is no longer needed. On an older Node it says which version it needs and exits 127.
- A small option parser in `cli.ts` replaces `commander`, so the first run no longer installs packages. `bootstrap.ts` and `bun.lock` are gone. Help, usage errors and exit codes are unchanged, except that a mistyped option no longer gets a "(Did you mean ...)" line.
- Its tests run on `node:test`, and `tools/check.mjs` runs them whenever Node can run TypeScript. CI adds Node 22.18.0, the oldest Node that runs them, and keeps Node 20 for the hooks. The fork-identity test is skipped on Windows, where its fake `gh` shell script cannot run and the real `gh` answered instead.
- **setup** checks that Node can run TypeScript instead of installing Bun. **update-empstack** says how to merge upstream's Bun-based watcher changes, and `UPSTREAM.json` skips its `bootstrap.ts` and `bun.lock`.

## 2026-11-29: a skill's agent count yields to the brief test

- `references/subagents.md` delegates a piece only when its brief is shorter than the work, and now says this holds even where a skill names how many agents to start, as the built-in `simplify` does. A 20-line diff gets `simplify`'s four angles from the lead, not four reviewers.

## 2026-11-29: LF line endings everywhere

- `.gitattributes` stores and checks out every text file with LF (`* text=auto eol=lf`), which replaces the per-file rules. Only `*.cmd` checks out with CRLF, as in TokenEconomizer's own attributes. The 115 files still stored with CRLF are now LF: the watch-pr and statechart sources, the licenses, and 70 files under `vendor/`. Those 70 came in with CRLF from a Windows export, and every vendored blob now matches TokenEconomizer at the pinned commit byte for byte.
- `tools/check.mjs` fails when a file that starts with `#!` is stored without the execute bit, or an executable file has no `#!` line. `hooks/guard.mjs`, `skills/language/set.mjs`, `statechart.ts` and the four `tools/` scripts gained the bit.

## 2026-11-29: tracker steps live in the tracker docs

- Steps that differ by tracker moved from `references/tickets.md`, Session pickup and **wayfinder** into the tracker seed docs: a new "When a build works a ticket" section, and **Open maps**, **Close the map** and **Reopen the map** under Wayfinding operations. The skills point to those sections. A ticket build fetches its ticket through the tracker doc, so the doc is read once for every step.
- A repo whose `docs/agents/issue-tracker.md` predates a section reads it from the plugin's seed for its tracker. For Jira or Linear, **setup-tracker** asks how the tracker does each operation in the GitHub seed and keeps every heading and bold label. A rerun adds only what an existing doc lacks and keeps its hand edits.
- `tools/check.mjs` fails when the three seeds differ in their headings or Wayfinding labels. The local seed's **Frontier** became **Frontier query**, as in the others.

## 2026-11-29: one throwaway folder

- Throwaway files go in `.empstack/`: prototypes, arena candidates, interrogate's patch and repros, the pause note, **maintain-verification-skill**'s run notes, and autopilot's store. After every tool call, a new PostToolUse handler, `hooks/handlers/throwaway.mjs`, writes a `.gitignore` of `*` into each `.empstack/` from the working folder up to the checkout root, so git never lists it. The six skills no longer add their paths to the repo's local exclude file. `.scratch/` keeps only the local tracker.
- **show-me-your-work** keeps a local decision log at `.empstack/<task-slug>.tsv` in place of `decisions.tsv` or `.audit/`. A log a reviewer will need starts at a tracked path, such as `decisions.tsv` in the work dir.
- `worktree-audit.sh` adds `+empstack:N` to a worktree's DIRTY column when its `.empstack/` holds N files, since `git status` skips them and removing the worktree deletes them. Worktree cleanup names those files before removal.

## 2026-11-29: one rule for unattended runs

- The entry skill has a new top-level section, Unattended runs, that holds on every route, Interview included. A run is unattended when the person says so or starts an Autonomous run or Autopilot, so Autopilot's own go still comes first. There a step that asks the person, offers them something, or waits for their yes takes the answer you would recommend when it can be undone, recorded as assumed in the decision trail or final report. Anything else is listed in the final report as waiting on the person. That includes a product or preference call, a security, privacy or data risk, and a call a skill says never to make for the person, such as a wayfinder HITL ticket.
- **domain-modeling**, **interrogate**, review bot triage, the rejected-fix steps in `references/subagents.md` and Autonomous run drop their own unattended clauses. **figure-it-out** keeps only its "with the person there" condition. **to-spec** and **to-tickets**, which had no such clause, follow the section too. Opening a PR points to it instead of keeping its own list.
- The session-start note tells any empstack skill in an unattended run to read and follow that section. A skill typed directly, such as `/empstack:interrogate`, never loads the entry skill, so it used to miss the section. The note grows from 451 to 557 characters and its budget from 500 to 560. `tools/check.mjs` fails if the entry skill loses the section.
- A worker that reaches a step needing a person, now including a security, privacy or data risk it cannot judge, reports `Status: blocked` and finishes the parts that do not need it, instead of ending the task there.

## 2026-11-29: entry skill review

- The ticket and wayfinder-map rules moved to `skills/empstack/references/tickets.md`, read when a build starts from a ticket or under an open map.
- A small task no playbook fits takes the smallest change and proves it, instead of **figure-it-out**.
- External actions proceed without asking only when the task calls for them, as workers already do.
- The reply is no longer sent through **unslop**. "Writing the reply" covers it.
- **grill** asks at most five questions a round, the most blocking first, and closes with the settled decisions in one block before acting. It reads the glossary that `GLOSSARY-MAP.md` names in a repo with several contexts.
- **wayfinder** runs under the Build rules, as it already said. Charting records the research tickets and the decisions the user settled while grilling, and Arrival closes the map, so Session pickup stops sending sessions back to a finished map.
- **to-spec** writes through **technical-writing** and links the wayfinder map that led to it. It asks for one user story per behavior, not an exhaustive list, and the testing section names the behaviors to assert instead of restating what a good test is.
- **to-tickets** writes ticket text through **unslop**. A build closes its ticket on every tracker: `Closes #<n>` on GitHub or GitLab, `Status: done` on a local one, so the next session sees which blockers are done.
- **setup-tracker** writes a Jira or Linear tracker doc with the same sections as the GitHub one, so **wayfinder** finds its operations there. On a local tracker, wayfinder tickets use the build tickets' `open`, `in-progress` and `done`.
- Opening a PR runs only when the person asked for a PR or the run is unattended. Otherwise a playbook ends with the verified change and offers the PR. Local commits inside a playbook stay.
- The Bug fix reply quotes the failing and passing lines of the repro, not its whole output.
- Feature runs **arena** only for a shape that is hard to reverse or contested, as **architect** does, and skips the throughput checkpoint in `focused` mode when nothing fans out.
- Perf issue puts its measurement in the PR's `## Verification` when it opens one. Investigation drops its always-n/a checkpoint line and answers a narrow question directly, keeping the five sections for how a system works.
- Prototype builds in `.scratch/prototypes/<slug>/`, kept out of commits. A behavioral or timing question is settled by the observation without asking. A visual or interaction choice still waits for the user. Runtime and Trace forensics drop their always-n/a checkpoint line.
- Babysit runs no watcher where Claude Code watches the PR itself, as the desktop app's Auto-fix does.
- A new switchboard setting, `side fixes`, scopes what an Autonomous run fixes on the way. `goal`, the default, fixes only what blocks or slows the exit condition and lists the rest as follow-ups. `all` is the old behavior: every discovery that supports the goal, each out-of-band fix in its own PR. The session-start note names `all`.
- Autonomous run waits on an event with a background command or the Monitor tool, or Claude Code's own PR watch, and starts a watcher subagent only when the event needs judging. Pause safely writes its resume note to `.scratch/<slug>-resume.md` instead of `/tmp`.
- Hillclimb measures a time or resource metric one attempt at a time, even when attempts are built in parallel, and keeps its log as **show-me-your-work**'s `decisions.tsv`.
- Session pickup, Eval, **recall**, **show-me-your-work** and **automate-me** name the transcript folder as Claude Code does: every character of the workspace path other than an ASCII letter or digit becomes `-`. The old rule changed only `/` and `.`, which finds no folder on Windows or under a non-ASCII path.
- Shipping runs its stack watcher as a background command that wakes the session when it exits, instead of under `/loop`. `/empstack:setup` checks for Bun, which the watcher needs, and offers `npm install -g bun`.
- Eval waits for its candidates instead of polling and finds their transcripts under the session's `subagents/` folder. Autopilot-full keeps its trail and agent records in `.audit/<task-slug>.tsv` in the root's checkout, a path every owner brief carries, instead of a store path no Claude Code prompt gives.
- `worktree-audit.sh` reads Claude Code's transcripts, not another tool's folder, so its LAST_CHAT column and `verify-recent-chat` bucket work again. It finds a worktree's own session folder and the main checkout's transcripts that name its path in any of the forms Windows writes. It also reads worktree paths with spaces whole. Worktree cleanup counts a worktree a live desktop-app session uses as in use.
- Multi-phase plan lets a PR that cannot move a metric mark its perf box `n/a: <reason>`.
- Refactoring keeps a prefactor that makes a change the task names easier, even when it does not lower reader load.
- `tools/check.mjs` fails on "nested subagent" and "sub-subagent", terms `GLOSSARY.md` replaces.
- How to write a brief and handle a rejected fix moved from `references/worker-contract.md` to `references/subagents.md`. The lead reads that file before its first subagent, and every worker reads about 2,500 fewer characters. A retry of hard work runs on the ladder's row for the hardest work, where the old text pointed to a rule that no longer exists.
- Review bot triage decides a new low-risk comment itself, fixing it or dismissing it with a proof, and asks only about high-risk comments or ones it cannot judge. A worker or unattended run leaves those threads open and lists them in its report. Learned patterns go to `~/.claude/empstack/review-bot-patterns.md`, since a plugin update replaced any added to the plugin's own file.
- **figure-it-out** waits for one yes on the framing only when the person is there. An unattended run logs the framing and proceeds. Typed directly, it reads the whole entry skill first, not only its Principles, and it ends through Opening a PR.
- **arena** judges with a `general-purpose` agent that reads every candidate whole, not with `Explore`, a search agent that reads excerpts. Candidates without a worktree write to `.scratch/arena/<slug>/` in the project instead of `/tmp`.
- `references/subagents.md` spells out the kickoff's first line, so a skill typed directly, such as `/empstack:arena`, starts its agents the same way the entry skill does.
- **no-comments** spawns `empstack:comment-sicko`, the agent's real name, and encodes a claimed constraint as a check without asking first. Comment Sicko's report starts with the `Status:` line the finish check asks for. Both diff against the repo's default branch, not always `main`.
- **interrogate** hands its adversaries the uncommitted changes as a patch to apply, since a new worktree starts from the last commit and the old step had no moment to copy them in. An unattended run states its reading of the intent instead of asking.
- A subagent's worktree is removed, with its branch, once the lead has what it needs from it, since Claude Code removes only unchanged ones. Interrogate keeps its proven repros in `.scratch/interrogate/<slug>/` first.
- **swarm** reports start with the `Status:` line and carry `PASS` or `ISSUES` in Result, so the finish check no longer sends them back. The `cloud_base_branch` line is gone, since Claude Code's Agent tool has no such parameter.
- The skills drop the metaphor nouns **unslop** forbids. "Harness" became Claude Code, the benchmark, the driver, or the verification script it meant. "Surface" became the interface (UI, CLI, API) or the public API, "scaffold" became setup, and the verb "surface" became found or report. TypeScript's primitive types and code identifiers keep their names.
- **unslop** and **technical-writing** say their rules are written for English. In another language they apply the rules that carry over, and the user's own style rules win. **teach** answers in the user's language. Code snippets in docs follow the project's indentation instead of always using tabs.
- **research** marks a claim with no primary source and cites the version or date each source describes, since its files back decisions in later sessions. **how** presents its explainer's answer without the report's `Status:` line and field labels.
- Decision logs, prototype and arena folders, interrogate's patch and repros, and the pause note go in the repo's local exclude file (`git rev-parse --git-path info/exclude`), so they stay out of commits without touching the project's `.gitignore`.
- `watch-pr`, `worktree-audit.sh`, `log.sh` and `statechart` are stored with LF line endings and the execute bit, and `.gitattributes` keeps their line endings LF. They had CRLF endings and mode 644, which breaks the shebang and the shell lines on macOS and Linux and makes `watch-pr` fail to start there. The decision-log template no longer starts a log with a CRLF header.
- The repo ignores `node_modules/`, which the first `watch-pr` run installs, and `tools/check.mjs` no longer reads into it.
- **domain-modeling** follows the glossary and ADR layout in `docs/agents/domain.md` when **setup-tracker** wrote one, and an unattended run writes an ADR that meets all three tests instead of offering it.
- **blast-radius** fans a wide change out with **interrogate**, which keeps every proven risk, instead of **arena**, which keeps one base and drops most of the rest.
- **reflect** reads the part of a compacted chat from the transcript file. Its edits go to a skill's source when one is in reach, else to a line in `~/.claude/rules/empstack-learnings.md` or the project's `CLAUDE.md`. It no longer edits a copy of a plugin skill, which no empstack skill ever reads.
- A compaction digest's folder is named after the session's transcript folder, not its working folder. A session in a worktree kept its transcript under the main checkout but its digest under the worktree path, so **recall** could not get from one to the other. Older digests stay where they are.
- **ketchup** and **ketchup-video** show screenshots and videos with the app's file-showing tool, such as the desktop app's `SendUserFile`, since a path in the reply shows no picture, and draw charts with the visualize tool where there is one instead of a `/visualize` command Claude Code lacks.
- **sharpen** returns the rewritten prompt and stops, as `/empstack:help` says, instead of going on to the task. **reframe** checks its links with the web-fetch agent when the session has no `WebFetch`.
- **automate-me** asks with 2 to 4 options and `multiSelect`, the limits and name `AskUserQuestion` really has. A new mode skill goes to `~/.claude/skills/` by default, where it needs no commit, and one in a project opens a PR only as Opening a PR allows.
- **benchmark-checklist** names the PowerShell commands for CPU load, core count and per-process CPU on Windows, where `uptime`, `top` and `pidstat` do not exist.
- **create-verification-skill** drives a CLI or TUI through ConPTY or WSL on Windows, where tmux does not run. **maintain-verification-skill** commits its corrections on one branch and opens the PR only as Opening a PR allows, and keeps its run notes in `.scratch/verify-maintenance/`.
- **statechart** says `mise` must be installed for its first run, and names the `TLA2TOOLS` and `JAVA` variables its script already reads when `mise` is missing.
- **setup** runs `mise --version` when the formal verification skill it offers picks a TLA+ model, offers to install `mise` with the line for each OS, and names the `TLA2TOOLS` and `JAVA` route on a no.
- **language** asks which language when a hook note names several that share one script, and reads a word for off in the user's language as `off`. Its script reports the language by name, and says when the settings file names none it supports.
- **update-empstack** asks before it pushes to `main`. `tools/port.mjs` maps the pstack models file to the switchboard, `~/.claude/empstack/switches.md`, instead of the retired models file that `tools/check.mjs` forbids.
- **typescript-best-practices** is named in the entry skill's Code line, since a skill with `disable-model-invocation: true` never loads by `paths`, and its unused `paths` field is gone. It names the principle leaves by path, keeps `as const`, and says test APIs.
- **help** counts four switchboard settings and explains `side fixes`, and says setup checks Bun too. Its recipes type every command as `/empstack:<name>`, and its prompting and recipe lines ask for plain words, not plain English.
- **principle-never-block-on-the-human** points to the entry skill's Autonomy section for external actions and irreversible writes, instead of a shorter list of its own that left out deploys and the external actions a task calls for.
- How to find a workspace's transcript folder is written once, in **recall**'s `references/reading-history.md`, with the case of a session that moved into a worktree. **automate-me**, **show-me-your-work**, the Eval and Session pickup playbooks and **recall** itself point to it.
- A read-only spawn that must read files whole, such as a review or a judge, is `general-purpose`, not `Explore`. Handing uncommitted changes to a worktree as a patch is part of the Own checkout rule in `subagents.md`, which **interrogate** now follows. **grill** and ticket builds read the glossary that `docs/agents/domain.md` names first.
- Shorter rules in review-bot triage, **swarm**, **arena**, Shipping, **update-empstack** and **help**. The session-start note compares each setting with the switchboard's own defaults.

## 2026-11-29: one switchboard for every subagent

- `~/.claude/empstack/switches.md` replaces the models file in `~/.claude/rules/`, which is no longer read. No session loads the new file. The hooks read it at every spawn, and the next prompt names any line that changed. `/empstack:setup` writes it with every switch at `auto` and offers to delete the old file.
- Every place empstack starts a subagent has a switch, 23 of them plus `default`, and every brief names its switch on a `Switch:` line. `auto` lets empstack pick from the ladder in `skills/empstack/references/subagents.md`. A pin such as `bug-fix: sonnet high` replaces whatever model and effort the call asked for. `inherit` runs the subagent on its agent type's default, as the old `auto` did.
- `approval: off` is the new default. The lead states its delegation plan in one sentence and spawns. `approval: on` brings back the wait for the person's yes before the first subagent. Either way the lead must have read `references/subagents.md` since the last compaction.
- `mode` sets how much the lead delegates. It is `solo`, `focused` (the default, where the lead writes the code), `balanced`, or `swarm`. The session-start note names the mode when it is not `focused`, and `approval: on` when set.
- `grandchildren` decides which subagents may start agents. The default, `autopilot`, allows only an autopilot PR owner, whose brief carries `Switch: autopilot owner`. A grandchild never starts one. A refused subagent is told to do the work itself.
- `poteto-agent` reads `worker.md` and the Principles index, not the whole entry skill. `GLOSSARY.md` names the sessions, agents and settings.
- `tools/check.mjs` fails when a spawn point lacks its `Switch:` line, a skill names an unknown switch, setup's switchboard lists other switches, or a skill names the old models file.

## 2026-11-29: typed prompts count again

- Claude Code now marks a typed prompt with `origin: {kind: "human"}`. The hooks took any prompt with an `origin` for a notification, so the first-subagent hold never saw the person's yes and refused every spawn, and the language check could not tell one reply from the next. A prompt whose origin is human counts again. Task notifications and messages from other sessions still do not.

## 2026-11-29: reply-language check

- `/empstack:language <language>` turns on a hook that corrects replies in the wrong language. Its setting is `~/.claude/empstack/language.json`, outside `~/.claude/rules/`, so no session loads it. `/empstack:language off` removes it. The command is hidden from the model's skill listing.
- empstack does not tell the model which language to answer in: that is a line in the user's own memory. When their memory has none, the command suggests one and adds it to `~/.claude/CLAUDE.md` only on their yes.
- Supported are languages with their own script: Korean, Japanese, Chinese, Russian, Ukrainian, Bulgarian, Serbian, Greek, Arabic, Persian, Urdu, Hebrew, Thai, Hindi, Marathi and Nepali. Languages written in Latin letters are not, because their letters cannot be told from English.
- A Stop hook checks the main thread's reply. When less than 25% of its letters are in the language, not counting code, URLs and paths, the reply is sent back once per prompt to be written again in it.
- With no language set, a prompt written in a supported language after an English reply makes Claude answer in that language and offer, once per session, to set it up.

## 2026-11-29: a lighter entry skill

- The entry skill's subagent rules (agent types, models and effort, owning the result) moved to `skills/empstack/references/subagents.md`, read before a task's first subagent. The entry skill is 10,608 → 8,872 characters, and its budget is 9,500.
- A hook holds an empstack session's first subagent until that file was read since the last compaction and the person answered after it, so the delegation plan is always shown and approved first.

## 2026-11-29: mpstack is now empstack

The plugin, the repository (`jueyi6/empstack`), the command prefix (`/empstack:`), the entry skill, `update-empstack`, the models file (`~/.claude/rules/empstack-models.md`) and the `EMPSTACK_*` variables are renamed. There is no alias for the old names. To move over: uninstall `mpstack`, install `empstack`, and rename `~/.claude/rules/mpstack-models.md` if you have one.

## 2026-11-29: Matt Pocock's skills @ bbadaa63

Upstream: Matt Pocock's skills 1.3.2 → `mattpocock/skills` @ bbadaa63 (no release).

- `to-tickets`: a ticket's Parent section names the parent issue's title, then its reference.

## 2026-11-29: TokenEconomizer bundled

Upstream: TokenEconomizer 0.1.0 (`microsoft/TokenEconomizer` @ 747b8016, MIT), copied unmodified into `vendor/tokeneconomizer/`.

- Tool pruning, micro-skills and TokenEconomizer's loop guard run with no separate install. Python 3.10+ is needed for them; `/empstack:setup` checks it and offers to install it.
- A tool pruned from a repository comes back on its own: when a ToolSearch misses it, a hook restores it and the model searches again, in the same session.
- empstack sets TokenEconomizer's defaults once, and never a setting you already have: the tools its workflow needs join the protect list, micro-skills run as `envfacts` (facts from failures that repeat across sessions, no model calls), and `history_import` is on (a repository's earlier Claude Code sessions are read once, no model calls).
- Its commands are `/empstack:te-status`, `te-config`, `te-toolprune`, `te-microskills` and `te-repos`, hidden from the model's skill listing. The old aliases `facts` and `untool` are gone.
- The two loop guards are one feature: stage 1 refuses an identical call after 3 failures at once, stage 2 (TokenEconomizer) redirects a larger loop after about 18 tool calls.
- Always-loaded text is smaller and budgeted: the entry skill's listing line 287 → 113 characters, the session-start note 551 → 451, `poteto-agent`'s description 486 → 185.

## 2026-11-29: hook checks

empstack's hooks used to do one thing: print the entry text at session start. They now run checks on more events, all through one dispatcher (`hooks/guard.mjs`). Each check runs on its own, so one failing check cannot silence the others.

- Repeat failures: a tool call that already failed 3 times with the same input is denied on its 4th try, with a note to change the approach. The count is kept per agent. Any successful call by that agent resets it.
- Finish checks: a turn that ends with open plan items gets sent back to continue them or close them. The plan can be TodoWrite, the desktop app's plan, or the CLI's task tools. A subagent that ends with an empty report, open plan items, or no `Status:` line (for `worker.md` kickoffs) gets the same. The limits are 3 rounds for the main thread's plan and 8 rounds per user prompt in total.
- Worker contract: `empstack:poteto-agent`, `general-purpose` and `Explore` subagents are told at start to follow the new `skills/empstack/references/worker-contract.md`. It covers the report shape, the `Status:` first line, what to do after the same failure twice, and review severities.
- Compaction: the summary request asks for a seven-section handoff. After compaction, the model is told which empstack skills to read again and where the full transcript is. It is also told that tool results outrank claims in the summary. Each summary is kept in a per-session digest file, and `recall` reads the digests first (`skills/recall/references/reading-history.md`).
- Model routing: a brief with a `Role: <role>` line gets any unset `model` and `effort` filled from `~/.claude/rules/empstack-models.md`. Values you set yourself are never changed.
- Long transcripts: hooks read only the last 16 MB of a transcript, so every hook finishes in about 0.1 s, even on a 763 MB transcript.
- State lives in `${CLAUDE_PLUGIN_DATA}`. Set `MPSTACK_STATE_DIR` to put it somewhere else.
- `tools/check.mjs` now runs the hook tests (`node --test`). CI runs them on Ubuntu and Windows.

## 2026-11-26: shorter entry skill

The entry skill is reworded from 11,764 to 10,699 characters (about 270 tokens less per task). No rule was removed. The route section is unchanged, and the three route smoke prompts pass 3/3 each.

## 2026-11-26: pstack 0.15.48

Upstreams: pstack 0.15.46 → 0.15.48 (`cursor/plugins` @ b1fbf4b6), Matt Pocock's skills 1.3.2 (`mattpocock/skills` @ 6f7f7831, no release).

- New skill `reframe` from pstack: teaches the expert words for what you are building, borrows terms from neighboring fields, checks every cited link, and rewrites your description. Run it with `/mpstack:reframe`. Listed in `help`.
- `domain-modeling`: glossary definitions bold the other glossary terms they mention and say how the two relate.
- Left out: pstack's guide page and README changes (mpstack carries no guide pages; the `help` row covers it). Matt's `chief-of-staff` changes (an unreleased `in-progress` skill).

## 2026-11-22: wayfinder, fused with pstack

`wayfinder` (Matt Pocock's skills 1.3.2) is now part of mpstack. The first release left it out as overlapping pstack's large-work skills. That was wrong: it plans by resolving decisions, which pstack has no skill for.

- The map, decision tickets, fog and frontier are kept as upstream wrote them.
- Tickets are resolved with pstack's tools: `research` tickets use `research`, `how` or `why`. `prototype` tickets run the Prototype playbook. One-way-door shapes go through `architect`. Every answer carries its evidence label.
- HITL tickets are the user's call. AFK tickets proceed without asking. Research fan-out goes through the delegation plan.
- Arrival hands the route to `to-spec` and `to-tickets`, `figure-it-out`, or the Multi-phase plan playbook, with the map's decisions as settled input.
- pstack's side points back: `figure-it-out`, Multi-phase plan and Session pickup read an existing map and send unsettled large work to `wayfinder`.
- The tracker templates regain their "Wayfinding operations" sections.

## 2026-11-22: first merged release

Upstreams: pstack 0.15.46 (`cursor/plugins` @ 792440e8, tree `harness/pstack/claude-code`), Matt Pocock's skills 1.3.2 (`mattpocock/skills` @ abeeaf95).

mpstack is now self-contained. The earlier design, a thin plugin that routed between two separately installed plugins, is gone.

From pstack, ported to Claude Code:

- Every skill except `make-bot-ui` (it targets a Grok bot). `poteto-mode` became `mpstack`, `poteto-help` became `help`, `setup-pstack` became `setup`.
- Agents `poteto-agent` and `comment-sicko`.
- Dropped: the harness adapter and the guide pages (their content is now in the skills), guide images, the statechart test corpus.
- Rewritten by hand: `mpstack` (entry), `help`, `setup`. Edited by hand: `arena`, `swarm`, `how`, `recall`, `shipping`, `autopilot-full`, `worktree-cleanup`, `automate-me`, `authoring-a-skill`, `eval`, `session-pickup`, `show-me-your-work`, the review-bot triage reference.

From Matt Pocock's skills:

- `grilling` and `grill-with-docs` → `grill`. Facts are looked up directly. `domain-modeling` loads only when a term or decision is written down.
- `domain-modeling`, `to-spec`, `to-tickets`, `research`, `setup-matt-pocock-skills` → `setup-tracker`.
- Triage labels and the wayfinder sections are removed. Tickets gain a Proof line that the build's verify step must show.
- Not taken, because pstack owns the job: `tdd`, `diagnosing-bugs`, `prototype`, `codebase-design`, `code-review`, `pr`, `writing-for-agents`, and the rest.

New in mpstack: the route step (Interview or Build) ahead of everything else, the delegation plan, `tools/check.mjs`, `tools/upstream.mjs`, the `update-mpstack` runbook.
