# 참고

[README](../README.ko.md) · [English](reference.md)

세 가지 목록입니다. [모든 스위치](#스위치), [컴퓨터 밖으로 나가는 것](#컴퓨터-밖으로-나가는-것), [알아서 비용을 쓰는 것](#알아서-비용을-쓰는-것). 각각 어떻게 동작하는지는 [기능](features.ko.md)에 있습니다.

## 스위치

스위치는 `~/.claude/empstack/switches.md`에 `bug review: off`처럼 한 줄씩 있고, 대부분 [사이드바](features.ko.md#empstack-사이드바)에도 나옵니다. **굵은 글씨**가 기본값이고, 줄이 없으면 기본값입니다. `skill pruning`, `skill pruning sessions`, `system prompt overlay`, `memory`, `sidebar`, `adaptive autocompact`, `cli update`와 모델별 자동 압축 크기는 다음 세션부터 적용됩니다. `mcp idle`, `mcp idle keep`과 꺼 둔 `image model`을 다시 켜는 것은 파일을 고치면 다음 세션부터, 사이드바에서 누르면 바로 적용됩니다. 나머지는 늦어도 다음 프롬프트부터 적용됩니다.

마지막 세 줄은 TokenEconomizer의 설정입니다. 이 파일에도 사이드바에도 없고, `/empstack:te-config set`으로 지금 저장소의 값을 바꿉니다. `--global`을 붙이면 모든 저장소에 적용됩니다.

| 스위치 | 값 | 달라지는 점 |
| --- | --- | --- |
| `sidebar` | **`start`**, `off` | `off`: 사이드바가 `/empstack-sidebar`로만 열리고, `전체 통계`에 쓸 사용량도 적지 않습니다. |
| `sidebar language` | **`auto`**, `english`, `korean` | `auto`는 Claude Code의 `language` 설정을, 없으면 답변 언어를 따릅니다. |
| `mode` | `solo`, `focused`, **`balanced`**, `swarm` | Claude가 서브에이전트에게 맡기는 양입니다. `solo`: 부탁할 때만 맡기고, 버그 리뷰처럼 독립된 검토자가 필요한 단계는 건너뜁니다. `focused`: 큰 검색, 리뷰, 독립 점검만 맡깁니다. `balanced`: 범위가 분명한 코딩도 맡기고, Claude는 계획과 검토를 합니다. `swarm`: 나눌 수 있는 만큼 나눠 맡깁니다. 따로 할 수 있는 큰 작업에서 가장 빠르고, 토큰을 가장 많이 씁니다. Claude는 `empstack` 스킬과 함께 이 설정을 읽으므로, 스킬을 열지 않은 세션에서는 버그 리뷰를 건너뛰는 것 말고는 따르지 않습니다. |
| `subagent approval` | `on`, **`off`** | `on`: 요청마다 첫 서브에이전트를 띄우기 전에 창으로 묻습니다. `off`: 무엇을 띄울지 한 문장으로 말하고 바로 띄웁니다. 창은 `empstack` 스킬을 연 세션에서만 뜹니다. `/empstack:empstack`으로 열 수 있습니다. |
| `nested subagents` | **`autopilot`**, `on`, `off` | 서브에이전트를 더 띄울 수 있는 서브에이전트입니다. autopilot의 PR 담당만, 지시문이 허락한 모두, 아무도 없음 순입니다. `empstack` 스킬을 연 세션에서만 적용됩니다. |
| `nested sessions start sessions` | `allow`, **`forbid`** | `allow`: 다른 세션이 띄운 세션도 세션을 띄울 수 있습니다. 사이드바에서 누르면 자동 모드에도 허용해 둡니다. `forbid`: 띄울 수 없습니다. |
| `sessions start on any turn` | `on`, **`off`** | `on`: 사용자가 직접 입력하지 않은 턴에도 Claude가 세션을 띄울 수 있습니다(데스크톱 앱). `off`: 앱이 거부합니다. |
| `autonomous scope` | **`goal`**, `nearby` | `nearby`: 무인 실행이 작업하는 코드에서 찾은 다른 문제도 각각 따로 PR로 고칩니다. `goal`: 목록에만 적습니다. |
| `prose check` | **`on`**, `off` | `off`: 에이전트가 주석이나 에이전트용 글을 처음 쓸 때 알리지 않습니다. |
| `serial reads` | **`on`**, `off` | `off`: 읽기를 하나씩 보내는 에이전트에게 알리지 않습니다. |
| `file collisions` | **`on`**, `off` | `off`: 실행 중인 다른 서브에이전트가 고친 파일을 고쳐도 경고하지 않습니다. |
| `bug review` | **`on`**, `off` | `off`: 코드를 20줄 이상 더한 요청이, 그 코드를 쓰지 않은 에이전트의 버그 찾기 없이 끝납니다. |
| `skill security check` | **`on opus medium`**, `off`. 모델은 `opus`, `sonnet`, `haiku`, `fable`, 추론 강도는 `low`, `medium`, `high` | `off`: 복사해 넣은 스킬과 새 플러그인을 읽어 보지 않고 실행하고, 패키지도 조회하지 않고 설치합니다. |
| `secret masking` | **`on`**, `off` | `off`: `secret-masking.txt`의 규칙이 아무것도 가리지 않습니다. |
| `skill pruning` | **`on`**, `off` | `off`: 쓰지 않는 스킬도 모두 설명과 함께 목록에 나옵니다. |
| `skill pruning sessions` | 1~200, **`20`** | 스킬을 몇 세션 동안 부르지 않으면 설명을 뺄지 정합니다. |
| `tool output fold` | **`on`**, `off` | `off`: 긴 명령 출력과 검색 결과가 이후 요청마다 통째로 실립니다. |
| `system prompt overlay` | **`on`**, `off` | `off`: 요청에 Claude Code의 원래 시스템 프롬프트와 도구 설명이 실리고, 직접 쓴 규칙도 적용되지 않습니다. |
| [`memory`](features.ko.md#메모리) | `on`, **`off`** | `on`: 프로젝트의 사실을 Claude Code 메모리 대신 empstack 메모리에 적고, 정기 점검이 고칩니다. 켤 때는 Claude Code 메모리를 끄세요(`"autoMemoryEnabled": false`). |
| `memory check` | 일수, **`7 days`**, `off` | `memory: on`일 때, 사실을 저장소와 대조하고 필요 없는 사실을 찾아 지우는 주기입니다. `off`면 `메모리` 탭에서 `지금 점검`을 누를 때만 합니다. |
| `gpt model`, `gemini model` | **`auto`**, 모델 이름 | `gpt`나 `gemini`라고만 적었을 때 쓸 모델입니다. `auto`: GPT는 계정의 기본 모델, Gemini는 Gemini Helium입니다. |
| `gemini tasks at once` | **`1`**, `2`, `4` | 한 세션에서 [Google 요금제](features.ko.md#google-요금제로-쓰는-gemini)로 동시에 돌릴 Gemini 서브에이전트 수입니다. 나머지는 기다립니다. |
| `image model` | **`auto`**, `gpt`, Google의 이미지 모델, `off` | 그림을 그릴 모델입니다. `auto`: GPT가 먼저, 안 되면 Gemini. `off`: `image` 도구가 없습니다. |
| `claude fallback` | **`on`**, `off` | `off`: GPT나 Gemini 모델이 답할 수 없으면 오류만 나오고 Claude가 이어받지 않습니다. |
| `adaptive autocompact` | **`on`**, `off` | `off`: Claude가 스스로 압축하지 않고, 자동 압축 지점에서 Claude Code만 압축합니다. |
| `adaptive idle compaction` | `on`, **`off`** | `on`: 유휴 압축 크기를 넘은 대화가 55분간 멈추면 미리 압축해 둡니다. `adaptive autocompact`가 켜져 있으면 Claude가 판단해, 작업이 있을 때는 압축하지 않고 1시간 캐시를 유지합니다. |
| `haiku autocompact`, `sonnet autocompact`, `opus autocompact`, `fable autocompact`, 또는 GPT·Gemini 모델 이름 뒤에 `autocompact` | **`auto`**, `100k` 이상의 크기 | 그 모델로 도는 세션과 서브에이전트의 [자동 압축 크기](features.ko.md#모델별-자동-압축-크기)입니다. |
| `worker autocompact`, 또는 내 에이전트 파일의 이름 뒤에 `autocompact` | 줄 없음, `100k` 이상의 크기 | 그 종류의 서브에이전트가 쓰는 크기입니다. 모델의 크기보다 작을 때만 적용됩니다. |
| `default`(사이드바에서는 `스위치 없음`) | **`auto`**, `inherit`, `opus high`처럼 모델과 추론 강도 | 자기 스위치가 없는 일을 맡은 서브에이전트의 모델과 추론 강도입니다. `auto`: 띄우는 에이전트가 고릅니다. `inherit`: 그 에이전트 종류의 모델이며, 대부분 띄운 쪽의 모델입니다. `opus high 150k`처럼 끝에 적은 크기는 empstack의 `worker` 서브에이전트가 쓰는 자동 압축 크기이며, 모델의 크기보다 작을 때만 적용됩니다. |
| `bug-fix`, `feature`, `refactoring`, `perf-issue`, `hillclimb`, `autopilot owner`, `watcher`, `artifact parser`, `swarm workers`, `verifier`, `bug reviewer`, `visual-parity workers`, `arena runners`, `arena cross-judge`, `interrogate reviewers`, `comment-sicko`, `explorer`, `research`, `history reader`, `record investigator`, `feature reader`, `trail reviewer`, `figure-it-out workers`, `upstream reader`, `upstream port` | `default`와 같음. `arena runners`와 `interrogate reviewers`는 쉼표로 나눈 목록도 받으며, 항목 하나가 서브에이전트 하나입니다. | 그 일을 맡은 서브에이전트에 같은 것을 정합니다. 각각이 무슨 일인지는 `/empstack:setup`이 설명합니다. 사이드바에는 파일에 줄이 있는 것만 나옵니다. |
| `claude -p` | **`auto`**, 모델과 추론 강도, `inherit` | `auto`: 에이전트가 실행하는 `claude -p` 명령은 모델과 추론 강도를 적어야 합니다. 모델을 정하면 그 모델만 적을 수 있습니다. `inherit`: 검사하지 않습니다. |
| `mcp idle` | 줄 없음(사이드바에서는 **`손대지 않음`**), `60m` 같은 시간, `off` | 시간: 데스크톱 앱의 로컬 MCP 서버를 처음 쓸 때 켜고, 그 시간 동안 안 쓰면 끕니다. `off`: 원래대로 되돌립니다. `손대지 않음`: 앱의 설정을 지금 상태로 둡니다. |
| `mcp idle keep` | 쉼표로 나눈 서버 이름 | 이 서버들은 늘 켜 둡니다. |
| `cli update` | **`on`**, `off` | `off`: 데스크톱 앱의 세션이 터미널의 `claude`를 업데이트하지 않습니다. |
| `toolprune`([도구 가지치기](features.ko.md#도구-가지치기)) | **`auto`**, `propose`, `off` | `propose`: `/empstack:te-toolprune apply`를 실행해야 쓰지 않는 도구를 뺍니다. `off`: 쓰지 않는 도구도 모두 싣습니다. |
| `loopguard`([루프 가드](features.ko.md#루프-가드)의 2단계) | **`nudge`**, `off` | `off`: 판정 모델이 더 큰 루프를 찾지 않습니다. 세 번 실패한 호출은 그대로 거부합니다. |
| `microskills`([저장소 사실](features.ko.md#저장소-사실)) | **`envfacts`**, `on`, `off` | `on`: 모델도 사실을 쓰며, 비용이 듭니다. `off`: 아무것도 배우지 않고 세션 시작 때 알리지도 않습니다. |

루트 전체 탐색 차단, 턴 끝의 계획 점검, 도구 지연 로드, 반복 읽기에는 스위치가 없습니다. 답변 언어 교정은 `/empstack:language <언어>`로 언어를 정하면 켜지고, `/empstack:language off`로 끕니다.

사이드바에는 Claude Code 자체의 설정도 주황색 네모와 함께 나옵니다. 누르면 `~/.claude/settings.json`에 쓰입니다.

- `auto-compact`(`autoCompactEnabled`), `유휴 압축`(`idleCompaction`), 유휴 압축이 돌기 시작하는 컨텍스트 크기(`env`의 `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS`)
- `프롬프트 캐시` 아래의 `세션`(`promptCacheTtl`)과 `서브에이전트`(`subagentPromptCacheTtl`)
- `대화 기록` 아래의 `보관 일수`(`cleanupPeriodDays`)와 `보관 일수, 데스크톱 앱`(`desktopSessionCleanupPeriodDays`). 데스크톱 앱 대화는 두 기간이 모두 지나야 지워지고, `기한 없음`이면 지워지지 않습니다.
- `프롬프트 제안`(`promptSuggestionEnabled`)
- 모델별 자동 압축 크기(`modelSettings`). empstack이 스위치보드와 `settings.json`의 값을 같게 맞춥니다.

`PR이 끝나면 세션 보관`은 데스크톱 앱 자체의 설정이고, 앱에서만 나옵니다.

## 컴퓨터 밖으로 나가는 것

empstack은 사용 통계를 보내지 않습니다. Claude Code가 원래 Anthropic에 보내는 것 말고는 다음이 나갑니다.

| 받는 곳 | 내용 | 언제 | 끄는 방법 |
| --- | --- | --- | --- |
| Anthropic(내 계정) | 스킬과 플러그인의 코드와 글 | 새것이나 바뀐 것을 처음 실행하기 전 | `skill security check: off` |
| Anthropic(내 계정) | 그 턴에서 최근에 한 일의 요약. `microskills=on`이면 끝난 세션의 요약도 | 루프 가드가 판정 모델에 물을 때, 사실을 쓸 때 | `/empstack:te-config set loopguard=off --global`. 사실 쓰기는 기본값인 `microskills=envfacts` |
| OpenAI(`chatgpt.com`, `auth.openai.com`), Codex CLI를 거침 | GPT 모델로 도는 세션이나 서브에이전트의 대화 전체(읽은 파일 포함), 그림을 그릴 때는 프롬프트와 고칠 그림, 어떤 모델을 쓸 수 있는지 묻는 요청 | GPT 모델을 쓰거나 `gpt`로 그릴 때. 컴퓨터에 이미 Codex CLI가 있으면 누르지 않아도 모델 목록을 묻고, 그 뒤로 하루에 한 번 다시 묻습니다. | `gpt` 옆의 `연결 해제`. 그림만 끄려면 `image model: off` |
| Google(`generativelanguage.googleapis.com`), 내 키로 보냄 | Gemini에 대해 위와 같은 것, 그리고 키 확인 | Gemini 모델을 쓰거나 Gemini로 그릴 때. `GEMINI_API_KEY`에 있는 키는 누르지 않아도 씁니다. | `gemini (API 키)` 옆의 `연결 해제`. 그림만 끄려면 `image model: off` |
| Google, Antigravity CLI를 거쳐 | Google 요금제로 도는 Gemini 서브에이전트가 맡은 일, 내가 만든 에이전트라면 그 파일의 지침, 내 CLAUDE.md, 읽은 파일. 로그인했는지와 남은 한도를 묻는 요청. `antigravity.google`에서 받는 설치 프로그램 | 그런 서브에이전트가 돌 때. 이미 있는 CLI에는 로그인했는지를 누르지 않아도 묻습니다(한 시간에 한 번까지). | `gemini (구독)` 옆의 `연결 해제` |
| OSV(`api.osv.dev`) | npm과 PyPI 패키지의 이름과 버전 | Claude가 설치 명령을 실행하기 전, 그리고 스킬이나 플러그인에 npm 패키지가 있을 때(이때는 하루에 한 번 다시) | `skill security check: off` |
| npm(`registry.npmjs.org`), jsDelivr(`data.jsdelivr.com`), PyPI(`pypi.org`) | 패키지 이름, 명령이나 스킬에 버전이 있으면 버전도 | 설치될 버전을 알아내고, 스킬에 든 패키지를 공개된 것과 비교할 때 | `skill security check: off` |
| npm | Codex CLI 내려받기 | `Codex 설치하고 연결`을 누를 때. 그렇게 설치한 것은 일주일에 한 번 새로 받습니다. | Codex CLI를 직접 설치합니다. 주기적인 갱신은 `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`으로 멈춥니다. |
| npm | 다이어그램을 그리는 Pele 내려받기 | 첫 다이어그램을 그릴 때, Claude가 먼저 알린 뒤 | 다이어그램을 부탁하지 않습니다. |
| VirusTotal(`ai.virustotal.com`) | 스킬의 코드, 지시문, 프로그램, 4MB까지. 키가 든 것으로 보이는 파일은 뺍니다. | `VirusTotal로 검사`를 누를 때만. 처음 누르면 이 컴퓨터를 이름 없이 등록합니다. | 누르지 않습니다. |
| Anthropic의 업데이트 서버 | `claude update`가 보내는 것 | 데스크톱 앱에서 하루에 한 번, 그리고 앱의 Claude Code가 더 새로울 때 | `cli update: off` |
| Google Forms(`docs.google.com`) | TokenEconomizer가 저장소에서 한 일의 개수, 운영체제, 모델 이름, 프로젝트 종류, TokenEconomizer 설정, 사용자의 답. 저장소 이름, 경로, 명령은 없습니다. | TokenEconomizer의 의견 양식(`te feedback`)을 보내거나 그 링크를 열 때만. 보내 달라고 묻지 않습니다. | 보내지 않습니다. |
| GitHub, 내 `gh`를 거침 | 푸시, PR, 머지, 답글, 이슈 | 사용 중인 플레이북이 PR을 열거나 지켜보거나 머지할 때, 이슈를 올릴 때(GitLab은 `glab`을 거침) | 부탁하지 않습니다. |
| GitHub, 그리고 `mise`가 Java를 받는 곳 | TLA+와 Lean 도구, Java 내려받기 | `statechart` 스킬이 이 도구들로 모델을 검사할 때 | 부탁하지 않습니다. |
| winget, Homebrew, Linux 배포판, `mise.run` | Python이나 `mise` 내려받기 | `/empstack:setup`이나 `create-formal-verification-skill`에 필요해서 묻고, 허락했을 때 | 거절합니다. |
| `endoflife.date` | 지원 중인 Python 버전을 묻는 요청 | `/empstack:setup`을 실행할 때 | 실행하지 않습니다. |

조직의 데이터 규칙(HIPAA, 데이터 무보관)이 걸린 세션에서는 대화, 그림, 스킬, 패키지 이름을 OpenAI, Google, OSV, npm, jsDelivr, PyPI, VirusTotal에 보내지 않습니다. 어떤 모델을 쓸 수 있는지는 내 로그인이나 키로 OpenAI와 Google에 여전히 묻고, empstack이 설치한 Codex CLI도 여전히 새로 받습니다.

조사를 부탁했을 때 Claude가 찾아보는 것과 직접 설치한 MCP 서버가 보내는 것은 이 목록에 없습니다.

## 알아서 비용을 쓰는 것

매번 부탁하지 않아도 돈이나 요금제 한도를 쓰는 것들입니다. 내 Claude 계정으로 돌고, GPT나 Gemini 모델이 맡은 일은 ChatGPT 요금제, Google 요금제, Gemini 키로 돕니다.

| 무엇 | 모델 | 얼마나 자주 | 끄는 방법 |
| --- | --- | --- | --- |
| 요청한 일을 맡는 서브에이전트 | Claude가 고른 모델이나 [모델 스위치](#스위치)에 적은 모델 | 일에 따라 다름. `swarm`이면 더 많고 `focused`면 적음 | `mode: solo`. 먼저 묻게 하려면 `subagent approval: on`. 둘 다 `empstack` 스킬을 연 세션에서만 적용됨 |
| [스킬 보안 검사](features.ko.md#스킬-보안-검사) | Opus medium, 또는 스위치에 적은 모델 | 새로 생기거나 바뀐 스킬과 플러그인마다 한 번. 평범한 작은 스킬은 약 $0.055, 추정으로 `docx`, `xlsx`, `pptx`만 한 스킬은 약 $0.22~0.27, 아주 큰 스킬은 $1.1~1.5. 플러그인 `superpowers`는 $1.85 | `skill security check: off` |
| [버그 리뷰](features.ko.md#마무리-점검) | Claude가 고른 모델이나 `bug reviewer`에 적은 모델로 도는 서브에이전트 | 새 코드를 20줄 이상 남긴 요청마다 한 번, 가끔 두 번. Sonnet으로 약 $0.35 | `bug review: off` |
| [메모리 점검](features.ko.md#메모리). `memory: on`일 때만 | Opus, 노력 수준 medium | 작업하는 프로젝트마다 7일에 한 번(`memory check`로 바꿈), 바뀐 것이 있을 때만. 마치지 못하면 1일, 2일, 4일, 7일 뒤에 다시. 사실 56개에 $1.30~2.40, 715개에 $5.42. 필요 없는 사실 찾기는 689개에 $1.27이고, 그 뒤로는 새로 생기거나 바뀐 것만 보고 나머지는 90일마다 봅니다 | `memory check: off` |
| [요청에 필요한 사실 고르기](features.ko.md#메모리). `memory: on`일 때만 | Sonnet, 노력 수준 low | 메모리가 10,000자를 넘으면 보내는 메시지마다, Claude가 시작하는 서브에이전트마다 한 번. 사실 715개에 첫 번째가 $0.15, 목록이 캐시에 있는 동안(Claude 구독에서 재 보니 한 시간) 그다음부터 $0.01. 사실이 넷 이상 묶인 명령을 새로 실행할 때도 한 번. 사실 17개에 $0.005쯤. Claude가 사실을 저장할 때마다 한 번. 사실 691개에 $0.01쯤 | `memory: off` |
| [Claude Code 메모리 옮기기](features.ko.md#메모리). `memory: on`일 때만 | Opus, 노력 수준 medium | 그런 노트가 있는 프로젝트마다 한 번. 노트 24개(170 KB)에 $7.74, 짧은 노트 몇 개면 두 번 호출. 남은 것은 1일, 2일, 4일, 7일 뒤에 다시. 주제 없이 직접 쓴 사실은 많아야 하루 한 번, 모든 사실의 한 줄을 읽는 호출 한 번으로 정리합니다 | `memory: off` |
| `simplify` 알림 | 서브에이전트 하나. Claude가 필요 없는 이유를 말하면 띄우지 않습니다. | 코드를 100줄 이상 더한 요청마다 한 번 | 스위치 없음 |
| 계획을 마저 끝내거나, 바꾼 이름을 쓰는 파일을 확인하거나, 답변 언어를 고치도록 돌려보낸 턴. 서브에이전트는 보고가 비었거나 상태 줄이 없을 때도 | 대화나 서브에이전트의 모델 | 대화의 계획은 요청마다 세 번까지, 나머지는 각각 한 번 | 언어는 `/empstack:language off`. 나머지는 스위치 없음 |
| [루프 가드](features.ko.md#루프-가드)의 판정 모델 | Haiku | 도구 호출이 8~20번(저장소에서 턴이 보통 얼마나 긴지에 따라 다름)을 넘고 실패가 되풀이되거나 오류가 많은 턴에서만. 그 상태가 이어지면 호출 5~20번마다 다시 묻고, 방향을 돌리는 글을 쓸 때 한 번 더 씁니다. | `/empstack:te-config set loopguard=off --global` |
| [adaptive autocompact](features.ko.md#adaptive-autocompact) | 대화의 모델 | 앞선 대화를 이어받지 않는 일 앞에서 Claude가 압축할 때마다 요약 한 번 | `adaptive autocompact: off` |
| [`claude fallback`](features.ko.md#gptgemini-모델) | Claude 모델 | GPT나 Gemini 모델이 답하지 못한 단계마다 | `claude fallback: off` |
| TokenEconomizer가 사실을 쓰는 호출 | Haiku | 기본은 꺼짐. `microskills=on`으로 켜면 세 세션마다 한 번 | `/empstack:te-config set microskills=envfacts` |
| `/empstack:te-toolprune measure` | Haiku | 실행할 때마다 요청 두 번 | 실행하지 않습니다. |

`/empstack:te-config set claude_paid_model=<모델> --global`로 TokenEconomizer의 판정과 사실 쓰기에 쓸 모델을 바꿉니다.

`전체 통계`, 도구 가지치기, 스킬 가지치기, 기본 설정의 저장소 사실처럼 알아서 도는 나머지는 모델에 요청을 보내지 않습니다.
