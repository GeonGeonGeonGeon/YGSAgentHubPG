# 7. 허브 관리 작업 (AgentHubPG 프로젝트)

> YulGangProjectHub(AgentHubPG) 안내서의 7장. 목차는 루트 README.md

허브 자체(이 폴더)를 고치는 일은 **AgentHubPG 프로젝트의 일반 작업**으로 한다 (2026-11-13 사용자 요청으로 옛 `허브 관리 대화` 화면을 없애고 통합). 작업 흐름·화면·완료 처리는 YulGangS 작업과 같고, 허브 폴더라서 다른 점만 아래에 적는다. 옛 방식은 맨 아래 `이력` 참고.

### 허브 관리 작업 시작
- 새 작업 폼에서 프로젝트로 허브 폴더(AgentHubPG)를 고르거나 `실행 방식` 을 `허브 관리 (AgentHubPG 프로젝트, 병렬 즉시 실행)` 로 고른다. 두 방법은 같다 — 실행 방식을 `허브 관리` 로 바꾸면 프로젝트가 허브 폴더로, `단일 실행` 으로 바꾸면 기본(없으면 첫) 다른 프로젝트로 바뀐다 (`NewSessionForm.jsx` 의 `isHubProject`·`setMode`). 사이드바에서 AgentHubPG 탭을 고른 채 새 작업을 열면 바로 허브 관리 작업이다. 서버도 실행 방식이 `hub` 이거나 프로젝트 경로가 허브 폴더면 허브 관리 작업으로 만든다 (`server/index.js` 의 `isHubPath`·`createTaskSession`)
- 화면은 허브 폴더 경로를 `GET /api/settings` 의 `hubDir`(저장값 아님)로 안다. 서버를 재시작하기 전(이 값이 없을 때)은 예전처럼 저장된 실행 방식을 쓴다
- 모델: 허브 관리 작업을 만들 때 고른 모델·effort 가 설정 `hubModels` 에 저장되고, 다음에 폼을 허브 관리로 바꾸면(프로젝트를 허브 폴더로 바꾸면) 그 값이 기본으로 채워진다. 실행 중 모델 변경은 없다(일반 작업과 같음)
- 분야: 허브 작업은 `허브` 묶음 분야(`화면`·`서버`·`문서·지도`·`스크립트·설정`·`기타`, id `hub-*`, `server/yulgang.js` 의 `HUB_CATEGORIES`) 안에서만 자동 분류되고, 다른 프로젝트 작업은 허브 분야 밖에서만 고른다 (`categoriesFor`). 허브 담당은 상주 프로필(`docs/residents/hub-*.md`)이 원본이라 설정에서 지우면 사라지고, 허브 작업의 기본값인 `허브 / 기타`(`hub-other`)와 `지난 허브 대화` 만 항상 남는다(2026-11-16, `sanitizeCategories` 의 `allHub: false`. 설정 화면에서 `허브 / 기타` 삭제 버튼은 꺼져 있음). 코드 기본 허브 분야는 프로필이 하나도 없을 때 처음 만드는 데만 쓴다. 새 작업 폼의 팀·담당 선택도 허브 관리면 허브 담당만, 아니면 허브 담당을 뺀 목록이 보이고, 폼의 `+ 담당 추가` 로 만든 담당(빈 상주 프로필)은 허브 관리면 `hub-` id 로 `허브 / 기타` 앞에 들어간다
- 이어서 하기: 작업 화면에 추가 지시를 보내면 같은 대화로 이어진다. 대화가 길어지면(맥락 80k 이상 또는 응답 12회 이상) 머리줄에 노란 `새 대화 권장` 배지와 주의 칸 `대화가 길어졌습니다` 가 뜨고 `이어서 새 작업`(같은 프로젝트·분야·모델로 새 작업 화면을 열고 "이전 작업 … 에 이어서" 첫 줄을 채움)·`복제해 새 작업` 을 누를 수 있다 (`ChatView.jsx` 의 `isLongConversation`, 모든 작업 공통)

### 허브 관리 작업의 실행
- 지시문: 프로젝트 지침 대신 허브 지시문(`hubInstructions`: README 목차 먼저 읽기·`doc-index` 로 장 문서 범위만 읽기·기능을 바꾸면 장 문서 갱신·재시작 안내·토큰 절약·답변 형식 `바꾼 점`·`확인한 내용`·`남은 문제`)에 시스템 지도 첨부가 붙는다. 일반 작업처럼 체크리스트·진행 단계 보고 지시도 붙는다
- 실행 옵션(`hubRunOptions`): 사용자 전역 MCP 를 싣지 않고(`noMcp`) 코드그래프 MCP 와 지도 점검·안내서 색인 명령만 더하며, 등록한 다른 프로젝트 폴더(YulGangS 등)와 첨부 폴더를 `--add-dir` 로 받아 읽고 고칠 수 있다. 권한·셸 사용·위험 명령 확인·재읽기 대체·문법 검사 훅은 일반 작업과 같다(5장, 설정 `승인 없이 모두 사용` 이면 `npm run build` 같은 셸 명령도 직접 실행)
- 검증: 일반 작업과 같은 메인 모델 작업 → 검증 모델 검증(4장, 작업당 최대 3회). 허브 폴더 작업이라 검증 요청에 `안내서·지도 점검` 이 붙고 턴 끝에 문서 갱신 누락을 알린다(4장)
- 동시 실행 한도·같은 폴더 하나씩 규칙에서 빠져 대기 없이 바로, 여러 개를 병렬로 시작한다 (`scheduler.js`). 같은 파일을 동시에 고치지 않게 주의
- 목록: 사이드바 AgentHubPG 탭 안에 제목 앞 진행단계 배지(분석·구현·완료 대기 등, 2026-11-13 `허브` 배지를 대신함, `Sidebar.jsx`)와 함께 보이고, `검토 필요`·`완료 처리`·`과거 기록`·`다음 검토 필요 작업(Alt+U)` 흐름도 일반 작업과 같다

### 빌드 + 서버 재시작 (2026-11-13 옮김)
- 왼쪽 아이콘 줄의 새로고침 모양 단추 `빌드 + 서버 재시작`(기본 `Alt+B`, 팔레트 `빌드 + 서버 재시작`). 흐름은 2장 `화면에서 빌드 후 재시작` 과 같다: 확인 창 → 진행 중인 작업이 있으면 목록 경고 → `npm run build` → 성공하면 재시작, 실패하면 빌드 출력 끝부분을 배너로 (`web/src/ServerRestart.jsx` 의 `useServerRestart`). 빌드·재시작 상태 배너는 가운데 화면 맨 위에 나온다
- **`재시작해야 적용` 배너** (2026-11-12): 서버가 뜬 뒤 수정 시각이 바뀐 서버 코드(`server/`·`shared/` 의 `.js`·`.mjs`, `*.test.js` 제외)가 있으면 모든 화면 맨 위에 노란 배너 `서버 코드 N개가 바뀌었습니다 · 서버를 재시작해야 적용됩니다` 와 파일 이름(5개까지)·`빌드 + 서버 재시작` 버튼이 나오고, 아이콘 줄 재시작 단추에 노란 숫자가 붙는다. 화면을 열 때와 실행 중인 작업이 시작하거나 끝날 때마다 `GET /api/system/stale`(`serverCodeChangedSinceStart`)로 다시 확인한다(`useStaleServerCode`). 닫으면 목록이 바뀔 때까지 숨긴다. 서버 시작 때의 파일 목록과 비교해 지워지거나 옮긴 파일도 `경로 (삭제)` 로 알리며, 재시작하면 기준 시각이 새로 잡혀 사라진다
- 빌드 결과 캐시 (2026-11-14): 서버는 빌드 파일 중 이름에 내용 해시가 붙은 `web/dist/assets/*` 를 1년 캐시(`immutable`)로, `index.html` 은 매번 새로 확인하게 보낸다 (`server/index.js` 의 `express.static`). 빌드하면 파일 이름이 바뀌므로 재시작 뒤 새로고침에 새 화면이 바로 반영된다
- 서버(`server/`)를 고친 작업은 재시작해야 적용된다. 재시작하면 실행 중인 작업(허브 관리 작업 포함)이 중단되니, 허브 지시문이 이를 사용자에게 알리게 한다

### 작업 화면 모양 (대화형, 2026-11-13 모든 작업에 적용)
옛 허브 관리 대화의 `두 AI 합쳐 보기` 모양을 모든 작업 화면(`SessionView`, 클래스 `.session-chat`)에 쓴다. 일반 작업은 원래 Codex 검증 기록이 같은 로그에 있으므로 합쳐 보기와 같은 모양이 된다. 일치한 기록만 거르는 대화 검색 중에는 예전처럼 나열한다.
- **발화의 정렬** (`web/src/ui2-hub.css`): 사용자 지시는 오른쪽 좁은 말풍선, AI 답변과 주고받은 메시지(relay, 검증 주고받기는 숨김)는 왼쪽 본문 폭(읽기 설정 `본문 폭`, 기본 화면 전체), 도구 기록·단계 안내·비용 줄은 한 단계 들여쓴다. 입력창은 둥근 독립 표면(입력 도크)이고 첨부 칩은 입력 위, 📎 첨부·`지금 반영`·`보내기/대기열 추가` 는 아래 줄, 대기 중인 지시는 도크 아래 상태 줄. 작업 화면 본문 열(안내·로그·결과 요약·입력 도크)은 화면 폭 전체에 좌우 24px 여백(`ui2-session.css` `--session-gutter`, 2026-11-13 전까지 880px 가운데 열)
- **턴 카드** (`web/src/HubTurns.jsx` 의 `buildTurns`): 사용자 지시(주고받은 relay 가 아닌 user 기록)마다 그 뒤 기록을 한 카드로 묶는다. 머리(읽는 동안 위에 붙음)에 `#번호 · 시각 · 지시 첫 줄` 만 둔다(2026-11-13 흐름 칩·고친 파일 칩·턴 끝의 진행단계 목록은 없앰. `buildTurns` 는 `steps`·`files`·`stages` 를 계속 계산하고 `files` 는 로그의 파일 경로 링크가 씀). 턴 끝 메타 줄은 비용·맥락 크기만. 최근 3턴과 새 기록이 있는 턴은 펼치고 그 앞은 머리 + `→ 최종 답 첫 줄` 미리보기만. 접고 펼 때는 턴 머리가 화면의 같은 자리에 남도록 스크롤을 보정한다(`useHubTurns`)
- **턴마다 최종 답 강조**: 각 턴의 마지막 작업 AI 답(Codex 검증 답·주고받은 메시지 제외)을 강조 카드로. 첫 줄 결론은 굵은 헤드라인, 답변 형식 항목(`바꾼 점`·`확인한 내용`·`Codex/Claude 검증`·`남은 문제`·`## 변경 사항` 등)은 이름표 + 왼쪽 선으로 구분(`parseAnswer`)
- **검증 주고받기 숨김** (2026-11-14): 작업 AI 의 검토 요청, 검증 AI 의 답·도구 기록(`source` 가 `… 검증`), 작업 AI 에게 돌려준 검토 피드백(`relayKind: 'review'`)은 턴 카드에 보이지 않는다(`HubTurns.jsx` `isReviewItem`, 대화 검색의 `일치만` 나열에서도 숨김. 오류 기록(`kind error`·`isError` 답)은 남기고 검증 AI 의 도구 실패는 검토 과정이라 숨김. 서버 기록·results 보고서는 그대로). 대신 그 턴 최종 답 머리와 결과 요약 머리에 작은 표시 `✓ Codex 검토 통과` / `✓ Codex 검토 지적 n회 반영` / `… 지적 남음`(주황)을 붙이고, 올려 두면 마지막 검토 답 앞부분이 보인다(`reviewNoteOf`, 마지막 사용자 지시 뒤 기록 기준)
- **턴 끝 한 줄**: 단계 안내(stage)와 비용 줄을 본문에서 빼 턴 끝에 `단계… · 비용 $x · 맥락 nk` 한 줄로 모은다
- **구분선**: 앞 턴과 30분 이상 떨어지거나 날짜가 바뀌면 `n시간 뒤 · 날짜 시각`, 다시 열면 지난번 맨 아래까지 읽은 위치 뒤에 `여기부터 새로움`(브라우저 `hub:read:<작업 id>`)
- **마지막 턴 도우미**(실행 중이 아닐 때): 최종 답이 물음표로 끝나면 카드 테두리 강조와 `네, 진행`·`아니요`(입력창에 채움)·`직접 답하기`. (카드 아래 `남은 문제` 목록은 답과 겹쳐 2026-11-14 없앰)
- **답변 속 경로**: 인라인 코드가 경로처럼 보이면 칩으로, 누르면 이 작업에서 고친 파일이면 변경 보기, 아니면 작업 폴더 기준 절대 경로(줄 번호 제외, Windows 는 역슬래시)를 복사해 탐색기 주소창에 바로 붙여넣을 수 있음(2026-11-17, `markdown.jsx` `absolutePath`). 24줄 넘는 코드 블록은 10줄만 보이고 `펼치기`
- **로그 툴바·키**: `지시 목차 (n)`, `최종 답으로`, `모두 펼치기/지난 턴 접기`. 입력 중이 아닐 때 `[` `]` 로 턴 사이 이동(Alt+[ ] 는 메시지 이동)
- **머리줄 읽기 설정** (`ChatView.jsx` 의 `useChatView`): `결과만 보기`(지시·최종 답·주고받은 메시지·오류만, 실패한 도구가 든 작업 과정 묶음은 남김, 검색 중에는 전체)와 `보기` 메뉴(글자 크기·줄간격·본문 폭 64/78/100자/화면 전체, 기본 화면 전체 — 2026-11-13 전까지 기본 78자, 예전 저장값 `full` 은 기본으로 읽음). 브라우저 `hub:view` 에 저장되고 CSS 변수(`--hub-fs`·`--hub-lh`·`--hub-measure`)로 적용
- **끝난 작업**: 대화(턴 카드)를 펼쳐 보인다. 결과 요약 카드와 마지막 턴의 `남은 문제` 목록·`새 작업으로` 단추는 답과 겹쳐 2026-11-14 작업 화면에서 뺐다(카드는 홈 검토 데스크에만, 6장)

### 지난 허브 관리 대화 (기록 보기만)
- 옛 허브 관리 대화(kind `hub`, Claude·Codex 짝)는 사이드바 AgentHubPG 탭의 `허브 / 지난 허브 대화` 분류에 대화 묶음마다 한 항목(Claude 쪽, 없으면 Codex 쪽)으로 들어간다. 과거 기록으로 보이게 화면에서만 완료 처리 상태로 표시한다 (`App.jsx` 의 `legacyHub`, 묶음은 `shared/hub-conversations.js` 의 `groupHubConversations(…, { includeCurrent: true })` — 지난 대화가 아니던 마지막 대화도 포함)
- 열면 가운데 화면에 같은 묶음의 상대 AI 기록을 시간순으로 합쳐 보여 주고(서버가 남긴 relay 사본은 숨김), 위에 `지난 허브 관리 대화 기록입니다` 배너가 뜬다. 입력창이 없고 서버도 메시지를 거절한다(`POST /api/sessions/:id/messages` 409). 이어서 할 일은 AgentHubPG 프로젝트의 새 작업으로
- 파일 blame(6장)에서 지난 허브 대화가 고친 줄을 누르면 그 대화가 열린다

### 코드그래프와 시스템 지도 (2026-10-22 추가)

AI 가 코드를 찾느라 Grep·Read 를 반복하지 않도록 두 가지를 둔다. 사용 규칙은 루트 `CLAUDE.md` 에 있고, 이 폴더에서 실행되는 Claude(허브 관리 작업·터미널)가 자동으로 읽는다.

- 코드그래프: npm 전역 `@colbymchenry/codegraph` 의 심볼 색인. 루트에서 `codegraph init` 으로 만든 `.codegraph/` 는 PC 마다 따로 만드는 데이터라 `.gitignore`·`.ignore` 에서 뺐다. 상태 확인 `codegraph status`
  - 터미널 Claude Code 용: local 범위 MCP 로 등록 (`claude mcp add codegraph -s local -e CODEGRAPH_MCP_TOOLS=explore,node,search,callers,callees,impact -- cmd /c codegraph serve --mcp`, 확인 `claude mcp list`)
  - 허브 관리 작업용: `--strict-mcp-config` 라 위 등록이 안 쓰이므로, `server/codegraph.js` 의 `hubCodeToolOptions` 가 같은 설정을 `--mcp-config` 로 붙이고 `mcp__codegraph` 를 사전 허용한다 (`hubRunOptions`). `.codegraph/` 가 없으면 붙이지 않는다
  - 다른 프로젝트 작업용(2026-10-22 추가): 작업 폴더(예: `C:\Users\Admin\Documents\YulGangS`, 거기서 `codegraph init`)에 `.codegraph/` 가 있으면 새 Claude 작업에 같은 MCP 를 붙인다 (`index.js` 의 `codegraphDirOf`·`taskRunOptions` → `codegraph.js` 의 `taskCodegraphOptions`). `--mcp-config` 로 넘기고, 프로젝트의 `MCP 서버를 불러오지 않음` 과 무관하게 붙는다. 지시문에 `## 코드그래프` 사용 안내가 붙고, 목적별 서브에이전트의 tools 에도 codegraph 도구 6개가 더해진다 (`yulgang.js` 의 `purposeAgents` `codegraph` 옵션). Codex(검증)에는 붙이지 않는다
  - 색인은 폴더별로 따로 만든다 (AgentHubPG·YulGangS 각각 `codegraph init`)
- 시스템 지도: `docs/maps/<시스템>.md` (영어). 머리말 `description`·`verified`(확인 날짜)·`paths`, 본문 `Entry points`·`Files`·`Flow`·`Pitfalls`. 지도 목록은 `CLAUDE.md`. 현재 server-core·session-runner·hub-chat·review-changes·checklist-workflow·yulgang-unity·usage-cost·web-shell
  - `.claude/maps/` 가 아니라 `docs/maps/` 인 이유: `.claude/` 는 Claude 비대화 실행에서 쓰기가 막혀 지도를 고칠 수 없다
  - git 저장소가 아니라 `git diff --stat <commit>` 대신 `node scripts/map-check.js [지도...]` 가 `paths` 파일의 해시를 `docs/maps/.state.json` 기록과 비교해 바뀐(M)·추가(A)·삭제(D) 파일을 보여준다 (줄바꿈 차이 무시, 변경 있으면 종료 코드 1). 지도를 고친 뒤 `--stamp [지도...]` 로 해시와 `verified` 를 갱신
  - 지도 점검(`Bash(node scripts/map-check.js:*)`)·안내서 색인(`Bash(node scripts/doc-index.js:*)`)·문법 검사·모듈 테스트 명령은 허브 관리 작업에 사전 허용된다 (`server/codegraph.js`)
  - 안내서 소제목 줄 범위 색인 (2026-11-12): `node scripts/doc-index.js [검색어...]` 가 docs/guide 의 제목(`#`~`####`)과 굵은 항목(`- **이름**`)을 `docs/guide/파일:시작-끝 (N줄) 제목 [상위 제목]` 으로 보여준다. 검색어를 주면 제목이나 그 범위 내용에 검색어가 모두 들어 있는 항목만, 안의 굵은 항목이 걸린 제목은 빼고 가장 좁은 범위만. 허브 지시문이 장 문서를 Grep 대신 이 명령으로 찾아 그 범위만 Read 하게 한다(색인에 없으면 Grep). 파일을 만들지 않아 낡지 않는다
- 루트의 `.ignore` 가 `node_modules/`·`data/`·`web/dist/`·`workspaces/`·`.codegraph/` 를 ripgrep 검색(Claude 의 Grep·Glob, Codex 의 rg)에서 뺀다. 이 폴더는 git 저장소가 아니라 `.gitignore` 가 검색에 적용되지 않기 때문

### 이력: 옛 허브 관리 대화 (2026-10-20 ~ 2026-11-13)
- 아이콘 레일의 `허브 관리 대화` 화면(`HubPanes.jsx`)에서 Claude·Codex 대화를 좌우 구역에 나란히 두고, AI 마다 현재 대화를 하나씩 이어 갔다(`+ 새 대화` 로 두 대화를 함께 보관, `대화 선택` 으로 지난 묶음 열기, 구역별 모델 선택, `두 AI 합쳐 보기`·구역 너비 조절·주고받기 흐름선)
- 한 AI 가 답 끝에 ` ```peer ` 블록을 쓰면 서버가 상대 AI 에게 전달하고 답을 돌려줬다(사용자 메시지 1번당 최대 5회, 6000자 넘으면 가운데 생략). Claude 가 파일을 고치면 Codex 가 맥락 없는 일회성 대화로 자동 감사·반영 확인(최대 2회, `.md` 만·작은 변경은 생략, 설정 `hubAutoReview`·`hubReviewModels`·`hubReviewMinChars`)했다. 허브 Claude 는 셸을 못 써 빌드는 Codex 에게 맡겼다
- 2026-11-13 사용자 요청으로 화면·`/api/hub*` API·주고받기 서버 코드(`runHubTurn`·`afterHubTurn`·`relayBySessionId` 등)·위 설정·단축키(`Alt+H`·`Alt+Shift+U`·`Alt+C`·`Alt+Shift+R`)를 지우고, 허브 일은 AgentHubPG 프로젝트 작업으로, 화면 모양은 모든 작업 화면으로, 빌드·재시작은 아이콘 줄(`Alt+B`)로 옮겼다. 기록은 위 `지난 허브 관리 대화` 로 본다
