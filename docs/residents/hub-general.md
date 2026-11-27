---
id: hub-general
name: 일반 담당
team: 허브
project: 허브
order: 14
keywords: 문서,README,안내서,docs,지도,maps,가이드,서버,server,API,세션,실행,검증,shared,어댑터,스크립트,scripts,.bat,package.json,훅,hook,빌드,설치
paths: README.md, docs/guide, docs/maps, server, shared, scripts, package.json, start.bat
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
- 새 작업의 되묻기는 server/clarify.js askClarifyingQuestions 와 shared/questions.js 가 맡고, 웹은 SessionView.jsx 의 입력창 위 ClarifyPanel 로 보여줌(세션 추가 요청 되묻기 설계: docs/project/followup_clarify_design.md)
- Codex 계열별 최신 모델 표는 shared/latest-models.js CODEX_LATEST_BY_FAMILY 하나뿐이고, 목록은 shared/codex-models.js, 예전 버전 선택은 같은 계열 최신으로 자동 변환됨
- 새 작업 폼 모델 기본값은 shared/role-models.js DEFAULT_ROLE_MODELS(메인 opus:high, 검증 gpt-6.2-sol:high), 서버 hubModels 기본값도 이를 씀, 브라우저 저장 키 newTask:roleModels2
- 프리팹·씬 계층·컴포넌트(스크립트 이름) 확인은 node tools/prefab-dump/run.js <경로> [--expand] [--sub 이름|fileID] [--mods] [--all] 로 하며, 스크립트 이름은 Unity 프로젝트 .meta 를 훑어 찾고 os.tmpdir()/agenthub-prefab-dump 에 캐시함
- 허브 툴은 tools/<이름>/ 에 run.js·tool.json(name·purpose·command·input·category·test)·test.js 를 두고, tools/registry.json 은 직접 고치지 않으며 작업 종료 시 허브가 test 를 돌려 통과하면 등록함
- tools/unity-prefs-read/run.js <프로젝트경로> [키|패턴*] [--player] [--reg-file <.reg>]: 에디터 PlayerPrefs 해독(KeyMapping.Keys 는 액션 표). 실수는 reg query 가 0x0 으로 틀리게 보여 reg export 를 읽음
- 상주 담당 기억 원본은 docs/residents/<id>.md 의 ## 기억 절이고, 합치기 전 대기 메모는 data/notes.json categories['<프로젝트경로>::<id>'] (상한 40)

### 관례
- 허브 런타임(server/**, web/**) 변경은 직접 고치지 않고 설계는 docs/project/, 구현 지시서는 tasks/pending/ 에 두어 허브 관리 작업으로 넘김
- 새 폴더용 문서를 만들면 docs/guide/10-folders.md 에 폴더 용도 설명을 함께 추가함
- 모델 기본값·저장 키처럼 동작이 바뀌면 docs/maps/ 의 server-core·hub-chat·web-shell 지도도 함께 고치되, 지도 전체를 코드와 대조하지 않았다면 검증 날짜는 갱신하지 않음
- Unity 중첩 프리팹 오브젝트 fileID = (PrefabInstance fileID ^ 원본 fileID) & 0x7FFFFFFFFFFFFFFF (BigInt 계산)이며 prefab-dump --expand 가 이 규칙으로 펼침
- 툴 등록정보 project 를 "*" 로 두면 프로젝트와 무관하게 모든 작업 지시문에 들어감(server/tools-registry.js:59). 빠른 답은 툴 안내를 받지 않음(server/index.js:798, noTools)

### 함정
- 서버 코드를 고치면 허브 재시작이 필요하고, 재시작하면 같은 서버 위에서 돌던 다른 작업이 중단됨
- 짧은 지시를 글자 수(공백 제외 12자 이하)로 건너뛰면 "저거 다른 방식으로 바꿔줘"(11자) 같은 모호한 지시도 걸러짐 → 글자 수 대신 확인·진행 표현(confirm) 규칙으로 판단
- server/codex-cost.js 에 새 Codex 모델 단가가 없으면 비용이 '금액 계산 불가'로 나옴. 허브 UI 의 Codex effort 는 low·medium·high 만 선택 가능
- '질문 방식' 규칙은 전역 ~/.claude/CLAUDE.md, 프로젝트 CLAUDE.md(AgentHubPG), AppData/Local/CLAUDE.md 세 곳에 같은 내용으로 있어 규칙을 고칠 때 세 곳을 함께 고쳐야 함
- prefab-dump --mods 는 두 단계 이상 안쪽 중첩 프리팹 오브젝트의 수정 항목을 이름 대신 &fileID 로만 보여 줌(--expand 출력에는 수정이 반영됨)
- Codex 샌드박스는 다른 계정이라 HKCU 값이 안 보이고 reg import 도 접근 거부됨 → 레지스트리를 쓰는 테스트는 건너뛰게 하고 본 검사는 .reg 파일(--reg-file)로 함
- shared/role-models.js 검증 기본값에 effort(:high)를 명시하면 server/index.js:785 reviewEffortAuto=false 가 되어 위험도별 검증 effort 가 꺼짐. 기본값을 바꿔도 저장 키(NewSessionForm.jsx:99)를 올려야 새 작업에 적용됨
- Bash heredoc(<<'EOF')으로 파일을 쓰면 \ 가 \ 하나로 줄어듦 → 백슬래시 이스케이프가 있는 JS 는 Write/Edit 로 씀
- 세션 이벤트는 type 이 아니라 kind 필드(user·stage·tool·result)이고, 도구 승인 요청은 stage 텍스트 '도구 사용 승인 요청:' 으로 남음

### 검증 방법
- 문서 작성 후 비밀값·개인 절대경로가 없는지 검사하고, 근거로 적은 코드 위치(파일:줄)는 실제 파일에서 다시 열어 확인함
- Codex 최신 모델은 ~/.codex/models_cache.json 의 models[].slug·visibility 로 확인하고, shared 변경은 node --test shared/*.test.js 와 npm run build 로 검증함
- 스크립트·툴 설명을 문서에 적을 때 '~만 검사/제외한다' 같은 범위 주장은 해당 상수·옵션(예: syntax-check-hook.js CHECKED_EXTENSIONS, backup-hub.bat /XD)을 열어 확인함
