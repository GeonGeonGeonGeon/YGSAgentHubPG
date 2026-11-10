# 5. 실행 권한

> YulGangProjectHub(AgentHubPG) 안내서의 5장. 목차는 루트 README.md

| 실행 | Claude | Codex |
|---|---|---|
| 단일 실행 | 모든 도구를 승인 없이 사용 (설정 `skipPermissions`, 기본 켬). 끄면 파일 편집만 가능하고 Bash 등은 화면 승인 후 실행 (설정 `permissionPrompts`, 끄면 거부) | 샌드박스 workspace-write |

- 승인 없이 모두 사용 (2026-10-22, 사용자 요청): 설정 화면 `실행 자동화` 의 `작업 AI 가 모든 도구(…)를 승인 없이 사용`. 켜면 작업 Claude 의 모든 턴(작업·자동 확인 반영·Codex 지적 반영)을 `access: 'full'` → `--permission-mode bypassPermissions` 로 실행하고 승인 MCP 는 붙이지 않는다 (`workerTurnOptions`). 계획 먼저 단계의 계획 턴은 그대로 읽기 전용, 파일 원본 보관 훅(되돌리기)은 그대로. 허브 대화는 해당 없음
- **위험 셸 명령 감사** (2026-10-23): 실행 뒤 확인용. 승인 방식·Codex 처럼 훅이 없는 실행까지 포함해, AI 가 실행한 삭제·reset·force 계열 명령을 결과·검증 탭 맨 위에 강조한다 (3장 `결과·검증` 탭, `shared/danger-commands.js` 의 `auditShellCommands`·`dangerReason(command, 0, true)`). 아래 훅의 판별 기준은 그대로이고 감사는 그보다 넓다
- **위험 명령 차단 훅** (2026-10-23, 설정 `dangerCommandGuard` 기본 켬, `skipPermissions` 를 켰을 때만 설정 화면에 보임): 승인 없이 모두 사용 모드에서도 되돌리기 어려운 명령은 실행 전에 화면에서 확인받는다. `workerTurnOptions` 가 `dangerGuard` 를 넘기면 Claude 어댑터가 `--settings` 의 PreToolUse 훅(matcher `Bash|PowerShell`, 제한 시간 26분, 되돌리기 훅과 한 설정에 합침)으로 `scripts/danger-hook.js` 를 붙인다. 훅은 `shared/danger-commands.js` `dangerReason` 으로 판별(따옴표를 아는 토큰 분해 `tokenize` 로 따옴표 밖의 `;`·`&`·`&&`·`|`·`||`·줄바꿈에서 구간을 나누고, 구간 맨 앞 명령만 본다 — `sudo`·`env`(옵션과 값 포함)·변수 대입·`xargs`·`nice` 는 건너뛰고, `bash/sh -c "…"`·`cmd /c …`·`powershell -Command …` 는 안쪽을 다시 판별, git 전역 옵션 `-C 경로`·`-c 키=값` 은 값까지 건너뜀. `echo rm -rf x`·`echo "a; rm -rf x"` 처럼 인자로 나온 글자는 제외, `git restore --staged .` 은 안전. 역슬래시는 이스케이프로 보지 않아 Windows 경로·CMD 를 놓치지 않는 대신 Bash 의 `echo ok\; rm -rf x` 는 위험으로 잘못 보고 확인을 묻는다): `rm -rf`(옵션 묶음·긴 옵션 포함)·`git push --force/-f/+브랜치`·`git reset --hard`·`git clean -f`·`git checkout -- .`/`git checkout .`/`git restore .`·`git branch -D`·`git stash drop/clear`·`Remove-Item -Recurse -Force`·`rd/rmdir /s`·`del /s`·디스크 포맷(`format X:`·`Format-Volume`·`mkfs`·`dd of=/dev/`). 걸리면 도구 승인과 같은 `/api/permissions/request`(서버 시작마다 바뀌는 토큰, 도구 이름 `위험 명령(Bash)`)에 올려 작업 화면의 `도구 사용 승인 요청` 카드(4장 `작업 자동화`)로 묻고, 허용이면 그대로 실행, 거부·25분 무응답·허브에 닿지 못함이면 훅이 `permissionDecision: deny` 와 이유를 돌려 막는다(Claude 가 다른 방법을 쓰게 안내). 위험 명령 요청은 매번 확인한다: 카드에 `이 작업에서 계속 허용` 버튼이 없고(`publicView` 의 `noAlways`), 서버도 `always` 결정을 400 으로 거절하며 `permissionAllow` 자동 허용을 적용하지 않는다(`isDangerTool`, 도구 이름 앞부분 `DANGER_TOOL_PREFIX`). 승인 방식(`skipPermissions` 끔)은 Bash 자체를 승인받으므로 붙이지 않는다. 판별은 글자 패턴이라 스크립트 파일 안의 삭제·별칭 등은 못 잡는다
- 작업 Claude 의 도구 승인 (`skipPermissions` 를 끈 경우) (2026-10-22, 4장 `작업 자동화`): `--permission-prompt-tool mcp__agenthub_permission__approve` (CLI 2.1.308 에서 도움말에는 숨겨져 있으나 지원 확인). 계획 턴(읽기 전용)·허브 대화·Codex 에는 붙지 않는다
- **조사 작업 읽기 전용 기본** (2026-10-23, 설정 `investigateReadOnly` 기본 켬, 4장 `작업 자동화`): 목적이 조사·파악인 일반 작업은 `skipPermissions` 와 무관하게 모든 턴이 읽기 전용(수정 도구·Bash 차단), Codex 검증도 read-only. 새 작업 폼에서 작업마다 끄거나, 끝난 뒤 결과 탭 `쓰기 허용` 으로 푼다
- **같은 범위 재읽기 대체** (2026-10-23, 설정 `rereadGuard` 기본 켬, `scripts/reread-hook.js`·`shared/reread.js`): 작업 Claude 의 모든 턴(읽기 전용·계획 턴 포함, 빠른 답 제외)과 허브 대화 Claude 에 `--settings` PreToolUse 훅(matcher `Read`, 15초)을 붙인다. 상태는 세션마다 `data/reread/<세션 id>.json`(환경변수 `AGENTHUB_REREAD_STATE`)에 CLI 대화 id + 에이전트 id 별로 파일(소문자 절대 경로)·읽은 줄 범위(`offset`·`limit`, 기본 2000줄, PDF 는 `pages`)·그때의 수정 시각·크기를 남긴다. 같은 대화에서 이미 읽은 범위 안을 파일이 그대로인 채 다시 Read 하면 `permissionDecision: deny` 와 이유 `앞서 읽음: … 앞의 읽기 결과를 참고하세요` 를 돌려줘 내용이 맥락에 다시 실리지 않게 한다. 안내를 받고도 같은 범위를 한 번 더 읽으면 그대로 읽힌다(맥락 압축으로 앞 내용이 사라진 경우). 파일이 바뀌었거나 범위를 벗어나거나 새 대화·서브에이전트면 읽는다. 오류가 나도 막지 않는다. 막힌 Read 는 헛돌기 감지의 오류 반복에서 뺀다(`REREAD_MARKER`). 작업 턴이 끝나면 stage `같은 범위 재읽기 N번을 '앞서 읽음' 안내로 바꿨습니다`. 한계: 서브에이전트의 에이전트 id 는 CLI 가 훅 입력에 `agent_id` 를 줄 때만 구분된다(없으면 메인과 같은 대화로 보고, 한 번 더 읽으면 통과). 상태 파일은 세션을 지워도 남는다

- **웹 검색은 단일 실행·허브 대화에 허용된다** (읽기 전용이라 권한 등급과 무관)
  - Claude: `--allowedTools` 에 `WebSearch,WebFetch` 추가. 비대화(`-p`) 실행은 사전 허용 안 된 도구를 묻지 못하고 거부하기 때문
  - Codex: `-c tools.web_search=true` 로 켬. 모델 쪽 도구라 샌드박스 네트워크 제한과 무관
  - 끄려면 서버 실행 전에 환경변수 `AGENTHUB_WEB_SEARCH=off` 지정 (Claude·Codex 모두)
- Codex 는 도구 단위 차단이 없어 샌드박스 모드로만 권한을 나눈다
- 이 PC 의 Windows 샌드박스에서는 Codex 의 read-only·workspace-write 모두 `node` 실행이 `EPERM lstat` 으로 실패할 수 있다
