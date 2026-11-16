# 삭제 후보 기능 정리 (2026-11-14)

"에이전트 허브 전체 기능 테스트 및 최적화" 작업의 삭제 후보 상세.

**2026-11-14 실행 결과**: 사용자 승인으로 A 전부와 B1~B4·B6(고아 청소 포함)을 삭제했다. B5(자율 개선 루프)·B7(비용 한도·시간 제한)은 남겼다. 아래 본문은 삭제 전 상태 기준의 기록이다 (현재 구조는 docs/guide 4장 `2026-11-14 삭제한 기능`, docs/maps).
사용 근거는 2026-11-14 `data/` 기준: 세션 624개(일반 작업 `single` 267, 지난 허브 대화 `hub` 347, 옛 팀 모드 `member` 8·`team` 2 — 팀 모드 세션은 `server/sessions.js` 가 불러올 때 건너뜀), `data/settings.json`, 상태 파일 유무.

- **A** = 화면에서 더 이상 실행할 길이 없음 (지워도 사용자가 잃는 동작 없음)
- **B** = 화면은 있지만 일반 작업 267건에서 한 번도 쓰지 않음 (지우면 그 옵션·설정이 화면에서 사라짐)

## A. 화면에서 실행할 수 없는 기능

### A1. 모델 견적 경매
- 하는 일: 새 작업을 만들 때 지난 같은 분야·목적 작업의 모델별 성공률·비용을 집계해(`estimateModels`) Claude 메인 모델을 자동으로 골라 줌. 결과는 `session.modelAuction` 과 작업 기록 stage 로 남음
- 코드: `server/estimates.js`(89줄)·`server/estimates.test.js`, `server/index.js` 의 `GET /api/estimates`, `createTaskSession` 안 경매 분기(`options.modelAuction`)
- 근거: 2026-10-28 새 작업 폼에서 제거. 폼(`web/src/NewSessionForm.jsx` `taskOptions`)이 항상 `modelAuction: false` 를 보냄. 경매 기록 있는 세션 0개
- 지우면: 서버 파일 2개와 경로 1개, 분기 하나가 빠짐. 폼의 `modelAuction: false` 도 같이 지움
- 위험: 없음

### A2. 레시피 (다단계 흐름)
- 하는 일: "조사 → 수정 → 회귀 테스트 → 커밋" 같은 단계 목록을 설정에 저장해 두고, 실행하면 단계마다 작업을 하나씩 만들어 앞 단계를 선행 작업(`dependsOn`)으로 걸어 차례로 실행
- 코드: `server/recipes.js`(57줄, `DEFAULT_RECIPES`), `server/index.js` 의 `POST /api/recipes/:id/run`·`createTaskSession` 의 `recipe` 인자·설정 `recipes` 정리, `web/src/AutomationSettings.jsx` 의 `레시피` 편집 칸
- 근거: 2026-10-28 새 작업 화면의 레시피 선택창 제거. 설정 편집 화면만 남아 고쳐도 쓸 곳이 없음. 레시피로 만든 세션 0개
- 지우면: 설정 화면의 레시피 칸이 사라짐. `settings.json` 의 `recipes` 값은 남아도 무시됨
- 위험: 없음

### A3. 같은 분야 작업 목록 API (`GET /api/sessions/:id/similar`)
- 하는 일: 같은 프로젝트·분야의 최근 작업 20개(목적·상태·결과 요약·고친 파일·겹침 수)를 돌려줌. 예전 작업 패널 `같은 분야` 탭이 썼음
- 코드: `server/index.js` 의 경로 하나(`yulgang.taskDigest` 호출)
- 근거: 2026-11-13 작업 패널 탭 정리로 화면 제거. 화면에서 호출하는 곳 0
- 지우면: 경로만 빠짐. **새 작업 지시문에 같은 분야 완료 작업 5개를 붙이는 기능(`similarTasks`, `session.guide`)은 그대로 둠**
- 위험: 없음

### A4. 작업 메모 조회·삭제 API (`GET /api/sessions/:id/notes`, `DELETE /api/notes/:noteId`)
- 하는 일: 작업 AI 가 남긴 `<agenthub-note>` 메모 목록 조회와 틀린 메모 삭제. 예전 `NotesBox.jsx` 화면이 썼음
- 코드: `server/index.js` 의 경로 두 개 (`notesStore.notesOf`·삭제)
- 근거: 2026-11-13 화면 제거. 화면에서 호출하는 곳 0
- 지우면: 경로만 빠짐. **메모 저장·다음 작업 전달(`server/notes.js`, `data/notes.json`)은 지금도 쓰므로 그대로 둠**
- 위험: 틀린 메모를 지울 방법이 `data/notes.json` 직접 수정뿐이 됨 (지금도 화면이 없어 같은 상태)

### A5. 실시간 코드 지도 (`GET /api/sessions/:id/code-map`)
- 하는 일: 작업이 읽은·고친 심볼과 고친 심볼의 호출자를 코드그래프 MCP 에 물어 보여줌
- 코드: `server/code-map.js`(185줄), `server/codegraph-client.js`(103줄, 이 기능만 씀), `server/index.js` 경로 하나, `server/workflow-features.test.js` 의 code-map 테스트
- 근거: 작업 패널 탭 제거로 화면 없음. 화면에서 호출하는 곳 0
- 지우면: 파일 2개(약 290줄)와 테스트 일부가 빠짐. 작업 AI 가 쓰는 codegraph MCP 설정(`server/codegraph.js`)은 별개라 그대로 둠
- 위험: 없음

### A6. 안 쓰는 CSS 클래스 약 60개
- 내용: `web/src/styles.css` 54개, `web/src/ui2-diff.css` 6개. 대부분 지운 화면의 흔적: 작업 패널 탭(`work-panel-tab*`, `wp-vtab*`), 접이식 패널(`panel-fold*`), 검토 칩(`review-chip`, `review-badge-*`), 토큰 구성 막대(`token-stack*`, `token-usage-*`), 메모 화면(`notes-*`), 컨텍스트 급증(`spike*`)
- 근거: `web/src` 의 jsx/js 어디에도 그 이름(또는 `접두어-${…}` 조립형)이 없음
- 지우면: CSS 약 8~10KB 감소. 화면 변화 없음
- 위험: 낮음 (지운 뒤 빌드·주요 화면 눈으로 확인 필요)

### A7. 테스트에서만 쓰는 함수 `splitCodexModel`
- 하는 일: 예전 Codex 모델 저장값 `모델ID:effort`(또는 effort 만) 문자열을 `{ modelId, effort }` 로 나눔. 반대 동작 `joinCodexModel` 은 화면이 계속 씀
- 코드: `shared/codex-models.js` 의 `splitCodexModel`, 쓰는 곳은 `shared/codex-models.test.js` 3곳뿐
- 근거: 서버·화면 어디서도 부르지 않음 (역할별 모델 구조 `{provider, model}` 로 바뀐 뒤 남은 함수)
- 지우면: 함수와 그 테스트만 빠짐. `joinCodexModel`·`CODEX_EFFORTS` 는 남김
- 위험: 없음

## B. 화면은 있지만 쓴 적 없는 기능

### B1. 체크리스트 단계 실행기 (고급 옵션 `체크리스트 단계 실행`)
- 하는 일: 읽기 전용 계획 턴 → 승인 뒤 체크리스트 항목마다 짧은 턴으로 나눠 구현, 항목마다 자동 확인(테스트 명령) 통과해야 다음 항목, 끝나면 검증
- 코드: `server/step-runner.js`(102줄), `server/index.js` 의 `createStepRunner`·`runTaskTurn` 연결, `NewSessionForm.jsx` 옵션 체크
- 근거: `options.stepRunner` 켠 작업 0 / 267
- 지우면: 고급 옵션 한 줄 사라짐. `planFirst`(계획 턴)는 하위 작업 병렬 계획이 계속 쓰므로 남김
- 위험: 낮음

### B2. 동시 페어 리뷰 (고급 옵션 `동시 페어 리뷰`)
- 하는 일: 작업 중 파일 수정이 45초 멈추면 수정 조각을 검증 모델 AI 에 읽기 전용으로 보내 명백한 버그만 받아 작업 AI 에 바로 끼워 넣음 (작업당 8회까지)
- 코드: `server/pair-review.js`(131줄), `server/index.js` 의 `createPairReview`·`handleSessionChange` 연결, `NewSessionForm.jsx` 옵션 체크
- 근거: `options.pairReview` 켠 작업 0 / 267, `session.pairPending` 0
- 지우면: 고급 옵션 한 줄, 작업 중 이벤트마다 도는 검사 하나가 빠짐
- 위험: 낮음 (작업 끝 검증 AI 검토는 별개라 그대로)

### B3. 자리 비움 모드 (🛠 설정 `실행 자동화`)
- 하는 일: 켜 두면 질문으로 끝난 작업에 "되돌리기 쉬운 쪽으로 정해 진행" 지시를 자동으로 보내고, 질문 없는 계획은 자동 승인. 대신 내린 결정은 `/api/away/decisions` 로 조회
- 코드: `server/away-mode.js`(95줄), `server/index.js` 의 `createAwayMode`·`/api/away/decisions`, `web/src/AutomationSettings.jsx` 의 설정·결정 목록(`/api/away/decisions`·`ack`)
- 근거: 설정 `awayMode: false`, `session.awayDecisions` 있는 작업 0
- 지우면: 설정 화면의 자리 비움 칸(켜기·결정 목록)이 사라짐
- 위험: 낮음

### B4. 예약 작업 (🛠 설정 `예약`)
- 하는 일: 요일·시각을 정해 두면 서버가 30초마다 확인해 그 시각에 새 작업을 자동으로 만듦
- 코드: `server/schedules.js`(71줄), `server/index.js` 의 `startScheduleLoop`(서버 시작 때 30초 타이머)·설정 정리, `server/index.js` 의 `/api/schedules/state`, `web/src/AutomationSettings.jsx` 편집 칸
- 근거: 설정 `schedules: []`, 실행 기록 파일 `data/schedule-state.json` 없음
- 지우면: 설정 칸과 30초 타이머가 빠짐
- 위험: 낮음. 주의: `server/scheduler.js`(대기열)는 이름만 비슷한 다른 기능이라 남김

### B5. 자율 개선 루프 (통계 화면 진단 칸 `자율 개선 루프 시작`)
- 하는 일: 진단 보고서 + `docs/ideas.md` 미구현 아이디어를 받아 허브 관리 작업을 만들고, 사람이 완료 처리하면 다음 회차를 자동으로 만듦
- 코드: `server/improve-loop.js`(61줄), `server/index.js` 의 `/api/improve-loop[/start|/stop]`·`/complete` 연결, `web/src/DiagnosticsSection.jsx` 단추
- 근거: 상태 파일 `data/improve-loop.json` 없음 = 한 번도 시작 안 함
- 지우면: 진단 칸의 루프 단추가 사라짐. 진단 보고서·`진단 분석` 작업 만들기는 남김
- 위험: 낮음

### B6. 독립 작업 공간(브랜치) + 고아 작업 공간 청소
- 하는 일: 저장소 옆 `<저장소>.agenthub-worktrees/<id>` 에 `agenthub/<id>` 브랜치로 따로 작업하고 끝나면 병합·버리기. 고아 청소는 세션 없는 작업 공간 폴더와 되돌리기 스냅숏 폴더를 찾아 지움
- 코드: `server/worktree.js`(83줄 중 `createWorktree`·`mergeWorktree`·`removeWorktree` 만 해당), `server/orphans.js`(132줄), `web/src/OrphanCleanup.jsx`(116줄), `server/index.js` 의 isolate·병합·버리기·`/api/orphans` 경로, `server/subtasks.js` 의 하위 작업 `isolate`(`subtaskIsolate`) 분기, `NewSessionForm.jsx`·`SessionView.jsx` 의 옵션·병합 단추
- 근거: `worktree` 값 있는 세션 0 / 624, `options.isolate`·`subtaskIsolate` 0. 스냅숏 폴더 175개는 모두 주인 세션이 있음(고아 0)
- 지우면: 가장 큰 정리(약 350줄 + 하위 작업 분기). 하위 작업은 항상 부모 폴더를 같이 씀
- **파일째 지우면 안 되는 공용 코드**: `server/worktree.js` 의 `git`·`FALLBACK_IDENTITY` 는 선택 커밋(`server/commit.js:6`)·셸 변경 감지(`server/shell-changes.js:3`)·프로젝트 저장소 경로 확인(`server/index.js` 의 `runGit`)도 쓰므로 남기고 작업 공간 함수 3개만 지운다. 고아 청소의 스냅숏 부분을 남기면 `server/orphans.js` 의 `git` 사용도 함께 정리
- 위험: 중간. 고아 청소가 스냅숏 청소도 겸하므로, 지우면 세션을 지울 때 스냅숏이 남는 경우(비정상 종료)를 손으로 지워야 함 → 스냅숏 청소만 남기는 방법도 있음

### B7. 비용 한도·작업 시간 제한 (고급 옵션)
- 하는 일: 비용 한도($0.5~10)에 닿으면 다음 지시부터 실행 안 함(Claude 는 `--max-budget-usd` 도 넘김). 시간 제한은 정한 분이 지나면 작업을 중단
- 코드: `server/index.js` 의 `budgetUsd`·`timeLimitMinutes` 처리와 `POST .../budget`, `server/sessions.js` 의 `budgetRemaining`, `NewSessionForm.jsx` 옵션, `SessionView.jsx`·`RunInterventions.jsx` 의 한도 늘리기 화면
- 근거: `budgetUsd`·`timeLimitMinutes` 쓴 작업 0 / 267
- 지우면: 고급 옵션 두 줄과 한도 도달 화면이 사라짐
- 위험: 중간. 쓴 적은 없지만 비용 폭주를 막는 안전장치라 남기는 것을 추천

## 추천
- A 전부: 지움 (사용자가 잃는 동작 없음)
- B1~B5: 지움 (쓴 기록 없음, 지워도 다른 기능에 영향 거의 없음)
- B6: 독립 작업 공간은 지우고, 고아 청소는 스냅숏 청소만 남김
- B7: 남김 (안전장치)
