# 10. 폴더 구조

> AgentHubPG 안내서의 10장. 목차는 루트 README.md

2026-10-20 후속 UI 개선: 홈 검토 총수·부분 집계와 전체 프로젝트 범위를 명시하고 카드별 현재 단계·인라인 진행도, 상태·시각 13px, 1000px 이하 작업 패널 기본 접기·겹쳐 열기를 적용했다. 프로덕션 빌드는 위 preserve-symlinks 대체 명령으로 성공했다. 추가 서버 렌더 검증은 esbuild의 상위 디렉터리 접근 제한으로 실행하지 못했으며 실제 브라우저 검증도 미실시다. 서버 소스는 수정하지 않았다. 빌드된 화면은 새로고침으로 적용하며, 서버 재시작은 현재 관리 대화를 중단한다.

```
server/
  index.js            HTTP·WebSocket 서버, API
  sessions.js         세션 저장·실행·중단
  usage.js            사용량 조회
  title.js            작업 제목 자동 요약 (haiku)
  changes.js          결과 검토용 변경 파일 (작업 기록의 파일 수정 도구 기록에서 추출, git 안 씀), 검토 포인트
  commit.js           변경 파일 중 고른 것만 git 커밋 (파일별 git 상태, Unity .meta 동반, commit.test.js)
  yulgang.js          작업 분야·목적별 서브에이전트·진행 순서 지시문·같은 분야 참고 작업 (yulgang.test.js)
  health.js           준비 상태 점검 (CLI 설치 여부)
  updates.js          CLI 새 버전 확인 (서버 시작 때 하루 한 번까지, data/update-check.json)
  office-extract.js   첨부한 xlsx·xlsm·docx·pptx 를 업로드 때 텍스트·그림으로 풀어 둠 (zip 직접 해석, 라이브러리 없음)
  codegraph.js        허브 Claude 에 코드그래프 MCP·지도 점검 명령 허용 붙이기 (7장 `코드그래프와 시스템 지도`)
  scheduler.js        대기열·동시 실행 한도·선행 작업·부모/하위 작업 같은 작업 공간 잠금
  subtasks.js         하위 작업: 부모 검증·상속 허용 목록·자식 역산·작업 공간 잠금 키
  worktree.js         git 실행 도우미 (선택 커밋·셸 변경 감지가 씀. 독립 작업 공간은 2026-11-14 삭제)
  subagent-models.js  탐색 서브에이전트 가벼운 모델 고정: .claude/agents 의 읽기 전용 정의를 haiku 로 덮어씀
  usage-guard.js      사용량 한도 보류 판단·한도 실패 판별과 재시도 시각 (4장 `대기열과 동시 실행`)
  auto-checks.js      허브 자동 확인: 테스트 명령 실행 (4장 `작업 자동화`)
  permissions.js      작업 Claude 의 도구 사용 승인 요청 상태 (메모리)
  permission-mcp.js   승인용 stdio MCP 서버 (--permission-prompt-tool 이 부름)
  snapshots.js        턴 단위 저장점·작업 전으로 되돌리기: 턴·되돌림 구간별 보관 목록·복원 (data/snapshots)
  split-preview.js    실행 전 요청 쪼개기 미리보기: haiku 로 요청을 작업 후보로 나눔
  notify.js           휴대폰 알림 웹훅 (ntfy·Discord)
  adapters/claude.js  claude -p 실행, 권한 매핑, 승인 MCP·스냅샷 훅 붙이기
  adapters/codex.js   codex exec 실행, 샌드박스 매핑
web/src/
  main.jsx            진입점: CSS 순서(astryx-setup → Astryx reset·astryx·테마 → legacy) + Astryx <Theme mode="dark"> 로 App 감싸기
  astryx-setup.css    CSS 층 순서 선언(reset, legacy, astryx-base, astryx-theme)·Astryx 부품 한글 글꼴 (가장 먼저 읽힘)
  legacy.css          기존 styles.css·ui2-*.css 를 legacy 층으로 묶음 (Astryx 로 옮긴 화면의 규칙은 지워 감)
  TaskWorkflow.jsx    진행단계·체크리스트 점선 표시(자동, 편집 불가)
  App.jsx             레이아웃, 실시간 수신, 알림, 대기열
  HomePage.jsx        홈: 요청 입력·표준 실행, 진행 중 장부, 검토 데스크 (5초 보조 갱신)
  Sidebar.jsx         작업 목록·검색·필터·현재 작업/최근 작업/분야 탐색 전환
  icons.jsx           선형 SVG 아이콘 (아이콘 레일)
  AlertTray.jsx       작업 화면 주의 칸 (권한 요청·실패·비용 상한 등 안내를 입력창 위 한 줄로)
  CommandPalette.jsx  Alt+P 명령 팔레트 (동작 검색)
  customShortcuts.js  기본 단축키(DEFAULT_SHORTCUTS)와 팔레트에서 바꾼 값 합치기·충돌 검사 (서버 settings.shortcuts 에 저장)
  sessionActions.js   현재 화면이 올린 동작 목록 저장소 (팔레트·단축키 공용)
  ShortcutHelp.jsx    ? 단축키 도움말 창
  UpdateNotice.jsx    CLI 새 버전 안내 팝업
  shortcutUsage.js    단축키·팔레트 사용 횟수 기록 (통계 화면 표의 원본)
  NewSessionForm.jsx  새 작업·준비 상태 (허브 관리 작업 = AgentHubPG 프로젝트)
  SessionView.jsx     세션 화면, 결과 요약, 대기 안내, 로그 (대화형 턴 카드, 지난 허브 대화 보기)
  HubTurns.jsx        작업 로그 턴 카드·답변 항목·Codex 검증 메시지 표시
  ChatView.jsx        작업 화면 읽기 설정(결과만 보기·보기 메뉴)·새 대화 권장 기준
  ServerRestart.jsx   빌드 + 서버 재시작 흐름·`재시작해야 적용` 배너
  ModelSelect.jsx     공용 모델·버전 선택 + 별도 effort 선택창 (허브·새 작업 공통)
  DiffViewer.jsx      전체 화면 변경 파일 검토, 수정 기록 표시(EditList)
  WorkPanel.jsx       오른쪽 작업 패널(탭: 변경 파일·기억 요청, 2026-11-13 다른 탭 제거), 가운데 파일 변경 보기(변경 의도·코드)
  StatsPage.jsx       통계(StatsPage, Codex 검증 효과 표 포함), 설정·화면 크기·내 프롬프트 관리(SettingsPage)
  AutomationSettings.jsx 설정의 실행 자동화·휴대폰 알림
  TaskAutomationCards.jsx 작업 화면의 도구 승인 요청·계획 승인·한도 재시도 안내 카드
  ProjectSettings.jsx 프로젝트별 설정 창
  attachments.jsx     첨부파일 업로드
  Usage.jsx           제목 줄과 사용량 표시
  markdown.jsx        답변 Markdown 렌더러
  reportParts.js      결과 보고 글을 보고 구역(결론·변경·검증·남은 문제)으로 나눔 (결과 요약 카드)
  util.js             공용 상수·포맷·훅
  api.js              서버 API, 공유 WebSocket
data/                 세션 기록·설정·사용량 캐시·첨부파일 (실행 시 생성)
tools/registry.json   허브 툴 등록부 (server/tools-registry.js, 형식은 tools/README.md). tools/<이름>/ 에 툴 실행 파일·테스트·tool.json
server/tools-registry.js 툴 등록부 읽기·쓰기·지시문·실패 집계·후보·등록 (tools-registry.test.js)
shared/hub-conversations.js 허브 지난 대화 묶음 구성 (hub-conversations.test.js)
shared/workflow.js    서버·화면 공통 진행단계·분류 트리·확인할 일·결과 섹션 규칙 (workflow.test.js)
shared/latest-models.js 저장된 구버전 선택을 계열별 최신 모델로 변환
shared/claude-models.js Claude 최신 별칭·effort 조합과 CLI 인자 변환 (claude-models.test.js)
shared/codex-models.js  Codex 기본 모델·추론 강도·선택지·저장값 변환 (codex-models.test.js)
shared/scope-paths.js   하위 작업 수정 범위 정규화·겹침 판정 (scope-paths.test.js)
docs/backup-restore.md  (원본 허브 전용, 배포본 제외) PC 포맷 백업·복원 안내 (backup-hub.bat 이 백업 폴더에 README.md 로 복사)
docs/YulGangS-guide.md  (원본 허브 전용, 배포본 제외) 처음 프로젝트 작업용 따라하기 (분야 코드 출발점·참고 작업·적용)
docs/YulGangProjectHub-발표.md  (원본 허브 전용, 배포본 제외) 발표용 기능 소개 (슬라이드 12장, `---` 로 구분. 기능이 크게 바뀌면 함께 갱신)
docs/design/ui-mockups.html  UI 디자인 시안 1차 17개 정적 모형 (외부 파일 없이 브라우저로 열기, docs/ideas.md `UI 디자인 시안`)
docs/design/ui-mockups-2.html  UI 디자인 시안 2차 50개 정적 모형 (화면 일부 단위, docs/ideas.md `UI 디자인 시안 2차`)
docs/maps/            AI 작업용 시스템 지도 (영어, 목록·규칙은 CLAUDE.md), .state.json 은 map-check 해시 기록
docs/project/         아직 구현하지 않은 기능 설계안 (2026-11-18~, 예: followup_clarify_design.md 추가 지시 되묻기). base-features.md 는 GeonAgentHubBase 에 남길 기능 결정표 (2026-12-07)
tasks/pending/        설계안을 구현할 작업 지시서 (허브 관리 작업에 요청으로 넘김, 끝나면 지우거나 옮김)
docs/reference/astryx/  Astryx 디자인 시스템 보존본 (2026-11-11, 원본 astryx-main 에서 문서·디자인 명세·토큰·템플릿·AI 스킬만 원래 상대 경로로 복사, 약 2,700파일·10MB, MIT LICENSE 포함). 입구는 HUB-GUIDE.md (UI 작업 대상별 적용법·원칙·점검표·질문별 파일 지도). 안의 CLAUDE.md 는 원본 기여 규칙(AGENTS.md)을 따르지 않도록 안내문으로 바꿈. 코드그래프·기본 검색 제외
CLAUDE.md             이 폴더에서 실행되는 Claude 의 작업 규칙 (시스템 지도·코드그래프 사용·UI 작업 참고·코딩 원칙)
codegraph.json        코드그래프 색인 설정 (exclude: docs/reference/ — 보존본 .mjs·.ts 가 심볼 검색을 어지럽히지 않게)
.codegraph/           코드그래프 색인 (codegraph init 으로 PC 마다 생성, 검색·git 제외)
.ignore               ripgrep 검색 제외 목록 (git 저장소가 아니라 .gitignore 가 검색에 안 쓰임, docs/reference/ 포함)
scripts/
  open-browser.ps1    start.bat 용: 열린 탭이 없을 때만 브라우저 열기
  reveal-file.ps1     /api/reveal 용: 탐색기에서 파일 선택 + 그 창을 맨 앞으로(포커스)
  restart-server.js   빌드 후 재시작 도우미: 이전 서버 종료를 기다렸다 새 서버 실행
  git-rebase.js       내 커밋을 최신 원격 위로 리베이스하는 CLI 도구 (아래 `Git 리베이스 도구`)
  map-check.js        시스템 지도 paths 의 변경 파일 점검·확인 기록(--stamp) (7장 `코드그래프와 시스템 지도`)
  doc-index.js        안내서 소제목 줄 범위 색인: docs/guide 의 제목·굵은 항목을 파일:시작-끝 으로, 검색어를 주면 들어 있는 가장 좁은 항목만 (7장 `코드그래프와 시스템 지도`)
  output-trim-hook.js Claude PreToolUse 훅: 빌드·테스트 명령의 긴 출력을 앞·오류·끝 줄만 남김 (5장 `긴 명령 출력 줄이기`)
  snapshot-hook.js    Claude PreToolUse 훅: 파일을 처음 고치기 직전 원본 보관 (작업 전으로 되돌리기)
  backup-yulgang.bat  (원본 허브 전용, 배포본 제외) PC 포맷 대비: 처음 프로젝트(YulGangS)의 git 밖 파일(.claude·docs·results·tasks·FieldLogcatViewer·CLAUDE/AGENTS/GEMINI.md·보조 스크립트)을 바탕화면 YulGangFiles 로 복사 (더블클릭)
  backup-hub.bat      (원본 허브 전용, 배포본 제외) PC 포맷 대비: 허브 git 밖 파일을 바탕화면 YulGangFiles 로 복사 (더블클릭). YGSAgentHubPG\ 아래 data(첨부 data/uploads 약 2.9GB 는 제외)·workspaces → 허브 폴더로, UserHome\ 아래 .claude(projects·hooks·settings.json·history.jsonl)·.claude.json·.codex(config.toml·skills·sessions·기록 색인) → %USERPROFILE% 로 되돌림. node_modules·web/dist·.codegraph·로그인 파일·플러그인은 제외(재설치·재생성)
  export-base.js      허브의 공용 부분을 배포용 GeonAgentHubBase(GitHub 저장소, 기본 바탕화면)로 미러 복사 (루트 export-base.bat 이 부름). 빼는 것: data·node_modules·web/dist·.codegraph·.env*·*.local.*·키 파일, 개인·설계 문서·일회성 스크립트(PRIVATE), 허브 담당(hub- id·팀 허브) 밖 상주 프로필, 범용 툴(GENERIC_TOOLS 7개) 밖 툴. 허브 담당 기억은 원본 프로젝트 관련 줄을 거르고(cleanResident), 등록부는 범용 툴만(cleanRegistry). 대상의 README.md·.gitignore 보존, 대상이 git 저장소 + 표시 파일 .agenthub-export 또는 막 clone 한 상태여야 진행. data/settings.json → 허브 폴더만 등록·분야·appTitle·내 프롬프트·시크릿을 뺀 settings.example.json. 자신은 내보내지 않음
  setup.js            clone 직후 첫 설정 (루트 setup.bat 이 npm install 뒤 부름): settings.example.json → data/settings.json ({{HUB_DIR}} 치환, 이 PC 에 없는 프로젝트 경로 제외, 이미 있으면 건너뜀)
  move-hub.js         (원본 허브 전용, 배포본 제외) 허브 폴더를 Documents\AgentHubPG → Documents\YGSAgentHubPG 로 옮긴 일회성 스크립트 (서버 중지·복사·data 경로 치환·Claude/Codex 설정·바탕화면 바로가기·색인 갱신, 원본은 남김)
docs/guide/           안내서 3~11장 (README 는 개요·1·2장·목차)
```

### Git 리베이스 도구 (`scripts/git-rebase.js`, 2026-10-21 추가)

현재 브랜치에 커밋된 내용을 `git fetch` 로 받은 최신 원격 위로 올리는 전용 CLI. 스크립트 자체는 독립 실행이다(서버 재시작 불필요. 변경 파일 탭의 `리베이스` 상자는 2026-11-02 제거, 화면·API 에서는 쓰지 않음). 푸시는 하지 않는다. 충돌은 자동 해결하지 않고 멈춘다. 의존 패키지 없이 `git` 만 쓴다.

- 실행: 저장소 폴더에서 `node scripts/git-rebase.js` (또는 `npm run rebase --`), 다른 폴더면 `--repo <경로>` (저장소가 안쪽 폴더에 있으면 그 폴더). 인자는 `--help` 참고
- 흐름: 저장소·진행 중 리베이스·미병합 파일 점검 → `git fetch <remote> --prune` → 기준 브랜치 결정(`--onto` > 추적 브랜치 > `원격/현재 브랜치` > 원격 기본 브랜치) → 내 커밋·가져올 커밋 목록과 앞섬/뒤처짐 표시 → `git merge-tree` 로 충돌 파일 예상(병합 기준 추정, git 2.38 미만이면 생략) → 백업 브랜치 `rebase-backup/<브랜치>-<yyyymmdd-HHMMSS>` 생성 → `git rebase`
- 커밋 안 한 변경(추적 파일)이 있으면 중단한다. `--autostash` 를 주면 자동 보관 후 진행. 뒤처짐이 0이면 "이미 최신" 으로 끝낸다
- `--dry-run`: fetch 와 충돌 예상까지만 하고 저장소는 바꾸지 않는다. `--rebase-merges`: 병합 커밋 유지(기본은 선형화)
- 충돌 시 충돌 파일과 해결 순서(수정 → `git add` → `--continue`)를 출력하고 종료 코드 1. `--continue`(편집기 없이 이어감)·`--abort`(시작 전으로)·`--status`(상태·백업 목록)
- `--restore --yes`: 현재 브랜치를 가장 최근 백업 브랜치로 `reset --hard` (`--yes` 없으면 안내만, 커밋 안 한 변경이 있으면 거부). 백업 브랜치는 자동으로 지우지 않는다
- 종료 코드 0 성공·할 일 없음, 1 실패·충돌, 2 잘못된 인자. 검증(2026-10-21, Codex): 임시 bare 원격+클론으로 최신·dry-run·실제 리베이스·충돌→`--continue`·`--abort`·`--autostash`·`--restore`·`--onto main` 시나리오가 모두 기대대로 동작했다. 이 PC 샌드박스에서는 `node` 가 상위 경로 접근(EPERM)으로 실패할 수 있어 스크립트 파일 직접 실행은 확인하지 못했고(메모리 실행·모듈 구문 검사로 대체), 실제 프로젝트 저장소에서는 아직 안 돌려봤다

새 AI 를 붙이려면 `server/adapters/` 에 `id`, `label`, `run()` 을 내보내는 파일을 만들고
`server/index.js` 의 `adaptersById` 에 등록한다. `run()` 은 `access` 값
(`read-only` / `edit` / `edit-and-run`)을 해당 AI 의 권한 방식으로 바꿔야 한다.
