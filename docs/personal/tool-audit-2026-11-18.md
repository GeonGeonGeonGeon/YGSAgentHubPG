# 툴 점검 (2026-11-18)

범위: `scripts/` 17개, `tools/` 등록 툴 7개, YulGangS Unity MCP.
점수: 기능 = 완성도·동작 확인(5 높음), 필요성 = 실사용·대체 불가 정도(5 꼭 필요).
실사용 = `data/sessions` 680개를 `toolRunsOf`(server/tools-registry.js)·명령 검색으로 센 값. 툴 제작 세션 안의 실행은 실사용에서 뺌.

## 1. 허브가 자동으로 붙이는 실행 도우미 (사용자가 직접 실행하지 않음)

| 툴 | 기능 | 필요성 | 하는 일 · 근거 | 권장 |
|---|---|---|---|---|
| scripts/danger-hook.js | 5 | 5 | 되돌리기 어려운 Bash 명령을 허브 화면에서 승인받음. `skipPermissions=true` 상태에서 유일한 안전장치 | 유지 |
| scripts/restart-server.js | 5 | 5 | 빌드 뒤 서버 재시작(이전 서버 종료 대기 → 새 서버) | 유지 |
| scripts/run-detached.js | 4 | 5 | 서버가 재시작해도 CLI 실행이 끊기지 않게 중계(`detachedRuns=true`) | 유지 |
| scripts/snapshot-hook.js | 4 | 5 | 파일을 처음 고치기 전 원본 보관 → '작업 전으로 되돌리기' 기반 | 유지 |
| scripts/reread-hook.js | 4 | 4 | 이미 읽은 범위 재읽기 차단(토큰 절약, `rereadGuard=true`) | 유지 |
| scripts/output-trim-hook.js | 4 | 4 | 긴 빌드·테스트 출력을 앞·오류·끝만 남김(`outputTrim=true`) | 유지 |
| scripts/rotate-log.js | 4 | 4 | data/server.log 날짜·크기별 회전, 14일·100MB 보관 | 유지 |
| scripts/syntax-check-hook.js | 3 | 3 | 수정 직후 `node --check`. .js·.mjs·.cjs 만 검사해 YulGangS(C#) 작업엔 효과 없음 | 유지 |
| scripts/open-browser.ps1 | 4 | 3 | start.bat 에서 이미 열린 탭이 없을 때만 브라우저 열기 | 유지 |

## 2. AI 작업 도우미

| 툴 | 기능 | 필요성 | 근거 | 권장 |
|---|---|---|---|---|
| scripts/map-check.js | 5 | 5 | 시스템 지도 변경 점검·stamp. 123개 세션에서 실행 | 유지 |
| scripts/doc-index.js | 5 | 5 | 안내서 소제목 줄 범위 색인. 42개 세션에서 실행 | 유지 |

## 3. 등록 툴 (tools/, 테스트 7개 모두 이번에 통과)

| 툴 | 기능 | 필요성 | 근거 | 권장 |
|---|---|---|---|---|
| unity-offline-compile | 5 | 5 | 에디터 없이 Roslyn 컴파일 확인. 실사용 2세션, 아래 래퍼 둘의 본체 | 유지 |
| batch-edit | 5 | 4 | 여러 파일 원자적 치환. 실사용 5세션 15회 중 실패 1 | 유지 |
| prefab-dump | 4 | 4 | 프리팹 계층·컴포넌트·중첩 프리팹 펼치기. 오늘 제작, 실사용 아직 없음 | 유지, 사용 추적 |
| unity-clone-test | 4 | 3 | 클론 에디터 EditMode·PlayMode 테스트. `inactive`(요청 시만)인데 11-16~17 실사용 5세션 18회 | 유지 |
| ygs-classgen-apply | 4 | 3 | ClassGenerator 결과 중 대상 표만 반영. 제작 세션 밖 사용 0 | 유지, 사용 추적 |
| combat-offline-compile | 2 | 2 | unity-offline-compile 에 인자만 넘기는 16줄 래퍼(등록부 항목이 분야 하나만 가져서 생김) | 등록부 다중 분야 지원 시 삭제 |
| combat-skill-offline-compile | 2 | 2 | 위와 같은 래퍼 | 위와 같음 |

## 4. 수동 관리 도구

| 툴 | 기능 | 필요성 | 근거 | 권장 |
|---|---|---|---|---|
| scripts/backup-hub.bat | 3 | 4 | git 밖 허브 데이터·Claude/Codex 설정을 바탕화면으로 복사. 첨부파일 `data/uploads`(약 2.9GB)는 빼므로 복원하면 지난 첨부가 없어짐. 이번에 실행 안 함(기능 미확인) | 유지 |
| scripts/backup-yulgang.bat | 3 | 4 | YulGangS 의 git 밖 문서·설정 복사. 이번에 실행 안 함 | 유지 |
| scripts/git-rebase.js | 4 | 2 | 백업 브랜치 만들고 리베이스. 11-02 화면 기능은 삭제, CLI 만 남음. 실사용 기록 없음 | 안 쓰면 삭제 후보 |
| scripts/migrate-hub-categories.js (+test) | 4 | 1 | 일회성 담당 재구성. 11-17 적용 완료(`data/backups/hub-categories-2026-11-17…`). 지금 미리보기는 그 뒤 바꾼 프로필 순서 4건을 되돌리려 함 → 다시 `--apply` 하면 안 됨 | 삭제(또는 보관) |
| scripts/move-hub.js | 3 | 1 | 일회성 폴더 이전, 이미 완료. 대상 폴더가 비어 있지 않으면 거부해 재실행해도 무해 | 삭제 |

## 5. Unity MCP (YulGangS)

| 대상 | 기능 | 필요성 | 근거 | 권장 |
|---|---|---|---|---|
| UnityMCP (com.coplaydev.unity-mcp, http 127.0.0.1:8080) | ? | 1(허브 기준) | `~/.claude.json` 의 `YulGangS/YulGangS` 폴더에만 설정. 허브 작업 폴더는 바깥 `YulGangS` 라 붙지 않고, 작업 기록에 실제 호출 0건. 대화형 Claude Code 용 | 허브에서 쓰려면 연결 방식 결정 필요, 아니면 그대로 |
| YulGangS Assets/Editor/McpBridge/UnityMcpBridge*.cs | - | 1(허브 기준) | 허브 쪽 클라이언트(server/unity-bridge.js)는 11-13 삭제. 브리지 C# 은 YulGangS git 에 커밋된 팀 파일(06-30) | 다른 팀원이 쓰는지 확인 후 판단 |
