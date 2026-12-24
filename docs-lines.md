# Doc changes the code workers asked for

## From skills
- `docs/playbooks-and-skills.md:7` → "The session-start note and the entry skill open one of these for work that needs it. They live in [`plugin/skills/empstack/playbooks/`](../plugin/skills/empstack/playbooks/), and each ends by naming the next."
- `docs/playbooks-and-skills.ko.md:7` → replace "진입 스킬이 작업마다 이 중 하나를 엽니다." with "이 절차가 필요한 작업이면 세션 시작 안내나 진입 스킬이 이 중 하나를 엽니다."
- `docs/playbooks-and-skills.md` and `.ko.md:121`, `prompt-overlay` row → Starts column: **You** or Claude / 사용자 또는 Claude, in the form the other listed skills use.
- same files :183, `tdd` row → "Step 4" becomes "Step 3" / "4단계" becomes "3단계".

## From tooling (docs/development.md is done; the Korean page needs the same)
- `docs/development.ko.md:35` → 모듈 테스트가 돌 수 없으면 버전 커밋이 실패함. 열린 릴리스 PR을 초안으로 바꾸면 멈추고, 다시 준비 상태로 바꾼 뒤 ship 워크플로를 재실행하거나 `ship`으로 올림. 이미 나간 릴리스는 되돌린 뒤 더 높은 버전으로 다시 릴리스함.
- `:37` → `--offline`은 로그인 없이 되는 부분(타입, 도구 매개변수, 오버레이 절감량)만 확인함. `.github/workflows/engine.yml`이 매일 최신 Claude Code로 돌리고, empstack이 기대는 것이 깨지면 실패함. 고친 뒤나 오버레이 표를 바꾼 뒤에는 `--offline --write`로 다시 기록함.
- `:47` → 훅 모듈이 배포된 Claude Code의 선언에 없는 것을 호출하지 않는지도 확인함.
- `:51` → `dev/ENGINE.json`에 기록된 절감량의 70% 아래면 경고함. 데스크톱 앱이 덧붙이는 텍스트는 재지 않음.
(match each page's own ending style)

## From fold (the paragraph starting "Its full text goes along once")
- `docs/features.md:149` → "Its full text goes along once, in a system message the API clears at the next user message, tool results included. So the model reads it whole for one step, and later requests carry only the note, which says that the text was shown and is gone."
- `docs/features.ko.md:149` → "전체 텍스트는 시스템 메시지로 한 번만 함께 가고, API가 다음 사용자 메시지(도구 결과 포함)에서 지웁니다. 그래서 모델은 한 단계 동안 전체를 읽고, 이후 요청에는 전문을 이미 보여 줬고 지금은 지워졌다고 알리는 메모만 남습니다."

## From guests (mirror each in docs/features.ko.md)
- `docs/features.md:218` → "The newest of each kind of model you have is also in the terminal's `/model` list, once it is connected, with your default, the one in use and any you gave a size; an older one works by name: …"
- `docs/features.md:224`, last sentence → "A GPT or Gemini subagent keeps to the window of the model its type stands for, except that with both connected a Gemini subagent compacts at GPT's smaller window (272k) unless the main conversation runs on Gemini."
- `docs/features.md:211`, "which empstack renews once a week" → "which empstack renews once a week and when you press `Connect`; a renewal that fails shows under the row and is tried again the next day"
- `docs/features.md:225`, add → "Drawing with `gpt` starts none of the MCP servers in your Codex configuration."

## From numbers (same in the Korean page)
- `docs/features.md:187` → "(also `sonnet`, `opus` and `fable`; `auto` or `default` is the size Claude Code picks for the model: 400k on most models with a 1M window, so compaction comes near 367k)". Korean page now says "모델 자체의 컨텍스트 크기".
- `docs/features.md:187` → add "A new minor version of a model takes the size of the one before it from its second session on."
- `docs/features.md:175` → "The size is the one Claude Code says it compacts at; until the model's first answer it is read from `autoCompactWindow` in settings (the model's own under `modelSettings` first)."
- `docs/features.md:321` → add "Amounts are worked out when shown, so a corrected price reaches past days too; days counted before this version whose transcripts are gone keep the amount they had."

## From skillcheck (same in the Korean page)
- docs/features.md, "A check took about 1 to 10 seconds and cost up to about $0.05." → "Those small skills took about 1 to 10 seconds and up to about $0.05 each. The cost grows with the text: by estimate about $0.14 per 100,000 characters with Opus, so about $0.30 for a skill the size of Anthropic's docx, and a changed skill is read whole again." (an estimate, not measured: 3.5 characters a token, $5 per million input tokens, output not counted; say "estimate")
- "Check not finished." bullet → add "A check that breaks off or runs out of time refuses the skill too."
- after "…skills folder is held to the same check." → "A script that lies directly in the skills folder belongs to no skill and is not checked. Before a skill's first check, the `.pyc` files in its `__pycache__` folders are deleted; Python makes them again."
- "…plain data, pictures and documents stay behind." → add "The result names the files held back because they may hold keys."

## From installs (docs/features.md:77-79 and the same places in docs/features.ko.md)
- "`uvx`/`poetry add` … are looked up" → add: "Updates such as `npm update` or `pnpm up`, `uv sync`, `poetry install`, and installs through `cmd /c` or `powershell -Command` count too."
- "A bare `npm install` looks up everything in the project's `package-lock.json`, or else what its `package.json` asks for." → "A bare install looks up everything its lock file pins (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`, `uv.lock` or `poetry.lock`, at the workspace's root too), or without one what `package.json` asks for. For a lock it cannot read, such as `bun.lockb`, a note says that its versions were not looked up."
- "When a list does not answer, the install goes on, a note says so, and no list is asked for 10 minutes." → "When a list does not answer for a package, the install goes on, a note names the package, and the others are still looked up."
- "a name without an exact version goes first to …, and a name they do not have is not sent on." → "A name without an exact version, an `@scope/name` and any PyPI name go first to `registry.npmjs.org`, `data.jsdelivr.com` or `pypi.org`, and a name they do not have is not sent on. Packages from a registry of your own, set by an option, `.npmrc`, `.yarnrc.yml` or pip's settings, are not looked up, and a note says so. A lock file's names go to `api.osv.dev` directly, except those it or your settings place at another registry."
- :77 and :79 → add: "Under data rules of your organization, such as HIPAA or zero data retention, no name is sent and `Check with VirusTotal` is not offered."

## From finish (docs/features.md; same in Korean)
- :26 → A turn that ends with open items in a plan its request wrote or advanced is sent back to finish, unless it ends by asking you something, started or messaged a nested session, or runs in plan mode; if you asked it to stop there, it says so in one line and leaves them open. So is a subagent that ends with an empty report or no `Status:` line.
- :30 → A request that leaves 20 or more new lines of code in the checkout, its subagents' and those written by a shell heredoc included, is sent back once to have a subagent that did not write them hunt for bugs in the change, and to fix each real one, minor ones included, test first. Code outside the project, under `.empstack/`, or gone by the end of the turn does not count. (The sentence about the brief stays.)
- after :36 → In `claude -p`, which prints only the last message, the bug review, the `simplify` reminder and the reply-language check do not run.
- :38 → The lead's checks wait while a subagent, or any background work started in that request, still runs, a command Claude Code moved to the background by itself included.
- "Reply-language check" → A text you asked for in English or another language, or a translation, is left as it is.
- near :351 → A check that fails is skipped so your work goes on; a notice says so once a session, and `hook-errors.log` in the plugin's data folder holds the reason. (`EMPSTACK_DEBUG` is gone.)

## From board
- `docs/features.md:307` → list `sidebar` and `sidebar language` first; for transcripts write "`transcripts` (`days kept`, written as `cleanupPeriodDays`, and `days kept, desktop app`, written as `desktopSessionCleanupPeriodDays`: a desktop app chat goes only once older than both, and 0 is no limit)"; add "`cli update` shows in red why the last update failed."
- `:311` → add "A line in the file that does not read stays as you wrote it and shows in red with the value in force, model sizes included."
- `:313` → "`untouched` comments the line out and leaves the desktop configs as they are now; `off` puts the servers back."
- `:319` → replace "With Korean set as the reply language, it is in Korean." with "`sidebar language` sets its language (`english`, `korean`); `auto` follows Claude Code's `language` setting, else the reply language. What you opened, the tab and `Detail` come back with the conversation."
- `:333` → add "A `claude -p` run never edits a desktop config."
- `docs/features.ko.md:295` → transcripts: "`대화 기록`(`cleanupPeriodDays`로 쓰는 `보관 일수`, `desktopSessionCleanupPeriodDays`로 쓰는 `보관 일수, 데스크톱 앱`. 데스크톱 앱 대화는 두 기간이 모두 지나야 지워지고 0은 기한 없음)"; `untouched`: "`untouched`는 줄을 주석 처리하고 데스크톱 설정은 지금 상태로 둡니다. 되돌리려면 `off`를 씁니다."; last sentence: "`sidebar language`로 사이드바 언어를 정합니다(`english`, `korean`). `auto`는 Claude Code의 `language` 설정을, 없으면 답변 언어를 따릅니다. 펼친 목록, 탭, `Detail`은 대화마다 기억합니다."; label errors: `(unreadable)` shows as `(읽을 수 없음)`, `no switch` as `스위치 없음`, `untouched` as `손대지 않음`.
- `docs/features.ko.md:309` → add "`claude -p` 실행은 데스크톱 설정 파일을 고치지 않습니다."

## From loop (same in Korean)
- `README.md:62` → "You need Claude Code 2.1.334 or newer and Node.js 22.18 or newer, and on Windows Git for Windows, whose Git Bash the shell hooks use." (keep the Python sentence)
- `docs/features.md:18` → "Stage 1: a call that failed 3 times with the same input, with no successful tool call and no message from you in between, is refused on the next try, at once and with no model call."
- The bug review can run a second time when the fixes after the first one come to 20 or more new lines; say so where the docs say it is asked for once.

## Later changes (these win over the lines above)
- docs/features.md:269 -> A `claude -p` an agent runs in Bash or PowerShell, also through `cmd /c`, `winpty` or `Start-Process`, must name `--model` and `--effort`, or it is refused, because it would run on your account's default model however small the job. A call that only prints help or the version passes, and so does one whose options stand in a shell variable, which empstack cannot read.
- docs/features.ko.md:267 -> 에이전트가 Bash나 PowerShell에서 `claude -p`를 실행할 때(`cmd /c`, `winpty`, `Start-Process`를 거친 호출 포함) `--model`과 `--effort`를 적지 않으면 거부합니다. 적지 않으면 아무리 작은 일이라도 계정의 기본 모델로 돌기 때문입니다. 도움말이나 버전만 출력하는 호출과, 옵션이 셸 변수에 들어 있어 empstack이 읽을 수 없는 호출은 통과합니다.
- docs/features.md:273 -> A desktop-app session started with `start_session` and no `model` is refused at most once per request, since it would run on your model however small its job; sending it again, also reworded, starts it on yours. A cloud session is not refused, since the app ignores the model there.
- docs/features.ko.md:271 -> 데스크톱 앱에서 `start_session`을 `model` 없이 부르면 요청마다 많아야 한 번 거부됩니다. 아무리 작은 일이어도 내 모델로 돌기 때문입니다. 다시 보내면 문구가 조금 달라도 내 모델로 시작됩니다. 클라우드 세션은 앱이 모델 지정을 무시하므로 거부하지 않습니다.
- docs/features.md:255 -> By default the lead states its delegation plan in one sentence and spawns. With `subagent approval: on` in the switchboard, the first subagent waits for your yes after the plan. A dialog names the model that subagent will run on, and a model you pick there holds for reviewers too.
- docs/features.ko.md:255 -> 기본값에서는 리드가 위임 계획을 한 문장으로 말하고 바로 서브에이전트를 띄웁니다. 스위치 모음집에서 `subagent approval: on`으로 두면 첫 서브에이전트는 계획을 보여 주고 사용자가 승인한 뒤에야 뜹니다. 확인 창은 그 서브에이전트가 실제로 돌 모델을 보여 주고, 거기서 고른 모델은 검토용 서브에이전트에도 적용됩니다.
- docs/features.md:26 -> A turn that ends with open items in a plan its request wrote or advanced is sent back to finish, unless it ends on a question (one more sentence or a list of sources may follow it), started or messaged a nested session, or waits for a command or subagent it started, also when a report or a note of the desktop app comes in meanwhile. If the work is done and only the plan was not ticked, Claude updates the plan and does not write its answer again. A subagent that ends with an empty report or no `Status:` line is sent back too.
- docs/features.md:30 -> (after the first sentence) Where Claude may start no subagents, it hunts with the same brief itself.
- docs/features.md:96 -> (after the first sentence) Once per limit window it also hears that the plan's 5-hour or week use passed 80%, and when it resets.
- docs/features.md:175 -> (last sentence) The meter shows where Claude Code really compacts, about 33k before the autocompact size: a size of 300k compacts at 267k. The size comes from `autoCompactWindow` in settings (the model's own under `modelSettings` first).
- docs/features.md:175 -> (new paragraph after it) When the plan's 5-hour or week use passes 80%, Claude hears it once per limit window in one line, `Plan use: 83% of the 5-hour limit, resets 19:00.`, beside a prompt, after a playbook it reads or after a step it finishes, also with adaptive autocompact off.
- docs/features.md:179 -> (new last sentences) If a message of yours comes in first, Claude answers it and `next` is not sent. If a subagent's report or another session's message takes a turn first, `next` still comes and says that it may be done already.
- docs/features.md:181 -> (last sentence) Within one request it compacts again only once 100k tokens came in since the last compaction, so the lead cannot loop.
- docs/features.md:183 -> `/empstack-adaptive-autocompact 400k` sets the autocompact size of this session alone (it compacts about 33k before it), `400k once` holds only until the next compaction, and `default` puts it back.
- docs/features.md:187 -> `haiku autocompact: 200k` (also `sonnet`, `opus` and `fable`; `auto` or `default` is the model's own context window) sets the autocompact size of that model's sessions and subagents; they compact about 33k before it.
- docs/features.md:191 -> The summary is written as a handoff that leaves out what an earlier summary held and nobody needs any more: finished work whose result is in files or commits, superseded plans and repeated tool details. After it the model is told which skills and playbooks to reread and where the full transcript is.
- docs/features.md:203 -> A size at the end of a value, as in `verifier: haiku 150k` or `feature: auto 150k`, sets the autocompact size of that switch's subagents, which compact about 33k before it: empstack registers a copy of `worker` with that `autoCompactWindow` and runs the spawn on it.
- docs/features.md:224 -> `gpt-6-luna autocompact: 200k`, `gemini-3.8-flash autocompact: 200k`: the autocompact size of sessions and subagents on that model, from the next session; they compact about 33k before it.
- docs/playbooks-and-skills.md:52 -> Sets the autocompact size of this session alone when you ask in words ("set this session's autocompact to 350k"), or puts it back; it compacts about 33k before the size.
- docs/features.ko.md:26 -> 그 요청에서 쓰거나 진행한 계획에 항목이 남은 채 끝나는 턴은 마저 끝내도록 돌려보냅니다. 질문으로 끝난 턴(뒤에 한 문장이나 출처 목록이 더 와도 됩니다), 중첩 세션을 시작하거나 그 세션에 메시지를 보낸 턴, 띄워 둔 명령이나 서브에이전트를 기다리는 턴은 뺍니다. 기다리는 동안 다른 보고나 데스크톱 앱의 알림이 와도 같습니다. 일은 끝났고 계획만 체크하지 않았다면 계획만 고치고 답은 다시 쓰지 않습니다. 빈 보고나 `Status:` 줄 없는 보고로 끝나는 서브에이전트도 돌려보냅니다.
- docs/features.ko.md:30 -> (첫 문장 뒤) 서브에이전트를 띄울 수 없으면 같은 브리프로 Claude가 직접 찾습니다.
- docs/features.ko.md:96 -> (문장 뒤) 요금제의 5시간·주간 한도를 80% 넘게 쓰면 한도 구간마다 한 번, 쓴 비율과 초기화 시각도 알려 줍니다.
- docs/features.ko.md:175 -> (마지막 문장) 미터기는 Claude Code가 실제로 압축하는 지점을 보여 주며, 자동 압축 크기보다 약 33k 앞입니다. 크기가 300k면 267k에서 압축합니다. 크기는 settings의 `autoCompactWindow`에서 읽고, `modelSettings`에 모델별 값이 있으면 그 값을 먼저 씁니다.
- docs/features.ko.md:175 -> (그 뒤 새 문단) 요금제의 5시간·주간 한도를 80% 넘게 쓰면 한도 구간마다 한 번 `Plan use: 83% of the 5-hour limit, resets 19:00.` 한 줄을 Claude에게 알립니다. 프롬프트 옆이나 playbook을 읽은 뒤, 작업 목록의 단계를 마친 뒤에 붙고, adaptive autocompact를 꺼도 나옵니다.
- docs/features.ko.md:179 -> (끝에 새 문장) 그 전에 사용자의 메시지가 들어오면 그 메시지에 답하고 `next`는 보내지 않습니다. 서브에이전트의 보고나 다른 세션의 메시지가 먼저 한 턴을 돌면 `next`는 그대로 가되, 이미 끝난 일일 수 있다는 말을 붙입니다.
- docs/features.ko.md:181 -> (마지막 문장) 요청 하나 안에서는 마지막 압축 뒤로 100k 토큰이 더 쌓였을 때만 다시 압축해서 리드가 루프에 빠지지 않습니다.
- docs/features.ko.md:183 -> `/empstack-adaptive-autocompact 400k`는 이 세션만의 자동 압축 크기를 정하고(실제 압축은 약 33k 앞), `400k once`는 다음 압축까지만 유지하며, `default`는 되돌립니다.
- docs/features.ko.md:187 -> `haiku autocompact: 200k`(`sonnet`, `opus`, `fable`도 같고, `auto` 또는 `default`는 모델 자체의 컨텍스트 크기)는 그 모델로 도는 세션과 서브에이전트의 자동 압축 크기입니다. 실제 압축은 이보다 약 33k 앞에서 일어납니다.
- docs/features.ko.md:191 -> 요약을 인계서 형식으로 쓰게 하고, 앞선 요약에 있던 것 중 결과가 파일이나 커밋에 남은 끝난 일, 바뀐 계획, 되풀이된 도구 세부는 빼게 합니다. 압축 뒤에는 다시 읽을 스킬과 플레이북, 전체 기록 위치를 알려 줍니다.
- docs/features.ko.md:203 -> 값 끝에 크기를 붙이면(`verifier: haiku 150k`, `feature: auto 150k`) 그 스위치의 서브에이전트가 쓰는 자동 압축 크기가 되고, 실제 압축은 이보다 약 33k 앞에서 일어납니다.
- docs/features.ko.md:224 -> `gpt-6-luna autocompact: 200k`, `gemini-3.8-flash autocompact: 200k`: 그 모델로 도는 세션과 서브에이전트의 자동 압축 크기이며, 다음 세션부터 적용됩니다. 실제 압축은 이보다 약 33k 앞에서 일어납니다.
- docs/playbooks-and-skills.ko.md:52 -> 말로 요청하면 이 세션만의 자동 압축 크기를 정하거나 되돌립니다. 실제 압축은 이보다 약 33k 앞에서 일어납니다.
- docs/features.md:297 -> "... what this turn opened (with the Read tool, the Skill tool or a shell command that prints the file; it stays until your next request) ..."
- docs/features.ko.md:289 -> "... 이번 턴에 연 것(Read, Skill 도구나 파일을 출력하는 셸 명령으로 연 것이며, 다음 요청 전까지 남습니다) ..."
- docs/features.md:301 -> add "When the command changed to another folder first, the tokens show once the run ends."
- docs/features.ko.md:293 -> add "명령이 먼저 다른 폴더로 옮겨 간 경우에는 실행이 끝난 뒤에 토큰이 보입니다."
- docs/features.md:56 -> after "when its code or instructions change.": A script that lies directly in the skills folder is read as a skill of one file.
- docs/features.md:63 -> after "the advised choice.": When Claude itself calls the skill, that call is refused at once and Claude goes on without it. The question stays open, and your answer counts for the next call. A skill you type as `/name` waits for your answer.
- docs/features.md:67 -> "Not fully checked" also covers a SKILL.md that could not be read; the question then says that harm cannot be ruled out.
- docs/features.md:71 -> `Turn this skill off` renames its `SKILL.md` to `SKILL.md.off` (a single script to `<file>.off`), so no agent loads it. And as the last sentence: Reading, copying, moving, editing or deleting the folder is not a run.
- docs/features.ko.md:56 -> "코드나 지시문이 바뀌면 다시 읽습니다." 뒤에: skills 폴더에 바로 놓인 스크립트는 파일 하나짜리 스킬로 읽습니다.
- docs/features.ko.md:63 -> 문단 끝에: Claude가 스스로 스킬을 부르면 그 호출은 바로 거절하고, Claude는 스킬 없이 계속합니다. 질문은 열려 있고, 답은 다음 호출부터 적용됩니다. `/이름`으로 직접 입력한 스킬은 답을 기다립니다.
- docs/features.ko.md:67 -> `SKILL.md`를 읽지 못한 경우도 "다 확인하지 못함"에 들고, 질문에 해로운지 알 수 없다고 나옵니다.
- docs/features.ko.md:71 -> `이 스킬 끄기`는 `SKILL.md`를 `SKILL.md.off`로(스크립트 하나면 `<파일>.off`로) 바꿉니다. 문단 끝에: 폴더를 읽거나 복사하거나 옮기거나 고치거나 지우는 명령은 실행으로 보지 않습니다.
- docs/features.md:147 -> "... other than an error or a command line any part of which prints a file (such as `cat` or `sed -n`, unless its output reads as a log), ..."
- docs/features.ko.md:147 -> "... 오류와, 어느 한 부분이라도 파일을 출력하는 명령줄(`cat`, `sed -n` 등. 단 출력이 로그 형태면 접음)만 빼고, ..."
- docs/features.md, new line where test runs are described (nothing is there now) -> "empstack adds one line to Claude Code's hook environment file so that test runs keep their output, and while it is there PowerShell commands do not get variables other hooks set in that file."
- docs/development.md:44 -> Times every hook per event over a 3 MB transcript, the hooks module's checks included, against a git revision.
- docs/development.md:54 -> append: `run` and `probe` take an exact model id, and `judge` names no winner before 10 complete pairs of one setup.
- docs/development.md:59 -> Times the finish check on one long synthetic transcript, for this tree and a git revision in turns, prints median and p90, and says whether both give the same answer.
- docs/development.ko.md:43 -> 3MB 대화 기록으로 훅 모듈의 검사까지 이벤트마다 훅 시간을 재어 git 리비전과 비교
- docs/development.ko.md:53 -> 덧붙임: `run`과 `probe`는 정확한 모델 ID만 받고, `judge`는 같은 설정의 완전한 쌍이 10개가 되기 전에는 판정하지 않음
- docs/development.ko.md:59 -> 긴 합성 대화 기록 하나로 마무리 점검 시간을 지금 트리와 git 리비전에서 번갈아 재어 중앙값과 p90을 보여 주고, 둘의 답이 같은지 알려 주는 도구
