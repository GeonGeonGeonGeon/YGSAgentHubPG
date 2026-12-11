---
id: hub-web
name: UI 담당
team: 허브
project: 허브
order: 16
keywords: 화면,web/src,jsx,css,버튼,사이드바,패널,컴포넌트,React,Astryx,허브 화면,styles.css,디자인 토큰,레이아웃,테마
paths: web/src, web/src/styles.css, docs/guide/03-screens.md, docs/reference/astryx/HUB-GUIDE.md
checks: 
test: 
models: {}
template: 
shared: false
---
## 소개

## 핵심

## 기억
### 핵심 파일
- 모델 드롭다운 표시 이름(label)은 shared/claude-models.js 에 직접 적힌 문자열(예: 'Opus 5.5')이며, 서버가 server/adapters/claude.js 를 통해 목록을 보내므로 화면 반영엔 서버 재시작이 필요함.
- web/src/NewSessionForm.jsx 의 TASK_WORKER('claude')·TASK_REVIEWER('codex') 는 export 상수이고, SessionView.jsx NextModelPicks 가 import 해서 씀 (서버 server/index.js 의 같은 이름 상수와 값 일치)
- 실행 전 되묻기(server/clarify.js clarifyPrompt)는 NewSessionForm submit 의 api.clarify 로 호출되며 attachments.withAttachments(prompt)로 '[첨부 파일]' 목록을 함께 받음. api.previewSplit 은 아직 첨부 없이 prompt 만 보냄
- web/src/NewSessionForm.jsx 는 공간(Alt+J 허브·Alt+N 프로젝트)별 메모리 초안(글·되묻기 질문/답·확인 중·생성 중)을 모듈 수준에 보관하며, 새로고침하면 사라지고 제출 성공 시 해당 공간만 비움
- web/src/WorkPanel.jsx 의 ChangedFilesTab 에 '계획 밖 제외' 체크박스가 있음: localStorage workPanelHideUnplanned(기본 켜짐), 목록·경로 복사·↑↓ 이동에서만 숨기고 전체 선택·커밋 대상·머리줄 개수는 그대로임
- web/src/WorkPanel.jsx 머리줄은 '변경 파일'·'기억 요청' 탭(Astryx 탭)이며 마지막으로 고른 탭을 기억함. 기억 요청 탭은 설정 화면과 같은 기억 수정안·점검안 목록을 보여줌
- web/src/MemoryProposalCard.jsx 의 usePendingMemoryRequests 가 대기 중인 수정안·점검안을 20초마다·창 복귀 시 확인해 기억 요청 탭의 빨간 점(미확인)·개수 배지(확인 후)를 정함
- 상주 기억 상한 10000자는 server/residents.js 와 web/src/MemoryProposalCard.jsx 두 곳에 각각 적혀 있어 바꿀 때 함께 고쳐야 함
- web/src/ToolsTab.jsx 는 작업 패널의 '툴' 탭으로, 위쪽 '툴 요청'(승인·거절)과 아래쪽 '등록된 툴' 목록을 보여주며 데이터는 server/index.js 의 GET /api/tools 에서 받음. 빨간 점·대기 개수 배지 배선은 WorkPanel.jsx 와 App.jsx 에 있음
- web/src/util.js orderedProjects(registered, sessions)가 사이드바 프로젝트 줄(Sidebar.jsx)과 Alt+N 대상(App.jsx paletteProjects)의 순서를 정함: settings.projectPaths 등록 순서 뒤에 미등록 작업 폴더 이름순.
- 설정 화면 프로젝트 순서 바꾸기는 web/src/StatsPage.jsx ProjectOrderSection(위로·아래로 → saveSettings({projectPaths})). 새 프로젝트는 server/index.js createTaskSession 자동 등록과 NewSessionForm registerPath 가 배열 끝에 추가함.
- web/src/Sidebar.jsx projectTree(content)가 프로젝트 부모 행 목록을 만들고, 펼친 프로젝트의 작업 영역은 .project-children 안에 있음. 구역 간격 CSS 는 ui2-shell.css `.project-children > .quick-section`
- web/src/HubTurns.jsx buildTurns 는 turn.steps·files·stages 를 계산하지만 화면엔 안 그림(2026-11-13~). turn.files 는 SessionView.jsx editedPaths(로그 파일 경로 링크)가 씀
- web/src/PanelParts.jsx 는 EmptyState·PanelCard·ErrorState·Skeleton 만 export 함. CodeMapView·NotesBox·TaskReceipt·TokenFlow.jsx 는 삭제됨(서버 /similar·/notes·/code-map API 는 남음)
- 서버 WS broadcast 종류는 session·event·usage(sessions.js onChange), sessionDeleted, restart building/failed/restarting, updates 뿐임
- web/src/DiffViewer.jsx 좌우 보기 열 폭은 split 전용 colgroup(code-col-*, ui2-diff.css)으로 고정함. 없으면 table-layout fixed 가 머리줄(colSpan) 기준이라 왼쪽 열이 4px 로 눌림

### 함정
- Claude 모델 label 은 CLI 별칭(opus 등)·저장된 설정값과 분리돼 자동 갱신되지 않음. 별칭이 새 버전을 가리키면 shared/claude-models.js 의 label 을 손으로 고쳐야 함.
- web/src/App.jsx 등 앱 최상위에 ErrorBoundary 없음: 렌더 중 예외 하나로 #root 가 비고 검정 화면이 됨. SummaryCardBoundary(SessionView.jsx)는 SummaryCard 내부 오류만 잡음
- clarifyPrompt 는 요청 끝 '\n\n[첨부 파일]\n' 블록을 보존하고 본문만 6000자로 자름(clipKeepingAttachments). 첨부 목록까지 함께 자르면 뒤쪽 경로가 누락됨
- web/src/attachments.jsx withAttachments 는 latest ref 로 최신 첨부를 읽어, 되묻기 응답 대기 중 첨부를 빼면 이어지는 자동 실행에 반영됨
- NewSessionForm 되묻기(/api/clarify) 응답은 성공·실패 모두 본문이 바뀌었는지 먼저 검사해야 함. 실패 경로에서 검사를 건너뛰면 화면 본문(B)과 달리 이전 본문(A)으로 /api/sessions 를 보냄
- 변경파일 탭의 '조건 해제'는 계획 밖 제외 설정을 실제로 파일을 숨기는 중일 때만 꺼야 함: 체크박스가 안 보이는 작업에서 끄면 저장된 설정이 의도치 않게 풀림
- 기억 점검안(server/index.js)은 기억 해시가 같으면 승인 대기 점검안을 유지하고, 해시가 달라지면 새 점검으로 교체하며 승인 시에도 해시를 다시 확인함. 점검안 로직 수정 시 이 stale 처리를 깨지 말 것
- 화면 동작·작업 패널 탭을 바꾸면 docs/guide/03-screens.md 와 docs/maps/review-changes.md(ChangedFilesTab), docs/maps/web-shell.md 를 함께 고쳐야 하고, API 를 추가하면 docs/maps/server-core.md 표(server/index.js 의 모든 app.* 경로 수록)에도 넣어야 검증 지적이 없음
- 새 서버 API(GET /api/tools 등)는 서버 재시작 전에는 동작하지 않아 탭에 데이터가 비어 보이며, 재시작하면 서버 위에서 도는 현재 대화가 중단됨
- Alt+N 은 새 작업 초안이 있는 프로젝트를 우선 열고 없을 때만 맨 위(기본 대상)를 엶. 설정 화면의 'Alt+N 대상' 표시는 이 초안 우선 규칙과 맞춰야 함.
- orderedProjects 는 등록 프로젝트를 전부 미등록 프로젝트보다 위에 둠: 등록 해제한 프로젝트(저장된 위치 없음)보다 새로 등록한 프로젝트가 사이드바에서 위에 보이는 한계가 있고, 고치려면 별도 표시 순서 저장이 필요함.
- server/index.js 설정 저장은 폴더 존재 검사를 새로 추가된 경로에만 해야 함. 이미 등록된 폴더가 사라져도 프로젝트 순서 저장이 막히면 안 됨.
- data/settings.json shortcuts 에 예전 id(hub·hub-restart·home)가 남아 있으면 effectiveShortcuts(web/src/customShortcuts.js)가 그 키를 차지해 같은 키의 기본값이 빠짐. 저장 id 는 팔레트 id(bindingIdOf)와 같음.

### 검증 방법
- 모델 목록 변경은 `node --test shared/claude-models.test.js shared/codex-models.test.js` 로 확인하고, 목록을 직접 출력해 표기를 점검함.
- 화면 수정 확인: npx vite --port 5199(vite.config 프록시가 4317 API 사용)로 dist 빌드 없이 소스 그대로 헤드리스 Chrome 측정 가능
- 화면 오류 재현: 헤드리스 Chrome --remote-debugging-port + CDP(Runtime.exceptionThrown)로 http://127.0.0.1:4317 에서 .session-item 클릭 후 예외 수집 가능(Node 26 내장 WebSocket 사용)
- clarifyPrompt 변경은 Node 로 본문 7000자 + 첨부 경로 100개를 넣어 출력에 첫·마지막 경로가 모두 남는지 확인함
- 새 작업 폼 동작은 헤드리스 Chrome 에서 /api/clarify·/api/sessions 요청을 가로채(지연·500 응답) 확인하면 실제 작업을 만들지 않고 재현 가능
- 웹 화면 변경은 서버 재시작 없이 npm run build 후 브라우저 새로고침으로 반영됨(server/index.js 가 web/dist 를 정적 제공). 빌드 확인은 npx vite build 를 임시 폴더로 돌려도 됨
- 기억 점검 API 와 실제 Sonnet 점검은 서버 재시작 후에만 동작함. 재시작 전 허브에서는 기억 요청 탭의 수정안 목록·빨간 점만 헤드리스 Chrome 으로 확인 가능함
