# 플레이북과 스킬

[README](../README.ko.md) · [English](playbooks-and-skills.md)

## 플레이북

이 절차가 필요한 작업이면 세션 시작 안내나 진입 스킬이 이 중 하나를 엽니다. 모두 [`plugin/skills/empstack/playbooks/`](../plugin/skills/empstack/playbooks/)에 있고, 끝에서 다음 플레이북을 알려 줍니다.

| 단계 | 플레이북 | 하는 일 |
| --- | --- | --- |
| 지도 | [Wayfinder](../plugin/skills/empstack/playbooks/wayfinder.md) | 한 세션에 담기지 않는 일에 씁니다. 트래커에 결정 티켓 지도를 쓰고, 세션마다 티켓 하나씩 풉니다. 직접 만들지는 않습니다. |
| 결정 | [Prototype](../plugin/skills/empstack/playbooks/prototype.md) | 실행해 보면 정할 수 있는 설계 선택을, 버릴 시안을 빠르게 만들어 정합니다. |
| 결정 | [Investigation](../plugin/skills/empstack/playbooks/investigation.md) | 읽기 전용입니다. 코드, 실행 중 증상, 이미 있는 캡처(프로필, 힙 스냅숏, 트레이스)에 대한 질문에 출처를 단 설명이나 추천으로 답하고, 아무것도 바꾸지 않습니다. |
| 분해 | [Decomposition](../plugin/skills/empstack/playbooks/decomposition.md) | 정해진 일을 PR 하나씩의 티켓으로 나누고, 선행 관계와 검증 방법을 답니다. 나눈 결과는 사용자가 승인하고, 구현은 하지 않습니다. |
| 구현 | [Bug fix](../plugin/skills/empstack/playbooks/bug-fix.md) | 재현부터 시작합니다. 내보내는 줄마다 실행 중에 얻은 증거가 있어야 합니다. |
| 구현 | [Refactoring](../plugin/skills/empstack/playbooks/refactoring.md) | 동작은 고정한 채 구조만 바꿉니다. 도중에 찾은 버그나 빠진 기능은 따로 뗍니다. |
| 구현 | [Perf issue](../plugin/skills/empstack/playbooks/perf-issue.md) | 기준 트레이스를 먼저 잡고, 수정마다 측정값을 붙입니다. |
| 구현 | [Hillclimb](../plugin/skills/empstack/playbooks/hillclimb.md) | 지표 하나를 목표까지 반복해서 올립니다. 변경 하나, 측정 하나, 유지 또는 되돌리기. |
| 구현 | [Visual parity](../plugin/skills/empstack/playbooks/visual-parity.md) | UI를 스크린숏 기준선과 픽셀 단위로 똑같이 유지하고, 이미지 비교로 증명합니다. |
| 구현 | [Authoring a skill or agent](../plugin/skills/empstack/playbooks/authoring-a-skill-or-agent.md) | SKILL.md나 에이전트 정의를 쓰거나 고칩니다. 직접 만든 에이전트 종류에 모델 스위치와 자동 압축 크기를 주는 일도 여기서 합니다. |
| 구현 | [Eval](../plugin/skills/empstack/playbooks/eval.md) | 후보를 비교하는 블라인드 실험을 설계하고, 돌리고, 결과를 정리합니다. |
| 출하 | [Opening a PR](../plugin/skills/empstack/playbooks/opening-a-pr.md) | trunk에서 딴 worktree, 작은 커밋, diff에 `/simplify`, 그다음 PR입니다. PR을 요청했거나 무인 실행일 때만 돕니다. |
| 출하 | [Babysit](../plugin/skills/empstack/playbooks/babysit.md) | 열린 PR을 세 모드 중 하나로 지켜봅니다. 병합 가능할 때까지 미는 `drive`, 리뷰 스레드만 보는 `threads-only`, 한 번 훑는 `check`. |
| 출하 | [Shipping](../plugin/skills/empstack/playbooks/shipping.md) | PR마다 코드를 쓰지 않은 에이전트가 검증하게 하고, 검증된 묶음을 스택 맨 아래부터 올립니다. |
| 출하 | [Autopilot-full](../plugin/skills/empstack/playbooks/autopilot-full.md) | PR 큐를 구현부터 병합 준비까지 끌고 갑니다. PR마다 담당이 하나씩 있고, 리뷰 스웜이 코드를 증명합니다. 반영을 요청했을 때만 병합하고, 아니면 병합하지 않은 채 넘겨줍니다. |
| 어느 단계든 | [Autonomous run](../plugin/skills/empstack/playbooks/autonomous-run.md) | 확인할 수 있는 종료 조건을 먼저 정하고, 멈추지 않고 거기까지 갑니다. |
| 어느 단계든 | [Worktree cleanup](../plugin/skills/empstack/playbooks/worktree-cleanup.md) | git worktree를 크기, 나이, 병합 상태, 쓰는 대화별로 점검하고, 안 쓴다고 확인된 것만 지웁니다. |

맞는 플레이북이 없는 큰 일은 `figure-it-out` 스킬로 갑니다.

<details>
<summary>요청이 단계를 지나가는 길입니다.</summary>

![요청이 가는 길: 절차가 필요할 때만 쓰고, 해당하면 지도·결정·분해를 거쳐 구현과 출하로 갑니다](../assets/workflow.svg)

</details>

## 스킬

모든 스킬은 `/empstack:<이름>`으로 돌립니다. **시작** 칸은 누가 시작하는지 말합니다.

- **Claude**: 모델의 스킬 목록에 있습니다. 요청이 맞으면 Claude가 시작하고, 직접 입력해도 됩니다.
- **사용자**: 직접 입력해야만 시작합니다. 설정을 바꾸거나, 요청한 상태를 보여 주거나, 사용자의 것을 다시 손보는 스킬입니다.
- **단계**: 비용이 들지 않게 목록에서 뺐습니다. 플레이북 단계가 필요할 때 열고, 언제든 직접 입력해도 됩니다.

### 진입과 도움말

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`empstack`](../plugin/skills/empstack/SKILL.md) | 워크플로 자체입니다. 작업 단계에 맞는 플레이북을 알려 줍니다. 세션 시작 안내는 기획, 버그, 느림, 리팩터링을 해당 파일로 바로 보내고 그 밖의 큰 작업을 여기로 보냅니다. 여는 건 모델의 판단이므로, 확실히 쓰려면 `/empstack:empstack <작업>`을 입력하세요. | Claude |
| [`help`](../plugin/skills/help/SKILL.md) | empstack 자체와, 어떤 일에 어떤 스킬이 맞는지에 답합니다. | Claude |
| [`adaptive-autocompact`](../plugin/skills/adaptive-autocompact/SKILL.md) | "이 세션만 자동압축 35만으로 설정해"처럼 말로 요청하면 이 세션만의 자동 압축 크기를 정하거나 되돌립니다. 실제 압축은 이보다 약 33k 앞에서 일어납니다. "이번 작업만 50만으로 늘려줘"처럼 지금으로 한정하면 다음 압축까지만 유지합니다. `/empstack:` 명령은 없고, 직접 하려면 `/empstack-adaptive-autocompact 400k`, `400k once`, `default` 중 하나를 입력합니다. | Claude |

### 따라잡기와 이해

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`recall`](../plugin/skills/recall/SKILL.md) | 최근 세션들에서 한 주제에 대한 맥락을 다시 모아 줍니다. | 사용자 |
| [`diagram`](../plugin/skills/diagram/SKILL.md) | 흐름, 구조, 계획을 Mermaid 글로 써서 컬러 그림으로 그립니다. 데스크톱 앱과 터미널 모두에서 됩니다. | Claude |
| [`how`](../plugin/skills/how/SKILL.md) | 서브시스템이 지금 어떻게 동작하는지, 새 코드는 어디에 둬야 하는지 설명합니다. | 단계 |
| [`why`](../plugin/skills/why/SKILL.md) | 코드가 왜 이렇게 생겼는지, 어떤 숫자가 어디서 왔는지 그 이력을 출처로 들어 설명합니다. | 단계 |
| [`teach`](../plugin/skills/teach/SKILL.md) | 변경이나 서브시스템에 `how`, `why` 또는 둘 다를 돌리고 결과를 쉽게 풀어 줍니다. | 단계 |
| [`sharpen`](../plugin/skills/sharpen/SKILL.md) | 프롬프트를 더 크게가 아니라 더 깊게 다시 씁니다. 최고 전문가라면 더할 것, 그들의 재료와 방법, 바깥 검증을 넣습니다. 프롬프트만 돌려주고 일 자체는 하지 않습니다. | 사용자 |
| [`reframe`](../plugin/skills/reframe/SKILL.md) | 만들려는 것을 부르는 전문 용어를 이웃 분야 용어까지 알려 주고, 인용한 출처를 모두 확인한 뒤, 사용자의 설명을 그 용어로 다시 씁니다. 만들 것을 일상 언어로 설명했는데 그 분야에 자리 잡은 용어가 있으면 `grill`이 먼저 권합니다. | 단계 |

### 기획과 설계

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`grill`](../plugin/skills/grill/SKILL.md) | 열린 결정이 모두 정해질 때까지 인터뷰합니다. 한 번에 번호 붙은 질문을 다섯 개까지, 질문마다 추천 답을 붙입니다. 무엇을 만들지 사용자가 정할 때 진입 스킬이 돌리고, Wayfinder 플레이북은 이것으로 목표를 정합니다. | 단계 |
| [`architect`](../plugin/skills/architect/SKILL.md) | 함수 경계를 넘는 코드를 쓰기 전에 타입, 시그니처, 모듈 경계의 모양을 두 가지 그려 보고, 호출하는 쪽이 가장 적게 알아도 되는 쪽을 고릅니다. 여러 시스템에 걸치거나 되돌리기 어려운 설계는 `arena`로 갑니다. | 단계 |
| [`domain-modeling`](../plugin/skills/domain-modeling/SKILL.md) | 설계하면서 프로젝트 용어를 `GLOSSARY.md`에 정리하고 결정을 ADR로 남깁니다. | 단계 |
| [`setup-tracker`](../plugin/skills/setup-tracker/SKILL.md) | 이 저장소의 이슈와 도메인 문서가 어디 있는지 기록합니다. Wayfinder와 Decomposition 플레이북에 필요하고, 저장소마다 한 번 합니다. | 단계 |
| [`research`](../plugin/skills/research/SKILL.md) | 질문을 1차 출처로 조사해서 출처를 단 보고서 파일로 저장합니다. 읽는 일은 백그라운드 에이전트가 합니다. | 단계 |
| [`figure-it-out`](../plugin/skills/figure-it-out/SKILL.md) | 맞는 플레이북이 없는 크거나 여러 곳에 걸친 일에 씁니다. 맞춤 플레이북을 먼저 설계하고, 나중에 검토할 수 있는 결정 기록을 남기며 돌립니다. | 단계 |
| [`arena`](../plugin/skills/arena/SKILL.md) | 후보 둘 이상에게 같은 작업을 맡기고 따로 둔 심판이 점수를 매기게 한 뒤, 각각의 좋은 부분을 골라 하나로 합칩니다. 점수가 오르는 동안 라운드를 두 번까지 더 돕니다. | 단계 |

### 리뷰와 품질

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`interrogate`](../plugin/skills/interrogate/SKILL.md) | 적대적 리뷰입니다. 여러 리뷰어가 변경이나 설계를 깨 보고, 실행으로 증명된 지적만 남깁니다. 보고만 하고 고치지는 않습니다. | 단계 |
| [`blast-radius`](../plugin/skills/blast-radius/SKILL.md) | 테스트가 닿지 않는 곳(저장된 데이터, 다른 프로세스나 언어, 라이브러리 동작, 타이밍)에서 변경이 안전한지 코드를 돌려서 증명합니다. | 단계 |
| [`no-comments`](../plugin/skills/no-comments/SKILL.md) | 리뷰 전에, 주석을 쓰지 않은 `comment-sicko` 에이전트로 diff의 쓸데없는 주석을 지우고, 짚어 낸 임시방편 코드를 고치고, "지우지 말 것" 같은 주석은 검사로 바꿉니다. | 단계 |
| [`typescript-best-practices`](../plugin/skills/typescript-best-practices/SKILL.md) | `.ts`, `.tsx` 작업에 쓰는 TypeScript 규칙입니다. | 단계 |
| [`benchmark-checklist`](../plugin/skills/benchmark-checklist/SKILL.md) | 벤치마크나 속도 향상 수치를 보고하거나 그에 따라 움직이기 전에 확인하는 체크리스트입니다. | 단계 |
| [`show-me-your-work`](../plugin/skills/show-me-your-work/SKILL.md) | 길거나 무인으로 도는 작업에서 결정마다 한 줄씩 기록을 남겨, 나중에 검토할 수 있게 합니다. | 단계 |

### 검증

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`create-verification-skill`](../plugin/skills/create-verification-skill/SKILL.md) | 앱을 사용자처럼 조작해서 UI, CLI, 서비스 동작을 증명하는 프로젝트 스킬(`verify-*`)을 만듭니다. | 단계 |
| [`maintain-verification-skill`](../plugin/skills/maintain-verification-skill/SKILL.md) | 그 검증 스킬과 기능 지도를 실제 앱과 맞춰 보고 어긋난 곳을 고칩니다. | 단계 |
| [`create-formal-verification-skill`](../plugin/skills/create-formal-verification-skill/SKILL.md) | 경쟁 상태, 상태 기계, 불변식처럼 테스트가 잘 닿지 않는 위험한 코드를 형식 검증하는 프로젝트 스킬을 만듭니다. | 단계 |
| [`maintain-formal-verification-skill`](../plugin/skills/maintain-formal-verification-skill/SKILL.md) | 코드가 바뀐 뒤 형식 검증을 고쳐 다시 돌리고, 실패가 모델이 어긋난 것인지 진짜 버그인지 알려 줍니다. | 단계 |
| [`statechart`](../plugin/skills/statechart/SKILL.md) | TLA+ 모델이나 Lean 4 증명을 확인하고 Mermaid 차트로 그립니다. 나쁜 상태나 증명되지 않은 빈틈마다 가장 짧은 경로를 보여 줍니다. | 단계 |

### 글쓰기

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`technical-writing`](../plugin/skills/technical-writing/SKILL.md) | 문서, README, RFC, PR 설명, 커밋 메시지를 쓰거나 검토할 때의 규칙입니다. 에이전트가 읽는 글을 가리는 규칙도 있습니다. 코드를 되풀이하는 문장은 지우고, 검사로 강제할 수 있는 규칙은 검사로 바꾸고, 판단은 남깁니다. | 단계 |
| [`unslop`](../plugin/skills/unslop/SKILL.md) | 어떤 글에서든 AI 티를 걷어 냅니다. | 단계 |

### 교훈과 에이전트 규칙

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`correct`](../plugin/skills/correct/SKILL.md) | 이 저장소에서 에이전트가 되풀이하는 실수를 찾아 타입, 린트, 테스트로 아예 못 하게 만듭니다. 하나하나 지난 실수로 증명합니다. | 단계 |
| [`no-prose`](../plugin/skills/no-prose/SKILL.md) | 저장소 전체에서 에이전트가 읽는 문서, 규칙, 스킬을 **technical-writing**의 규칙으로 점검합니다. 요청하면 남은 글이 도움이 되는지 블라인드 제거 실험으로 확인하는데, 실행 횟수와 비용을 먼저 밝히고 두 조건 2회씩으로 작게 시작합니다. | 사용자 |
| [`reflect`](../plugin/skills/reflect/SKILL.md) | 이 대화에서 배운 것을 기존 스킬의 수정안으로 바꾸고, 승인을 받은 뒤에 고칩니다. 스킬에 필요한 단계가 없었거나 잘못 이끈 단계가 있었으면 진입 스킬이 권합니다. | 단계 |
| [`automate-me`](../plugin/skills/automate-me/SKILL.md) | 최근 대화와 몇 가지 질문으로 사용자의 작업 습관을 익힙니다. 매 세션 적용할 몇 줄은 직접 골라 `~/.claude/rules/` 아래 짧은 규칙 파일에 두어 세션마다 실리게 하고, 나머지는 입력하면 도는 개인 스킬(`my-mode`, 프로젝트에서는 `<handle>-mode`)에 둡니다. | 단계 |

### 설정과 관리

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`setup`](../plugin/skills/setup/SKILL.md) | Node와 Python을 확인하고 스위치보드를 씁니다. 서브에이전트마다 모델과 추론 강도를 고정하고, 위임 정도와 자동 압축 크기를 정하는 곳입니다. 짧은 메인 에이전트도 권합니다. | 사용자 |
| [`language`](../plugin/skills/language/SKILL.md) | `/empstack:language <언어>`로 영어로 나온 답을 그 언어로 다시 쓰게 하고, `off`로 끕니다. | 사용자 |
| [`prompt-overlay`](../plugin/skills/prompt-overlay/SKILL.md) | `/empstack:prompt-overlay <바꿀 내용>`으로 시스템 프롬프트나 도구 설명에 씌울 내 찾아 바꾸기 규칙을 `~/.claude/empstack/prompt-overlay.md`에 씁니다. `system prompt overlay`가 켜져 있으면 다음 세션부터 적용됩니다. | Claude |
| [`secret-masking`](../plugin/skills/secret-masking/SKILL.md) | [파일과 값을 Claude에게 가리는](features.ko.md#비밀-가리기) 규칙을 추가하거나 보여 줍니다. | 사용자 |

### TokenEconomizer

| 스킬 | 하는 일 | 시작 |
| --- | --- | --- |
| [`te-status`](../plugin/skills/te-status/SKILL.md) | 이 저장소에서 TokenEconomizer가 배운 것과 한 일을 보여 줍니다. | 사용자 |
| [`te-config`](../plugin/skills/te-config/SKILL.md) | 설정을 보거나 바꿉니다. `show`, `set KEY=VALUE`, `unset KEY`, 모든 저장소에 적용하려면 `--global`. | 사용자 |
| [`te-toolprune`](../plugin/skills/te-toolprune/SKILL.md) | 이 저장소에서 뺀 도구를 보여 주고, 되살리거나 가지치기를 적용합니다. `show`, `apply`, `restore`, `refresh-catalog`, `measure`. | 사용자 |
| [`te-microskills`](../plugin/skills/te-microskills/SKILL.md) | 세션 시작 때 넣는 저장소 사실을 보여 줍니다. `forget ID`로 틀린 사실을 뺍니다. | 사용자 |
| [`te-repos`](../plugin/skills/te-repos/SKILL.md) | 상태를 기록하는 저장소 목록을 보거나 합칩니다. `list`, `migrate`, `merge KEY [INTO]`. | 사용자 |

### 원칙

짧은 규칙 13개입니다. 진입 스킬 옆 [`build.md`](../plugin/skills/empstack/references/build.md)가 각각 언제 쓰는지 정해 두고, 에이전트는 결정에 영향을 준 원칙을 답에 밝힙니다. 각각 `/empstack:principle-<이름>`이고, 모두 **단계**로 시작합니다.

| 원칙 | 언제, 어떻게 |
| --- | --- |
| [`attack-the-premise`](../plugin/skills/principle-attack-the-premise/SKILL.md) | 같은 전제를 둔 수정 두 개가 같은 검사에서 실패했을 때: 전제를 적고 그것을 시험합니다. |
| [`minimize-reader-load`](../plugin/skills/principle-minimize-reader-load/SKILL.md) | 따라가기 어려운 코드: 층, 숨은 상태, 호출하는 곳이 하나뿐인 감싸기를 걷어 냅니다. |
| [`converge-on-the-target`](../plugin/skills/principle-converge-on-the-target/SKILL.md) | 덧대야만 들어가는 변경, 다시 쓰기, 새 내부 API: 목표 설계를 만들고 호출하는 곳을 모두 옮긴 뒤 옛 경로를 한 번에 지웁니다. |
| [`build-the-lever`](../plugin/skills/principle-build-the-lever/SKILL.md) | 비슷한 수정이 많거나 누군가 결과를 다시 확인해야 할 때: 그 일을 하거나 증명하는 도구를 만들어, 리뷰어가 다시 돌릴 수 있게 합니다. |
| [`model-the-domain`](../plugin/skills/principle-model-the-domain/SKILL.md) | 새 데이터나 타입, 상태나 분기가 많은 로직: 데이터 모양부터 정하고 규칙을 구조에 담습니다. |
| [`boundary-discipline`](../plugin/skills/principle-boundary-discipline/SKILL.md) | 검증과 오류 처리: 시스템 경계에서만 막고, 안쪽 타입은 믿습니다. |
| [`make-operations-idempotent`](../plugin/skills/principle-make-operations-idempotent/SKILL.md) | 충돌이나 재시도 뒤 다시 도는 단계: 몇 번을 돌아도 같은 끝 상태에 닿게 합니다. |
| [`separate-before-serializing-shared-state`](../plugin/skills/principle-separate-before-serializing-shared-state/SKILL.md) | 병렬로 도는 쪽들이 같은 곳에 쓸 수 있을 때: 잠금을 더하기 전에 공유부터 없앱니다. |
| [`prove-it-works`](../plugin/skills/principle-prove-it-works/SKILL.md) | 끝났다고 말하기 전에: 대리 지표나 "컴파일된다"가 아니라 실제 결과물을 확인합니다. |
| [`fix-root-causes`](../plugin/skills/principle-fix-root-causes/SKILL.md) | 디버깅: 시스템이 처음 어긋난 곳을 고칩니다. |
| [`sequence-verifiable-units`](../plugin/skills/principle-sequence-verifiable-units/SKILL.md) | 여러 단계의 일이나 쌓인 PR: 작은 단위로 나누고, 하나씩 검증한 뒤 다음으로 갑니다. |
| [`test-behavior-not-implementation`](../plugin/skills/principle-test-behavior-not-implementation/SKILL.md) | 테스트를 쓰거나 남길 때: 코드를 쓰는 쪽이 볼 수 있는 동작을 확인합니다. |
| [`explain-the-number`](../plugin/skills/principle-explain-the-number/SKILL.md) | 측정한 숫자: 무엇이 그 숫자를 제한하는지 찾고, 엉뚱한 것을 잰 게 아닌지 배제합니다. |

다른 원칙에 합쳤거나 다른 곳으로 옮긴 예전 원칙입니다. `/empstack:principle-<이름>` 명령은 없어졌습니다.

| 예전 원칙 | 지금 |
| --- | --- |
| `exhaust-the-design-space` | Prototype 플레이북: 선례가 없거나 느낌으로 갈리는 선택은 경쟁 시안을 나란히 비교합니다. |
| `guard-the-context-window` | `skills/empstack/references/subagents.md`: 여기서 읽을 때와 서브에이전트에 맡길 때의 비용. |
| `never-block-on-the-human` | 진입 스킬의 `references/unattended.md`. |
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
| Pause safely (플레이북) | 멈추기 전에 `wip:` 커밋과 메모를 남겨 달라고 말로 요청합니다. Claude Code가 대화 기록을 남기므로 `--resume`이나 세션 목록으로 같은 대화를 이어 갑니다. 무인 실행을 계속 이어 가기: 진입 스킬의 `references/unattended.md`. autopilot 멈추기: Autopilot-full 7단계. |
| Session pickup (플레이북) | 이어 갈 노트를 지목해 요청합니다("HANDOFF.md 읽고 이어서 해"). 노트가 없으면 `/empstack:recall`이 이전 대화를 이어받습니다. |
| `swarm` | 병렬 작업자를 말로 요청합니다. 규칙은 [`subagents.md`](../plugin/skills/empstack/references/subagents.md)의 Parallel workers에 있고, `swarm workers`에 고정한 값도 그대로 적용됩니다. |
| `tdd` | [버그 수정](../plugin/skills/empstack/playbooks/bug-fix.md) 플레이북의 3단계. 실패하는 테스트를 수정보다 먼저 커밋하고, 수정 전에 버그 때문에 실패하는지 확인하며, 기존 테스트는 의도한 동작이 바뀌었을 때만 고칩니다. |
