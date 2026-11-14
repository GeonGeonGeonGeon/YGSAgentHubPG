# 허브 툴 (tools/)

반복 작업을 툴로 만들어 두고 작업 AI 가 먼저 쓰게 하는 등록부. 설명은 안내서 4장 `툴 등록부`.

- `registry.json`: `{ "tools": [ { name, purpose, command, input, category, status, verifiedAt, failCount, test } ] }`
  - `name` 영문 소문자·숫자·하이픈(40자), `command` 허브 폴더 기준 실행 명령(예: `node tools/<이름>/run.js <입력>`), `category` 작업 분야 소분류 id
  - `status` `active`|`inactive`, `verifiedAt` 마지막으로 테스트를 통과한 날(YYYY-MM-DD), `failCount` 연속 실패 수(2회면 허브가 inactive 로 바꿈)
- `<이름>/`: 실행 파일, 테스트, `tool.json`(등록부 항목과 같은 필드 + `test`)
- 등록부는 사용자가 승인한 툴 후보의 제작 작업이 test 를 통과했을 때 허브가 씀. AI 가 직접 고치지 않는다. 비활성 툴을 고친 뒤 다시 쓰려면 `status` 를 `active` 로 되돌린다
