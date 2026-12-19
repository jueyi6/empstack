# empstack for Claude Code

[English](README.md) | 한국어

한 번 설치하면 Claude Code가 개발 작업 전체를 정해진 워크플로로 처리하게 만드는 플러그인입니다. 설정은 건드리지 않아도 됩니다.

이 README의 숫자는 모두 어떻게 쟀는지 함께 적습니다.

![empstack 창: 작업이 진행되면서 바뀌는 단계, 플레이북, 할 일 목록](assets/sidebar.gif)

*empstack 창. 창을 그리는 코드로 가상의 작업을 렌더링한 그림이고, 오른쪽 글은 해설입니다.*

| 빈 폴더에서 보낸 첫 요청의 프롬프트 토큰 | 터미널 | 데스크톱 앱의 셸 |
| --- | ---: | ---: |
| Claude Code만 | 27,662 | 41,692 |
| Claude Code + empstack + `empstack:slim` | 15,150 (45% 적음) | 16,409 (61% 적음) |

작업을 시작하기 전에 요청 하나에 실리는 양이고, 작업 전체 비용이 아닙니다. 플레이북과 서브에이전트는 도는 만큼 토큰을 씁니다.

<details>
<summary>측정 방법과 재현</summary>

Claude Code CLI 2.1.346, Haiku 5.5 low, 2026-12-14, 사용자 설정과 MCP 서버 없음. 각 3회 모두 같은 값이 나왔습니다. 두 열 모두 CLI로 쟀습니다. 데스크톱 앱이 여는 셸에는 `CLAUDE_CODE_ENTRYPOINT=claude-desktop`이 있어서 `Artifact` 같은 도구가 더 실립니다. 앱 안의 세션은 재지 않았습니다.

이 저장소를 clone한 뒤 빈 폴더에서 아래 두 줄을 실행하고, `usage`의 `input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`를 더합니다.

```sh
echo "Reply with the single word OK." | claude -p --model haiku --effort low --max-turns 1 --output-format json --setting-sources project,local --strict-mcp-config --no-session-persistence
echo "Reply with the single word OK." | claude -p --model haiku --effort low --max-turns 1 --output-format json --setting-sources project,local --strict-mcp-config --no-session-persistence --plugin-dir /path/to/empstack/plugin --settings '{"agent":"empstack:slim"}'
```

</details>

- [pstack](https://github.com/cursor/plugins) (Lauren Tan): 실제 작업을 맡습니다. 플레이북, 원칙, 검증, 리뷰 패널, PR 처리.
- [Matt Pocock의 skills](https://github.com/mattpocock/skills): 기획을 맡습니다. 인터뷰, 길찾기(wayfinder: 한 세션에 담기지 않는 큰 일을 결정 티켓 지도로 풀어 가기), 스펙, 티켓, 용어집과 ADR, 출처를 단 조사.
- [TokenEconomizer](https://github.com/microsoft/TokenEconomizer) (Microsoft): 세션 비용을 줄입니다. 저장소에서 쓰지 않는 도구를 배워서 더는 싣지 않고, 같은 실패를 맴도는 턴의 방향을 돌립니다.
- empstack 자체 훅: 작업을 정직하고 짧게 끝내게 합니다. 루프 가드, 마무리 점검, 압축 인계, 모델 배정, git이 무시하는 임시 파일 폴더 `.empstack/`.

> **초기 버전입니다.** CI가 Ubuntu, Windows, macOS에서 테스트를 돌립니다. 실사용은 아직 윈도우 PC 한 대뿐이고, 스킬을 하나하나 확인하지는 못했습니다. 이상한 점은 이슈로 알려 주세요.

## 토큰을 아끼는 기능

- **slim 에이전트.** 시스템 프롬프트와 도구가 적습니다. 첫 요청이 터미널에서 45%, 앱 셸에서 61% 작습니다(위 표).
- **도구 가지치기.** 이 저장소에서 최근 쓰지 않은 도구는 싣지 않습니다. 부르면 되살아납니다.
- **도구 지연 로드.** 드물게 쓰는 도구는 이름만 싣습니다.
- **스킬 목록 접기.** 쓰지 않는 스킬은 설명을 뺍니다. 목록 8,440자 → 958자, 첫 요청 19,377 → 16,747토큰(기본 스킬과 empstack만 둔 Haiku 세션).
- **저장소 사실.** 여러 세션에서 되풀이된 실패를 150토큰 안에서 미리 알립니다.
- **시스템 프롬프트 오버레이**(기본 켜짐). 패치로 시스템 프롬프트와 도구 설명을 줄입니다. 터미널에서 9,033 → 7,590토큰(자세한 내용은 아래).
- **도구 출력 접기.** 긴 출력은 대화에 한 번만 싣고, 그 뒤로는 저장본을 grep하게 합니다. Sonnet 5.5로 긴 출력 과제 3개를 7회씩 돌려 끈 경우와 비교하니 과제당 비용이 76%, 37%, 76% 줄었고 점수는 114개 중 113~114개, 106개 중 105~106개였습니다.
- **반복 읽기.** 바뀌지 않은 파일을 다시 읽으면 내용 대신 한 줄을 돌려줍니다.
- **연속 읽기 점검.** 읽기를 하나씩 보내면 묶어 보내라고 알립니다.
- **adaptive autocompact.** 프롬프트마다 `ctx 66k/317k`(사용량/압축 지점) 미터기를 붙이고, 압축 시점은 모델이 정합니다.
- **루프 가드.** 같은 입력으로 세 번 실패한 호출은 바로 거부합니다. 긴 턴에서는 판정 모델이 반복을 잡습니다.
- **모델 배정.** 서브에이전트마다 모델과 effort를 정합니다.
- **셸의 `claude -p`.** 모델과 effort를 적지 않으면 막습니다.

각 기능의 동작은 [알아서 돌아가는 것](#알아서-돌아가는-것)에 있습니다.

## 이런 점이 달라집니다

설치하고 나면 Claude Code가 이렇게 일합니다.

- **단계마다 플레이북이 있습니다.** 모델이 진입 스킬을 열면 다섯 단계(지도, 결정, 분해, 구현, 출하) 중 하나를 고르고, 플레이북 23개 중 맞는 것을 엽니다. 플레이북은 끝에서 다음 플레이북을 알려 줍니다. 버그 수정은 재현부터 시작하고, UI나 CLI 변경은 실제 앱을 돌려 보고 증명합니다.
- **프롬프트가 작습니다.** `/empstack:setup`이 권하는 empstack의 짧은 프롬프트가 Claude Code의 기본 시스템 프롬프트를 대신하고, 쓰는 작업이 드문 도구는 이름만 싣습니다. 둘을 합쳐 요청의 시작 프롬프트가 CLI에서 45%, 데스크톱 앱이 연 셸에서 61% 줄어듭니다(위 표). 무엇을 남겼는지는 [작게 만든 이유](#작게-만든-이유)에 있습니다. 스킬 목록에는 55개 중 5개만 보이고, 나머지 50개는 단계에서 열 때까지 비용이 0입니다.
- **저장소마다 지난 세션에서 배웁니다.** TokenEconomizer가 저장소에서 여러 세션 동안 쓰지 않은 도구를 더는 싣지 않고, 모델이 그 도구를 찾으면 같은 세션 안에서 되살립니다. 여러 세션에서 되풀이되는 실패는 사실이 되어 세션 시작 때 전달됩니다. 최대 4개, 150토큰입니다.
- **서브에이전트는 일에 맞는 모델로 돕니다.** `auto`에서는 서브에이전트를 띄우는 에이전트가 작업마다 모델과 추론 강도를 고릅니다. `~/.claude/empstack/switches.md`에서 고정한 스위치가 그 선택보다 앞섭니다.
- **adaptive autocompact.** `adaptive autocompact: on`(기본값, `off`로 끔)이면 요청이 앞선 대화를 이어받지 않을 때 크기와 상관없이 바로 압축하고, 같은 세션에서 그 요청을 시작합니다. `/empstack-adaptive-autocompact 400k`는 이 세션만의 자동 압축 지점을 정하고, `400k once`는 다음 압축까지만 유지하며, `default`는 되돌립니다. 말로 해도 `adaptive-autocompact` 스킬이 같은 일을 합니다.
- **모델별 자동 압축 크기는 스위치보드에서 정합니다.** `haiku autocompact: 200k`(`sonnet`, `opus`, `fable`도 같고, `auto` 또는 `default`는 모델 자체의 컨텍스트 크기)는 그 모델로 도는 세션과 서브에이전트가 자동 압축되는 지점입니다. `settings.json`의 `modelSettings.<모델 id>.autoCompactWindow`와 양방향으로 맞춰지고, 처음 맞출 때는 `settings.json`의 값이 이깁니다. 바꾼 크기는 다음 세션부터 적용됩니다.
- **실제로 쓰는 환경에서 검사합니다.** `dev/tools/check.mjs`가 항상 실리는 글마다 크기 상한을 지키고, 풀 리퀘스트마다 그리고 `main` 푸시마다 Ubuntu, Windows, macOS에서 테스트를 돌립니다. 훅 모듈을 실제로 불러오는 테스트 하나는 `claude` 실행 파일이 있어야 하는데 CI에는 없으므로, CI는 `plugin/hooks`를 타입 검사하고 그 테스트는 관리자가 직접 돌립니다(`EMPSTACK_REQUIRE_MODULE_TEST=1`이면 돌릴 수 없는 곳에서 검사가 실패합니다).

자세한 내용은 [알아서 돌아가는 것](#알아서-돌아가는-것)에 있습니다.

## 설치

Claude Code 2.1.334 이상, Node.js 22.18 이상, Python 3.10 이상이 필요합니다. Python은 TokenEconomizer용이고, 없어도 나머지는 모두 동작합니다. 세션의 명령에 `/empstack-sidebar`가 없으면 Claude Code가 empstack의 hooks 모듈을 돌리지 않는 것입니다(`disableAllHooks`나 관리 정책으로 훅이 꺼졌거나, Claude Code가 오래된 버전). 그때는 아래 훅이 하나도 돌지 않습니다.

```
/plugin marketplace add jueyi6/empstack
/plugin install empstack@empstack
```

설치한 뒤 `/empstack:setup`을 한 번 실행하세요. Python 버전을 확인하고, 없거나 3.10보다 낮거나 지원이 끝난 버전이면 현재 안정 버전 설치를 제안합니다(`winget`, `brew`, 리눅스 배포판 패키지). Node.js가 22.18 이상인지도 확인합니다. 그리고 스위치 모음집 `~/.claude/empstack/switches.md`를 씁니다. empstack이 서브에이전트를 띄우는 자리마다 모델과 추론 강도를 여기서 고정할 수 있습니다. empstack의 짧은 메인 에이전트도 권합니다. 건너뛰면 모든 기본값이 적용되고, 시스템 프롬프트는 Claude Code 기본 그대로입니다.

`CLAUDE_CONFIG_DIR`를 설정했다면 이 문서의 `~/.claude/` 경로를 모두 그 폴더로 읽으세요. 그때 empstack은 파일을 `$CLAUDE_CONFIG_DIR/empstack/`에 둡니다.

`mpstack`, `pstack`, Matt Pocock의 skills, TokenEconomizer 플러그인이 이미 설치되어 있다면 먼저 지우세요. empstack에 각각의 복사본이 들어 있어서, 두 벌이 있으면 충돌합니다.

Claude Code 전용입니다. Cursor나 다른 회사 모델에서는 동작하지 않습니다.

## 사용법

평소처럼 개발 작업을 요청하면 됩니다. 작업 방식은 모델이 고르고, 세션 시작 안내가 다음 작업에는 `empstack:empstack` 스킬이 더 낫다고 알려 줍니다. 코드를 읽어서는 확인되지 않는 버그, 리팩터링, 느린 코드, 두 번 실패한 수정, 설계 선택이나 계획, 여러 세션에 걸치는 일, PR 열기나 출하, 긴 무인 실행이 그 경우입니다. 스킬은 작업 단계에 맞는 플레이북을 알려 줍니다.

![요청이 가는 길: 절차가 필요할 때만 쓰고, 해당하면 지도·결정·분해를 거쳐 구현과 출하로 갑니다](assets/workflow.svg)

- **지도(Wayfind).** 한 세션에 담기지 않는 큰 일이고 어디서 시작할지도 모르는 경우입니다. Wayfinder 플레이북이 결정 티켓 지도를 만들고, 세션마다 티켓 하나씩 인터뷰·프로토타입·조사로 풀어서 더 정할 것이 없을 때까지 갑니다.
- **결정(Decide).** 무엇을 만들지 아직 정해지지 않은 경우입니다. `grill`이 한 번에 한 묶음씩 질문하고 질문마다 추천 답을 붙입니다. 코드나 도구로 알 수 있는 사실은 묻지 않고 직접 찾아봅니다. 실험으로 정할 수 있는 선택은 프로토타입으로, 지금 코드가 어떻게 동작하는지는 조사로 풉니다.
- **분해(Decompose).** 무엇을 만들지는 정해졌고 티켓으로 나눌 경우입니다. Decomposition 플레이북이 선행 티켓과 검증 방법을 단 티켓으로 나눠 트래커나 로컬 파일에 올립니다.
- **구현(Build).** 바꿀 것이 있는 경우입니다. 맞는 플레이북(버그 수정, 리팩터링, 성능 문제 외 4개)을 골라 검증까지 따라갑니다.
- **출하(Ship).** 바꾼 것을 내보내는 경우입니다. PR을 열고, 초록불이 될 때까지 지켜보고, 검증된 스택을 올리거나, 큐 전체를 autopilot으로 돌립니다.

플레이북은 끝에서 다음 플레이북을 알려 줍니다. 무인 실행(Autonomous run)과 worktree 정리(Worktree cleanup)는 어느 단계에서나 씁니다.

모든 스킬은 `/empstack:<이름>`으로 직접 부를 수 있습니다. empstack 자체에 대한 질문은 `/empstack:help`가 답합니다. `/empstack:language 한국어`를 실행하면 아래의 답변 언어 교정이 켜집니다. 전체 목록은 [플레이북](#플레이북)과 [스킬](#스킬)에 있습니다.

## 플레이북

진입 스킬이 작업마다 이 중 하나를 엽니다. 모두 [`plugin/skills/empstack/playbooks/`](plugin/skills/empstack/playbooks/)에 있고, 끝에서 다음 플레이북을 알려 줍니다.

| 단계 | 플레이북 | 하는 일 |
| --- | --- | --- |
| 지도 | [Wayfinder](plugin/skills/empstack/playbooks/wayfinder.md) | 한 세션에 담기지 않는 일에 씁니다. 트래커에 결정 티켓 지도를 쓰고, 세션마다 티켓 하나씩 풉니다. 직접 만들지는 않습니다. |
| 결정 | [Prototype](plugin/skills/empstack/playbooks/prototype.md) | 실행해 보면 정할 수 있는 설계 선택을, 버릴 시안을 빠르게 만들어 정합니다. |
| 결정 | [Investigation](plugin/skills/empstack/playbooks/investigation.md) | 읽기 전용입니다. 코드, 실행 중 증상, 이미 있는 캡처(프로필, 힙 스냅숏, 트레이스)에 대한 질문에 출처를 단 설명이나 추천으로 답하고, 아무것도 바꾸지 않습니다. |
| 분해 | [Decomposition](plugin/skills/empstack/playbooks/decomposition.md) | 정해진 일을 PR 하나씩의 티켓으로 나누고, 선행 관계와 검증 방법을 답니다. 나눈 결과는 사용자가 승인하고, 구현은 하지 않습니다. |
| 구현 | [Bug fix](plugin/skills/empstack/playbooks/bug-fix.md) | 재현부터 시작합니다. 내보내는 줄마다 실행 중에 얻은 증거가 있어야 합니다. |
| 구현 | [Refactoring](plugin/skills/empstack/playbooks/refactoring.md) | 동작은 고정한 채 구조만 바꿉니다. 도중에 찾은 버그나 빠진 기능은 따로 뗍니다. |
| 구현 | [Perf issue](plugin/skills/empstack/playbooks/perf-issue.md) | 기준 트레이스를 먼저 잡고, 수정마다 측정값을 붙입니다. |
| 구현 | [Hillclimb](plugin/skills/empstack/playbooks/hillclimb.md) | 지표 하나를 목표까지 반복해서 올립니다. 변경 하나, 측정 하나, 유지 또는 되돌리기. |
| 구현 | [Visual parity](plugin/skills/empstack/playbooks/visual-parity.md) | UI를 스크린숏 기준선과 픽셀 단위로 똑같이 유지하고, 이미지 비교로 증명합니다. |
| 구현 | [Authoring a skill or agent](plugin/skills/empstack/playbooks/authoring-a-skill-or-agent.md) | SKILL.md나 에이전트 정의를 쓰거나 고칩니다. 직접 만든 에이전트 종류에 모델 스위치와 자동 압축 크기를 주는 일도 여기서 합니다. |
| 구현 | [Eval](plugin/skills/empstack/playbooks/eval.md) | 후보를 비교하는 블라인드 실험을 설계하고, 돌리고, 결과를 정리합니다. |
| 출하 | [Opening a PR](plugin/skills/empstack/playbooks/opening-a-pr.md) | trunk에서 딴 worktree, 작은 커밋, diff에 `/simplify`, 그다음 PR입니다. PR을 요청했거나 무인 실행일 때만 돕니다. |
| 출하 | [Babysit](plugin/skills/empstack/playbooks/babysit.md) | 열린 PR을 세 모드 중 하나로 지켜봅니다. 병합 가능할 때까지 미는 `drive`, 리뷰 스레드만 보는 `threads-only`, 한 번 훑는 `check`. |
| 출하 | [Shipping](plugin/skills/empstack/playbooks/shipping.md) | PR마다 코드를 쓰지 않은 에이전트가 검증하게 하고, 검증된 묶음을 스택 맨 아래부터 올립니다. |
| 출하 | [Autopilot-full](plugin/skills/empstack/playbooks/autopilot-full.md) | PR 큐를 구현부터 병합 준비까지 끌고 갑니다. PR마다 담당이 하나씩 있고, 리뷰 스웜이 코드를 증명합니다. 반영을 요청했을 때만 병합하고, 아니면 병합하지 않은 채 넘겨줍니다. |
| 어느 단계든 | [Autonomous run](plugin/skills/empstack/playbooks/autonomous-run.md) | 확인할 수 있는 종료 조건을 먼저 정하고, 멈추지 않고 거기까지 갑니다. |
| 어느 단계든 | [Worktree cleanup](plugin/skills/empstack/playbooks/worktree-cleanup.md) | git worktree를 크기, 나이, 병합 상태, 쓰는 대화별로 점검하고, 안 쓴다고 확인된 것만 지웁니다. |

맞는 플레이북이 없는 큰 일은 `figure-it-out` 스킬로 갑니다.

## 스킬

모든 스킬은 `/empstack:<이름>`으로 돌립니다. **시작** 칸은 누가 시작하는지 말합니다.

- **Claude**: 모델의 스킬 목록에 있습니다. 요청이 맞으면 Claude가 시작하고, 직접 입력해도 됩니다.
- **사용자**: 직접 입력해야만 시작합니다. 설정을 바꾸거나, 요청한 상태를 보여 주거나, 사용자의 것을 다시 손보는 스킬입니다.
- **단계**: 비용이 들지 않게 목록에서 뺐습니다. 플레이북 단계가 필요할 때 열고, 언제든 직접 입력해도 됩니다.

### 진입과 도움말

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`empstack`](plugin/skills/empstack/SKILL.md) | 워크플로 자체입니다. 작업 단계에 맞는 플레이북을 알려 줍니다. 세션 시작 안내가 언제 쓸모 있는지 알려 주지만 여는 건 모델의 판단이므로, 확실히 쓰려면 `/empstack:empstack <작업>`을 입력하세요. | Claude |
| [`help`](plugin/skills/help/SKILL.md) | empstack 자체와, 어떤 일에 어떤 스킬이 맞는지에 답합니다. | Claude |
| [`adaptive-autocompact`](plugin/skills/adaptive-autocompact/SKILL.md) | "이 세션만 자동압축 35만으로 설정해"처럼 말로 요청하면 이 세션만의 자동 압축 지점을 정하거나 되돌립니다. "이번 작업만 50만으로 늘려줘"처럼 지금으로 한정하면 다음 압축까지만 유지합니다. `/empstack:` 명령은 없고, 직접 하려면 `/empstack-adaptive-autocompact 400k`, `400k once`, `default` 중 하나를 입력합니다. | Claude |

### 따라잡기와 이해

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`recall`](plugin/skills/recall/SKILL.md) | 최근 세션들에서 한 주제에 대한 맥락을 다시 모아 줍니다. | 사용자 |
| [`diagram`](plugin/skills/diagram/SKILL.md) | 흐름, 구조, 계획을 Mermaid 글로 써서 컬러 그림으로 그립니다. 데스크톱 앱과 터미널 모두에서 됩니다. | Claude |
| [`how`](plugin/skills/how/SKILL.md) | 서브시스템이 지금 어떻게 동작하는지, 새 코드는 어디에 둬야 하는지 설명합니다. | 단계 |
| [`why`](plugin/skills/why/SKILL.md) | 코드가 왜 이렇게 생겼는지, 어떤 숫자가 어디서 왔는지 그 이력을 출처로 들어 설명합니다. | 단계 |
| [`teach`](plugin/skills/teach/SKILL.md) | 변경이나 서브시스템에 `how`, `why` 또는 둘 다를 돌리고 결과를 쉽게 풀어 줍니다. | 단계 |
| [`sharpen`](plugin/skills/sharpen/SKILL.md) | 프롬프트를 더 크게가 아니라 더 깊게 다시 씁니다. 최고 전문가라면 더할 것, 그들의 재료와 방법, 바깥 검증을 넣습니다. 프롬프트만 돌려주고 일 자체는 하지 않습니다. | 사용자 |
| [`reframe`](plugin/skills/reframe/SKILL.md) | 만들려는 것을 부르는 전문 용어를 이웃 분야 용어까지 알려 주고, 인용한 출처를 모두 확인한 뒤, 사용자의 설명을 그 용어로 다시 씁니다. 만들 것을 일상 언어로 설명했는데 그 분야에 자리 잡은 용어가 있으면 `grill`이 먼저 권합니다. | 단계 |

### 기획과 설계

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`grill`](plugin/skills/grill/SKILL.md) | 열린 결정이 모두 정해질 때까지 인터뷰합니다. 한 번에 번호 붙은 질문을 다섯 개까지, 질문마다 추천 답을 붙입니다. 무엇을 만들지 사용자가 정할 때 진입 스킬이 돌리고, Wayfinder 플레이북은 이것으로 목표를 정합니다. | 단계 |
| [`architect`](plugin/skills/architect/SKILL.md) | 함수 경계를 넘는 코드를 쓰기 전에 타입, 시그니처, 모듈 경계의 모양을 두 가지 그려 보고, 호출하는 쪽이 가장 적게 알아도 되는 쪽을 고릅니다. 여러 시스템에 걸치거나 되돌리기 어려운 설계는 `arena`로 갑니다. | 단계 |
| [`domain-modeling`](plugin/skills/domain-modeling/SKILL.md) | 설계하면서 프로젝트 용어를 `GLOSSARY.md`에 정리하고 결정을 ADR로 남깁니다. | 단계 |
| [`setup-tracker`](plugin/skills/setup-tracker/SKILL.md) | 이 저장소의 이슈와 도메인 문서가 어디 있는지 기록합니다. Wayfinder와 Decomposition 플레이북에 필요하고, 저장소마다 한 번 합니다. | 단계 |
| [`research`](plugin/skills/research/SKILL.md) | 질문을 1차 출처로 조사해서 출처를 단 보고서 파일로 저장합니다. 읽는 일은 백그라운드 에이전트가 합니다. | 단계 |
| [`figure-it-out`](plugin/skills/figure-it-out/SKILL.md) | 맞는 플레이북이 없는 크거나 여러 곳에 걸친 일에 씁니다. 맞춤 플레이북을 먼저 설계하고, 나중에 검토할 수 있는 결정 기록을 남기며 돌립니다. | 단계 |
| [`arena`](plugin/skills/arena/SKILL.md) | 후보 둘 이상에게 같은 작업을 맡기고 따로 둔 심판이 점수를 매기게 한 뒤, 각각의 좋은 부분을 골라 하나로 합칩니다. 점수가 오르는 동안 라운드를 두 번까지 더 돕니다. | 단계 |

### 리뷰와 품질

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`interrogate`](plugin/skills/interrogate/SKILL.md) | 적대적 리뷰입니다. 여러 리뷰어가 변경이나 설계를 깨 보고, 실행으로 증명된 지적만 남깁니다. 보고만 하고 고치지는 않습니다. | 단계 |
| [`blast-radius`](plugin/skills/blast-radius/SKILL.md) | 테스트가 닿지 않는 곳(저장된 데이터, 다른 프로세스나 언어, 라이브러리 동작, 타이밍)에서 변경이 안전한지 코드를 돌려서 증명합니다. | 단계 |
| [`no-comments`](plugin/skills/no-comments/SKILL.md) | 리뷰 전에, 주석을 쓰지 않은 `comment-sicko` 에이전트로 diff의 쓸데없는 주석을 지우고, 짚어 낸 임시방편 코드를 고치고, "지우지 말 것" 같은 주석은 검사로 바꿉니다. | 단계 |
| [`typescript-best-practices`](plugin/skills/typescript-best-practices/SKILL.md) | `.ts`, `.tsx` 작업에 쓰는 TypeScript 규칙입니다. | 단계 |
| [`benchmark-checklist`](plugin/skills/benchmark-checklist/SKILL.md) | 벤치마크나 속도 향상 수치를 보고하거나 그에 따라 움직이기 전에 확인하는 체크리스트입니다. | 단계 |
| [`show-me-your-work`](plugin/skills/show-me-your-work/SKILL.md) | 길거나 무인으로 도는 작업에서 결정마다 한 줄씩 기록을 남겨, 나중에 검토할 수 있게 합니다. | 단계 |

### 검증

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`create-verification-skill`](plugin/skills/create-verification-skill/SKILL.md) | 앱을 사용자처럼 조작해서 UI, CLI, 서비스 동작을 증명하는 프로젝트 스킬(`verify-*`)을 만듭니다. | 단계 |
| [`maintain-verification-skill`](plugin/skills/maintain-verification-skill/SKILL.md) | 그 검증 스킬과 기능 지도를 실제 앱과 맞춰 보고 어긋난 곳을 고칩니다. | 단계 |
| [`create-formal-verification-skill`](plugin/skills/create-formal-verification-skill/SKILL.md) | 경쟁 상태, 상태 기계, 불변식처럼 테스트가 잘 닿지 않는 위험한 코드를 형식 검증하는 프로젝트 스킬을 만듭니다. | 단계 |
| [`maintain-formal-verification-skill`](plugin/skills/maintain-formal-verification-skill/SKILL.md) | 코드가 바뀐 뒤 형식 검증을 고쳐 다시 돌리고, 실패가 모델이 어긋난 것인지 진짜 버그인지 알려 줍니다. | 단계 |
| [`statechart`](plugin/skills/statechart/SKILL.md) | TLA+ 모델이나 Lean 4 증명을 확인하고 Mermaid 차트로 그립니다. 나쁜 상태나 증명되지 않은 빈틈마다 가장 짧은 경로를 보여 줍니다. | 단계 |

### 글쓰기

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`technical-writing`](plugin/skills/technical-writing/SKILL.md) | 문서, README, RFC, PR 설명, 커밋 메시지를 쓰거나 검토할 때의 규칙입니다. 에이전트가 읽는 글을 가리는 규칙도 있습니다. 코드를 되풀이하는 문장은 지우고, 검사로 강제할 수 있는 규칙은 검사로 바꾸고, 판단은 남깁니다. | 단계 |
| [`unslop`](plugin/skills/unslop/SKILL.md) | 어떤 글에서든 AI 티를 걷어 냅니다. | 단계 |

### 교훈과 에이전트 규칙

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`correct`](plugin/skills/correct/SKILL.md) | 이 저장소에서 에이전트가 되풀이하는 실수를 찾아 타입, 린트, 테스트로 아예 못 하게 만듭니다. 하나하나 지난 실수로 증명합니다. | 단계 |
| [`no-prose`](plugin/skills/no-prose/SKILL.md) | 저장소 전체에서 에이전트가 읽는 문서, 규칙, 스킬을 **technical-writing**의 규칙으로 점검합니다. 요청하면 남은 글이 도움이 되는지 블라인드 제거 실험으로 확인하는데, 실행 횟수와 비용을 먼저 밝히고 두 조건 2회씩으로 작게 시작합니다. | 사용자 |
| [`reflect`](plugin/skills/reflect/SKILL.md) | 이 대화에서 배운 것을 기존 스킬의 수정안으로 바꾸고, 승인을 받은 뒤에 고칩니다. 스킬에 필요한 단계가 없었거나 잘못 이끈 단계가 있었으면 진입 스킬이 권합니다. | 단계 |
| [`automate-me`](plugin/skills/automate-me/SKILL.md) | 최근 대화와 몇 가지 질문으로 사용자의 작업 습관을 익힙니다. 매 세션 적용할 몇 줄은 직접 골라 `~/.claude/rules/` 아래 짧은 규칙 파일에 두어 세션마다 실리게 하고, 나머지는 입력하면 도는 개인 스킬(`my-mode`, 프로젝트에서는 `<handle>-mode`)에 둡니다. | 단계 |

### 설정과 관리

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`setup`](plugin/skills/setup/SKILL.md) | Node와 Python을 확인하고 스위치보드를 씁니다. 서브에이전트마다 모델과 추론 강도를 고정하고, 위임 정도와 자동 압축 크기를 정하는 곳입니다. 짧은 메인 에이전트도 권합니다. | 사용자 |
| [`language`](plugin/skills/language/SKILL.md) | `/empstack:language <언어>`로 영어로 나온 답을 그 언어로 다시 쓰게 하고, `off`로 끕니다. | 사용자 |
| [`prompt-overlay`](plugin/skills/prompt-overlay/SKILL.md) | `/empstack:prompt-overlay <바꿀 내용>`으로 시스템 프롬프트나 도구 설명에 씌울 내 찾아 바꾸기 규칙을 `~/.claude/empstack/prompt-overlay.md`에 씁니다. `system prompt overlay`가 켜져 있으면 다음 세션부터 적용됩니다. | 사용자 |

### TokenEconomizer

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`te-status`](plugin/skills/te-status/SKILL.md) | 이 저장소에서 TokenEconomizer가 배운 것과 한 일을 보여 줍니다. | 사용자 |
| [`te-config`](plugin/skills/te-config/SKILL.md) | 설정을 보거나 바꿉니다. `show`, `set KEY=VALUE`, `unset KEY`, 모든 저장소에 적용하려면 `--global`. | 사용자 |
| [`te-toolprune`](plugin/skills/te-toolprune/SKILL.md) | 이 저장소에서 뺀 도구를 보여 주고, 되살리거나 가지치기를 적용합니다. `show`, `apply`, `restore`, `refresh-catalog`, `measure`. | 사용자 |
| [`te-microskills`](plugin/skills/te-microskills/SKILL.md) | 세션 시작 때 넣는 저장소 사실을 보여 줍니다. `forget ID`로 틀린 사실을 뺍니다. | 사용자 |
| [`te-repos`](plugin/skills/te-repos/SKILL.md) | 상태를 기록하는 저장소 목록을 보거나 합칩니다. `list`, `migrate`, `merge KEY [INTO]`. | 사용자 |

### 원칙

짧은 규칙 13개입니다. 진입 스킬 옆 [`build.md`](plugin/skills/empstack/references/build.md)가 각각 언제 쓰는지 정해 두고, 에이전트는 결정에 영향을 준 원칙을 답에 밝힙니다. 각각 `/empstack:principle-<이름>`이고, 모두 **단계**로 시작합니다.

| 원칙 | 언제, 어떻게 |
| --- | --- |
| [`attack-the-premise`](plugin/skills/principle-attack-the-premise/SKILL.md) | 같은 전제를 둔 수정 두 개가 같은 검사에서 실패했을 때: 전제를 적고 그것을 시험합니다. |
| [`minimize-reader-load`](plugin/skills/principle-minimize-reader-load/SKILL.md) | 따라가기 어려운 코드: 층, 숨은 상태, 호출하는 곳이 하나뿐인 감싸기를 걷어 냅니다. |
| [`converge-on-the-target`](plugin/skills/principle-converge-on-the-target/SKILL.md) | 덧대야만 들어가는 변경, 다시 쓰기, 새 내부 API: 목표 설계를 만들고 호출하는 곳을 모두 옮긴 뒤 옛 경로를 한 번에 지웁니다. |
| [`build-the-lever`](plugin/skills/principle-build-the-lever/SKILL.md) | 비슷한 수정이 많거나 누군가 결과를 다시 확인해야 할 때: 그 일을 하거나 증명하는 도구를 만들어, 리뷰어가 다시 돌릴 수 있게 합니다. |
| [`model-the-domain`](plugin/skills/principle-model-the-domain/SKILL.md) | 새 데이터나 타입, 상태나 분기가 많은 로직: 데이터 모양부터 정하고 규칙을 구조에 담습니다. |
| [`boundary-discipline`](plugin/skills/principle-boundary-discipline/SKILL.md) | 검증과 오류 처리: 시스템 경계에서만 막고, 안쪽 타입은 믿습니다. |
| [`make-operations-idempotent`](plugin/skills/principle-make-operations-idempotent/SKILL.md) | 충돌이나 재시도 뒤 다시 도는 단계: 몇 번을 돌아도 같은 끝 상태에 닿게 합니다. |
| [`separate-before-serializing-shared-state`](plugin/skills/principle-separate-before-serializing-shared-state/SKILL.md) | 병렬로 도는 쪽들이 같은 곳에 쓸 수 있을 때: 잠금을 더하기 전에 공유부터 없앱니다. |
| [`prove-it-works`](plugin/skills/principle-prove-it-works/SKILL.md) | 끝났다고 말하기 전에: 대리 지표나 "컴파일된다"가 아니라 실제 결과물을 확인합니다. |
| [`fix-root-causes`](plugin/skills/principle-fix-root-causes/SKILL.md) | 디버깅: 시스템이 처음 어긋난 곳을 고칩니다. |
| [`sequence-verifiable-units`](plugin/skills/principle-sequence-verifiable-units/SKILL.md) | 여러 단계의 일이나 쌓인 PR: 작은 단위로 나누고, 하나씩 검증한 뒤 다음으로 갑니다. |
| [`test-behavior-not-implementation`](plugin/skills/principle-test-behavior-not-implementation/SKILL.md) | 테스트를 쓰거나 남길 때: 코드를 쓰는 쪽이 볼 수 있는 동작을 확인합니다. |
| [`explain-the-number`](plugin/skills/principle-explain-the-number/SKILL.md) | 측정한 숫자: 무엇이 그 숫자를 제한하는지 찾고, 엉뚱한 것을 잰 게 아닌지 배제합니다. |

다른 원칙에 합쳤거나 다른 곳으로 옮긴 예전 원칙입니다. `/empstack:principle-<이름>` 명령은 없어졌습니다.

| 예전 원칙 | 지금 |
| --- | --- |
| `exhaust-the-design-space` | Prototype 플레이북: 선례가 없거나 느낌으로 갈리는 선택은 경쟁 시안을 나란히 비교합니다. |
| `guard-the-context-window` | `skills/empstack/references/subagents.md`: 여기서 읽을 때와 서브에이전트에 맡길 때의 비용. |
| `never-block-on-the-human` | 진입 스킬의 Contract. |
| `encode-lessons-in-structure` | 진입 스킬 `references/build.md`의 Default 한 줄, 그리고 에이전트가 되풀이하는 실수에는 **correct**. |
| `subtract-before-you-add` | Refactoring 플레이북. |
| `foundational-thinking` | `model-the-domain`, 준비 작업 순서는 `sequence-verifiable-units` |
| `type-system-discipline` | `model-the-domain` |
| `redesign-from-first-principles` | `converge-on-the-target` |
| `outcome-oriented-execution` | `converge-on-the-target` |
| `migrate-callers-then-delete-legacy-apis` | `converge-on-the-target` |
| `experience-first` | 기능을 덜어 내거나 덜 내보내기: 모델이 시키지 않아도 합니다. 느낌으로 갈리는 선택: Prototype 플레이북. |
| `laziness-protocol` | 변경이 닿는 호출부와 읽는 곳을 수정 전에 모두 찾기: `references/build.md`의 Defaults. 군더더기부터 걷어 내기: Refactoring 플레이북. 가장 작은 변경: 모델이 시키지 않아도 합니다. |

### 예전 스킬

없어진 스킬과 플레이북, 지금 그 일을 맡는 곳입니다. 스킬의 `/empstack:<이름>` 명령은 없어졌습니다.

| 예전 스킬 | 지금 |
| --- | --- |
| `bro` | 방금 한 답을 쉬운 말로 다시 해 달라고 말로 요청합니다. |
| `in-your-own-words` | 작업을 시작하기 전에 목표를 다시 말해 달라고 말로 요청합니다. |
| `ketchup` | Claude Code의 `/recap`. 세션을 한 줄로 요약하고, 자리를 비웠다 돌아오면 저절로도 보여 줍니다. 무인 실행 뒤에는 최종 보고가 사용자를 기다리는 항목을 적습니다. |
| `ketchup-video` | `ketchup`과 같이 `/recap`. 영상 요약은 없습니다. |
| Pause safely (플레이북) | 멈추기 전에 `wip:` 커밋과 메모를 남겨 달라고 말로 요청합니다. Claude Code가 대화 기록을 남기므로 `--resume`이나 세션 목록으로 같은 대화를 이어 갑니다. 무인 실행을 계속 이어 가기: 진입 스킬 Contract의 Unattended runs. autopilot 멈추기: Autopilot-full 7단계. |
| Session pickup (플레이북) | 이어 갈 노트를 지목해 요청합니다("HANDOFF.md 읽고 이어서 해"). 노트가 없으면 `/empstack:recall`이 이전 대화를 이어받습니다. |
| `swarm` | 병렬 작업자를 말로 요청합니다. 규칙은 [`subagents.md`](plugin/skills/empstack/references/subagents.md)의 Parallel workers에 있고, `swarm workers`에 고정한 값도 그대로 적용됩니다. |
| `tdd` | [버그 수정](plugin/skills/empstack/playbooks/bug-fix.md) playbook의 4단계. 실패하는 테스트를 수정보다 먼저 커밋하고, 수정 전에 버그 때문에 실패하는지 확인하며, 기존 테스트는 의도한 동작이 바뀌었을 때만 고칩니다. |

## 알아서 돌아가는 것

- **루프 가드, 2단계.** 1단계: 사이에 성공한 도구 호출 없이 같은 입력으로 3번 실패한 호출은 다음 시도에서 바로 거부합니다. 모델 호출이 없습니다. 2단계: 도구 호출이 18번쯤 쌓인 뒤에는 TokenEconomizer의 판정 모델이 더 큰 루프(같은 수정과 같은 실패의 반복)를 찾아 턴의 방향을 한 번 돌립니다. 턴을 멈추지는 않습니다.
- **루트 전체 탐색 차단.** 파일 시스템 루트 전체를 훑는 셸 명령(`find /`, `grep -r … /`, `rg … C:/`)은 Bash에서든 PowerShell 호출이 띄운 `bash -c` 안에서든 거부됩니다. Windows에서는 끝나지 않기 때문입니다. 홈 폴더처럼 루트 아래 폴더는 통과합니다.
- **도구 가지치기.** 저장소에서 여러 세션 동안 쓰지 않은 도구는 그 저장소에서 더 싣지 않습니다. 나중에 모델이 그 도구를 찾거나 호출하면 훅이 같은 세션 안에서 되살리고, 사용자가 아니라 가지치기가 막았던 것이라고 알려 줍니다. 이렇게 되살린 도구나 전에 쓴 도구도 그만큼 다시 쓰지 않으면 다시 뺍니다. 가지치기가 아직 세지 않은 세션에서 호출한 도구, empstack 자체 MCP 도구, 데스크톱 앱의 턴 도구는 빼지 않습니다. 규칙이 걸려도 Claude Code가 목록에 남겨 두는 내장 도구는 아끼는 토큰이 없으므로 빼지 않습니다. 세션은 뺀 도구를 MCP 서버 단위로 알려 주는 한 줄로 시작합니다. 이름 목록이 약 6,300토큰이던 자리를 약 460토큰으로 대신합니다. 목록이 적힐 때 이미 실행 중인 세션은 다음 프롬프트에서 빠진 도구와 되살리는 법을 듣습니다. Claude Code는 목록을 바로 적용하고, 빠진 도구 호출을 어떤 훅보다 먼저 거부하기 때문입니다. auto mode에서는 Claude Code가 거부 규칙 목록을 Claude에게 보여 주는데, 가지치기가 쓴 규칙은 그 목록에서 뺍니다.
- **스킬 목록 접기.** 기본은 켜짐이고 `skill fold: off`로 끕니다. 저장소에 세션이 20개 기록된 뒤부터(`skill fold sessions: N`으로 1~200 사이에서 바꾸며, 스위치 옆 숫자칸으로도 바꿉니다), 최근 20개 세션에서 모델이 Skill 도구로(메인 대화든 서브에이전트든) 한 번도 부르지 않은 스킬은 설명 없이 이름만 목록에 나옵니다. Claude Code가 `skillOverrides`에서 `name-only`로 둔 스킬을 보여 주는 모양 그대로입니다. Skill 도구로는 그 이름으로 그대로 부를 수 있고, 한 번 부르면 다음 세션부터 설명이 돌아옵니다. empstack 자체 스킬과 세션의 슬래시 명령에 없는 이름은 접지 않고, empstack이 모르는 모양의 목록은 그대로 둡니다. 헤드리스 실행(`claude -p`)은 기록하지 않습니다. Claude Code 2.1.346에서 기본 스킬과 empstack 스킬만 둔 Haiku 세션으로 재 보니 목록은 8,440자에서 958자로, 첫 요청은 19,377 토큰에서 16,747 토큰으로 줄었고, 접힌 스킬을 이름으로 부르면 전과 같이 불러왔습니다(세션 20개를 호출 없이 기록한 한 체크아웃에서 `skill fold: off`와 `on` 비교).
- **반복 읽기.** 같은 에이전트가 이미 읽은 파일을 같은 offset과 limit로 다시 Read했는데 내용이 그대로이고 앞선 결과가 아직 컨텍스트에 있으면, 그 결과를 가리키는 한 줄 안내로 답합니다. 리드와 서브에이전트는 따로 세고, 압축이나 되감기 뒤에는 처음부터 다시 셉니다.
- **도구 지연 로드.** `Artifact`, `PowerShell`, `Workflow`처럼 쓰는 작업이 드문 도구와 데스크톱 앱의 브라우저, 아티팩트, 문서 도구는 이름만 싣고, 모델이 필요할 때 ToolSearch로 불러옵니다.
- **컬러 다이어그램.** 그림을 요청하면 모델이 Mermaid 글을 쓰고, `diagram` 스킬이 라이트와 다크 테마를 따르는 컬러 SVG로 그립니다. 데스크톱 앱은 파일 창에 띄우고, 터미널은 브라우저로 엽니다. 그리는 도구인 Pele는 처음 쓸 때 `~/.claude/empstack/diagram`에 설치됩니다 (npm에서 2.3MB). 데스크톱 앱의 파일 보내기 도구 설명에는 `.mmd` 파일이 글자 그대로 보인다는 사실을 덧붙입니다.
- **저장소 사실.** 여러 세션에서 되풀이되는 실패(예: `pytest`는 없고 `python -m pytest`는 됨)를 사실로 기록해 세션 시작 때 알려 줍니다. 최대 4개, 150토큰이고 모델 호출은 없습니다. 저장소의 첫 세션에서는 그 저장소의 예전 Claude Code 세션을 한 번 읽어서, 학습을 0이 아닌 상태에서 시작합니다.
- **마무리 점검.** 그 요청에서 쓰거나 진행한 계획에 항목이 남은 채 끝나는 턴(질문으로 끝나거나 중첩 세션을 시작하거나 그 세션에 메시지를 보낸 턴은 빼고), 빈 보고나 `Status:` 줄 없는 보고로 끝나는 서브에이전트는 마저 끝내도록 돌려보냅니다. 함수 시그니처를 바꾸거나 이름을 바꾸거나 지운 턴에서, 그 이름을 쓰는 파일을 한 번도 열어 보지 않았다면 그 목록을 한 번 보내 줍니다. 그러면 각 파일을 확인하거나 영향이 없는 이유를 말해야 합니다. 한 요청의 편집이 서브에이전트 것까지 합쳐 프로젝트 안, `.empstack/` 밖에 코드를 20줄 이상 더했다면, 그 코드를 쓰지 않은 서브에이전트에게 변경의 버그를 찾게 하고 진짜 버그는 사소한 것까지 테스트 먼저 고치라고 한 번 돌려보냅니다. 넘겨주는 브리프는 작성자가 놓치는 입력을 묻습니다. 같은 입력의 다른 표기, 반복 호출, 읽기·쓰기·생성 호출의 각 실패, 같은 데이터를 읽는 다른 코드, 설정, 새 상태와 이어 받은 상태입니다. 나중에 발견된 버그 20개를 들여온 empstack 커밋 15개에 되돌려 돌려 보니, 이 브리프를 받은 새 리뷰어는 13.5개, 버그만 찾으라고 한 리뷰어는 9개를 찾았고, Sonnet으로 한 번에 약 $0.35, 1분이 들었습니다(측정). 리드가 이미 그 브리프로 리뷰어를 띄웠다면 돌려보내지 않습니다. `solo` 모드에서는 하지 않고 `bug review: off`로 끕니다. 그런 코드를 100줄 이상 더했는데 내장 `simplify` 스킬을 한 번도 돌리지 않았다면, 관점마다 서브에이전트를 하나씩 띄우는 대신 모든 관점을 맡은 `verifier` 하나로 diff에 돌리거나, 필요 없는 이유를 한 줄로 말하라고 같은 돌려보내기에서 버그 리뷰 뒤에 한 번 요청합니다. 서브에이전트, 또는 그 요청에서 띄운 셸이나 Monitor가 아직 돌고 있으면 리드의 점검은 기다립니다.
- **글 점검.** 기본은 켜짐이고 `prose check: off`로 끕니다. 리드나 서브에이전트가 주석을 처음 더하거나(파일 종류로 판단하고, 린트·타입 지시문은 뺌) 에이전트가 읽는 글(`CLAUDE.md`, `AGENTS.md`, `.claude/rules/`, `.claude/commands/`, 스킬이나 에이전트의 마크다운)을 처음 고치면 한 줄을 받습니다. 코드를 되풀이하는 문장은 지우고, 검사로 강제할 수 있는 규칙은 검사로 바꿔 먼저 실패를 확인하고, 판단만 남기라는 내용이며 **technical-writing**의 "Prose agents read" 경로가 붙습니다. 컨텍스트마다 한 번, 압축한 뒤 다시 한 번입니다. 둘 다 해당하지 않는 편집에서는 파일을 읽지 않습니다.
- **연속 읽기 점검.** 기본은 켜짐이고 `serial reads: off`로 끕니다. 리드나 서브에이전트가 읽기만 하는 호출(Read, Grep, Glob, LS, 읽기만 하는 셸 명령)을 한 번에 하나씩 담은 메시지를 3번 연달아 보내면 한 줄을 받습니다. 메시지마다 컨텍스트 전체를 다시 읽으니, 이미 이름을 아는 읽기는 한 메시지에 모아 보내고 다음 읽기가 앞 결과를 필요로 할 때만 이어 보내라는 내용입니다. 한 메시지 안의 병렬 읽기는 한 메시지로 세고, 무언가를 바꾸는 호출이 나오면 처음부터 셉니다. 컨텍스트마다 한 번, 압축한 뒤 다시 한 번입니다. 읽기 전용이 아닌 호출에서는 파일을 읽지 않고, 읽기 전용 호출은 대화 기록의 마지막 64 KB만 읽습니다.
- **도구 출력 접기.** 기본은 켜짐이고 `tool output fold: off`로 끕니다. 셸 명령과 검색(Bash, PowerShell, Grep, Glob)의 2,000자 이상인 출력은 오류와 파일을 출력하는 명령(`cat`, `sed -n` 등. 단 출력이 로그 형태면 접음)만 빼고, 처음 보낼 때부터 짧은 메모로 모델에 갑니다. 메모에는 줄 수와 글자 수, 첫 줄, 그리고 세션 폴더에 Claude Code가 저장하는 출력 옆에 둔 사본 경로가 들어갑니다. 전체 텍스트는 다음 사용자 메시지에서 API가 지우는 시스템 메시지로 한 번만 함께 갑니다. 그래서 모델은 그 턴에 전체를 읽고, 이후 요청에는 메모만 남습니다. 모델은 시스템 메시지를 도구 결과보다 더 믿으므로, 남이 쓴 글은 도구 결과에 그대로 둡니다. 웹 페이지, MCP와 서브에이전트의 결과, 네트워크에서 가져오는 명령(`curl`, `gh`, `ssh`, 웹 주소가 든 명령)이 그렇습니다. 로컬 파일에 든 남의 글(예: 클론한 저장소를 `rg`로 검색한 출력)은 여전히 접히며, 닫을 수 없는 태그 안에 들어갑니다. 메모는 적어 두지 않은 정확한 값이 필요하면 기억에 기대지 말고 사본을 grep하라고 알립니다. 세션마다 한 번, 메인 에이전트의 Bash 출력이 6,000자 이상이고 대부분 반복되는 줄(빌드나 테스트 로그)이면, 이런 출력은 파일로 저장하고 필요한 줄만 출력하라는 한 줄이 붙습니다. 대화 안 시스템 메시지를 받는 모델(Claude Opus 5.5, Sonnet 5.5, Haiku 5.5, Opus 5, Opus 4.8, Fable 5 이후)에서만 동작합니다. 바꾼 요청에 API가 400으로 답하고 원래 요청은 통과하면, 그 요청과 이후 요청은 Claude Code가 다시 시작될 때까지 원래대로 갑니다. Sonnet 5.5에서 자체 벤치마크의 긴 출력 과제 3개로 측정함(7회, 5분 캐시 단가 기준 비용, 같은 과제를 이 기능 없이 돌린 것과 비교): 과제당 비용이 76%, 37%, 76% 줄었고, 점수는 확인 항목 114개 중 113~114개, 106개 중 105~106개였습니다. 틀린 것은 전부 합쳐 계산한 금액 하나와 기억한 이름 하나입니다.
- **시스템 프롬프트 오버레이.** 기본은 켜짐이고 `system prompt overlay: off`로 끄면 다음 세션부터 적용됩니다. 모델에 가는 요청마다 패치를 덧씌워 보내며 원본은 건드리지 않습니다. empstack은 프롬프트를 줄이는 패치를 함께 담고 있으며, 이 패치들은 데스크톱 앱 2.1.345의 메인과 서브에이전트 요청에서 만든 것으로, 표의 패치 하나는 시스템 프롬프트 블록, 도구 설명, 파라미터 설명 안의 연속된 줄 묶음을 줄인 글로 바꾸며, 요청에 그 묶음의 줄이 모두 있으면 적용됩니다. 그래서 설정이나 새 Claude Code가 바꾼 줄은 그대로 가고 나머지 패치는 계속 적용됩니다. 줄마다 따로 검토했으므로 설정이 그 옆에 문단을 넣거나 빼도 패치는 적용되며, 같은 줄을 자리마다 다르게 고친 경우에만 위아래로 빈 줄을 뺀 두 줄씩이 검토할 때와 같아야 합니다. 표에는 원문 없이 원문 각 줄의 sha256과 바꿀 글만 있습니다. 줄인 프롬프트는 요청의 시스템 프롬프트와 도구만으로 정해지므로 원래 요청이 받을 캐시 적중을 모두 그대로 받고, 설정은 세션 시작 때 한 번 읽으므로 한 세션의 프롬프트는 끝까지 같습니다. 줄인 요청에 API가 400으로 답하고 원래 요청은 통과하면, 그 뒤 요청은 Claude Code가 다시 시작될 때까지 원래대로 갑니다. 켜져 있는 동안 이렇게 400으로 멈추면 사이드바 줄에 `멈춤(요청 거부됨)`이, 세션에서 가장 큰 요청이 500토큰도 안 줄면 `여기선 거의 안 먹힘`이 뜹니다. 표가 맞으면 터미널에서 약 0.9k~1.4k, 데스크톱 앱에서 약 3.4k가 줄어듭니다. 내 규칙은 `~/.claude/empstack/prompt-overlay.md`에 둡니다(`/empstack:prompt-overlay`가 써줌). 규칙마다 표를 적용한 뒤 모델이 보는 텍스트에서 문구를 찾아 바꾸거나 지우거나 덧붙입니다. 내 규칙이 바꾼 것은 안전 규칙까지 전부 본인 책임입니다. 터미널(`claude -p`, Haiku, Claude Code 2.1.346)에서 요청마다 되풀이되는 시스템 프롬프트와 도구가 9,033 → 7,590토큰으로 줄었습니다(같은 실행을 반복했을 때의 캐시 읽기, 오버레이 끔과 켬 비교). 캡처한 데스크톱 앱 메인 요청 캡처를 JSON으로 재면 2.1.345는 55,511 → 41,437자, 2.1.347은 55,614 → 41,240자로 줄었습니다. 앱에서는 다른 세션 띄우는 방법(context, worktree, 클라우드·원격 대상, 링크)을 `start_session` 도구 설명으로 옮겨, 그 도구를 불러올 때만 읽히게 합니다. 실제 세션이 그 도구를 불러오기 직전 14개 지점에서 불러온 비율은 원래대로 17/56, 옮긴 뒤 14/56(Sonnet, 지점마다 4회)으로, 우연으로 설명되는 차이입니다(Fisher p = 0.67). 승인된 계획의 단계를 세션으로 나누는 규칙도 같은 방식으로 `ExitPlanMode` 도구 설명으로 옮깁니다. 만든 PC의 데스크톱 세션에서 30일 동안 계획 승인이 한 번뿐이라 재생 테스트는 하지 않았습니다. 게시한 아티팩트를 고쳐 다시 게시하는 방법은 `Artifact` 도구 설명으로 옮깁니다. 앱은 `Artifact` 도구가 켜져 있을 때만 이 문단을 넣습니다.
- **같은 파일 동시 편집 경고.** 기본은 켜짐이고 `file collisions: off`로 끕니다. 리드나 서브에이전트가 파일을 고칠 때(Edit, Write, MultiEdit, NotebookEdit), 아직 실행 중인 다른 서브에이전트가 같은 경로의 그 파일을 고친 적이 있으면, 편집은 그대로 되고 결과에 파일과 그 워커를 밝힌 한 줄이 붙습니다. 서브에이전트에게는 그 파일에서 손을 떼고 바꾼 내용을 보고에 적으라고, 리드에게는 그 워커를 기다리거나 파일을 되가져간다고 알리라고 합니다. 파일과 에이전트 쌍마다 한 번입니다. 워크트리는 워커마다 경로가 달라 해당하지 않습니다. 다른 에이전트가 고친 적 없는 파일의 편집은 아무것도 읽지 않습니다.
- **압축.** 요약을 인계서 형식으로 쓰게 하고, 압축 뒤에는 다시 읽을 스킬과 플레이북, 전체 기록 위치를 알려 줍니다.
- **adaptive autocompact.** 기본은 켜짐이고 `adaptive autocompact: off`로 끕니다. 리드는 프롬프트마다, 그리고 playbook을 읽은 뒤와 작업 목록의 단계를 마친 뒤에 `ctx 120k/267k`(쓰는 토큰/자동 압축 지점) 미터기를 봅니다. 압축 지점의 75%를 넘으면 크기를 올릴 조건을 덧붙입니다. 남은 일이 짧고, 파일에서 다시 읽을 수 없이 대화에만 있는 세부가 필요할 때만 올립니다. 이 크기는 Claude Code가 실제로 압축하는 값이며, settings의 `modelSettings`에 있는 모델별 `autoCompactWindow`를 먼저 읽습니다. 리드는 adaptive autocompact가 켜져 있을 때만 목록에 오르는 도구 `mcp__empstack__adaptive-autocompact`를 받습니다. 입력은 `compact`(요약에 남길 것), `next`(압축 뒤 바로 시작할 요청), `autocompact`(사용자가 요청한 크기, `400k` 또는 `default`. `once`를 함께 주면 다음 압축까지만), `raise`(lead가 스스로 하는 이동)입니다. 도구 설명은 요청이 앞선 대화를 이어받지 않으면 크기와 상관없이 먼저 압축하라고 알려 줍니다. 턴이 끝나면 `/compact`와 같은 압축을 돌려 세션 ID가 그대로이고, 이어서 `next` 요청을 보냅니다. `autocompact`는 `/empstack-adaptive-autocompact`처럼 이 세션의 지점을 정합니다. `raise`는 이 세션만 바꾸며, 사용자가 정한 크기나 세션 시작 때 크기보다 25%까지만 올릴 수 있고, 다음 압축이 일어나면 되돌아갑니다. `next` 요청은 대화에 그려지지 않아(전체 기록 ctrl+o에는 흐리게 남음) 사용자 메시지처럼 보이지 않습니다. adaptive autocompact는 요청 하나에 한 번만 압축해서 리드가 루프에 빠지지 않습니다.
- **위임 승인.** 기본값에서는 리드가 위임 계획을 한 문장으로 말하고 바로 서브에이전트를 띄웁니다. 스위치 모음집에서 `subagent approval: on`으로 두면 첫 서브에이전트는 계획을 보여 주고 사용자가 승인한 뒤에야 뜹니다.
- **모델 배정.** 서브에이전트 지시문마다 `Switch:` 줄에 스위치 이름이 있습니다. 고정해 둔 스위치는 호출이 무엇을 요청했든 그 모델로 바꾸고, 추론 강도까지 적었으면 그것도 바꿉니다. `auto`면 서브에이전트를 띄우는 AI가 작업을 보고 직접 고르고, 사다리 표는 출발점으로만 씁니다. 이때 `model`을 적지 않은 호출은 그 에이전트 종류가 호출한 쪽의 모델로 돌게 되는 경우(`general-purpose`, `Explore`, `Plan`, 또는 `model`이 없거나 `model: inherit`인 에이전트 파일) 거부합니다. `fork`와 자기 모델이 정해진 종류는 그대로 통과합니다. `model`만 적고 `effort`를 적지 않은 호출도 거부합니다. 그러면 호출한 쪽과 같은 모델일 땐 호출한 쪽의 추론 강도로, 다른 모델일 땐 그 모델의 기본값으로 돌기 때문입니다. 승인 대화상자에서 고른 모델은 예외입니다. 검토 역할(`verifier`, `interrogate reviewers`, `arena cross-judge`, `trail reviewer`)은 `auto`에서 메인 대화보다 약한 모델을 거부합니다. 약한 검토자의 헛짚은 지적은 걸러지지만, 놓친 버그는 아무도 잡지 못하기 때문입니다. 값 끝에 크기를 붙이면(`verifier: haiku 150k`, `feature: auto 150k`) 그 스위치의 서브에이전트가 그 지점에서 자동 압축됩니다. empstack이 그 `autoCompactWindow`를 단 `worker` 사본을 등록하고 그 사본으로 띄웁니다. 설정이 서브에이전트에 주는 크기를 낮추기만 하고(최소 `100k`), `general-purpose` 같은 다른 에이전트 유형은 설정의 크기를 그대로 씁니다.
- **셸에서 부르는 모델.** 에이전트가 Bash나 PowerShell에서 `claude -p`를 실행할 때 `--model`과 `--effort`를 적지 않으면 거부합니다. 적지 않으면 아무리 작은 일이라도 계정의 기본 모델로 돌기 때문입니다. 세션은 모델을 고르는 규칙을 받고 시작합니다. Haiku low에서 시작하고, 답에 판단력이 필요할 때만 올리는 규칙입니다. 더 큰 모델을 직접 적은 호출은 그대로 돌고, 이 규칙이 세션당 한 번 결과에 붙습니다. `claude -p: haiku low`처럼 `claude -p` 스위치를 고정하면 모든 호출이 그 값을 적어야 합니다. `inherit`이면 검사하지 않습니다. 스크립트 파일 안의 `claude` 명령은 보지 못합니다.
- **에이전트가 띄우는 세션.** 데스크톱 앱에서 `start_session`을 `model` 없이 부르면 한 번 거부됩니다. 아무리 작은 일이어도 내 모델로 돌기 때문입니다. 같은 호출을 다시 보내면 내 모델로 시작됩니다.
- **중첩 서브에이전트 제한.** 기본값에서는 autopilot의 PR 담당만 에이전트를 더 띄울 수 있습니다. `nested subagents` 설정으로 바꿀 수 있습니다.
- **중첩 세션.** 데스크톱 앱에서 리드가 띄우는 세션의 지시문 앞에 훅이 한 줄을 붙입니다. 아무도 보고 있지 않을 수 있으니 되돌릴 수 있는 일은 스스로 정하고, 되돌릴 수 없는 단계 앞에서만 멈추라는 내용입니다. 그래서 아무도 보지 않는 질문을 남긴 채 멈추지 않습니다.
- **무인 실행 범위.** 무인 실행은 목표를 막는 문제만 고치고 나머지는 후속 작업으로 적어 둡니다. `autonomous scope: nearby`로 두면 작업하는 코드, 테스트, 도구 안에서 찾은 문제도 고치고, 하나마다 PR을 따로 엽니다. 그 밖의 문제는 어느 쪽이든 후속 작업으로 남습니다.
- **답변 언어 교정.** 언어를 정해 두면(한국어, 일본어, 중국어, 러시아어처럼 라틴 문자를 쓰지 않는 언어) 대부분 영어로 나온 답변을 한 번 돌려보내 그 언어로 다시 쓰게 합니다. 도구 호출 사이에 쓰는 중간 메모는 턴이 진행되는 동안 확인하고, 영어 메모가 나오면 남은 턴을 그 언어로 쓰라고 알립니다. 정해 두지 않았을 때 그런 언어로 말했는데 영어 답이 오면, Claude가 설정을 제안합니다. 이 기능은 교정만 합니다. 어떤 언어로 답할지는 사용자 자신의 메모리(`CLAUDE.md`)에 적는 한 줄이고, 명령이 그 줄을 추가할지 물어봅니다.
- **MCP 유휴 프록시.** 줄을 넣기 전에는 꺼져 있습니다. Claude 데스크톱 앱은 켜질 때 설정 파일에 있는 로컬(stdio) MCP 서버를 모두 띄우고, 앱을 끌 때까지 계속 켜 둡니다. 스위치보드에 `mcp idle: 60m`(`30m`, `2h` 등 아무 시간)을 두면, 세션을 시작할 때마다 이 서버들이 `plugin/mcp-proxy/proxy.mjs`를 거칩니다. 실제 서버는 처음 도구를 부를 때 켜고, 그 시간 동안 안 쓰면 서버와 그 하위 프로세스를 모두 끕니다. `mcp idle keep: a, b`에 적은 서버는 늘 켜 두고, `mcp idle: off`는 모든 서버를 원래대로 돌려놓습니다. empstack은 내용이 바뀔 때만 설정 파일을 쓰고, 처음 쓰기 전에 `<설정 파일>.empstack-backup`으로 한 번 복사해 둡니다. 바꾼 뒤에는 Claude가 데스크톱 앱을 다시 켜라고 한 번 알려 줍니다. `mcp idle` 줄이 없으면 empstack은 데스크톱 설정 파일을 읽지도 쓰지도 않습니다. 쉬고 있는 프록시 하나는 메모리를 약 13 MB 씁니다. Claude Code 자체의 MCP 서버는 건드리지 않습니다. 자세한 내용은 `mcp-proxy/README.md`에 있습니다.
- **CLI 업데이트.** 기본은 켜짐이고 `cli update: off`로 끕니다. 데스크톱 앱은 Claude Code를 따로 하나 갖고 있고, 세션이 실행하는 프로그램에는 자동 업데이트를 꺼 둡니다. 그래서 `claude -p`가 쓰는 터미널의 `claude`는 터미널에서 세션을 열지 않으면 옛 버전에 머뭅니다. 앱의 세션이 하루 한 번 `claude update`를 백그라운드로 시작합니다. 네이티브 설치만 건드리고, 업데이트 채널과 최소 버전은 `claude update`가 따르며, 설정의 `env`에서 업데이트를 껐다면(`DISABLE_AUTOUPDATER`, `DISABLE_UPDATES`) 아무것도 하지 않습니다. 운영체제 환경 변수로 건 `DISABLE_AUTOUPDATER`는 앱이 넣은 값과 구별되지 않으니 그때는 이 스위치로 끄세요.
- **empstack 사이드바.** 세션이 시작되면 대화 옆에 사이드바가 뜹니다. 앱이 지원하면 작게 접힌 채로 뜹니다. 맨 위 "컨텍스트" 카드는 쓰고 있는 토큰과 자동 압축 지점(`55.3k / 287k (19%)`)을 막대와 함께 보여 줍니다. 막대는 절반에서 노란색, 압축 지점 가까이에서 빨간색이 됩니다. 접힌 `구성`은 traffic-light 플러그인을 옮긴 것으로, 먼저 신호등에 들지 않는 것(메시지, 시스템 프롬프트, MCP 서버 지침)을 압축 지점 대비 비율과 함께 보여 주고, 이어서 신호등 셋을 보여 줍니다. 🟡 로드됨(정의 전체), 🔵 목록만(이름과 설명), ⚪ 지연 로드(불러온 뒤에만 들어감, 취소선)입니다. 신호등을 누르면 묶음(스킬, 플러그인, MCP, 에이전트, 시스템, 메모리)이, 묶음을 누르면 항목이 펼쳐집니다. 머리줄마다 개수와 합계가 붙고, 숫자는 오른쪽에 신호등 색으로 나옵니다. 카드가 처음 읽은 뒤 바뀐 숫자는 `A → B`로 보입니다. 시스템 프롬프트 오버레이가 켜져 있으면 시스템 프롬프트와 도구 줄은 모델이 실제로 받은 크기를 보여 주고, 오버레이가 바꾼 양을 숫자 앞에 흐리게 붙입니다(`overlay -1.2k`, 문구가 도구로 옮겨 간 곳은 `+`). Claude Code는 이 줄들을 고치기 전 원본으로 세고 그 차이를 메시지에 남기므로, 카드가 오버레이 전후 글자 수 비율로 각 줄을 고치고 차이를 메시지에 돌려줍니다. 합계는 그대로입니다. `펼침`과 `접음`은 모든 신호등과 묶음을 열고 닫고, `상세`는 MCP 서버별 도구, 플러그인별 스킬, 기본 도구 이름을 더합니다. `숨김`은 deny 규칙(도구 정리 포함)으로 빠진 도구 수입니다. 그 아래에 단계와 playbook, playbook의 단계 또는 세션의 할 일 목록과 진행 중인 단계, 그 단계에서 시작한 서브에이전트(traffic-light 플러그인 양식: 스위치, 모델, effort, 토큰, 실행 중이면 도는 표시, 이어서 `시작`(첫 요청에 들고 시작한 양, 그 서브에이전트 기록에서 측정), `작업`, `출력`, 도구 호출 수, 그리고 부른 도구와 횟수. 합계는 `서브에이전트` 줄에 나옵니다), 지나온 playbook과 다음 playbook, 이번 턴에 연 것, 그리고 접힌 채로 묶음별 모든 playbook과 스킬을 보여 줍니다. 에이전트가 Bash나 PowerShell에서 실행한 `claude -p`는 모델, 추론 강도, 시작 시각, 상태, 걸린 시간, 토큰을 보여 주고, 토큰 합계는 실행 목록 머리줄에 붙습니다. 명령에 `claude`가 없는 셸 실행이 띄운 세션(스크립트 안의 `claude -p`, 그 포크와 그 아래)도 보입니다. 이런 세션은 첫 프롬프트에서 자기 transcript를 적은 기록을 남기므로 토큰도 보입니다. empstack을 불러오지 않는 세션(`--setting-sources ''`)은 기록을 남기지 않습니다. 세션을 정하지 않은 호출에는 empstack이 `--session-id`를 붙이고 그 세션 기록에서 마지막 요청(입력, 캐시 읽기·쓰기, 출력)을 읽습니다. `--session-id`나 `--resume`으로 이미 세션을 정한 호출은 그 세션을 읽고, 안전하게 바꿀 수 없는 호출(반복문, `--continue`, 한 명령 안의 여러 호출)은 토큰 없이 보입니다. 단계, 서브에이전트, `claude -p` 실행 목록은 머리줄을 눌러 접고 펼칩니다. 다섯 개가 넘는 목록은 접힌 채로 시작하고, 접히면 개수와 진행 중이거나 실행 중인 것만 남습니다. 맨 아래 "스위치" 묶음은 스위치보드의 모든 설정을 소제목 아래에 한 줄씩 보여 주고, 설정 줄은 받는 값을 모두 나열하며 지금 값을 녹색 굵은 글씨로 씁니다(`mode:  solo · focused · balanced · swarm`). Claude Code가 `settings.json`에서 적용하는 행은 이름이 Claude 주황색이고, 위에 그 뜻을 적은 범례 줄이 있습니다. `서브에이전트 위임`(`mode`, `subagent approval`, `nested subagents`), `중첩 세션`(`nested sessions start sessions`), `무인 실행`(`autonomous scope`), `empstack specials`(`prose check`, `serial reads`, `file collisions`, `bug review`, `skill fold`, `tool output fold`, `system prompt overlay`), `autocompact`(`settings.json`의 `autoCompactEnabled`와 `idleCompaction`을 켜고 끄는 `auto-compact`와 `유휴 압축`, 유휴 압축 스위치 옆에서 `settings.json`의 `env`에 `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS`로 쓰는 유휴 압축 기준 컨텍스트, 켜져 있는데 설정 때문에 돌 수 없으면 그 줄 끝에 붙는 이유, `adaptive autocompact`, `이 세션:`, `haiku`, `sonnet`, `opus`, `fable` 네 모델 줄, 그리고 `worker`와 `~/.claude/agents/`와 프로젝트 `.claude/agents/`의 에이전트 파일, 줄이 이름을 든 유형마다 한 줄), `프롬프트 캐시`(`settings.json`에 `promptCacheTtl`과 `subagentPromptCacheTtl`로 쓰는 `세션`과 `서브에이전트`), `대화 기록`(`cleanupPeriodDays`로 쓰는 `보관 일수`), `모델 · 추론 강도`(`no switch`, `claude -p`, 이어서 파일 순서대로 나머지 모델 스위치와 크기를 적었으면 그 크기: `feature:  opus high 150k`), `Claude 데스크톱 앱`(`mcp idle`, 서버 이름을 적었으면 `mcp idle keep`)이 나옵니다. empstack이 읽지 못하는 줄은 빨간색으로, 대신 쓰는 값과 함께 "(unreadable)"로 표시됩니다(`mode:  swram → balanced (unreadable)`). 각 줄은 바로 고치는 자리이기도 합니다. 값을 누르면 스위치보드에 쓰이고 주석은 남습니다. 크기나 스위치는 누르면 `set` 버튼이 있는 입력란이 열립니다. 읽히지 않는 값은 저장되지 않고 이유가 줄 아래에 빨간색으로 나옵니다. 단계, playbook, 스킬, 묶음, 설정에 마우스를 올리면 하는 일이 한 줄로 나오고, 바꿀 수 있는 값에는 밑줄이 생깁니다. `이 세션:`은 `/empstack-adaptive-autocompact`처럼 이 세션만 바꾸고, 모델이나 에이전트 유형의 크기는 다음 세션부터 적용됩니다. `default`(또는 `auto`)는 모델 줄에는 `auto`를 쓰고(`settings.json`과 맞물리는 줄이라 남겨 둠), 에이전트 유형 줄은 주석 처리합니다. `mcp idle`은 시간이나 `off`가 데스크톱 설정에 바로 적용되고, `untouched`는 줄을 주석 처리합니다. empstack이 복사하지 못하는 필드(읽지 못하는 `tools` 목록 등)가 있는 에이전트 파일은 크기 사본이 없고, 그 줄이 이유를 알려 줍니다. 사이드바는 프롬프트마다 스위치보드를 다시 읽습니다. `adaptive autocompact`, `skill fold`, `system prompt overlay`, `sidebar`, autocompact 줄은 새 세션에서만 적용되어 그 줄에 "(다음 세션)"이 붙습니다. 닫은 뒤에는 `/empstack-sidebar`로 다시 엽니다. `sidebar: start`(기본값, 예전의 `empstack`과 `on`도 이것으로 읽음)이면 세션을 시작할 때, 그리고 `/reload-plugins` 뒤에 다시 열립니다. `sidebar: off`이면 그 명령으로만 열립니다. `/reload-plugins` 뒤나 이어받은 세션에서는 대화에서 다시 만들어집니다. 모델의 컨텍스트에는 아무것도 더하지 않습니다. 답변 언어가 한국어이면 사이드바도 한국어입니다.

TokenEconomizer 명령: `/empstack:te-status`, `te-config`, `te-toolprune`, `te-microskills`, `te-repos` ([TokenEconomizer](#tokeneconomizer) 참고).

## 작게 만든 이유

이 방식은 [Freehand](https://arxiv.org/abs/2612.02442)에서 왔습니다. 강한 모델에게 정해 둔 작업 절차 대신 셸과 최소한의 규칙을 준다는 생각입니다. empstack은 이 바탕을 지키고, 트리거가 이득이라고 할 때만 절차를 더합니다.

[`empstack:slim`](plugin/agents/slim.md)은 Claude Code의 안전 규칙과 보고 규칙을 담은 1.4k자쯤의 메인 에이전트로, 11k자쯤인 기본 시스템 프롬프트를 대신합니다. `/empstack:setup`이 권하고, 승낙하면 `~/.claude/settings.json`에 `"agent": "empstack:slim"`을 씁니다. 그 줄을 빼면 기본 프롬프트로 돌아갑니다. Glob과 Grep은 셸의 `rg`로 되므로 뺐습니다. 나머지 도구는 그대로이고, 지연 로딩된 도구는 ToolSearch로 불러옵니다. 자동 메모리가 켜져 있으면 세션 시작 안내가 에이전트에 없는 메모리 규칙을 덧붙입니다. empstack을 끄거나 지우면 Claude Code는 그 줄을 건너뛰고 기본 프롬프트로 시작합니다. 데스크톱 앱 안의 세션은 재지 않았습니다. 앱은 프롬프트에 자체 안내를 덧붙이고, 플러그인 설정으로는 그것을 뺄 수 없습니다.

모델의 스킬 목록에는 다섯 개만 보입니다. 진입 스킬, 그리고 작업 밖에서 하는 요청에 쓰는 `help`, `diagram`, `adaptive-autocompact`, `prompt-overlay`입니다. 나머지 스킬과 명령 50개는 단계에서 열 때까지 비용이 0입니다. 그중 `setup`, `recall`, `sharpen`이나 TokenEconomizer 명령처럼 직접 입력해야만 시작하는 것도 있고, 아무것도 시작하지 않는 스킬이 있으면 `dev/tools/check.mjs`가 실패합니다. 항상 실리는 글도 `dev/tools/check.mjs`가 글자 수 상한을 지킵니다. 진입 스킬 4,000자, 목록에 오른 스킬 설명 각 150자, 에이전트 설명 각 250자, 세션 시작 글 689자, `adaptive-autocompact` 도구 설명 660자입니다.

훅이 쓰는 시간도 작습니다. Claude Code 2.1.346, Windows 11에서 엔진 안 시간을 쟀습니다(haiku, empstack을 켠 세션과 끈 세션 각 6개, 2026-12-13). empstack은 도구 호출마다 도구 앞뒤로 합쳐 약 15 ms, 턴이 끝날 때 약 15 ms, 세션을 시작할 때 한 번 약 450 ms(그중 약 180 ms는 Claude Code가 플러그인을 읽는 시간), 끝낼 때 약 270 ms를 더합니다. 모델 응답이 0.6~2초 걸리므로 도구 한 번 왕복이 1% 남짓 늘어나는 정도입니다. 두 번 잰 결과 사이에서 개별 수치는 20~30 ms씩, 시작과 종료 수치는 100 ms까지 움직였습니다. `node dev/tools/engine-bench.mjs`로 다시 잴 수 있습니다.

## 어떻게 만들었나

- **pstack 우선.** pstack과 Matt의 스킬이 겹치는 일은 pstack 것만 넣었습니다.
- **한 줄기.** Matt의 wayfinder, 스펙, 티켓 스킬은 pstack 플레이북 옆의 플레이북이 됐습니다. 모든 작업이 단계별 카탈로그 하나를 거치고, 플레이북마다 다음 플레이북을 알려 줍니다. wayfinder의 결정 티켓은 pstack의 도구로 풀고, 완성된 지도는 다음 단계가 정해진 입력으로 읽습니다.
- **Claude 전용.** 모든 에이전트가 Claude 모델로 돕니다. Cursor 전용 도구와 경로는 Claude Code에 있는 것으로 바꿨습니다.
- **TokenEconomizer도 뜻으로 옮깁니다.** Claude Code용 실행 부분은 `plugin/te/`에 있습니다. empstack이 고친 줄마다 `# empstack:` 주석이 붙어 있고, `node dev/tools/te-drift.mjs`가 기준 커밋과 비교해 그 목록을 보여 줍니다. 훅 이벤트마다 하는 일은 훅 모듈이 `plugin/hooks/lib/te/`의 코드로 같은 상태 파일을 읽고 쓰며 처리합니다. 이 코드가 대신하는 원본 파일은 `dev/UPSTREAM.json`에 적혀 있습니다.

## 업데이트는 어떻게 이루어지나

**쓰는 사람 쪽**

- 새 버전은 `plugin/.claude-plugin/plugin.json`의 `version`이 바뀔 때 나옵니다. 버전은 empstack이 옮겨 온 pstack 버전(예: `0.15.49`)을 따르고, 같은 pstack 버전에서 empstack만 바뀐 릴리스는 끝에 숫자를 하나 더 붙입니다(`0.15.49.1`, `0.15.49.2`). 릴리스마다 바뀐 점은 [CHANGELOG.md](CHANGELOG.md)에 있습니다. Claude Code는 이 버전이 바뀌어야 업데이트를 받습니다.
- pstack 버전 사이에 들어간 수정은 새로 설치하면 바로 받습니다. 이미 설치했다면 다음 릴리스(`0.15.49.1` 같은 번호나 다음 pstack 버전) 때 받습니다. 더 일찍 받으려면 `claude plugin uninstall empstack@empstack --keep-data`와 `claude plugin install empstack@empstack`으로 다시 설치합니다. `--keep-data`는 empstack의 세션 기록을 남깁니다.
- `/plugin` → Marketplaces에서 empstack 마켓의 자동 업데이트를 켜 두면 Claude Code가 알아서 받아옵니다. 직접 받으려면 터미널에서 다음 두 줄을 실행합니다.

  ```
  claude plugin marketplace update empstack
  claude plugin update empstack@empstack
  ```

- 업데이트는 새 세션부터 적용됩니다. 바뀐 내용은 [`CHANGELOG.md`](CHANGELOG.md)에 날짜별로 적습니다.

**관리하는 쪽**

원본의 새 릴리스는 관리자가 손으로 옮깁니다. 절차는 [`.claude/skills/update-empstack/SKILL.md`](.claude/skills/update-empstack/SKILL.md)에 있습니다. 프로젝트 스킬이라 이 저장소에서 연 세션에서만 켜지고 설치되지 않습니다.

1. **무엇이 바뀌었나 본다.** `node dev/tools/upstream.mjs`가 [`dev/UPSTREAM.json`](dev/UPSTREAM.json)의 기준 커밋과 원본의 최신 커밋을 비교해서 바뀐 원본 파일과 커밋 메시지를 보여 줍니다. empstack의 어느 파일에 해당하는지는 보여 주지 않습니다. 원본 파일 하나가 empstack의 여러 문서로 나뉘어 들어가기도 하고, 문서 하나에 여러 원본 스킬이 합쳐져 있기도 하기 때문입니다.
2. **뜻을 요약한다.** 변경 묶음마다 서브에이전트가 원본의 이전 글과 새 글을 읽고, 무엇이 뜻으로 바뀌었는지 한 문단으로 적습니다.
3. **자리를 정한다.** 리드가 요약마다 그 생각을 맡은 empstack 문서를 찾아 결정합니다. 그대로 반영, 고쳐서 반영, 받지 않음(이유와 함께: pstack 우선, Claude 전용이 아님, 이미 있음 등). 결정은 임시 기록 파일 `.empstack/update/<날짜>.md`에 변경마다 한 덩어리씩 적습니다.
4. **옮긴다.** 정한 문서를 뜻에 맞게 고칩니다. 통째로 복사하는 일은 없습니다. TokenEconomizer도 같습니다(`dev/tools/te-drift.mjs --upstream`이 원본의 변경을 보여 줌). 파일 묶음마다 서브에이전트가 고치고, 리드가 기록 파일을 바탕으로 `dev/tools/port-review.mjs`와 `dev/tools/token-report.mjs`로 직접 검토합니다.
5. **검사한다.** `node dev/tools/check.mjs`가 스킬 머리말, 링크, 금지 용어, 크기 상한, 플레이북 사이의 모든 경로, 훅 테스트를 확인합니다. 푸시할 때마다 GitHub에서도 같은 검사가 돕니다.
6. **바뀐 곳을 실제로 돌려 본다.** 바뀐 곳에 맞는 검사만 돌립니다. 훅이면 `dev/tools/hook-bench.mjs`와 `dev/tools/live-check.mjs`, 진입 스킬이면 `node dev/tools/routing/smoke.mjs`(길찾기, 미정 기능, 버그 수정 요청을 세 번씩 넣어 맞는 플레이북을 먼저 여는지 봄). 표는 절차서에 있습니다.
7. **올린다.** `dev/UPSTREAM.json`과 `CHANGELOG.md`를 고치고 `main`에 푸시합니다. `CHANGELOG.md`에는 기록 파일을 옮겨, 원본의 변경마다 어디에 들어갔는지, 또는 왜 받지 않았는지 한 줄씩 적습니다.

## 폴더 구성

| 경로 | 용도 |
| --- | --- |
| `plugin/` | Claude Code가 설치하는 부분. 마켓의 `source`가 여기를 가리켜서 `dev/`와 그 밖의 파일은 설치에 들어가지 않음 |
| `plugin/skills/empstack/` | 진입 스킬, 플레이북, `worker.md`, PR 스크립트 |
| `plugin/skills/<이름>/` | 그 밖의 스킬과 명령 |
| `plugin/agents/` | `worker`(모든 작업용 서브에이전트), `comment-sicko`(주석 리뷰) |
| `plugin/hooks/` | 훅 모듈 `module.tsx`. 훅 이벤트마다 하는 검사는 `lib/`(TokenEconomizer는 `lib/te/`)에 있고, `tools.ts`와 사이드바의 `panel.ts`도 여기 있습니다. |
| `plugin/mcp-proxy/` | `mcp idle` 스위치. `proxy.mjs`는 Claude 데스크톱 앱의 MCP 서버를 첫 도구 호출 때 켜고 일정 시간 안 쓰면 끄며, `wrap.mjs`는 데스크톱 설정 파일이 이 프록시를 거치게 손으로 바꿈. 세션 시작 때는 훅 모듈이 `hooks/lib/mcp-idle.mjs`로 같은 일을 함. `mcp-proxy/README.md` 참고 |
| `plugin/te/` | empstack의 변경에 `# empstack:` 주석을 단 TokenEconomizer |
| `plugin/licenses/`, `plugin/GLOSSARY.md` | 원본 라이선스 원문, 스킬이 쓰는 용어 |
| `dev/` | 설치에 들어가지 않는 관리자 파일 |
| `dev/UPSTREAM.json` | 원본의 버전과 커밋 |
| `dev/tests/` | 훅 테스트와 MCP 프록시 테스트 |
| `dev/tools/upstream.mjs` | 기준 커밋 이후 원본에서 바뀐 파일과 커밋을 보여 주는 읽기 전용 도구 |
| `dev/tools/check.mjs` | 검사, 크기 상한, 훅 테스트 |
| `dev/tools/release.mjs` | 릴리스 세 단계: `check.mjs` 통과 뒤 버전 커밋, 설치된 플러그인을 그 커밋으로 올리고 세 OS에서 검사하는 PR, 검사가 통과하면 `.github/workflows/ship.yml`이 `main` 빨리감기와 `v<버전>` 태그. 워크플로를 바꾸는 릴리스는 `ship`으로 직접 내보냄 |
| `dev/tools/hooks-typecheck.mjs` | `plugin/hooks/*.ts`, `*.tsx`를 `claude-code` 스텁(`dev/types/`)으로 타입 검사. claude 실행 파일이 없는 CI에서도 돈다 |
| `dev/tools/engine-drift.mjs` | Claude Code도 원본으로 봄. `dev/ENGINE.json`에 기록한 뒤 엔진에서 바뀐 것: 실세션이 보내는 도구, 프롬프트 섹션, 첨부물을 하나씩 비교해 empstack 훅이 건드리는 것에 표시하고, 엔진 자체 선언으로 타입 검사한 오류 중 `dev/types/engine-known-errors.txt`에 없는 것을 보여 줌. `--write`는 엔진을 기록 |
| `dev/tools/playbook-graph.mjs` | `dev/tools/check.mjs`의 경로 검사. 진입 스킬의 단계에서 각 플레이북의 **Next:** 줄을 따라 모든 경로를 확인 |
| `dev/tools/te-patterns.py` | TokenEconomizer 루프 가드의 정규식을 파이썬 원본에서 읽어 JavaScript에서도 같은 글에 맞도록 `plugin/hooks/lib/te/patterns.mjs`로 씀. `--check`는 파일이 낡았으면 exit 1 |
| `dev/tools/te-drift.mjs` | 기준 커밋의 TokenEconomizer와 `plugin/te/`의 차이, 원본 두 커밋 사이의 변경과 그 병합, `plugin/te/`에 대한 원본 테스트 실행 |
| `dev/tools/port-review.mjs` | 옮긴 뒤 리드의 검토. 기록 파일을 읽어 원본 변경과 요약을, 그것이 들어간 empstack 문서의 변경과 나란히, 토큰과 점검 항목과 함께 보여 줌. 받지 않은 변경은 그 이유를 보여 줌 |
| `dev/tools/token-report.mjs` | 변경이 드는 토큰. 파일마다, 그리고 모든 세션과 작업이 내는 글 |
| `dev/tools/hook-bench.mjs` | 이벤트마다 훅 시간을 git 리비전과 비교 |
| `dev/tools/engine-bench.mjs` | Claude Code 안에서 empstack 훅이 드는 시간. empstack 있는 Haiku 실세션과 없는 실세션을 디버그 로그와 대화 기록으로 훅 모듈 이벤트마다, 도구 호출 앞뒤로 잼. `--base <ref>`는 반대편에 그 커밋의 empstack을 돌려, 변경 전후를 같은 기계 상태에서 비교함 |
| `dev/tools/live-check.mjs` | Haiku 낮은 추론 강도의 실세션 검사. 호스트의 PATH와 임시 홈으로 TokenEconomizer, 세션 시작 글, 훅 오류, 플러그인 폴더에 쓴 파일, 스킬 따르기, MCP 프록시를 확인 |
| `dev/tools/plugin-eval.mjs` | `dev/evals/`의 평가 모음을 `claude plugin eval`로 Haiku에서 실행. 스킬 목록에 보이는 것, 직접 입력할 때만 시작하는 `recall`, 한 번만 들어오는 세션 시작 안내문, 버그에는 열리고 사소한 질문에는 열리지 않는 진입 스킬을 확인. `--broken`은 일부러 망가뜨린 플러그인에서 각 케이스가 실패하는지 보고, `--ablation`은 empstack 없이도 돌림 |
| `dev/tools/install-smoke.mjs` | 새 사용자처럼 API 키 없이 빈 설정 폴더에 HEAD 클론을 `claude plugin marketplace add`와 `install`로 설치하고, 플러그인이 제 버전으로 켜졌는지, 빠진 추적 파일이 없는지, `claude plugin validate`가 통과하는지 확인. CI가 모든 OS에서 돌림 |
| `dev/tools/request-report.mjs` | `dev/probes/request-capture` 플러그인이 저장한 것(API가 받는 그대로의 요청별 시스템 프롬프트와 도구 목록)을 HTML 한 장으로 만듦. 시스템 섹션과 도구를 추정 토큰 순으로 늘어놓고, 펼치면 원문이 보이며, 체크한 항목을 복사할 수 있음 |
| `dev/probes/request-replay/` | `--tools ""`로 띄운 `claude -p`에 `--plugin-dir`로 불러 씀. 요청을 `<cwd>/.request-replay.json`(캡처, 고쳐도 됨)의 시스템 프롬프트와 도구로 보내고, 파일에 `messages`가 있으면 대화도 그것으로 바꿈. 없으면 첫 메시지의 `<system-reminder>` 블록을 파일의 `prelude`로 바꿈. 엔진에는 실행할 도구가 없음. 고친 앱 프롬프트에 모델이 어떻게 행동하는지 시험함 |
| `dev/tools/overlay-table.mjs` | 검토한 캡처와 고른 축약안으로 시스템 프롬프트 오버레이의 패치 `plugin/hooks/lib/prompt-overlay.json`을 만듦. `--lines`를 주면 줄 단위 검토에서 바뀐 줄마다 패치 하나를 만들며, 다른 곳과 중복이라 지운 줄은 그 줄이 있을 때만 적용됨. 패치마다 바꿀 줄을 sha256으로 가리킴. `--stale <capture.json>...`은 어느 캡처에도 맞지 않는 패치를 보여 주며, 캡처는 오버레이를 끄고 떠야 함 |
| `dev/tools/overlay-drift.mjs` | `release.mjs prepare`가 실행함. 오버레이를 끈 `claude -p` 요청 하나를 로컬 서버로 보내, 배포하는 오버레이 표가 이 컴퓨터의 Claude Code에서 줄이는 토큰 수를 출력함. 경고만 함. |
| `dev/tools/shadow-replay.mjs` | 시스템 프롬프트 오버레이가 모델 행동을 바꾸는지 시험함. `points`는 실제 데스크톱 앱 세션에서 결정 지점(사람 메시지까지의 대화)을 뽑고(`--next <regex>`면 그 뒤 세션이 맞는 도구를 부른 지점만), `run`은 각 지점을 `dev/probes/request-replay`로 A팔(캡처의 시스템 프롬프트와 도구)과 B팔(거기에 오버레이 표를 얹은 것)에서 재생함. 지점·팔마다 `claude -p` 한 번이고 이어서 실행할 수 있음. `compare`는 첫 응답을 기계적 특징(첫 행동, 도구, 언어, 링크, 코드 펜스, 길이)으로 채점해, 같은 팔 안(`A,A2,B,B2`처럼 반복해 얻는 잡음 수준)과 팔 사이의 일치율을 보여줌. |
| `dev/tools/task-bench.mjs` | 다른 프로젝트의 실제 버그 수정을 Claude Code만으로, 그리고 empstack을 켜고 돌려, 그 수정 커밋의 테스트로 채점함. 과제 고르기, 도구와 코드 없이도 모델이 수정을 써내는 과제 빼기, 양쪽 실행, 결과 판정을 실행 전에 `dev/tools/task-bench.md`에 정해 둔 규칙대로 함 |
| `dev/tools/tool-cost.mjs` | 도구 스키마 하나가 요청마다 차지하는 토큰과 `plugin/hooks/tools.ts`가 줄이는 양을 재는 도구 |
| `dev/tools/fold-recovery.mjs` | 실제 대화 기록으로 fold가 접은 도구 출력을 모델이 다시 꺼내 본 빈도를 잼. 접힌 수, 일부·전체 복구 호출을 출력 크기별, 도구별로 |
| `dev/tools/session-overhead.mjs` | 실제 대화 기록으로 empstack이 세션 동안 모델 앞에 놓는 글을 잼. 훅이 넣는 글과 모델이 지침 파일을 읽은 양 |
| `dev/tools/cue-report.mjs` | empstack이 모델 앞에 놓는 글마다 모델이 따른 횟수와 든 토큰을 보여 줌. 지난 대화 기록(`--transcripts 14`)이나 원장에서 읽음. 원장은 플러그인 데이터 폴더에 `ledger` 폴더를 직접 만들었을 때만 씀 |
| `dev/tools/subagent-routing.mjs` | 실제 대화 기록으로 서브에이전트 일이 어떻게 나뉘고 어느 모델로 가는지 잼. 스위치·모델·추론 강도마다 개수, 비용, 다시 한 비율 |
| `dev/tools/bench-reach.mjs` | 긴 합성 대화 기록 하나로 마무리 점검 시간을 지금 트리와 git 리비전에서 재고, 둘의 답이 같은지 알려 주는 도구 |
| `dev/tools/routing/` | 판정 모델로 스킬과 에이전트 설명, 진입 스킬의 단계, 실제 세션이 시작하는 목록 스킬과 먼저 여는 파일을 재는 벤치마크 |
| `.claude/skills/update-empstack/` | 관리자 절차서인 프로젝트 스킬. 이 저장소에서 연 세션에서만 켜지고 설치되지 않음 |

## 출처와 라이선스

pstack은 © Lauren Tan, Matt Pocock의 skills는 © Matt Pocock, TokenEconomizer는 © Microsoft이며 모두 MIT입니다. 라이선스 원문은 `plugin/licenses/`에 있습니다. 합친 작업과 다시 쓴 글, 훅, 도구는 © jueyi6, MIT입니다. [`LICENSE`](LICENSE)를 보세요.
