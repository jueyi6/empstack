# 개발

[README](../README.ko.md) · [English](development.md)

## 어떻게 만들었나

- **pstack 우선.** pstack과 Matt의 스킬이 겹치는 일은 pstack 것만 넣었습니다.
- **한 줄기.** Matt의 wayfinder, 스펙, 티켓 스킬은 pstack 플레이북 옆의 플레이북이 됐습니다. 모든 작업이 단계별 카탈로그 하나를 거치고, 플레이북마다 다음 플레이북을 알려 줍니다. wayfinder의 결정 티켓은 pstack의 도구로 풀고, 완성된 지도는 다음 단계가 정해진 입력으로 읽습니다.
- **Claude Code 전용.** 에이전트는 기본으로 Claude 모델로 돌고, 연결하면 [GPT나 Gemini](features.ko.md#gptgemini-모델)로도 돕니다. Cursor 전용 도구와 경로는 Claude Code에 있는 것으로 바꿨습니다.
- **TokenEconomizer도 뜻으로 옮깁니다.** Claude Code용 실행 부분은 `plugin/te/`에 있습니다. empstack이 고친 줄마다 `# empstack:` 주석이 붙어 있고, `node dev/tools/te-drift.mjs`가 기준 커밋과 비교해 그 목록을 보여 줍니다. 훅 이벤트마다 하는 일은 훅 모듈이 `plugin/hooks/lib/te/`의 코드로 같은 상태 파일을 읽고 쓰며 처리합니다. 이 코드가 대신하는 원본 파일은 `dev/UPSTREAM.json`에 적혀 있습니다.

## 테스트

`dev/tools/check.mjs`가 항상 실리는 글마다 크기 상한을 지키고, 풀 리퀘스트마다 그리고 `main` 푸시마다 Ubuntu, Windows, macOS에서 테스트를 돌립니다. 훅 모듈을 Claude Code 안에서 돌리는 테스트는 `claude` 실행 파일이 있어야 하는데 CI의 테스트 작업에는 없으므로, CI는 `plugin/hooks`를 타입 검사하고 그 테스트는 관리자가 직접 돌립니다(`EMPSTACK_REQUIRE_MODULE_TEST=1`이면 돌릴 수 없는 곳에서 검사가 실패합니다).

## 폴더 구성

| 경로 | 용도 |
| --- | --- |
| `plugin/` | Claude Code가 설치하는 부분. 마켓의 `source`가 여기를 가리켜서 `dev/`와 그 밖의 파일은 설치에 들어가지 않음 |
| `plugin/skills/empstack/` | 진입 스킬, 플레이북, `worker.md`, PR 스크립트 |
| `plugin/skills/<이름>/` | 그 밖의 스킬과 명령 |
| `plugin/agents/` | `slim`(짧은 메인 에이전트), `worker`(모든 작업용 서브에이전트), `comment-sicko`(주석 리뷰) |
| `plugin/hooks/` | 훅 모듈 `module.tsx`. 훅 이벤트마다 하는 검사는 `lib/`(TokenEconomizer는 `lib/te/`)에 있고, `tools.ts`와 사이드바(`sidebar.tsx`, 그릴 행은 `panel.ts`가 계산)도 여기 있습니다. 모듈이 기억하는 값은 종류마다 파일이 하나씩입니다: 스위치보드 `switches.ts`, Claude Code 설정 `settings.ts`, 실행 중인 서브에이전트와 세션 `running.ts`, 바꿔 보내는 서브에이전트 생성 `spawn.ts`. |
| `plugin/mcp-proxy/` | `mcp idle` 스위치. `proxy.mjs`는 Claude 데스크톱 앱의 MCP 서버를 첫 도구 호출 때 켜고 일정 시간 안 쓰면 끄며, `wrap.mjs`는 데스크톱 설정 파일이 이 프록시를 거치게 손으로 바꿈. 세션 시작 때는 훅 모듈이 `plugin/hooks/lib/mcp-idle.mjs`로 같은 일을 함. `plugin/mcp-proxy/README.md` 참고 |
| `plugin/te/` | empstack의 변경에 `# empstack:` 주석을 단 TokenEconomizer |
| `plugin/licenses/`, `plugin/GLOSSARY.md` | 원본 라이선스 원문, 스킬이 쓰는 용어 |
| `docs/`, `assets/` | README가 링크하는 문서와 그림 |
| `dev/` | 설치에 들어가지 않는 관리자 파일 |
| `dev/readme-art/` | README의 사이드바 그림을 실제 코드와 가상의 작업으로 다시 그림: `python dev/readme-art/render.py`. 사이드바가 바뀌면 실행함. `node dev/readme-art/tokens.mjs`는 README의 토큰 표로 첫 요청 그림을 다시 그림 |
| `dev/UPSTREAM.json` | 원본의 버전과 커밋 |
| `dev/tests/` | 훅 테스트와 MCP 프록시 테스트 |
| `dev/tools/upstream.mjs` | 기준 커밋 이후 원본에서 바뀐 파일과 커밋을 보여 주는 읽기 전용 도구 |
| `dev/tools/check.mjs` | 검사, 크기 상한, 훅 테스트 |
| `dev/tools/release.mjs` | 릴리스 세 단계: `check.mjs` 통과 뒤 버전 커밋, 설치된 플러그인을 그 커밋으로 올리고 세 OS에서 검사하는 PR, 검사가 통과하면 `.github/workflows/ship.yml`이 `main` 빨리감기와 `v<버전>` 태그. 모듈 테스트를 돌릴 수 없는 곳에서는 버전 커밋이 실패하고, 그 위에 얹은 커밋은 배포되지 않으니 `prepare`를 다시 실행함. 워크플로를 바꾸는 릴리스는 `ship`으로 직접 내보냄. 열린 릴리스 PR을 초안으로 바꾸면 멈추고, 다시 준비 상태로 바꾼 뒤 ship 워크플로를 재실행하거나 `ship`으로 내보냄. 이미 나간 릴리스는 되돌린 뒤 더 높은 버전으로 다시 릴리스함. 사용자에게는 더 높은 버전만 전달됨 |
| `dev/tools/hooks-typecheck.mjs` | `plugin/hooks/*.ts`, `*.tsx`를 `claude-code` 스텁(`dev/types/`)으로 타입 검사. claude 실행 파일이 없는 CI에서도 돈다 |
| `dev/tools/engine-drift.mjs` | Claude Code도 원본으로 봄. `dev/ENGINE.json`에 기록한 뒤 엔진에서 바뀐 것: 실세션이 보내는 도구, 프롬프트 섹션, 첨부물을 하나씩 비교해 empstack 훅이 건드리는 것에 표시하고, 엔진 자체 선언으로 타입 검사한 오류 중 `dev/types/engine-known-errors.txt`에 없는 것을 보여 줌. `--write`는 엔진을 기록. `--offline`은 로그인 없이 되는 부분(타입, 도구 매개변수, 오버레이 절감량)만 확인하고 밖으로 아무것도 보내지 않음. `.github/workflows/engine.yml`이 매일 최신 Claude Code로 돌리고, empstack이 기대는 것이 깨지면 실패해 GitHub가 관리자에게 메일을 보냄. 고친 뒤나 오버레이 표를 바꾼 뒤에는 `--offline --write`로 다시 기록함 |
| `dev/tools/playbook-graph.mjs` | `dev/tools/check.mjs`의 경로 검사. 진입 스킬의 단계에서 각 플레이북의 **Next:** 줄을 따라 모든 경로를 확인 |
| `dev/tools/te-patterns.py` | TokenEconomizer 루프 가드의 정규식을 파이썬 원본에서 읽어 JavaScript에서도 같은 글에 맞도록 `plugin/hooks/lib/te/patterns.mjs`로 씀. `--check`는 파일이 낡았으면 exit 1 |
| `dev/tools/te-drift.mjs` | 기준 커밋의 TokenEconomizer와 `plugin/te/`의 차이, 원본 두 커밋 사이의 변경과 그 병합, `plugin/te/`에 대한 원본 테스트 실행 |
| `dev/tools/port-review.mjs` | 옮긴 뒤 리드의 검토. 기록 파일을 읽어 원본 변경과 요약을, 그것이 들어간 empstack 문서의 변경과 나란히, 토큰과 점검 항목과 함께 보여 줌. 받지 않은 변경은 그 이유를 보여 줌 |
| `dev/tools/token-report.mjs` | 변경이 드는 토큰. 파일마다, 그리고 모든 세션과 작업이 내는 글 |
| `dev/tools/hook-bench.mjs` | 3MB 대화 기록으로 훅 모듈의 검사까지 이벤트마다 훅 시간을 재어 git 리비전과 비교 |
| `dev/tools/engine-bench.mjs` | Claude Code 안에서 empstack 훅이 드는 시간. empstack 있는 Haiku 실세션과 없는 실세션을 디버그 로그와 대화 기록으로 훅 모듈 이벤트마다, 도구 호출 앞뒤로 잼. `--base <ref>`는 반대편에 그 커밋의 empstack을 돌려, 변경 전후를 같은 기계 상태에서 비교함 |
| `dev/tools/live-check.mjs` | Haiku 낮은 추론 강도의 실세션 검사. 호스트의 PATH와 임시 홈으로 TokenEconomizer, 세션 시작 글, 훅 오류, 플러그인 폴더에 쓴 파일, 스킬 따르기, MCP 프록시를 확인 |
| `dev/tools/plugin-eval.mjs` | `dev/evals/`의 평가 모음을 `claude plugin eval`로 Haiku에서 실행. 스킬 목록에 보이는 것, 직접 입력할 때만 시작하는 `recall`, 한 번만 들어오는 세션 시작 안내문, 버그에는 버그 수정 플레이북을 열고 사소한 질문에는 아무것도 열지 않는지 확인. `--broken`은 일부러 망가뜨린 플러그인에서 각 케이스가 실패하는지 보고, `--ablation`은 empstack 없이도 돌림 |
| `dev/tools/install-smoke.mjs` | 새 사용자처럼 API 키 없이 빈 설정 폴더에 HEAD 클론을 `claude plugin marketplace add`와 `install`로 설치하고, 플러그인이 제 버전으로 켜졌는지, 빠진 추적 파일이 없는지, `claude plugin validate`가 통과하는지, 훅 모듈이 배포된 Claude Code의 선언에 없는 것을 호출하지 않는지 확인. CI가 모든 OS에서 돌림 |
| `dev/tools/request-report.mjs` | `dev/probes/request-capture` 플러그인이 저장한 것(API가 받는 그대로의 요청별 시스템 프롬프트와 도구 목록)을 HTML 한 장으로 만듦. 시스템 섹션과 도구를 추정 토큰 순으로 늘어놓고, 펼치면 원문이 보이며, 체크한 항목을 복사할 수 있음 |
| `dev/probes/request-replay/` | `--tools ""`로 띄운 `claude -p`에 `--plugin-dir`로 불러 씀. 요청을 `<cwd>/.request-replay.json`(캡처, 고쳐도 됨)의 시스템 프롬프트와 도구로 보내고, 파일에 `messages`가 있으면 대화도 그것으로 바꿈. 없으면 첫 메시지의 `<system-reminder>` 블록을 파일의 `prelude`로 바꿈. 엔진에는 실행할 도구가 없음. 고친 앱 프롬프트에 모델이 어떻게 행동하는지 시험함 |
| `dev/tools/overlay-table.mjs` | 검토한 캡처와 고른 축약안으로 시스템 프롬프트 오버레이의 패치 `plugin/hooks/lib/prompt-overlay.json`을 만듦. `--lines`를 주면 줄 단위 검토에서 바뀐 줄마다 패치 하나를 만들며, 다른 곳과 중복이라 지운 줄은 그 줄이 있을 때만 적용됨. 패치마다 바꿀 줄을 sha256으로 가리킴. `--stale <capture.json>...`은 어느 캡처에도 맞지 않는 패치를 보여 주며, 캡처는 오버레이를 끄고 떠야 함 |
| `dev/tools/overlay-drift.mjs` | `release.mjs prepare`가 실행함. 오버레이를 끈 `claude -p` 요청 하나를 로컬 서버로 보내, 배포하는 오버레이 표가 이 컴퓨터의 Claude Code에서 줄이는 토큰 수를 출력함. `dev/ENGINE.json`에 기록된 절감량의 70% 아래면 경고하고, 릴리스를 막지는 않음. 데스크톱 앱이 덧붙이는 텍스트는 재지 않음 |
| `dev/tools/shadow-replay.mjs` | 시스템 프롬프트 오버레이가 모델 행동을 바꾸는지 시험함. `points`는 실제 데스크톱 앱 세션에서 결정 지점(사람 메시지까지의 대화)을 뽑고(`--next <regex>`면 그 뒤 세션이 맞는 도구를 부른 지점만), `run`은 각 지점을 `dev/probes/request-replay`로 A팔(캡처의 시스템 프롬프트와 도구)과 B팔(거기에 오버레이 표를 얹은 것)에서 재생함. 지점·팔마다 `claude -p` 한 번이고 이어서 실행할 수 있음. `compare`는 첫 응답을 기계적 특징(첫 행동, 도구, 언어, 링크, 코드 펜스, 길이)으로 채점해, 같은 팔 안(`A,A2,B,B2`처럼 반복해 얻는 잡음 수준)과 팔 사이의 일치율을 보여줌. |
| `dev/tools/task-bench.mjs` | 다른 프로젝트의 실제 버그 수정을 Claude Code만으로, 그리고 empstack을 켜고 돌려, 그 수정 커밋의 테스트로 채점함. 과제 고르기, 도구와 코드 없이도 모델이 수정을 써내는 과제 빼기, 양쪽 실행, 결과 판정을 실행 전에 `dev/tools/task-bench.md`에 정해 둔 규칙대로 함. `run`과 `probe`는 정확한 모델 ID만 받고, `judge`는 같은 설정의 완전한 쌍이 10개가 되기 전에는 판정하지 않음. 세션에 개인 `CLAUDE.md`와 규칙이 들어가며, `--clean`을 붙이면 빠짐 |
| `dev/tools/tool-cost.mjs` | 도구 스키마 하나가 요청마다 차지하는 토큰과 `plugin/hooks/tools.ts`가 줄이는 양을 재는 도구 |
| `dev/tools/fold-recovery.mjs` | 실제 대화 기록으로 fold가 접은 도구 출력을 모델이 다시 꺼내 본 빈도를 잼. 접힌 수, 일부·전체 복구 호출을 출력 크기별, 도구별로 |
| `dev/tools/session-overhead.mjs` | 실제 대화 기록으로 empstack이 세션 동안 모델 앞에 놓는 글을 잼. 훅이 넣는 글과 모델이 지침 파일을 읽은 양 |
| `dev/tools/cue-report.mjs` | empstack이 모델 앞에 놓는 글마다 모델이 따른 횟수와 든 토큰을 보여 줌. 지난 대화 기록(`--transcripts 14`)이나 원장에서 읽음. 원장은 플러그인 데이터 폴더에 `ledger` 폴더를 직접 만들었을 때만 씀 |
| `dev/tools/memory-cost.mjs` | 대화 기록 폴더로(사실은 `--top 30`개까지) 메모리 안내의 비용을 잼. 사실마다 전달된 횟수, 토큰, 이후 요청에 계속 실린 양과, 멈춰 세운 호출을 다시 보내는 데 든 요청을 보여 줌 |
| `dev/tools/subagent-routing.mjs` | 실제 대화 기록으로 서브에이전트 일이 어떻게 나뉘고 어느 모델로 가는지 잼. 스위치·모델·추론 강도마다 개수, 비용, 다시 한 비율 |
| `dev/tools/bench-reach.mjs` | 긴 합성 대화 기록 하나로 마무리 점검 시간을 지금 트리와 git 리비전에서 번갈아 재어 중앙값과 p90을 보여 주고, 둘의 답이 같은지 알려 주는 도구 |
| `dev/tools/routing/` | 판정 모델로 스킬과 에이전트 설명, 진입 스킬의 단계, 실제 세션이 시작하는 목록 스킬과 먼저 여는 파일을 재는 벤치마크. 세션에 개인 `CLAUDE.md`와 규칙이 들어가며, `--clean`을 붙이면 빠짐 |
| `.claude/skills/update-empstack/` | 관리자 절차서인 프로젝트 스킬. 이 저장소에서 연 세션에서만 켜지고 설치되지 않음 |

## 원본 업데이트 옮기기

원본의 새 릴리스는 관리자가 손으로 옮깁니다. 절차는 [`.claude/skills/update-empstack/SKILL.md`](../.claude/skills/update-empstack/SKILL.md)에 있습니다. 프로젝트 스킬이라 이 저장소에서 연 세션에서만 켜지고 설치되지 않습니다.

1. **무엇이 바뀌었나 본다.** `node dev/tools/upstream.mjs`가 [`dev/UPSTREAM.json`](../dev/UPSTREAM.json)의 기준 커밋과 원본의 최신 커밋을 비교해서 바뀐 원본 파일과 커밋 메시지를 보여 줍니다. empstack의 어느 파일에 해당하는지는 보여 주지 않습니다. 원본 파일 하나가 empstack의 여러 문서로 나뉘어 들어가기도 하고, 문서 하나에 여러 원본 스킬이 합쳐져 있기도 하기 때문입니다.
2. **뜻을 요약한다.** 변경 묶음마다 서브에이전트가 원본의 이전 글과 새 글을 읽고, 무엇이 뜻으로 바뀌었는지 한 문단으로 적습니다.
3. **자리를 정한다.** 리드가 요약마다 그 생각을 맡은 empstack 문서를 찾아 결정합니다. 그대로 반영, 고쳐서 반영, 받지 않음(이유와 함께: pstack 우선, Claude Code 전용이 아님, 이미 있음 등). 결정은 임시 기록 파일 `.empstack/update/<날짜>.md`에 변경마다 한 덩어리씩 적습니다.
4. **옮긴다.** 정한 문서를 뜻에 맞게 고칩니다. 통째로 복사하는 일은 없습니다. TokenEconomizer도 같습니다(`dev/tools/te-drift.mjs --upstream`이 원본의 변경을 보여 줌). 파일 묶음마다 서브에이전트가 고치고, 리드가 기록 파일을 바탕으로 `dev/tools/port-review.mjs`와 `dev/tools/token-report.mjs`로 직접 검토합니다.
5. **검사한다.** `node dev/tools/check.mjs`가 스킬 머리말, 링크, 금지 용어, 크기 상한, 플레이북 사이의 모든 경로, 훅 테스트를 확인합니다. PR과 `main`에 푸시할 때는 GitHub에서도 같은 검사가 돕니다.
6. **바뀐 곳을 실제로 돌려 본다.** 바뀐 곳에 맞는 검사만 돌립니다. 훅이면 `dev/tools/hook-bench.mjs`와 `dev/tools/live-check.mjs`, 진입 스킬이면 `node dev/tools/routing/smoke.mjs`(길찾기, 미정 기능, 버그 수정 요청을 세 번씩 넣어 맞는 플레이북을 먼저 여는지 봄). 표는 절차서에 있습니다.
7. **올린다.** `dev/UPSTREAM.json`과 `CHANGELOG.md`를 고치고 `main`에 푸시합니다. `CHANGELOG.md`에는 기록 파일을 옮겨, 원본의 변경마다 어디에 들어갔는지, 또는 왜 받지 않았는지 한 줄씩 적습니다.
