# 11. 문제 해결

> YulGangProjectHub(AgentHubPG) 안내서의 11장. 목차는 루트 README.md

| 증상 | 원인·조치 |
|---|---|
| `listen EADDRINUSE 127.0.0.1:4317` | 이미 서버가 떠 있음. 기존 서버를 쓰거나 종료 후 재실행 (`start.bat` 은 이 경우 서버를 다시 띄우지 않음) |
| 화면이 안 뜨고 `허용되지 않은 Host 또는 Origin` (403)·WebSocket 연결 실패 | 2026-11-16 부터 서버는 `127.0.0.1:4317`·`localhost:4317`(PORT 를 바꾸면 그 포트)과 vite 개발 화면 `127.0.0.1:5173`·`localhost:5173` 주소로 들어온 요청만 받는다(5장 `서버 접속 제한`). PC 이름·IP 주소·`0.0.0.0` 으로 열었거나 vite 가 5173 이 사용 중이라 5174 등으로 떴으면 위 주소로 다시 연다 |
| Codex 사용량 `기록 없음` | Codex 를 한 번도 안 썼거나 API 키 로그인 |
| `features.rmcp_client is ignored` 설정 경고 | 사용자 `~/.codex/config.toml` 의 `[features]` 아래 `rmcp_client = true` 는 현재 CLI 가 인식하지 않는 설정이다. 해당 줄만 삭제하고 다음 Codex 실행에서 확인한다. 프로젝트 코드의 토큰 집계와는 별개이며 이 파일은 프로젝트 밖 사용자 설정이다 |
| Claude 사용량이 오래된 값 | 제목 줄의 `↻` 버튼 클릭 |
| Codex 작업이 시작하자마자 설정 오류로 실패 | 설치된 Codex 버전이 `tools.web_search` 설정을 모를 수 있음. `AGENTHUB_WEB_SEARCH=off` 로 서버를 실행하거나 `server/adapters/codex.js` 의 `WEB_SEARCH_ARGS` 를 버전에 맞게 수정 (`codex exec --help` 확인) |
| Claude 작업에서 Bash 가 거부됨 | 단일 실행은 Bash 를 허용하지 않음. 설정 `승인 없이 모두 사용`(5장)을 켜거나 도구 승인 창에서 허용 |
| 첨부한 xlsx 를 Claude 가 못 읽음 (unzip·python 등이 승인 필요로 거부) | 2026-10-22 이전에 올린 첨부는 풀어 둔 텍스트가 없음. 다시 첨부하면 `<원본>.extracted/` 가 생기고 요청에 그 경로가 붙는다 (`입력 도우미` 의 `📎 첨부`). 칩에 `(풀기 실패)` 가 보이면 요청의 실패 이유 확인 (암호 걸린 문서·zip64 는 미지원) |
| 화면에 `서버 오류: …` 가 뜸 | API 처리 중 예외. 2026-11-13 부터 서버가 꺼지지 않고 500 으로 응답하며 `data/server.log` 에 `[API 오류] 메서드 경로` 와 스택이 남음. 그 스택으로 원인 위치를 찾음 |
| 목록에 모르는 `subtask test …` 작업·`C:/project` 프로젝트 | 예전 테스트가 남긴 가짜 세션. 작업 메뉴에서 삭제. 2026-11-13 부터 테스트는 data/sessions 에 저장하지 않음 |
