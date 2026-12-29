<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo-light.svg" alt="empstack" width="320">
  </picture>
</p>

<p align="center">
  <b>Claude Code를 위한 개발 워크플로 플러그인</b><br>
  작업마다 맞는 플레이북을 열고, 덜 끝난 일은 돌려보내고, 프롬프트는 작게 유지합니다.
</p>

<p align="center">
  <a href="CHANGELOG.md"><img src="https://img.shields.io/github/v/tag/jueyi6/empstack?label=version&color=d4910a" alt="버전"></a>
  <a href="https://github.com/jueyi6/empstack/actions/workflows/check.yml"><img src="https://img.shields.io/github/actions/workflow/status/jueyi6/empstack/check.yml?branch=main&label=tests" alt="main의 테스트 결과"></a>
  <img src="https://img.shields.io/badge/Claude_Code-2.1.334%2B-d97757" alt="Claude Code 2.1.334 이상">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT 라이선스"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · 한국어
</p>

<p align="center">
  <a href="#설치">설치</a> ·
  <a href="#사용법">사용법</a> ·
  <a href="#gpt와-gemini-쓰기">GPT와 Gemini</a> ·
  <a href="docs/features.ko.md">기능</a> ·
  <a href="docs/playbooks-and-skills.ko.md">플레이북</a> ·
  <a href="CHANGELOG.md">변경 기록</a>
</p>

```
/plugin marketplace add jueyi6/empstack
/plugin install empstack@empstack
```

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/sidebar-ko-dark.gif">
    <img src="assets/sidebar-ko-light.gif" width="540" alt="버그를 고치는 동안의 empstack 사이드바: 단계, 할 일, 서브에이전트마다 모델과 토큰, 다음에 올 플레이북">
  </picture>
  <br>
  <sub>empstack 사이드바의 윗부분입니다. 실제 코드로 가상의 작업을 그렸고, 맨 위 한 줄은 해설입니다.</sub>
</p>

## 이런 점이 달라집니다

- **작업마다 플레이북이 있습니다.** Claude가 작업이 어느 단계인지 정하고, 플레이북 17개 중 맞는 것을 엽니다. 버그 수정은 재현부터 시작하고, UI나 CLI 변경은 실제 앱을 돌려 보고 증명합니다.
- **덜 끝난 일은 돌려보냅니다.** 계획에 항목이 남은 채 끝나는 턴은 마저 끝내도록 돌려보냅니다. 코드를 20줄 이상 더한 요청은 그 코드를 쓰지 않은 에이전트가 버그를 찾습니다. `solo` 모드와 `claude -p`에서는 하지 않습니다.
- **헛도는 일을 일찍 멈춥니다.** 같은 입력으로 세 번 실패한 호출은 다음 시도에서 거부합니다.
- **프롬프트가 작습니다.** 스킬 목록에는 56개 중 5개만 보이고, 나머지 51개는 단계에서 열 때까지 비용이 0입니다. [시스템 프롬프트 오버레이](docs/features.ko.md#시스템-프롬프트-오버레이)가 요청마다 Claude Code의 시스템 프롬프트와 도구 설명을 줄이고, `/empstack:setup`은 그 프롬프트 대부분을 대신할 짧은 메인 에이전트도 권합니다.
- **긴 출력은 전문을 한 번만 보냅니다.** 그다음 요청부터는 짧은 메모와 저장본 경로만 싣고, Claude는 필요한 값을 저장본에서 찾습니다([도구 출력 접기](docs/features.ko.md#도구-출력-접기)).
- **주제가 바뀌면 Claude가 직접 압축합니다.** 컨텍스트가 얼마나 찼는지 Claude에게 보여 줍니다. 새 요청이 앞 대화와 이어지지 않으면 필요한 내용만 남겨 압축하고, 같은 세션에서 그 요청을 시작합니다([adaptive autocompact](docs/features.ko.md#adaptive-autocompact)). `adaptive idle compaction: on`이면 자리를 비운 큰 대화도 챙깁니다. 작업이 있으면 프롬프트 캐시를 유지하고, 없으면 미리 압축해 둡니다.
- **저장소마다 지난 세션에서 배웁니다.** 쓰지 않는 도구는 더 싣지 않고, 모델이 찾으면 같은 세션 안에서 되살립니다. 되풀이되는 실패는 세션 시작 때 미리 알려 줍니다.
- **켜 두면 결정한 내용이 다음 세션으로 이어집니다.** `memory: on`이면 Claude가 프로젝트의 다음 세션에 필요한 사실을 근거와 함께 하나씩 저장하고, 요청이나 파일, 명령에 필요할 때 다시 꺼내 봅니다. 일주일에 한 번은 그 사실을 쓰지 않은 에이전트가 저장소와 대조합니다([메모리](docs/features.ko.md#메모리), 비용 포함). 켤 때는 Claude Code 메모리를 끄세요. `~/.claude/settings.json`에 `"autoMemoryEnabled": false`를 넣으면 됩니다.
- **서브에이전트는 일에 맞는 모델로 돕니다.** 따로 고정하지 않았다면, 서브에이전트를 띄우는 에이전트가 작업마다 모델과 추론 강도를 고릅니다.
- **지정한 비밀값을 모델에게 가립니다.** 스크립트가 출력한 값도 요청에서 가리고, 프로그램은 진짜 값을 그대로 씁니다. 목록에 적기 전에는 아무것도 가리지 않습니다([비밀 가리기](docs/features.ko.md#비밀-가리기)와 그 한계).
- **스킬, 플러그인, 패키지를 실행 전에 검사합니다.** 스킬 폴더에 직접 넣은 스킬과 새로 설치하거나 업데이트한 플러그인은 처음 돌기 전에 Claude Opus가 읽고, Claude가 설치하려는 패키지는 공개된 악성 신고 목록에서 찾아봅니다([스킬 보안 검사](docs/features.ko.md#스킬-보안-검사), [플러그인 검사](docs/features.ko.md#플러그인-검사)와 놓치는 것).
- **GPT와 Gemini도 씁니다.** 사이드바에서 ChatGPT나 Gemini 키를 한 번만 연결하면, 그 모델이 Claude Code의 도구와 권한 그대로 대화나 서브에이전트를 맡습니다. 답할 수 없을 때는 Claude가 이유를 밝히고 이어받습니다.
- **전부 눈에 보입니다.** 사이드바에 단계, 할 일, 서브에이전트마다 쓴 토큰, 컨텍스트가 찬 정도가 나옵니다. 스위치도 여기 있고, 거의 전부 눌러서 바꿉니다.

각각의 동작과 스위치, 측정 결과는 [기능](docs/features.ko.md)에 있습니다.

## 설치

Claude Code 2.1.334 이상과 다음 프로그램이 필요합니다.

- **Node.js 22.18 이상(23.0~23.5 제외)**: GPT와 Gemini, 그림, `전체 통계` 탭, `mcp idle`, `/empstack:language`, 다이어그램, PR 감시에 씁니다.
- **Git**: 요청이 무엇을 바꿨는지 보는 점검에 씁니다. Windows에서는 Git for Windows를 설치하세요. 거기 든 Git Bash로 TokenEconomizer, 테스트 실행 기록, 하루 한 번의 `claude update`도 돌립니다.
- **Python 3.10 이상**: 저장소에서 쓰지 않는 도구와 되풀이되는 실패를 배우는 TokenEconomizer에 씁니다. 없어도 나머지는 모두 동작합니다.

1. `mpstack`, `pstack`, Matt Pocock의 skills, TokenEconomizer 플러그인이 이미 설치되어 있다면 먼저 지우세요. empstack에 각각의 복사본이 들어 있어서, 두 벌이 있으면 충돌합니다.
2. Claude Code에서 실행합니다.

   ```
   /plugin marketplace add jueyi6/empstack
   /plugin install empstack@empstack
   ```

3. `/empstack:setup`을 한 번 실행합니다. 건너뛰면 모든 기본값이 적용됩니다. 시스템 프롬프트는 Claude Code의 것을 [오버레이](docs/features.ko.md#시스템-프롬프트-오버레이)로 줄여서 씁니다.

Claude Code 전용입니다. Cursor에서는 동작하지 않습니다.

<details>
<summary>setup이 하는 일</summary>

- Python 버전을 확인하고, 없거나 3.10보다 낮거나 지원이 끝난 버전이면 현재 안정 버전 설치를 제안합니다(`winget`, `brew`, 리눅스 배포판 패키지).
- Node.js가 PR 감시를 돌릴 수 있는 버전(22.18 이상, 23.0~23.5 제외)인지 확인합니다.
- 스위치보드 `~/.claude/empstack/switches.md`를 씁니다. empstack이 서브에이전트를 띄우는 자리마다 모델과 추론 강도를 여기서 고정할 수 있습니다.
- empstack의 짧은 메인 에이전트 [`empstack:slim`](docs/features.ko.md#작게-만든-이유)을 권합니다.

</details>

<details>
<summary>아무것도 안 도는 것 같거나, 설정 폴더가 다른 곳에 있다면</summary>

세션의 명령에 `/empstack-sidebar`가 없으면 Claude Code가 empstack의 hooks 모듈을 돌리지 않는 것입니다. `disableAllHooks`나 관리 정책으로 훅이 꺼졌거나, Claude Code가 2.1.334보다 오래된 경우입니다. 그때는 empstack의 훅이 하나도 돌지 않습니다.

`CLAUDE_CONFIG_DIR`를 설정했다면 이 문서들의 `~/.claude/` 경로를 모두 그 폴더로 읽으세요. 그때 empstack은 파일을 `$CLAUDE_CONFIG_DIR/empstack/`에 둡니다.

</details>

## 사용법

평소처럼 개발 작업을 요청하면 됩니다. 세션 시작 안내가 어떤 작업에 어떤 파일을 열지 모델에게 알려 줍니다. 기획, 코드를 읽어서는 확인되지 않는 버그, 느린 코드, 리팩터링, 두 번 실패한 수정이 그렇습니다. PR, 출하, 여러 세션에 걸치는 일, 긴 무인 실행, 그 밖의 큰 작업에는 `empstack:empstack` 스킬을 열고, 스킬이 작업 단계에 맞는 플레이북을 알려 줍니다. 작고 분명한 작업은 아무것도 열지 않고 바로 합니다.

| 단계 | 언제, 무엇을 하나 |
| --- | --- |
| **지도**<br>Wayfind | *한 세션에 담기지 않는 큰 일이고, 어디서 시작할지도 모를 때*<br>결정 티켓 지도를 만들고, 더 정할 것이 없을 때까지 세션마다 티켓 하나씩 인터뷰·프로토타입·조사로 풉니다. |
| **결정**<br>Decide | *무엇을 만들지 아직 정해지지 않았을 때*<br>`grill`이 한 번에 한 묶음씩 추천 답과 함께 질문하고, 알아볼 수 있는 사실은 직접 찾습니다. 실험으로 정할 수 있는 선택은 프로토타입으로, 지금 코드의 동작은 조사로 풉니다. |
| **분해**<br>Decompose | *무엇을 만들지는 정해졌고, 나눌 때*<br>선행 티켓과 검증 방법을 단 티켓으로 나눠 트래커나 로컬 파일에 올립니다. |
| **구현**<br>Build | *바꿀 것이 있을 때*<br>맞는 플레이북(버그 수정, 리팩터링, 성능 문제 외 4개)을 골라 검증까지 따라갑니다. |
| **출하**<br>Ship | *바꾼 것을 내보낼 때*<br>PR을 열고, 초록불이 될 때까지 지켜보고, 검증된 스택을 올리거나, 큐 전체를 autopilot으로 돌립니다. |

플레이북은 끝에서 다음 플레이북을 알려 줍니다. 무인 실행(Autonomous run)과 worktree 정리(Worktree cleanup)는 어느 단계에서나 씁니다.

스킬은 `/empstack:<이름>`으로 직접 부를 수 있고(`adaptive-autocompact`만 `/empstack-adaptive-autocompact`), empstack에 대한 질문은 `/empstack:help`가 답합니다. `/empstack:language 한국어`를 실행하면 [답변 언어 교정](docs/features.ko.md#답변-언어-교정)이 켜집니다. 전체 목록은 [플레이북과 스킬](docs/playbooks-and-skills.ko.md)에 있습니다.

## GPT와 Gemini 쓰기

사이드바 맨 아래 `스위치` → `GPT · Gemini`에서 각각 한 번만 연결하면 다음 세션부터는 연결된 채로 시작합니다. 사이드바가 닫혀 있으면 `/empstack-sidebar`로 엽니다. 이미 로그인한 Codex나 `GEMINI_API_KEY`에 넣어 둔 키가 있으면 누르지 않아도 연결됩니다. Claude Code 2.1.346 이상이 필요합니다.

| | 필요한 것 | 연결 방법 |
| --- | --- | --- |
| **GPT** | ChatGPT 계정. 계정의 Codex 한도를 씁니다. | `gpt` 옆의 `연결`을 누르고, 열린 페이지에서 로그인합니다. Codex CLI가 없으면 버튼이 `Codex 설치하고 연결`로 나오고, 설치(약 500MB)부터 합니다. |
| **Gemini** | Gemini API 키. 무료 한도를 넘으면 Google이 요금을 받습니다. | `gemini` 옆의 `연결`을 누르고, 열린 Google AI Studio에서 키를 만들어 복사하면 empstack이 클립보드에서 가져옵니다. 컴퓨터에 쓸 수 있는 키가 이미 있으면 그것을 씁니다. |
| **Google 요금제로 쓰는 Gemini** (Gemini 서브에이전트만) | Google 계정(유료 요금제든 무료든). 크레딧이 아니라 계정의 Antigravity 한도를 씁니다. | `gemini plan` 옆의 `연결`을 누르고, 열린 페이지에서 로그인합니다. Google의 Antigravity CLI가 없으면 버튼이 `Antigravity CLI 설치하고 연결`로 나오고, 설치(약 330MB)부터 합니다. |

연결한 뒤에는 쓰고 싶은 곳에 모델 이름을 적습니다.

- **지금 대화:** `/model gpt-6-luna`나 `/model gemini-helium`을 칩니다. 터미널의 `/model` 목록에는 종류마다 최신 모델이 나옵니다. 이전 모델을 쓰거나 데스크톱 앱에서 쓸 때는 이름을 직접 칩니다. `/model sonnet`을 치면 Claude로 돌아갑니다.
- **서브에이전트 하나:** "GPT 서브에이전트한테 이 변경 리뷰 맡겨 줘"처럼 말로 부탁합니다. Google 요금제의 Gemini는 이 방법으로 씁니다.
- **한 종류의 서브에이전트 전부:** `~/.claude/empstack/switches.md`에서 스위치를 바꿉니다. 예: `bug reviewer: gpt high`

미리 알아 둘 점:

- Claude 로그인은 여전히 필요합니다. GPT나 Gemini가 답할 수 없으면 Claude가 이유를 밝히고 대신 답합니다. `claude fallback: off`로 두면 대신 오류가 나옵니다.
- 읽은 파일을 포함한 대화 전체가 OpenAI나 Google로 갑니다. 무료 Gemini 키로 보낸 내용은 Google이 제품 개선에 쓸 수 있으니, 밖에 알려지면 안 되는 작업에는 결제를 연결한 키를 쓰세요.
- 무료 Gemini 키는 작은 작업 하나로도 하루 한도가 찰 수 있습니다.

기본 모델, 자동 압축, 한도, 키 보관 방식은 [GPT·Gemini 모델](docs/features.ko.md#gptgemini-모델)에 있습니다.

## 첫 요청이 작습니다

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/tokens-ko-dark.svg">
    <img src="assets/tokens-ko-light.svg" width="480" alt="빈 폴더에서 보낸 첫 요청의 프롬프트 토큰: Claude Code만 쓸 때와 empstack과 함께 쓸 때, 터미널과 데스크톱 앱의 셸. 숫자는 아래 표에 있습니다.">
  </picture>
</p>

작업을 시작하기 전에 요청 하나에 실리는 양이고, 작업 전체 비용이 아닙니다. 플레이북과 서브에이전트는 도는 만큼 토큰을 씁니다. 이 문서들의 숫자는 모두 어떻게 쟀는지 함께 적습니다.

<details>
<summary>측정 방법과 재현</summary>

| 빈 폴더에서 보낸 첫 요청의 프롬프트 토큰 | 터미널 | 데스크톱 앱의 셸 |
| --- | ---: | ---: |
| Claude Code만 | 26,742 | 42,670 |
| Claude Code + empstack + `empstack:slim` | 12,856 (52% 적음) | 14,846 (65% 적음) |

Claude Code CLI 2.1.353, Haiku 5.5 low, 2026-12-19, 사용자 설정과 MCP 서버 없음. 하나씩 5회 재서 모두 같은 값이 나왔습니다. 두 열 모두 CLI로 쟀습니다. 데스크톱 앱이 여는 셸에는 `CLAUDE_CODE_ENTRYPOINT=claude-desktop`이 있어서 `Artifact` 같은 도구가 더 실립니다. 앱 안의 세션은 재지 않았습니다.

이 저장소를 clone한 뒤 빈 폴더에서 아래 두 줄을 실행하고, `usage`의 `input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`를 더합니다.

```sh
echo "Reply with the single word OK." | claude -p --model haiku --effort low --max-turns 1 --output-format json --setting-sources project,local --strict-mcp-config --no-session-persistence
echo "Reply with the single word OK." | claude -p --model haiku --effort low --max-turns 1 --output-format json --setting-sources project,local --strict-mcp-config --no-session-persistence --plugin-dir /path/to/empstack/plugin --settings '{"agent":"empstack:slim"}'
```

</details>

## 무엇으로 만들었나

- [pstack](https://github.com/cursor/plugins) (Lauren Tan): 실제 작업을 맡습니다. 플레이북, 원칙, 검증, 리뷰 패널, PR 처리.
- [Matt Pocock의 skills](https://github.com/mattpocock/skills): 기획을 맡습니다. 인터뷰, 길찾기(wayfinder: 한 세션에 담기지 않는 큰 일을 결정 티켓 지도로 풀어 가기), 스펙, 티켓, 용어집과 ADR, 출처를 단 조사.
- [TokenEconomizer](https://github.com/microsoft/TokenEconomizer) (Microsoft): 세션 비용을 줄입니다. 저장소에서 쓰지 않는 도구를 배워서 더는 싣지 않고, 같은 실패를 맴도는 턴의 방향을 돌립니다.
- empstack 자체 훅: 작업을 정직하고 짧게 끝내게 합니다. 루프 가드, 마무리 점검, 압축 인계, 모델 배정, git이 무시하는 임시 파일 폴더 `.empstack/`.

## 문서

| 문서 | 내용 |
| --- | --- |
| [기능](docs/features.ko.md) | 알아서 돌아가는 모든 것과 스위치, 측정 결과 |
| [참고](docs/reference.ko.md) | 모든 스위치, 컴퓨터 밖으로 나가는 것, 알아서 비용을 쓰는 것 |
| [플레이북과 스킬](docs/playbooks-and-skills.ko.md) | 플레이북 17개와 스킬 56개, 각각 누가 시작하는지 |
| [개발](docs/development.ko.md) | 만든 방식, 폴더 구성, 테스트, 원본 업데이트를 옮기는 절차 |
| [변경 기록](CHANGELOG.md) | 릴리스마다 바뀐 점 |

버그를 찾았거나 제안이 있으면 [이슈를 남겨 주세요](https://github.com/jueyi6/empstack/issues/new/choose). 보안 문제는 [SECURITY.md](SECURITY.md)에 적힌 대로 비공개로 알려 주세요.

## 업데이트

`/plugin` → Marketplaces에서 empstack 마켓의 자동 업데이트를 켜 두면 Claude Code가 릴리스마다 알아서 받아옵니다. 직접 받으려면 다음을 실행합니다.

```sh
claude plugin marketplace update empstack
claude plugin update empstack@empstack
```

업데이트는 새 세션부터 적용됩니다.

<details>
<summary>버전 번호, 그리고 다음 릴리스 전에 수정 받기</summary>

새 버전은 `plugin/.claude-plugin/plugin.json`의 `version`이 바뀔 때 나오고, Claude Code는 이 버전이 바뀌어야 업데이트를 받습니다. 버전은 empstack이 옮겨 온 pstack 버전(예: `0.15.49`)을 따르고, 같은 pstack 버전에서 empstack만 바뀐 릴리스는 끝에 숫자를 하나 더 붙입니다(`0.15.49.1`, `0.15.49.2`).

릴리스 사이에 들어간 수정은 새로 설치하면 바로 받습니다. 이미 설치했다면 다음 릴리스 때 받고, 더 일찍 받으려면 마켓을 업데이트한 뒤 다시 설치합니다. 첫 줄을 빼면 예전 버전이 다시 설치됩니다. `--keep-data`는 플러그인 데이터 폴더를 남깁니다. 보관한 Gemini 키, empstack이 설치한 Codex, 사용량 통계, 스킬 검사 결과가 여기 있습니다.

```sh
claude plugin marketplace update empstack
claude plugin uninstall empstack@empstack --keep-data
claude plugin install empstack@empstack
```

</details>

## empstack 지우기

empstack이 해 둔 설정 일부는 제거한 뒤에도 남고, 그중에는 empstack이 설치되어 있을 때만 되돌릴 수 있는 것이 있습니다. 그래서 제거하기 전에 먼저 이렇게 합니다.

1. `mcp idle`을 한 번이라도 썼다면 사이드바에서 `off`로 바꾸고, 그 줄에 `(데스크톱 앱 재시작 필요)`가 나오면 Claude 데스크톱 앱을 다시 시작합니다. 그러면 데스크톱 앱의 MCP 서버가 원래대로 직접 실행됩니다. `손대지 않음`으로는 되돌아가지 않습니다. 서버가 계속 `~/.claude/empstack` 안의 파일을 거치므로, 그 폴더를 지우면 하나도 켜지지 않습니다.
2. GPT나 Gemini를 연결했다면 `/model sonnet`으로 Claude 모델로 돌아간 뒤 각각 `연결 해제`를 누릅니다. `/model` 목록에서 그 모델들이 빠지고, 보관하던 Gemini 키도 지워집니다.
3. 자동 압축 크기를 저장했다면 그 줄을 `auto`로 바꿉니다. 그러지 않으면 `~/.claude/settings.json`의 `modelSettings`에 남습니다.
4. `nested sessions start sessions`에서 `allow`를 한 번이라도 눌렀다면 `forbid`를 누릅니다. 그러면 empstack이 `~/.claude/settings.json`의 `autoMode.allow`에 넣은 문장이 빠집니다. 그대로 두면 제거한 뒤에도 자동 모드가 Claude의 세션 시작을 허락합니다.
5. setup에서 `empstack:slim`을 메인 에이전트로 정했다면 `~/.claude/settings.json`에서 `"agent": "empstack:slim"` 줄을 지웁니다.

그다음 실행합니다.

```sh
claude plugin uninstall empstack@empstack
claude plugin marketplace remove empstack
```

이제 다음은 지워도 됩니다.

- `~/.claude/empstack`: 스위치, 직접 쓴 오버레이 규칙, 비밀 가리기 목록, empstack 메모리, MCP 프록시. 1번을 마친 뒤에만 지우세요. empstack을 제거하면 목록에 적은 것도 더는 가려지지 않습니다.
- `~/.tokeneconomizer`: TokenEconomizer가 저장소마다 배운 내용.
- 프로젝트의 `.empstack/`: 임시 파일. 아직 필요한 계획이 있는지 먼저 확인하세요.

보안 검사에서 끈 스킬은 `SKILL.md.off`를 `SKILL.md`로 되돌려야 다시 켜집니다.

## 출처와 라이선스

pstack은 © Lauren Tan, Matt Pocock의 skills는 © Matt Pocock, TokenEconomizer는 © Microsoft이며 모두 MIT입니다. 라이선스 원문은 [`plugin/licenses/`](plugin/licenses/)에 있습니다. 합친 작업과 다시 쓴 글, 훅, 도구는 © jueyi6, [MIT](LICENSE)입니다.
