---
id: hub-bcd699
name: 프리팹 YAML 툴 담당
team: 유니티
project: 허브
order: 22
keywords: 프리팹, YAML, fileID, stripped, 중첩 프리팹, GUID, 무결성, 툴 제작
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
- tools/animator-ref-check/run.js 는 .controller 파일 또는 Assets 폴더를 받아 컨트롤러별로 상태·전이·DefaultState 참조 무결성을 줄 번호와 함께 검사한다 (실행: node tools/animator-ref-check/run.js <경로>).
- tools/animator-ref-check/test.js 는 임시 가짜 프로젝트를 만들어 출력 줄과 종료 코드 0/1/2 를 비교하는 테스트이며, tool.json 의 test 명령(node tools/animator-ref-check/test.js)이다.

### 관례
- animator-ref-check 종료 코드: 문제(끊긴 참조·잘못된 DefaultState·중복 소속 등)가 있으면 1, 고아 전이·상태·상태머신은 경고로만 보고하고 종료 0을 유지한다.

### 함정
- YulGangS .controller 는 CRLF 텍스트 YAML 이라 줄 단위 정규식은 \r 를 제거하고 돌려야 한다. 안 빼면 m_ChildStates 를 못 읽어 Default State 오탐이 247건 나온다.
- 레이어 루트 상태머신의 m_DefaultState 가 하위 상태머신 안의 상태를 가리키는 것은 정상(Set as Layer Default State)이므로 오류로 보면 안 된다. 예: Assets/External/RootMotion/FinalIK/Tools/VRIK Animated Locomotion.controller:494
- 동기 레이어는 자체 m_StateMachine 값(0이든 원본과 같은 ID든 자기 빈 ID든)과 무관하게 원본 레이어의 상태머신을 쓰므로, 참조·중복 소속 검사와 고아 경고에서 항상 제외해야 한다 (run.js:160-163, 251).
- 전이 종류 fileID 는 출발 위치로 구분한다: 상태·AnyState 전이는 클래스 1101, Entry·하위 상태머신 전이는 1109 이므로 한 종류로 일괄 검사하면 오탐이 난다.
- YulGangS 컨트롤러 17개에 IsBreak 조건 고아 전이 &8650565502785184858 가 복사돼 있고, 그중 5개는 없는 상태 &8153763005301987015 를 가리킨다 (예: Noho_UI Animator.controller:63, MonsterNohoAnimator.controller:1241). 도구가 경고로 보고한다.

### 검증 방법
- 실프로젝트 확인: node tools/animator-ref-check/run.js C:/Users/Admin/Documents/YulGangS/YulGangS/Assets 는 컨트롤러 247개를 약 0.9초에 검사하며 현재 문제 0·경고 28, 종료 0 이 나온다.
- 동기 레이어와 내용이 있는 m_StateMachineTransitions 조합은 실프로젝트에 없어 가짜 데이터 테스트로만 검증됐고 Unity 에디터에서는 확인되지 않았다.
