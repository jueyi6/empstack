# empstack for Claude Code

[English](README.md) | 한국어

한 번 설치하면 Claude Code가 개발 작업 전체를 정해진 워크플로로 처리하고, 그러면서 토큰도 덜 쓰게 만드는 플러그인입니다. 설정은 건드리지 않아도 됩니다.

- [pstack](https://github.com/cursor/plugins) (Lauren Tan): 실제 작업을 맡습니다. 플레이북, 원칙 24개, 검증, 리뷰 패널, PR 처리.
- [Matt Pocock의 skills](https://github.com/mattpocock/skills): 기획을 맡습니다. 인터뷰, 길찾기(wayfinder: 한 세션에 담기지 않는 큰 일을 결정 티켓 지도로 풀어 가기), 스펙, 티켓, 용어집과 ADR, 출처를 단 조사.
- [TokenEconomizer](https://github.com/microsoft/TokenEconomizer) (Microsoft): 세션 비용을 줄입니다. 저장소에서 쓰지 않는 도구를 배워서 더는 싣지 않고, 같은 실패를 맴도는 턴의 방향을 돌립니다.
- empstack 자체 훅: 작업을 정직하고 짧게 끝내게 합니다. 루프 가드, 마무리 점검, 압축 인계, 모델 배정, git이 무시하는 임시 파일 폴더 `.empstack/`.

> **초기 버전입니다.** 윈도우 PC 한 대에서만 확인했습니다. 맥과 리눅스, 그리고 스킬 하나하나의 동작은 아직 확인하지 못했습니다. 이상한 점은 이슈로 알려 주세요.

## 이런 점이 달라집니다

설치하고 나면 Claude Code가 이렇게 일합니다.

- **모든 작업에 플레이북이 붙습니다.** 진입 스킬이 다섯 단계(지도, 결정, 분해, 구현, 출하) 중 하나를 고르고, 플레이북 24개 중 맞는 것을 엽니다. 플레이북은 끝에서 다음 플레이북을 알려 줍니다. 버그 수정은 재현부터 시작하고, UI나 CLI 변경은 실제 앱을 돌려 보고 증명합니다.
- **프롬프트가 작습니다.** 쓰는 작업이 드문 도구는 이름만 실어서, CLI 요청 하나가 약 39,800토큰에서 18,000토큰으로 줄어듭니다. 스킬 목록에는 70개 중 5개만 보이고, 나머지 65개는 단계에서 열 때까지 비용이 0입니다.
- **저장소마다 지난 세션에서 배웁니다.** TokenEconomizer가 저장소에서 여러 세션 동안 쓰지 않은 도구를 더는 싣지 않고, 모델이 그 도구를 찾으면 같은 세션 안에서 되살립니다. 여러 세션에서 되풀이되는 실패는 사실이 되어 세션 시작 때 전달됩니다. 최대 4개, 150토큰입니다.
- **루프를 일찍 잡습니다.** 같은 입력으로 연달아 3번 실패한 호출은 다음 시도에서 바로 거부하고, 모델 호출은 없습니다. 도구 호출이 18번쯤 쌓이면 판정 모델이 더 큰 루프를 찾아 턴의 방향을 한 번 돌립니다.
- **덜 끝낸 일은 돌려보냅니다.** 계획 항목이 남은 채 끝난 턴은 그 목록과 함께 한 번 되돌아갑니다. `Status:` 줄이 없는 서브에이전트 보고, 정의를 바꾸고도 그 이름을 쓰는 파일을 열어 보지 않은 수정도 마찬가지입니다.
- **서브에이전트는 일에 맞는 모델로 돕니다.** `auto`에서는 서브에이전트를 띄우는 에이전트가 작업마다 모델과 추론 강도를 고릅니다. `~/.claude/empstack/switches.md`에서 고정한 스위치가 그 선택보다 앞섭니다.
- **압축해도 계획이 남습니다.** 요약을 인계서 형식으로 쓰고, 압축 뒤에는 다시 읽을 스킬과 플레이북, 전체 기록 위치를 알려 줍니다.
- **실제로 쓰는 환경에서 검사합니다.** `tools/check.mjs`가 항상 실리는 글마다 크기 상한을 지키고, 풀 리퀘스트마다, 그리고 `main`에 푸시할 때마다 Ubuntu, Windows, macOS에서 테스트를 돌립니다. 테스트는 공백과 한글이 든 홈 경로, 기본값을 바꾼 git 설정에서 돕니다.

자세한 내용은 [알아서 돌아가는 것](#알아서-돌아가는-것)에 있습니다.

## 설치

Claude Code 2.1.287 이상, Node.js 22.18 이상, Python 3.10 이상이 필요합니다. Python은 TokenEconomizer용이고, 없어도 나머지는 모두 동작합니다.

```
/plugin marketplace add jueyi6/empstack
/plugin install empstack@empstack
```

설치한 뒤 `/empstack:setup`을 한 번 실행하세요. Python 버전을 확인하고, 없거나 3.10보다 낮거나 지원이 끝난 버전이면 현재 안정 버전 설치를 제안합니다(`winget`, `brew`, 리눅스 배포판 패키지). Node.js가 22.18 이상인지도 확인합니다. 그리고 스위치 모음집 `~/.claude/empstack/switches.md`를 씁니다. empstack이 서브에이전트를 띄우는 자리마다 모델과 추론 강도를 여기서 고정할 수 있습니다. 건너뛰면 모든 기본값이 적용됩니다.

`CLAUDE_CONFIG_DIR`를 설정했다면 이 문서의 `~/.claude/` 경로를 모두 그 폴더로 읽으세요. 그때 empstack은 파일을 `$CLAUDE_CONFIG_DIR/empstack/`에 둡니다.

`mpstack`, `pstack`, Matt Pocock의 skills, TokenEconomizer 플러그인이 이미 설치되어 있다면 먼저 지우세요. empstack에 각각의 복사본이 들어 있어서, 두 벌이 있으면 충돌합니다.

Claude Code 전용입니다. Cursor나 다른 회사 모델에서는 동작하지 않습니다.

## 사용법

평소처럼 개발 작업을 요청하면 됩니다. 세션 시작 훅이 사소하지 않은 모든 작업을 `empstack:empstack` 스킬로 보내고, 이 스킬이 먼저 작업이 어느 단계인지와 어느 플레이북으로 갈지 말합니다.

- **지도(Wayfind).** 한 세션에 담기지 않는 큰 일이고 어디서 시작할지도 모르는 경우입니다. Wayfinder 플레이북이 결정 티켓 지도를 만들고, 세션마다 티켓 하나씩 인터뷰·프로토타입·조사로 풀어서 더 정할 것이 없을 때까지 갑니다.
- **결정(Decide).** 무엇을 만들지 아직 정해지지 않은 경우입니다. Interview 플레이북이 한 번에 한 묶음씩 질문하고 질문마다 추천 답을 붙입니다. 코드나 도구로 알 수 있는 사실은 묻지 않고 직접 찾아봅니다. 실험으로 정할 수 있는 선택은 프로토타입으로, 지금 코드가 어떻게 동작하는지는 조사로 풉니다.
- **분해(Decompose).** 무엇을 만들지는 정해졌지만 PR 하나로는 안 되는 경우입니다. Decomposition 플레이북이 선행 티켓과 증명 줄을 단 티켓으로 나눠 트래커나 로컬 파일에 올립니다.
- **구현(Build).** 바꿀 것이 있는 경우입니다. 맞는 플레이북(버그 수정, 기능, 리팩터링, 성능 문제 외 6개)을 골라 검증까지 따라갑니다.
- **출하(Ship).** 바꾼 것을 내보내는 경우입니다. PR을 열고, 초록불이 될 때까지 지켜보고, 검증된 스택을 올리거나, 큐 전체를 autopilot으로 돌립니다.

플레이북은 끝에서 다음 플레이북을 알려 줍니다. 세션 이어받기(Session pickup), 안전하게 멈추기(Pause safely), 무인 실행(Autonomous run), worktree 정리(Worktree cleanup)는 어느 단계에서나 씁니다.

모든 스킬은 `/empstack:<이름>`으로 직접 부를 수 있습니다. empstack 자체에 대한 질문은 `/empstack:help`가 답합니다. `/empstack:language 한국어`를 실행하면 아래의 답변 언어 교정이 켜집니다.

## 알아서 돌아가는 것

- **루프 가드, 2단계.** 1단계: 사이에 성공한 도구 호출 없이 같은 입력으로 3번 실패한 호출은 다음 시도에서 바로 거부합니다. 모델 호출이 없습니다. 2단계: 도구 호출이 18번쯤 쌓인 뒤에는 TokenEconomizer의 판정 모델이 더 큰 루프(같은 수정과 같은 실패의 반복)를 찾아 턴의 방향을 한 번 돌립니다. 턴을 멈추지는 않습니다.
- **도구 가지치기.** 저장소에서 여러 세션 동안 쓰지 않은 도구는 그 저장소에서 더 싣지 않습니다. 나중에 모델이 그 도구를 찾으면 훅이 같은 세션 안에서 되살려 줍니다.
- **반복 읽기.** 같은 에이전트가 이미 읽은 파일을 같은 offset과 limit로 다시 Read했는데 내용이 그대로이고 앞선 결과가 아직 컨텍스트에 있으면, 그 결과를 가리키는 한 줄 안내로 답합니다. 리드와 서브에이전트는 따로 세고, 압축이나 되감기 뒤에는 처음부터 다시 셉니다.
- **도구 지연 로드.** `Artifact`, `PowerShell`, `Workflow`처럼 쓰는 작업이 드문 도구와 데스크톱 앱의 브라우저, 아티팩트, 문서 도구는 이름만 싣고, 모델이 필요할 때 ToolSearch로 불러옵니다. CLI 요청 하나가 약 39,800토큰에서 18,000토큰으로 줄어듭니다.
- **컬러 다이어그램.** 그림을 요청하면 모델이 Mermaid 글을 쓰고, `diagram` 스킬이 라이트와 다크 테마를 따르는 컬러 SVG로 그립니다. 데스크톱 앱은 파일 창에 띄우고, 터미널은 브라우저로 엽니다. 그리는 도구인 Pele는 처음 쓸 때 `~/.claude/empstack/diagram`에 설치됩니다 (npm에서 2.3MB). 데스크톱 앱의 파일 보내기 도구 설명에는 `.mmd` 파일이 글자 그대로 보인다는 사실을 덧붙입니다.
- **저장소 사실.** 여러 세션에서 되풀이되는 실패(예: `pytest`는 없고 `python -m pytest`는 됨)를 사실로 기록해 세션 시작 때 알려 줍니다. 최대 4개, 150토큰이고 모델 호출은 없습니다. 저장소의 첫 세션에서는 그 저장소의 예전 Claude Code 세션을 한 번 읽어서, 학습을 0이 아닌 상태에서 시작합니다.
- **마무리 점검.** 계획 항목이 남은 채 끝나는 턴, 빈 보고나 `Status:` 줄 없는 보고로 끝나는 서브에이전트는 마저 끝내도록 돌려보냅니다. 함수 시그니처를 바꾸거나 이름을 바꾸거나 지운 턴에서, 그 이름을 쓰는 파일을 한 번도 열어 보지 않았다면 그 목록을 한 번 보내 줍니다. 그러면 각 파일을 확인하거나 영향이 없는 이유를 말해야 합니다.
- **압축.** 요약을 인계서 형식으로 쓰게 하고, 압축 뒤에는 다시 읽을 스킬과 플레이북, 전체 기록 위치를 알려 줍니다.
- **위임 승인.** 기본값에서는 리드가 위임 계획을 한 문장으로 말하고 바로 서브에이전트를 띄웁니다. 스위치 모음집에서 `approval: on`으로 두면 첫 서브에이전트는 계획을 보여 주고 사용자가 승인한 뒤에야 뜹니다.
- **모델 배정.** 서브에이전트 지시문마다 `Switch:` 줄에 스위치 이름이 있습니다. 고정해 둔 스위치는 호출이 무엇을 요청했든 그 모델로 바꾸고, 추론 강도까지 적었으면 그것도 바꿉니다. `auto`면 서브에이전트를 띄우는 AI가 작업을 보고 직접 고르고, 사다리 표는 출발점으로만 씁니다.
- **중첩 서브에이전트 제한.** 기본값에서는 autopilot의 PR 담당만 에이전트를 더 띄울 수 있습니다. `nested subagents` 설정으로 바꿀 수 있습니다.
- **연결된 세션.** 데스크톱 앱에서 리드가 띄우는 세션은 지시문 첫 줄에 작업자 규칙을 받아야 하고, 없으면 훅이 막습니다. 그래서 되돌릴 수 있는 일은 스스로 정하고, 아무도 보지 않는 질문을 남긴 채 멈추지 않습니다.
- **곁가지 수정.** 무인 실행은 목표를 막는 문제만 고치고 나머지는 후속 작업으로 적어 둡니다. `side fixes: all`로 두면 목표에 도움이 되는 발견을 전부 고치고, 하나마다 PR을 따로 엽니다.
- **답변 언어 교정.** 언어를 정해 두면(한국어, 일본어, 중국어, 러시아어처럼 라틴 문자를 쓰지 않는 언어) 대부분 영어로 나온 답변을 한 번 돌려보내 그 언어로 다시 쓰게 합니다. 정해 두지 않았을 때 그런 언어로 말했는데 영어 답이 오면, Claude가 설정을 제안합니다. 이 기능은 교정만 합니다. 어떤 언어로 답할지는 사용자 자신의 메모리(`CLAUDE.md`)에 적는 한 줄이고, 명령이 그 줄을 추가할지 물어봅니다.
- **empstack 패널.** 세션이 스킬이나 playbook을 처음 열면 대화 옆에 empstack 패널이 뜹니다. 앱이 지원하면 작게 접힌 채로 뜹니다. 지금 작업이 어떤 흐름에 있는지 보여 줍니다. 단계와 playbook, playbook의 단계 또는 세션의 할 일 목록과 진행 중인 단계, 그 단계에서 시작한 서브에이전트(스위치, 모델, effort), 지나온 playbook과 다음 playbook이 나옵니다. 그 아래에 이번 턴에 연 것이 있고, 모든 playbook과 스킬은 묶음별로 접혀 있습니다. 패널 위치는 앱이 정하고, 닫은 뒤에는 `/empstack-panel`로 다시 엽니다. 모델 컨텍스트에는 아무것도 더하지 않습니다. 답변 언어를 한국어로 정해 두면 패널도 한국어로 나옵니다.

TokenEconomizer 명령: `/empstack:te-status`, `te-config`, `te-toolprune`, `te-microskills`, `te-repos`.

## 작게 만든 이유

모델의 스킬 목록에는 다섯 개만 보입니다. 진입 스킬, 그리고 작업 밖에서 하는 요청에 쓰는 `help`, `recall`, `ketchup`, `diagram`입니다. 나머지 스킬과 명령 65개는 단계에서 열 때까지 비용이 0입니다. 그중 `setup`이나 TokenEconomizer 명령처럼 직접 입력해야만 시작하는 것도 있고, 아무것도 시작하지 않는 스킬이 있으면 `tools/check.mjs`가 실패합니다. 항상 실리는 글도 `tools/check.mjs`가 글자 수 상한을 지킵니다. 진입 스킬 9,500자, 목록에 오른 스킬 설명 각 150자, 에이전트 설명 각 250자, 세션 시작 글 560자입니다.

## 어떻게 만들었나

- **pstack 우선.** pstack과 Matt의 스킬이 겹치는 일은 pstack 것만 넣었습니다.
- **한 줄기.** Matt의 wayfinder, 스펙, 티켓 스킬은 pstack 플레이북 옆의 플레이북이 됐습니다. 모든 작업이 단계별 카탈로그 하나를 거치고, 플레이북마다 다음 플레이북을 알려 줍니다. wayfinder의 결정 티켓은 pstack의 도구로 풀고, 완성된 지도는 다음 단계가 정해진 입력으로 읽습니다.
- **Claude 전용.** 모든 에이전트가 Claude 모델로 돕니다. Cursor 전용 도구와 경로는 Claude Code에 있는 것으로 바꿨습니다.
- **TokenEconomizer는 한곳에서만 고칩니다.** Claude Code용 실행 부분을 `te/`에 복사하고, `UPSTREAM.json`의 패치 목록을 그 위에 적용합니다. empstack 쪽 연결은 `hooks/handlers/te.mjs`에 있습니다.

## 업데이트는 어떻게 이루어지나

**쓰는 사람 쪽**

- 새 버전은 `.claude-plugin/plugin.json`의 `version`이 바뀔 때 나옵니다. 버전은 empstack이 옮겨 온 pstack 버전(예: `0.15.49`)과 같고, pstack 버전이 오를 때만 함께 오릅니다. Claude Code는 이 버전이 바뀌어야 업데이트를 받습니다.
- pstack 버전 사이에 들어간 수정은 새로 설치하면 바로 받습니다. 이미 설치했다면 다음 pstack 버전 때 받습니다. 더 일찍 받으려면 `claude plugin uninstall empstack@empstack --keep-data`와 `claude plugin install empstack@empstack`으로 다시 설치합니다. `--keep-data`는 empstack의 세션 기록을 남깁니다.
- `/plugin` → Marketplaces에서 empstack 마켓의 자동 업데이트를 켜 두면 Claude Code가 알아서 받아옵니다. 직접 받으려면 터미널에서 다음 두 줄을 실행합니다.

  ```
  claude plugin marketplace update empstack
  claude plugin update empstack@empstack
  ```

- 업데이트는 새 세션부터 적용됩니다. 바뀐 내용은 [`CHANGELOG.md`](CHANGELOG.md)에 날짜별로 적습니다.

**관리하는 쪽**

원본의 새 릴리스는 관리자가 손으로 옮깁니다. 절차는 [`skills/update-empstack/SKILL.md`](skills/update-empstack/SKILL.md)에 있습니다.

1. **무엇이 바뀌었나 본다.** `node tools/upstream.mjs`가 [`UPSTREAM.json`](UPSTREAM.json)의 기준 커밋과 원본의 최신 커밋을 비교해서 바뀐 파일과 그 파일이 empstack의 어디에 해당하는지 보여 줍니다.
2. **옮긴다.** pstack과 Matt의 스킬은 바뀐 뜻을 empstack 파일에 직접 반영합니다(`tools/port.mjs`는 기계적 치환을 보여 주는 보조 도구). TokenEconomizer는 원본의 `scripts/build_plugin.py`로 묶음을 만들고 `tools/vendor-tokeneconomizer.mjs`로 복사합니다. 이 스크립트가 `UPSTREAM.json`의 패치도 적용합니다.
3. **검사한다.** `node tools/check.mjs`가 스킬 머리말, 링크, 금지 용어, 크기 상한, 플레이북 사이의 모든 경로, 훅 테스트를 확인합니다. 푸시할 때마다 GitHub에서도 같은 검사가 돕니다.
4. **실제로 돌려 본다.** `node tools/routing/smoke.mjs`가 실제 세션에 길찾기, 미정 기능, 버그 수정 요청을 세 번씩 넣어 각각 맞는 플레이북을 먼저 여는지 봅니다.
5. **올린다.** `UPSTREAM.json`과 `CHANGELOG.md`를 고치고 `main`에 푸시합니다.

## 폴더 구성

| 경로 | 용도 |
| --- | --- |
| `skills/empstack/` | 진입 스킬, 플레이북, `worker.md`, PR 스크립트 |
| `skills/<이름>/` | 그 밖의 스킬과 명령 |
| `agents/` | `poteto-agent`(모든 작업용 서브에이전트), `comment-sicko`(주석 리뷰) |
| `hooks/` | `guard.mjs`와 핸들러, 훅 모듈 `module.tsx`(`tools.ts`와 패널의 `panel.ts` 포함), 훅 테스트 |
| `te/` | `UPSTREAM.json`의 패치를 적용한 TokenEconomizer |
| `UPSTREAM.json` | 원본의 버전과 커밋 |
| `tools/upstream.mjs` | 기준 커밋 이후 원본에서 바뀐 것을 보여 주는 읽기 전용 도구 |
| `tools/check.mjs` | 검사, 크기 상한, 훅 테스트 |
| `tools/playbook-graph.mjs` | `tools/check.mjs`의 경로 검사. 진입 스킬의 단계에서 각 플레이북의 **Next:** 줄을 따라 모든 경로를 확인 |
| `tools/port.mjs` | pstack과 Matt 스킬을 옮길 때 기계적 치환을 보여 주는 보조 도구 |
| `tools/vendor-tokeneconomizer.mjs` | TokenEconomizer 묶음을 `te/`로 복사하고 패치 적용 |
| `tools/tool-cost.mjs` | 도구 스키마 하나가 요청마다 차지하는 토큰과 `hooks/tools.ts`가 줄이는 양을 재는 도구 |
| `tools/bench-reach.mjs` | 긴 합성 대화 기록 하나로 마무리 점검 시간을 지금 트리와 git 리비전에서 재고, 둘의 답이 같은지 알려 주는 도구 |
| `tools/routing/` | 판정 모델로 스킬과 에이전트 설명, 진입 스킬의 단계, 실제 세션이 시작하는 목록 스킬과 먼저 여는 파일을 재는 벤치마크 |

## 출처와 라이선스

pstack은 © Lauren Tan, Matt Pocock의 skills는 © Matt Pocock, TokenEconomizer는 © Microsoft이며 모두 MIT입니다. 라이선스 원문은 `licenses/`에 있습니다. 합친 작업과 다시 쓴 글, 훅, 도구는 © jueyi6, MIT입니다. [`LICENSE`](LICENSE)를 보세요.
