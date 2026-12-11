---
id: hub-general
name: 일반 담당
team: 허브
project: 허브
order: 15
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
- tools/prefab-loc-check/run.js <프리팹|폴더...> [--table <csv>]: 프리팹 m_text·m_StringKey 를 LocalizingTextTable.csv 와 대조해 키 없는 글자(계층 경로·참조 스크립트.필드)·표에 없는 키를 출력, 종료 0 정상·1 문제·2 입력 오류
- 분야별 오프라인 컴파일 툴(combat-buff·combat-pvp·combat-skill-offline-compile 등)은 content-musang-offline-compile 에 인자를 그대로 넘기는 얇은 진입점이며, 프로젝트 경로만 주면 Assembly-CSharp 를 컴파일하고 csproj 이름·경로도 받으며 --warnings 패턴으로 해당 파일 경고만 볼 수 있음
- tools/report-commit-check/run.js <레포> <HTML> [--since 날짜] [--until 날짜] [--author] [--all] [--json]: 주간보고 HTML 의 커밋 해시를 git log(병합 제외)와 대조해 누락·중복·날짜별 건수를 출력, 종료 0 일치·1 불일치·2 입력 오류
- tools/prefab-ref-check/run.js <프리팹|씬|폴더...> [--tree] [--rescan]: 중복 fileID·없는 fileID/guid·Missing Script·원본에 없는 stripped 대상·계층↔컴포넌트 상호 참조 불일치 검사, 폴더는 하위 .prefab·.unity 모두, 종료 0 정상·1 문제·2 입력 오류, --tree 는 prefab-dump 를 불러 트리 출력
- tools/tool-thin-clone/run.js <원본 툴> <새 이름> <분야 id> [--root <허브>]: 인자를 그대로 넘기는 얇은 진입점 툴(run.js·tool.json·test.js)을 만들며 분야 id 는 docs/residents/<id>.md 존재로 검사, 오류는 종료 2
- tools/ez-open-probe/run.js <IP> <포트> [--count N] [--project <YulGangS>]: Ez 소스를 %TEMP% 에서 빌드(소스 바뀔 때만 재빌드)해 키 교환(Open) 회차별 결과·ms·세션 상태를 출력, 종료 0 전부 open·1 open 아님·2 입력 오류·3 빌드/실행 오류
- tools/ez-open-probe/Program.cs 는 probe 모드와 로컬 Ez 서버 serve 모드(HybridServer.Start(tcpEndpoints, null), UDP 없음)를 가지며, test.js 가 serve 로 open·timeout·닫힌 포트·입력 오류를 오프라인 검증함
- tools/ygs-table-query/run.js <CSV> [--where '조건'] [--join <CSV> --on 열=열 --as 별칭] [--sort] [--cols] [--limit N] [--json] [--list-cols]: YGSTable CSV 필터·조인·정렬 출력, 종료 0 성공·1 파일 읽기 실패·2 입력 오류
- tools/frame-region-jitter/run.js <프레임폴더> --region [이름=]x,y,w,h(여러 개): 영역별 고주파 떨림 RMS·이동 범위·프레임 간 이동량 출력, motion.csv 저장, 확대 타일 tile_<이름>.png 생성(실제 추적은 track.ps1)
- 답변 속 .md/.html 경로 칩(web/src/markdown.jsx PathChip) 클릭은 POST /api/reveal(server/index.js)로 탐색기에서 파일을 선택해 열고, 창 복원·맨 앞 전환·포커스는 scripts/reveal-file.ps1 이 맡음

### 관례
- 허브 런타임(server/**, web/**) 변경은 직접 고치지 않고 설계는 docs/project/, 구현 지시서는 tasks/pending/ 에 두어 허브 관리 작업으로 넘김
- 새 폴더용 문서를 만들면 docs/guide/10-folders.md 에 폴더 용도 설명을 함께 추가함
- 모델 기본값·저장 키처럼 동작이 바뀌면 docs/maps/ 의 server-core·hub-chat·web-shell 지도도 함께 고치되, 지도 전체를 코드와 대조하지 않았다면 검증 날짜는 갱신하지 않음
- Unity 중첩 프리팹 오브젝트 fileID = (PrefabInstance fileID ^ 원본 fileID) & 0x7FFFFFFFFFFFFFFF (BigInt 계산)이며 prefab-dump --expand 가 이 규칙으로 펼침
- 툴 등록정보 project 를 "*" 로 두면 프로젝트와 무관하게 모든 작업 지시문에 들어감(server/tools-registry.js:59). 빠른 답은 툴 안내를 받지 않음(server/index.js:798, noTools)
- prefab-loc-check 는 중첩 프리팹을 이 파일이 덮어쓴 값만 검사하고(에디터 LocalizingKeyCheck.cs 와 같은 기준), 숫자·기호·리치 태그뿐인 글자는 건너뜀
- ygs-table-query 에서 조인한 표의 열은 `표이름.열`(또는 --as 별칭.열)로 부르고, 다른 표와 이름이 겹치지 않으면 열 이름만 써도 됨. 표 출력은 한글을 2칸으로 계산해 줄을 맞춤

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
- prefab-loc-check 는 대문자 m_Text 를 쓰는 legacy UI.Text 는 검사하지 않고, 참조 여부는 같은 프리팹(중첩 원본 포함) 안에서만 판단하며 다른 프리팹·코드의 GetLocalString 은 보지 못함
- report-commit-check 는 기간을 생략하면 HTML 의 'YYYY-MM-DD ~ YYYY-MM-DD' 를 쓰는데, 주간보고 기간 첫날 커밋이 지난주 보고에 이미 들어간 경우가 있어 누락으로 잘못 나옴 → --since 를 직접 줌
- git log 로 기간 필터와 날짜별 집계를 함께 할 때는 둘 다 커밋일(--date=format-local, %cd)로 맞춰야 함: 작성일(%ad)과 섞으면 작성일·커밋일이 다른 커밋이 엉뚱한 날로 잡힘
- 담당별 컴파일 툴이 unity-offline-compile 로 직행하면 csproj 이름을 꼭 줘야 하고 기준선 에러(AINode CS0507)도 못 빼므로, 새 담당 툴은 content-musang-offline-compile 로 넘기게 만들어야 함
- prefab-ref-check 의 안 쓰는 오버라이드는 경고만 내고 종료 코드에 반영하지 않으며, UI 프리팹 전체에서 368건 나옴(Unity 'Remove unused overrides' 로 정리). 폴더에 씬이 포함돼 큰 폴더는 출력이 길어짐
- YulGangS UI/Prefabs 전체(339개) 검사 시 없는 guid 57건은 .meta 가 실제로 없는 것(Old/UISlotPickerIcon Missing Script 포함)이라 툴 오탐이 아님
- tool-thin-clone 이 만든 test.js 는 인자 없이 원본을 한 번 실행하므로, 인자 없이도 실제 작업을 하는 원본이면 테스트 중에 그 작업이 돌아감(지금 툴은 모두 입력 오류로 끝남)
- 허브 package.json 이 "type":"module" 이라 tools/*/run.js 를 require 로 쓰면 바로 실패함 → import 문이나 .cjs 확장자를 씀
- git diff -- tools/registry.json 에는 다른 작업이 등록한 툴도 함께 보임: 등록부에 쓰는 것은 server/index.js registerToolBuild 뿐이고 재등록하면 항목이 맨 뒤로 옮겨져 삭제처럼 보일 수 있음
- YulGangS Share/Ez/Buffers/TableDeserializer.cs 가 #if 없이 Unity.Collections.LowLevel.Unsafe 를 써서 Ez 폴더 통째 dotnet 빌드가 CS0246 으로 실패함 → ez-open-probe run.js 가 이 파일을 빼고 빌드(다른 Ez 파일은 참조 안 함)
- Ez/Net/Common/RmiProxy.cs 가 Ez 밖의 Shinzi.Network.NetLogHook.OnSend 를 불러 Ez 단독 빌드에는 빈 구현이 필요함 (tools/ez-open-probe/NetLogHookStub.cs)
- ez-open-probe test.js 는 YulGangS 소스와 .NET 9 SDK 가 있는 PC 에서만 통과하며 기본 YulGangS 경로가 테스트 안에 들어 있음
- YGSTable CSV 는 머리에 BOM 이 2개(EF BB BF ×2)라 /^\uFEFF+/ 로 모두 제거해야 하고, 문자열 열은 따옴표·안의 따옴표는 "" , 따옴표 안 쉼표·줄바꿈이 있어 split(',') 로 읽으면 안 됨 (tools/ygs-table-query/run.js 파서 사용)
- ygs-table-query 의 --where 값에 >·< 가 있으면 셸이 리디렉션으로 처리하므로 반드시 따옴표로 감쌈. Attack*AttackSpeed 같은 계산 열은 지원 안 해 --json 으로 받아 따로 계산함
- frame-region-jitter 는 첫 프레임 기준으로만 비교해, 영역 안 그림이 애니메이션으로 크게 바뀌면 이동량 오차가 커짐 → 결과에 함께 출력되는 비교 오차 값을 보고 판단
- motion.csv 처럼 파일 이름이 들어가는 CSV 는 쉼표·따옴표가 든 칸을 따옴표로 감싸야 열이 유지됨(frame-region-jitter run.js:80). Windows 파일 이름에는 " 를 쓸 수 없어 테스트에서 뺌
- PowerShell 5.1 은 BOM 없는 .ps1 의 한글 문자열을 cp949 로 읽음 → 한글 메시지가 있는 ps1 은 UTF-8 BOM 으로 저장하고 [Console]::OutputEncoding=UTF8 설정 (tools/frame-region-jitter/track.ps1)
- 축별 포물선 서브픽셀 추정은 대각 무늬에서 반 픽셀 이동을 0.24px 까지 틀림 → 3x3 SSD 2차 곡면 맞춤으로 0.02px (track.ps1 FrjTrack.Track)
- 서버(백그라운드 프로세스)가 explorer /select 를 직접 실행하면 Windows 포커스 제한으로 창이 다른 앱 뒤에 열림 → reveal-file.ps1 이 Shell.Application 으로 창을 찾아 복원·전면 표시(최대 3초 재시도)
- explorer /select 는 공백 포함 경로에 spawn('explorer.exe',['/select,"path"'],{windowsVerbatimArguments:true}) 형태가 필요하고, 성공해도 종료 코드 1 을 돌려줌

### 검증 방법
- 문서 작성 후 비밀값·개인 절대경로가 없는지 검사하고, 근거로 적은 코드 위치(파일:줄)는 실제 파일에서 다시 열어 확인함
- Codex 최신 모델은 ~/.codex/models_cache.json 의 models[].slug·visibility 로 확인하고, shared 변경은 node --test shared/*.test.js 와 npm run build 로 검증함
- 스크립트·툴 설명을 문서에 적을 때 '~만 검사/제외한다' 같은 범위 주장은 해당 상수·옵션(예: syntax-check-hook.js CHECKED_EXTENSIONS, backup-hub.bat /XD)을 열어 확인함
- 중첩 프리팹 덮어쓰기 로직은 가짜 프로젝트 테스트(3단 중첩·이름 바뀐 경로·배열/stripped 참조·CSV 따옴표 안 줄바꿈)로 확인해야 함: 맨 바깥 단계 덮어쓰기 누락 버그가 테스트에서만 드러났음
- 주간보고 누락 판정 시 누락 커밋이 HTML 저장 시각 이후에 만들어진 것인지 확인함(report-commit-check 가 'HTML 저장 후 커밋'으로 따로 표시)
- 오프라인 컴파일 툴 test.js 는 가짜 csc 로 입력 오류·없는 csproj·새 에러와 로그 경로·기준선 에러만 있을 때 통과·csproj 경로 입력·--include-known 경우를 확인하고, 실제 YulGangS 컴파일은 소스 약 2694개·에러 0·약 15초가 기준임
- ygs-table-query 는 node tools/ygs-table-query/test.js 로 임시 CSV 파싱·필터·조인·정렬·--limit 0·종료 코드 1·2 를 검증하고, 실제 표는 SagaCharacterTable 을 StatCodeTable 에 DefaultStat 으로 조인해 확인함
- 서브픽셀 추적 툴 test.js 는 이동량을 아는 합성 프레임으로 최대 오차를 출력하게 하고 허용 기준(0.05px)을 assertion 으로 걸어야 보고의 정확도 수치가 보장됨(frame-region-jitter 실측 0.011px)
- 창 포커스 검증은 사용자가 Teams 등으로 창을 바꾸는 중이면 전경 창 관찰이 신뢰 불가 → 실행 직후 시점의 전경 창만 보고, 화면 클릭 확인은 서버 재시작 후 사용자에게 맡김
