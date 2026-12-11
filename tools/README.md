# 허브 툴 (tools/)

반복 작업을 툴로 만들어 두고 작업 AI 가 먼저 쓰게 하는 등록부. 설명은 안내서 4장 `툴 등록부`.

- `registry.json`: `{ "tools": [ { name, purpose, command, input, category, status, verifiedAt, failCount, test } ] }`
  - `name` 영문 소문자·숫자·하이픈(40자), `command` 허브 폴더 기준 실행 명령(예: `node tools/<이름>/run.js <입력>`), `category` 작업 분야 소분류 id
  - 공용 툴(2026-11-16): `category` 를 `*` 로 두고 `project`(상주 프로필 project, 예 `MyGame`)를 적으면 그 프로젝트의 모든 담당 상주 지시문에 들어간다. `project` 를 `*` 로 두면 프로젝트와 상관없이 모든 작업 지시문에 들어간다(빠른 답 제외, 2026-11-24, 예 `video-frame-extract`). `project` 가 없으면 아무에게도 안 보인다
  - 한 툴을 다른 소분류 하나에도 보이게 하려면 인자를 그대로 넘기는 얇은 툴을 그 소분류로 따로 만든다(예: 원본 `md-mermaid-check`(분야 A) → 얇은 툴 `web-mermaid-check`(hub-web)). 실패 집계는 툴마다 따로. 생성은 `node tools/tool-thin-clone/run.js <원본 툴> <새 이름> <분야 id>` (원본 purpose·input 을 이어받은 tool.json, 전달 확인+원본 테스트를 돌리는 test.js 까지 만듦)
  - `noFailCount: true`: 실패 종료가 툴 고장이 아니라 검사 결과(테스트 실패)인 툴. 실패를 세지 않아 비활성으로 바뀌지 않는다 (예: 테스트를 돌리는 툴)
  - `status` `active`|`inactive`, `verifiedAt` 마지막으로 테스트를 통과한 날(YYYY-MM-DD), `failCount` 연속 실패 수(2회면 허브가 inactive 로 바꿈)
- `<이름>/`: 실행 파일, 테스트, `tool.json`(등록부 항목과 같은 필드 + `test`)
- 등록부는 사용자가 승인한 툴 후보의 제작 작업이 test 를 통과했을 때 허브가 씀. AI 가 직접 고치지 않는다. 비활성 툴을 고친 뒤 다시 쓰려면 `status` 를 `active` 로 되돌린다
