# GeonAgentHubBase 기능 목록 (유지·삭제 결정표, 2026-12-07)

GeonAgentHubBase(배포본)에 남길 기능을 고르기 위한 목록. 지금은 원본 허브(YGSAgentHubPG)의 기능 전체가 들어 있다 (`export-base.bat` 로 복사).
**결정 (2026-12-11)**: Base 는 "새 프로젝트를 처음 시작하는 허브". 구조는 공용 코드 하나 + 프로젝트 데이터 분리(export-base 가 뺌), 목적별 서브에이전트는 일반 문구로 유지(packet-flow-tracer → flow-tracer), 상주는 허브 담당(hub- id·팀 허브 4개)만, 툴은 범용 7개만, 문서는 안내서·지도·CLAUDE.md 유지하고 YulGangS 예시 일반화·C5 개인 문서와 C4 스크립트 제외, 화면 이름은 설정 appTitle(기본 AgentHubPG), 설정 템플릿은 실행 설정만. 이 문서도 docs/project 라 Base 에는 안 나감.

추천: **필요**(범용 핵심) · **판단**(범용이지만 쓰임새에 따라) · **불필요 후보**(YulGangS 전용·일회성·개인 문서). 각 줄의 번호로 유지/삭제를 답하면 된다.

## A. 필요 (범용 핵심)

| # | 기능 | 위치 | 장 |
|---|---|---|---|
| A1 | 작업 실행·세션 관리 (claude -p·codex exec, 추가 지시, 지금 반영, 중단·재시도, 보류·완료 처리) | `server/sessions.js`·`adapters/` | 4·6 |
| A2 | 메인 모델 작업 → 검증 모델 검증 (감사·재검증·위험도별 effort) | `server/index.js`·`review-*.js` | 4 |
| A3 | 대기열·동시 실행 한도·선행 작업 | `server/scheduler.js` | 4 |
| A4 | 실시간 체크리스트·진행단계 | `server/checklist.js`·`shared/workflow.js` | 4 |
| A5 | 결과 검토: 결과 요약 카드·변경 파일·diff 보기·선택 커밋 | `server/changes.js`·`commit.js`·`WorkPanel.jsx` | 6 |
| A6 | 턴 단위 저장점·작업 전으로 되돌리기 | `server/snapshots.js`·`scripts/snapshot-hook.js` | 4 |
| A7 | 첨부 (이미지 축소, xlsx·docx·pptx 텍스트로 풀기) | `attachments.jsx`·`server/office-extract.js` | 4 |
| A8 | 실행 권한·위험 명령 차단·도구 사용 승인 | `scripts/danger-hook.js`·`server/permissions.js` | 5 |
| A9 | 토큰 절약 훅 (재읽기 대체·긴 출력 줄이기·수정 직후 문법 검사) | `scripts/*-hook.js` | 5 |
| A10 | 사용량 표시·한도 보류·한도 실패 자동 재시도 | `server/usage*.js` | 4·8 |
| A11 | 서버 재시작 후 이어하기·화면에서 빌드 + 재시작 | `scripts/restart-server.js`·`ServerRestart.jsx` | 4·7 |
| A12 | 허브 관리 작업 (허브가 자기 코드·문서를 고침) + 안내서 색인·시스템 지도 점검 | `scripts/doc-index.js`·`map-check.js`·`docs/maps` | 7 |
| A13 | 명령 팔레트·단축키·홈·사이드바·작업 화면(턴 카드) | `web/src` | 3 |
| A14 | 실행 전 되묻기 | `server/clarify.js` | 4 |
| A15 | 하위 작업 (AI 제안·승인·범위 겹침 판정) | `server/subtasks.js` | 4 |
| A16 | 실행 스크립트 (start·hidden·stop·setup·export-base) | 루트 `.bat`·`.vbs` | README |

## B. 판단 (범용이지만 쓰임새에 따라)

| # | 기능 | 메모 |
|---|---|---|
| B1 | 작업 분야(팀·담당)·담당 상주 프로필 `docs/residents/*.md` | 구조는 범용, 지금 23장 내용은 대부분 YulGangS. 남기면 프로필 내용 비우기 여부도 결정 |
| B2 | 기억 수정안·기억 점검 (완료 처리 때 상주 기억 갱신) | B1 에 딸림 |
| B3 | 툴 등록부·툴 후보 → 제작 작업 → 테스트 통과 시 등록 | 기능은 범용. 등록 툴 28개 중 범용은 C3 참고 |
| B4 | 실행 전 요청 쪼개기 미리보기 (`나눠 보기`) | haiku 1회 |
| B5 | 작업 메모 (묶음 메모·분야 노트) | `server/notes.js` |
| B6 | 같은 분야 참고 작업 (최근 완료 작업 요약을 지시문에 붙임) | B1 에 딸림 |
| B7 | 통계 화면·Codex 비용 추정 | `StatsPage.jsx`·`codex-cost.js` |
| B8 | 휴대폰 알림 (ntfy·Discord 웹훅) | 시크릿은 설정 화면에서 입력 |
| B9 | 자기 진단·개선 루프 (서버 로그 분석 → 허브 작업 생성) | `diagnostics.js`·`improve-loop.js` |
| B10 | 코드그래프 MCP 연동 | 외부 CLI(`@colbymchenry/codegraph`) 필요, 없으면 자동으로 빠짐 |
| B11 | 보조 진단: 작업 기준 blame·프롬프트 주입 경고·헛돌기 감지·찌르기·실패 원클릭 진단·턴 끝 기록 점검 | 각각 독립 |
| B12 | MD 뷰어·답변 속 경로로 탐색기 열기 | `MdViewerPage.jsx`·`scripts/reveal-file.ps1` |
| B13 | CLI 새 버전 안내 | `server/updates.js` |
| B14 | 지난 허브 대화 보기 (2026-11-13 전 기록, 보기만) | 새 PC 에는 기록이 없어 빈 화면 |
| B15 | 계획 턴 먼저·작업당 비용 상한·시간 한도·한 줄 질문 빠른 경로·조사 작업 읽기 전용 기본 | 고급 옵션·자동화 |
| B16 | Astryx 디자인 보존본 `docs/reference/astryx` (UI 작업 규칙) | 화면을 계속 고칠 거면 필요 |
| B17 | Git 리베이스 도구 `npm run rebase` (`scripts/git-rebase.js`) | 개인 CLI 도구 |

## C. 불필요 후보 (YulGangS 전용·일회성·개인)

| # | 대상 | 메모 |
|---|---|---|
| C1 | YulGangS 목적별 서브에이전트·진행 순서 지시문 (`server/yulgang.js` `AGENTS_BY_PURPOSE`·`WORKFLOW_BY_PURPOSE`, 프롬프트에 YulGangS 고정) | 지우려면 코드 수정 필요. 범용 문구로 바꾸는 안도 있음 |
| C2 | YulGangS 기본 분야 `DEFAULT_CATEGORIES`, `settings.example.json` 의 YulGangS 경로·분야 | 범용 기본값으로 교체 |
| C3 | YulGangS 전용 툴 21개: `*-offline-compile`(9)·`unity-*`(3)·`prefab-*`(5)·`ygs-*`(2)·`skill-event-query`·`ez-open-probe`·`combatcore-scenario-run` | 범용 툴은 남김 후보: `batch-edit`·`md-mermaid-check`·`video-frame-extract`·`video-contact-sheet`·`frame-region-jitter`·`tool-thin-clone`·`report-commit-check` |
| C4 | 일회성·개인 경로 스크립트: `scripts/move-hub.js`·`migrate-hub-categories.js(+test)`·`backup-hub.bat`·`backup-yulgang.bat` | 경로가 YGSAgentHubPG·YulGangS 고정 |
| C5 | 개인·설계 문서: `docs/personal/`·`docs/project/`·`tasks/`·`results/`·`docs/ideas*.md`·`docs/cleanup-candidates.md`·`docs/design/`(시안 html) | 회사 프로젝트 내용 포함 여부 확인 필요 (공개 저장소면 특히) |
| C6 | `docs/YulGangS-guide.md`, 안내서 속 YulGangS 설명 | 범용 설명으로 바꿀지 |
| C7 | Unity `.meta` 동반 커밋 | Unity 가 아니면 동작하지 않을 뿐 무해 |
| C8 | 이름: 화면 `YulGangProjectHub`·문서 `AgentHubPG` | `GeonAgentHub` 등으로 바꿀지 |

## 내보내기와의 관계

`export-base.bat` 은 원본을 미러 복사하므로, Base 에서만 지운 파일·코드는 다음 내보내기 때 되살아난다. 삭제를 정하면 아래 중 하나가 필요하다.
1. 파일 단위 삭제만 할 경우: `scripts/export-base.js` 의 제외 목록(`EXCLUDED`)에 추가
2. 코드까지 바꿀 경우: Base 를 원본에서 분리(더 이상 내보내지 않음)하거나, 원본 쪽에서 설정 스위치로 끌 수 있게 바꾼 뒤 내보내기
