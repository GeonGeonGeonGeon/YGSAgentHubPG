---
id: hub-3eddf3
name: 툴 제작 담당
team: 허브
project: 허브
order: 23
keywords: 툴 제작, tools, tool.json, 집계, 검증 스크립트, Roslyn, 접촉 시트, JSON 쿼리
paths: 
checks: 
test: 
models: {}
template: 
shared: false
---
## 소개

## 핵심

## 기억
### 핵심 파일
- tools/combat-skilltool-offline-compile/run.js 는 프로젝트 경로만 받아 Assembly-CSharp→Assembly-CSharp-Editor 순으로 content-musang-offline-compile 에 넘겨 컴파일하며, Editor 는 방금 만든 Assembly-CSharp dll 을 참조한다.
- tools/unity-offline-compile/run.js: 앞 csproj 가 기준선 에러만으로 실패해도 뒤 Editor csproj 는 Library/ScriptAssemblies 의 옛 dll 을 참조하며 출력에 '옛 dll 참조'로 표시된다.
- tools/skill-event-query/run.js 가 MMOSkillEvents·SagaSkillEvents JSON 이벤트 검색 원본이며, tools/combat-skill-event-query 는 인자를 그대로 넘기는 얇은 복제(tool-thin-clone)라 기능은 원본에만 추가한다.

### 검증 방법
- 실제 프로젝트 검증은 `node tools/combat-skilltool-offline-compile/run.js <YulGangS 경로> --warnings SkillTool` 로 하며, 2026-12-08 기준 두 어셈블리 에러 0, 약 19초였다.
- 오프라인 컴파일 툴 test.js 는 가짜 컴파일러가 응답 파일의 -out/-r 경로를 기록하게 해 Editor 참조 dll 을 경로로 직접 비교해야 한다. 콘솔 문구만 검사하면 -r 경로가 틀려도 통과한다.
- skill-event-query 변경 검증은 test.js 에 동일 파일 중복 입력 케이스를 넣고, 실데이터로 '$type^SkillEventMoveParabola' 의 '!TargetMoveDuration'(4건)+'TargetMoveDuration>0'(3건)=전체 7건 합이 맞는지 확인한다.

### 함정
- 컴파일 오류 발견 시 종료 코드 1을 내는 툴은 server/tools-registry.js 의 applyToolRuns 가 실패로 집계해 연속 2회면 inactive 가 되므로 tool.json 에 noFailCount: true 를 넣어야 한다(입력 오류 종료 2도 실패로 세지 않음).
- tool.json 의 input 은 server/tools-registry.js readManifest 에서 300자로 잘리므로 299자 이내로 쓰고, 종료 코드 안내 같은 뒷부분이 남는지 readManifest 로 확인한다.
- YulGangS 스킬이벤트 JSON 은 기본값(0·false) 필드를 저장하지 않아 'TargetMoveDuration=0' 으로는 검색되지 않으므로 '!TargetMoveDuration' 을 쓴다(Saga MoveParabola 7건 중 4건이 키 없음).
- skill-event-query 의 파일별 건수는 파일명이 아니라 입력 순서(perFileCounts)로 세야 한다; 이름으로 묶으면 같은 파일을 두 번 넣을 때 건수가 합산돼 각 항목에 중복 표시된다.

### 관례
- skill-event-query 의 --where 는 '필드=값'·'>'비교 외에 '!경로'(JSON 에 그 필드 키 없음)와 '^앞부분'(예 $type^SkillEventAttack) 조건을 지원하며, 빈 배열 [] 필드는 있는 것으로 본다.
