# YulGangProjectHub (AgentHubPG)

Claude Code·Codex CLI 를 로컬 웹 화면에서 실행·관리하는 개인 작업 대시보드. 화면 이름은 **YulGangProjectHub** 이고, Unity 게임 프로젝트 **YulGangS**(`C:\Users\Admin\Documents\YulGangS`, Unity 저장소는 안쪽 `YulGangS\YulGangS`) 작업에 맞춰 쓴다 (허브 폴더는 `C:\Users\Admin\Documents\AgentHubPG` 에서 `C:\Users\Admin\Documents\YGSAgentHubPG` 로 옮기는 중이다. `scripts/move-hub.js` 로 복사하며, 원본은 새 폴더 동작을 확인한 뒤 사용자가 지운다. 패키지·문서 속 프로젝트 이름은 AgentHubPG 그대로).
새 작업은 **메인 모델의 AI 가 작업하고 검증 모델의 AI 가 검증**한다 — 메인·검증 모델을 각각 Claude·Codex 모델 중에서 고른다 (4장 `메인 모델 작업 → 검증 모델 검증`). 작업 분야·목적별 서브에이전트·같은 분야 참고는 4장 `작업 분류` 참고 (코드는 프로젝트 공용이고, YulGangS 용 분야·기억은 담당 상주 프로필 `docs/residents` 에 있음. 화면 이름 YulGangProjectHub 는 `data/settings.json` 의 `appTitle`).
허브 자체를 고치는 일은 2026-11-13 부터 **AgentHubPG 프로젝트의 작업**(허브 관리 작업)으로 한다. 옛 `허브 관리 대화` 화면은 없어졌고 그 기록은 사이드바 AgentHubPG 탭의 `지난 허브 대화` 에서 보기만 된다 (7장).

## 안내서 목차

1·2장은 이 파일 아래에, 3장부터는 `docs/guide/` 의 장별 문서에 있다. 장 번호로 서로 가리킨다 (예: "4장 `대기열과 동시 실행`" → `docs/guide/04-new-task.md` 의 그 소제목). 기능·화면·동작을 바꾸면 해당 장 문서를 같은 작업 안에서 갱신한다.

세부 기능은 소제목 단위로 `node scripts/doc-index.js <검색어>` 로 찾는다 (장 문서는 크니 나온 줄 범위만 읽는다).

- [3. 화면 구성](docs/guide/03-screens.md) — 디자인 시스템·화면 배치·통계·결과 탭
- [4. 새 작업 실행](docs/guide/04-new-task.md) — 메인 모델 작업 → 검증 모델 검증, 작업 분류, 체크리스트, 대기열, 작업 자동화, 하위 작업
- [5. 실행 권한](docs/guide/05-permissions.md) — 승인 없이 모두 사용, 위험 명령 차단·감사, 재읽기 대체·출력 줄이기·수정 직후 문법 검사 훅
- [6. 세션 관리](docs/guide/06-sessions.md) — 상단 버튼, 로그와 결과 검토
- [7. 허브 관리 작업](docs/guide/07-hub-chat.md) — AgentHubPG 프로젝트 작업, 빌드 + 서버 재시작, 대화형 작업 화면(턴 카드), 지난 허브 대화, 코드그래프와 시스템 지도
- [8. 사용량 표시](docs/guide/08-usage.md) · [9. 비용 표시](docs/guide/09-cost.md) · [10. 폴더 구조](docs/guide/10-folders.md) · [11. 문제 해결](docs/guide/11-troubleshooting.md)
- [PC 포맷 백업·복원](docs/backup-restore.md) — git 밖 파일 백업(`scripts/backup-*.bat`)과 복원 순서
- [UI 작업 참고: Astryx 보존본](docs/reference/astryx/HUB-GUIDE.md) — 허브 화면 Astryx 이식 규칙·진행 상황(7장). 코드그래프·검색 제외
- [아이디어 백로그](docs/ideas.md) — 허브 기능 아이디어 전체(구현됨·미구현)와 분야별 순위. 새 아이디어는 겹치지 않게, 구현하면 `구현됨` 으로
- [방식 전환 아이디어](docs/personal/agent-hub-ideas.md) — 에이전트 중심·픽셀 관제실·게임 화면 벽·감시자·편집기/PR 이식 등 큰 방향 전환 후보와 우선순위 (2026-11-16)
- [토큰 최적화 방안](docs/ideas-token.md)·[작업 정확도 향상 방안](docs/ideas-accuracy.md) — 미구현 아이디어만 주제별로, `1. 아이디어`·`2. 추천·탈락` (두 문서 공용 고정 ID A·B·C, 다음은 D). 구현하면 목록에서 지우고 해당 장 문서에 설명

## 1. 준비물

| 항목 | 용도 | 확인 명령 |
|---|---|---|
| Node.js 20 이상 | 서버·화면 빌드 | `node -v` |
| Claude Code CLI (로그인 상태) | Claude 실행 | `claude --version` |
| Codex CLI (ChatGPT 계정 로그인) | Codex 실행·사용량 | `codex --version` |

Codex 는 API 키 로그인이면 5시간/7일 한도 정보가 기록되지 않는다.

## 2. 설치와 실행

```
npm install
npm start
```

`npm start` 는 화면을 빌드한 뒤 서버를 띄운다. 브라우저에서 http://127.0.0.1:4317 접속.

Windows 에서는 `start.bat` 을 실행하면 서버를 띄우고 브라우저를 연다 (`scripts/open-browser.ps1`).

- 이미 AgentHubPG 탭이 열려 있으면 새 탭을 열지 않는다. 열린 탭은 서버 재시작 후 자동 재연결되므로, 서버가 뜬 뒤 4초 동안 연결된 탭 수(`/api/clients`)를 확인해 0일 때만 연다
- 서버가 이미 실행 중이면 서버를 다시 띄우지 않고, 열린 탭이 없을 때만 브라우저를 연 뒤 창을 닫는다
- 한계: 브라우저가 백그라운드 탭의 타이머를 늦추면(Chrome 은 5분 넘게 숨겨진 탭을 최대 1분 간격으로 제한) 재연결이 늦어 새 탭이 하나 더 열릴 수 있다

### 배포본 GeonAgentHubBase 로 내보내기 (2026-12-07)

`export-base.bat` 을 더블클릭하면 이 허브의 공용 부분을 `바탕화면\GeonAgentHubBase`(GitHub 저장소 GeonAgentHubBase 의 clone)로 미러 복사한다 (`scripts/export-base.js`, 대상 폴더는 인자로 바꿀 수 있음). 배포본은 "새 프로젝트를 처음 시작하는 허브" 라서 YulGangS 작업으로 쌓인 것은 빼고 내보낸다: 개인·설계 문서(`docs/personal`·`project`·`design`·`ideas*`·`YulGangS-guide`·`backup-restore`·`tasks`·`results`)·일회성 스크립트(`move-hub`·`migrate-hub-categories`·`backup-*.bat`)·허브 담당(`hub-` id·팀 `허브`)이 아닌 상주 프로필·범용 툴 7개 밖의 툴. 허브 담당 기억은 YulGangS·Unity·빠지는 툴 관련 줄을 걸러 내보내고, 툴 등록부는 범용 툴만 남긴다. `data/`·`node_modules/`·`web/dist/`·`workspaces/`·`.codegraph/`·로컬 설정·시크릿 파일(`.env*`·`*.local.*`·키 파일)도 빼고(대상이 git 저장소이고 표시 파일 `.agenthub-export` 가 있거나 막 clone 한 상태일 때만 진행, 내용이 바뀐 파일만 씀), 대상의 `README.md`(배포본 사용법)·`.gitignore` 는 보존한다. `data/settings.json` 은 등록 프로젝트를 허브 폴더(`{{HUB_DIR}}`)만 남기고 분야·화면 이름(`appTitle`)·내 프롬프트·웹훅 등 시크릿을 뺀 `settings.example.json` 으로 내보낸다. 올리기(commit·push)는 대상 폴더에서 직접 한다. clone 한 PC 는 `setup.bat`(npm install + `scripts/setup.js` 로 설정 파일 생성) → `start.bat`. 공용 코드에는 YulGangS 전용 문구를 두지 않는다(프로젝트 정보는 상주 프로필·툴·설정에 둠, 2026-12-11).

### 콘솔 창 없이 실행 (VBS)

`start-hidden.vbs` 를 더블클릭하면 `start.bat hidden` 을 창 없이 실행한다 (빌드 → 서버 → 브라우저 열기, 동작은 `start.bat` 과 같음). 서버 로그는 `data/server.log` 에 쌓인다. 끄려면 `stop-hidden.vbs` (포트 4317 을 쓰는 프로세스 종료). 숨겨 실행한 서버는 `AGENTHUB_HIDDEN=1` 환경변수를 갖고, `빌드 + 서버 재시작` 도 새 콘솔 창 대신 이 방식(창 없이, 같은 로그 파일)으로 다시 띄운다 (`scripts/restart-server.js`). 서버를 띄우기 직전(`start.bat hidden`·재시작 도우미)에 `scripts/rotate-log.js` 가 로그를 회전한다: 마지막 기록 날짜가 오늘이 아니거나 5MB 를 넘으면 `data/logs/server-<그 날짜>[-n].log` 로 옮기고, 보관본은 14일이 지나거나 합계 100MB 를 넘으면 오래된 것부터 지운다. 실행 중인 서버가 파일을 열어 두고 있어 도중에는 회전하지 않으므로, 오래 켜 둔 서버의 로그는 다음 시작 때 나뉜다. 자기 진단은 지금 로그(`data/server.log`)만 읽는다.

### 화면에서 빌드 후 재시작

왼쪽 아이콘 줄의 `빌드 + 서버 재시작` 단추·`Alt+B` (`web/src/ServerRestart.jsx` 의 `useServerRestart`, `server/index.js` 의 `/api/system/restart`, `scripts/restart-server.js`). 상태와 `재시작해야 적용` 배너는 가운데 화면 맨 위 (7장).

- 확인 창 → 진행 중인 작업(실행 중인 세션)이 있으면 목록을 보여주는 두 번째 경고 창이 뜨고, `중단하고 재시작` 을 고르면 진행한다
- 서버를 띄운 채 `npm run build` 를 먼저 실행한다. 그동안 대기 작업은 새로 시작하지 않는다. 빌드가 실패하면 재시작하지 않고 빌드 출력 끝부분을 화면에 보여준다
- 빌드가 성공하면 진행 중인 작업을 중단하고, 미뤄 둔 세션 저장을 바로 쓴 뒤, 분리 실행한 도우미가 이전 서버 종료를 기다렸다 새 서버를 띄운다. 열린 탭은 다시 연결되면 페이지를 새로고침한다 (입력 초안은 남음)
- (숨겨 실행한 서버는 위 `콘솔 창 없이 실행` 방식으로 창 없이 재시작되며 아래 콘솔 창 설명은 해당 없음) Windows 에서는 새 서버가 `AgentHubPG` 제목의 새 콘솔 창에서 실행된다 (창을 닫으면 서버 종료). 이전 서버의 콘솔 창(`start.bat` 창 또는 이전 재시작이 연 창)은 도우미가 닫는다 — 서버가 종료 전에 조상 프로세스 중 명령줄에 이 폴더의 `start.bat`·`server\index.js` 절대 경로가 있는 가장 바깥 `cmd.exe` 를 찾아 넘기고(`findServerConsolePid`, 도우미는 새 창에 서버를 절대 경로로 띄워 다음 재시작 때 알아보게 함), 이전 서버가 실제로 종료된 경우에만 도우미가 `taskkill /T` 로 끈다. 터미널을 직접 열어 `npm start`(cmd 에서 `start.bat` 입력 포함) 했으면 명령줄에 경로가 없어 그 창은 남는다. 직접 `cmd /k node <절대경로>\server\index.js` 처럼 띄운 창은 닫힐 수 있다. 다른 OS 는 백그라운드로 실행되고 로그는 `data/server.log`
- `npm run dev:server`(`--watch`) 로 실행 중이면 쓸 수 없다 (자동 재시작과 포트가 겹침)

화면 코드를 고치며 쓸 때는 터미널 두 개에서 실행한다.

```
npm run dev:server   # 서버, server/ 파일 변경 시 자동 재시작
npm run dev:web      # Vite 개발 서버, 출력된 주소로 접속
```

서버는 127.0.0.1 에만 열린다. AI 가 로컬 파일을 수정하므로 외부에 노출하지 않는다.
포트를 바꾸려면 `PORT` 환경변수를 지정한다. 단 `vite.config.js` 의 프록시 주소(4317)도 같이 바꿔야 한다.
