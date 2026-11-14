# PC 포맷 백업·복원 안내

PC 를 포맷한 뒤 허브(YGSAgentHubPG)와 YulGangS 작업 환경을 지금과 같이 되살리는 방법. 코드는 git 에서 클론하고, git 에 없는 설정·메모·대화 기록만 백업 스크립트로 모은다.
`scripts/backup-hub.bat` 을 실행하면 이 문서가 백업 폴더에 `README.md` 로 함께 복사된다.

## 1. 포맷 전 백업

1. 서버를 끈다: 허브 폴더의 `stop-hidden.vbs` 실행 (콘솔 창으로 띄웠으면 창을 닫음). 켜 둔 채 복사하면 진행 중인 대화 파일이 중간 상태로 들어갈 수 있다
2. `YGSAgentHubPG\scripts\backup-yulgang.bat` 더블클릭: YulGangS 폴더의 git 밖 파일 복사
3. `YGSAgentHubPG\scripts\backup-hub.bat` 더블클릭: 허브 데이터·Claude·Codex 설정과 대화 기록 복사
4. 두 창 모두 마지막 줄이 `Done` 인지 확인한다. `FAILED`·`MISSING` 이 보이면 위쪽 메시지를 확인한다
5. git 에 다 올라갔는지 확인한다. 허브 폴더와 `YulGangS\YulGangS` 에서 각각 `git status` (변경 없음) 와 `git log origin/main..HEAD` (출력 없음)
6. `바탕화면\YulGangFiles` 를 외장 디스크나 클라우드로 옮긴다. 바탕화면도 포맷하면 지워진다

## 2. 백업 폴더 구성

```
YulGangFiles\
  README.md                 이 안내서
  .claude\ docs\ results\ tasks\ FieldLogcatViewer\
  CLAUDE.md AGENTS.md GEMINI.md claude-usage-cost.js strip_*.pl
                            → C:\Users\Admin\Documents\YulGangS\ 로 (서브에이전트 7개·작업 문서·보조 도구)
  YGSAgentHubPG\data\       → C:\Users\Admin\Documents\YGSAgentHubPG\data\ 로 (허브 설정·메모·대화 목록·되돌리기 보관본)
  UserHome\                 → C:\Users\Admin\ 로
    .claude\                  Claude 메모리·대화 기록(projects)·훅·사용자 설정·입력 기록
    .claude.json              Claude 프로젝트별 설정(MCP 등)
    .codex\                   Codex 설정(config.toml)·스킬·대화 기록
```

백업하지 않는 것 (다시 설치·생성)
- 허브 `data\uploads` (대화 첨부 파일, 약 2.9GB): 빼도 허브는 정상 동작하고 지난 대화의 첨부만 못 연다
- `node_modules`·`web\dist`·`.codegraph`: `npm install`·`npm start`·`codegraph init` 으로 다시 생김
- 로그인 정보 (`.claude\.credentials.json`·`.codex\auth.json`): 새 PC 에서 다시 로그인
- `.claude\plugins` (claude-dashboard 등), Orca·herdr 앱: 다시 설치

## 3. 포맷 후 복원

Windows 사용자 이름은 `Admin`, 폴더는 `C:\Users\Admin\Documents` 아래 같은 경로로 둔다. 허브 설정과 Claude 대화 기록 폴더 이름이 이 경로를 기준으로 저장돼 있다.

1. 설치: Node.js 20 이상, Git, Claude Code, Codex CLI (`npm install -g @openai/codex`), 코드그래프 (`npm install -g @colbymchenry/codegraph`). 백업 당시 버전: Node 20.13.1, Claude Code 2.1.319, Codex 0.167.0, codegraph 1.6.2
2. 클론
   - `git clone https://github.com/GeonGeonGeonGeon/YGSAgentHubPG.git C:\Users\Admin\Documents\YGSAgentHubPG`
   - YulGangS 저장소를 `C:\Users\Admin\Documents\YulGangS\YulGangS` 에 클론
3. 백업을 되돌린다 (위 `2. 백업 폴더 구성` 의 화살표대로 탐색기로 복사·덮어쓰기). 로그인하기 전에 넣어야 `.claude.json` 을 덮어써도 로그인 정보가 꼬이지 않는다
4. 로그인: 명령 프롬프트에서 `claude` 실행 후 로그인, `codex login` (ChatGPT 계정)
5. 허브 실행: `YGSAgentHubPG` 폴더에서 `npm install` 후 `start.bat`. 바탕화면 바로가기가 필요하면 `start.bat` 바로가기를 새로 만든다
6. 코드그래프 색인: `YGSAgentHubPG` 폴더와 `YulGangS` 폴더에서 각각 `codegraph init`
7. 나머지: Claude 플러그인(claude-dashboard)과 Orca·herdr 앱을 다시 설치한다 (Claude 훅이 이 앱들을 부름). `C:\Users\Admin\.codex\config.toml` 의 `node_repl` 경로가 새로 설치한 앱 경로와 맞는지 본다

## 4. 복원 확인

- 허브 화면(http://127.0.0.1:4317)에 프로젝트 목록·메모·지난 대화가 보인다
- 허브 관리 대화와 YulGangS 작업을 하나씩 실행해 Claude·Codex 가 모두 응답한다
- YulGangS 작업에서 서브에이전트(docsa·findsa 등)가 목록에 보인다
