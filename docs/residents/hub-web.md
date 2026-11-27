---
id: hub-web
name: UI 담당
team: 허브
project: 허브
order: 15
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
### 함정
- Claude 모델 label 은 CLI 별칭(opus 등)·저장된 설정값과 분리돼 있어 자동 갱신되지 않음. 별칭이 새 버전을 가리키면 shared/claude-models.js 의 label 을 손으로 고쳐야 함.
- web/src/App.jsx 등 앱 최상위에 ErrorBoundary 없음: 렌더 중 예외 하나로 #root 가 비고 검정 화면이 됨. SummaryCardBoundary(SessionView.jsx)는 SummaryCard 내부 오류만 잡음
- clarifyPrompt 는 요청 끝 '\n\n[첨부 파일]\n' 블록을 보존하고 본문만 6000자로 자름(clipKeepingAttachments). 첨부 목록까지 함께 자르면 뒤쪽 경로가 누락됨
- web/src/attachments.jsx withAttachments 는 latest ref 로 최신 첨부를 읽어, 되묻기 응답 대기 중 첨부를 빼면 이어지는 자동 실행에 반영됨
- NewSessionForm 되묻기(/api/clarify) 응답은 성공·실패 모두 본문이 바뀌었는지 먼저 검사해야 함. 실패 경로에서 검사를 건너뛰면 화면 본문(B)과 달리 이전 본문(A)으로 /api/sessions 를 보냄
- 변경파일 탭의 '조건 해제'는 계획 밖 제외 설정을 실제로 파일을 숨기는 중일 때만 꺼야 함: 체크박스가 안 보이는 작업에서 끄면 저장된 설정이 의도치 않게 풀림

### 핵심 파일
- 모델 드롭다운 표시 이름(label)은 shared/claude-models.js 에 직접 적힌 문자열(예: 'Opus 5.5')이며, 서버가 server/adapters/claude.js 를 통해 목록을 보내므로 화면 반영엔 서버 재시작이 필요함.
- web/src/NewSessionForm.jsx 의 TASK_WORKER('claude')·TASK_REVIEWER('codex') 는 export 상수이고, SessionView.jsx NextModelPicks 가 import 해서 씀 (서버 server/index.js 의 같은 이름 상수와 값 일치)
- 실행 전 되묻기(server/clarify.js clarifyPrompt)는 NewSessionForm submit 의 api.clarify 로 호출되며 attachments.withAttachments(prompt)로 '[첨부 파일]' 목록을 함께 받음. api.previewSplit 은 아직 첨부 없이 prompt 만 보냄
- web/src/NewSessionForm.jsx 는 공간(Alt+J 허브·Alt+N 프로젝트)별 메모리 초안(글·되묻기 질문/답·확인 중·생성 중)을 모듈 수준에 보관하며, 새로고침하면 사라지고 제출 성공 시 해당 공간만 비움
- web/src/WorkPanel.jsx 의 ChangedFilesTab 에 '계획 밖 제외' 체크박스가 있음: localStorage workPanelHideUnplanned(기본 켜짐), 목록·경로 복사·↑↓ 이동에서만 숨기고 전체 선택·커밋 대상·머리줄 개수는 그대로임
- 화면 동작을 바꾸면 docs/guide/03-screens.md(안내서)와 docs/maps/review-changes.md(ChangedFilesTab 설명)를 함께 고쳐야 검증에서 지적받지 않음

### 검증 방법
- 모델 목록 변경은 `node --test shared/claude-models.test.js shared/codex-models.test.js` 로 확인하고, 목록을 직접 출력해 표기를 점검함.
- 화면 수정 확인: npx vite --port 5199(vite.config 프록시가 4317 API 사용)로 dist 빌드 없이 소스 그대로 헤드리스 Chrome 측정 가능
- clarifyPrompt 변경은 Node 로 본문 7000자 + 첨부 경로 100개를 넣어 출력에 첫·마지막 경로가 모두 남는지 확인함
- 새 작업 폼 동작은 헤드리스 Chrome 에서 /api/clarify·/api/sessions 요청을 가로채(지연·500 응답) 확인하면 실제 작업을 만들지 않고 재현 가능
- 웹 화면 변경은 서버 재시작 없이 npm run build 후 브라우저 새로고침으로 반영됨(server/index.js 가 web/dist 를 정적 제공). 빌드 확인은 npx vite build 를 임시 폴더로 돌려도 됨
