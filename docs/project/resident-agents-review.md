# 상주 에이전트 정리 검토표 (2026-11-24)

상주 에이전트(담당) 19명의 설정·기억을 요약하고, 지울 만한 항목을 후보로 표시했습니다. 체크하거나 답변란에 적어 주시면 그대로 반영합니다.

- 대상: `docs/residents/*.md` 19개(기억 원본), `data/notes.json` 의 분야별 대기 메모(아직 기억에 합쳐지지 않은 메모), `YulGangS/.claude/agents/*.md` 서브에이전트 7개(참고).
- 삭제 후보 기준: ① 서버·빌드·허브 런타임 관련(Unity 클라이언트·아트와 무관) ② 같은 내용 중복 ③ 등록 툴로 대체되거나 사라진 도구 설명 ④ 다른 담당 소관(옮기기 후보) ⑤ 끝난 일·날짜 지난 상태.
- 표기: `[ ]` 를 `[x]` 로 바꾸면 "지움(또는 옮김)", 그대로 두면 "유지". 다르게 처리할 것은 `> 답변:` 줄에 적어 주세요(예: "옮기지 말고 지움", "문장만 줄임").
- **2026-11-24 적용함**(사용자 "이상하거나 쓸데없는 부분은 다 지워"): P1·P2, S1~S4, A1·A2·A4, F3, V1~V3, K1, D1·D2, G1, C1, U1, N1·N2, W1·W3, L1(`hub-clone-test` 프로필 삭제)을 반영했습니다. 담당 밖 항목은 지우지 않고 맞는 담당으로 옮겼습니다. 나머지 후보와 질문 1·3·4(대기 메모)는 그대로 두었습니다. 백업은 `%TEMP%/residents-backup-20261124` 에 있습니다.
- (적용 전 기록) 아직 아무것도 지우지 않았습니다. 기억은 `## 기억` 아래 항목 단위로 고칩니다. 모든 담당의 `## 소개`·`## 핵심` 은 비어 있습니다.

---

## 0. 전체 질문

1. 허브 팀 담당 3명(hub-general·hub-web·hub-other, hub-clone-test 는 삭제함)을 어떻게 할까요? 대부분 허브 서버·화면 내용이지만 Unity 쪽 지식도 섞여 있습니다(hub-general 의 `prefab-dump`·`unity-prefs-read` 사용법과 중첩 프리팹 fileID 규칙, 아래 H4. hub-web 의 YulGangS 전투 2줄은 일반스킬로 옮김(W1)).
   - [ ] (가) 그대로 둠 — 허브를 계속 직접 고칠 때 필요 **(추천: 허브 작업을 계속 맡길 거면 유지)**
   - [ ] (나) hub-other 만 지우고 나머지는 유지
   - [ ] (다) 허브 서버·화면 항목만 비움(H4 는 남김)
   > 답변:
2. 오프라인 컴파일 수동 절차(csc.dll 경로·rsp 만들기·`unity-bridge.sh 없음`·AINode CS0507)가 담당 7곳에 흩어져 있습니다. 지금은 등록 툴(`unity-offline-compile`, `combat-*-offline-compile`, `content-*-offline-compile`)이 이 일을 합니다.
   - [ ] 툴이 대신하는 절차(csc 경로·rsp 생성·perl·python 스텁·unity-bridge.sh 없음)만 지우고 "검증은 `<담당 툴>` 로" 한 줄로 바꿈. 툴이 못 하는 조건은 남김 **(추천)**
     - 남길 조건 예: 스킬툴은 런타임(Assembly-CSharp)을 새로 빌드한 dll 로 Editor 를 컴파일해야 함. `unity-offline-compile` 은 런타임 빌드가 실패하면 Library 의 옛 dll 을 참조하므로(`tools/unity-offline-compile/run.js:242-243`) "런타임 에러 0 확인 후 Editor 결과를 봄" 조건이 필요(K1). 수집 C4 의 asmdef 참조 주의도 같은 종류
   - [ ] 그대로 둠
   > 답변:
3. 로컬라이징 CSV 원본(`01_YGS_언어 산출.xlsm` → CSV, `(NULL) 키`·`Empty` 표시) 설명이 5곳(PVP·수집·파티·무쌍·테이블)에 반복됩니다.
   - [ ] 테이블 제너레이터 담당에 아래 4가지를 합친 한 묶음을 먼저 만들고, 각 담당의 같은 줄은 지움 **(추천)**. 지금 테이블 담당에는 `Empty` 동작만 있어서 합치지 않고 지우면 나머지 셋이 사라짐
     - xlsm 원본 경로(`YGSTable/Excel/01_Table/01_YGS_언어 산출.xlsm`)와 CSV 두·세 벌 위치(PVP·무쌍·파티)
     - 테이블에 없는 키는 `LocalizingManager.cs:274` 가 `(NULL) 키` 로 표시(PVP·수집)
     - `Empty` 는 그대로 반환(테이블·파티)
     - 포맷 전용 키(`{0}s` 등)는 미번역 언어에도 포맷 문자열을 넣어야 함(파티 고유)
   - [ ] 그대로 둠
   > 답변:
4. 빈 프로필: `other`(YulGangS 기타, 기억 0줄·대기 메모 40개), `hub-other`(허브 기타, 기억 0줄·대기 메모 40개 + YulGangS 쪽 21개), `c-a22e81` 주간보고 담당(기억 0줄·대기 메모 없음).
   - [ ] 주간보고 담당 삭제. 단 reportsa 서브에이전트가 대신한다고 보기는 어려움: 정의서가 "이 폴더의 `template.html`"(`YulGangS/.claude/agents/reportsa.md:79`)을 쓰는데 그 폴더에 파일이 없어 지금 그대로는 렌더 단계가 막힐 수 있음. 주간보고를 계속 쓸 거면 template.html 을 먼저 복구하고 판단
   - [ ] 기타 담당의 대기 메모를 주제별 담당으로 나눠 옮김(친구·문파·채널 메모가 많아 "소셜" 담당 신설 후보) **(추천)**
   - [ ] 기타 담당의 대기 메모를 모두 버림
   > 답변:
5. 키워드가 비어 있어 자동 분류에 잘 안 잡히는 담당: 패시브스킬·PVP·수집·테이블 제너레이터. 키워드를 제가 채울까요?
   - [ ] 채움 **(추천)**
   - [ ] 그대로
   > 답변:

---

## 1. 컨텐츠 팀

### 1-1. 파티 담당 (`content-party`, 기억 21줄, 대기 메모 35개)
요약: 파티 슬롯 레벨 반영(`PartyManager.SetMemberLevel`, `EntityLevelUpNoti.entityID` 변환), `UIWindowParty.Show` 재호출 함정, 내 캐릭터 레벨업 이벤트 구독 패턴. 기공 프리셋 추가(RMI·UI) 내용이 섞여 있음.
- [ ] P1 [④] 기공 프리셋 추가 RMI·UI 흐름(핵심 파일 1·2번째 줄), 프리셋 응답 판별 관례, `PassiveSkillView` 구독·`PassiveSkillModel` 5초 함정 — 패시브스킬 담당으로 옮김
- [ ] P2 [③] 검증 방법 "ProjectReference 추가해 참조 400개", "python 스텁이라 grep·sed 로 rsp 생성", "Tools/unity-bridge.sh 없어 Roslyn 으로" — `content-party-offline-compile` 툴로 대체
- [ ] P3 [②] 관례 "LocalizingTextTable 3벌(CRLF·BOM)…", 함정 "Empty 는 그대로 반환" — 질문 3과 같이 처리
- [ ] P4 [①] 검증 방법 "허브 파일 존재 판정은 YulGangS/ 접두 경로로" — 허브 실행 방식 설명
> 답변:

### 1-2. 수집 담당 (`content-collect`, 기억 22줄, 대기 메모 30개)
요약: 자동 분해 판정(`IsAutoSalvageTarget`), 도감 요청·응답 흐름, 등록 불가 조건·정렬 그룹, 응답 대기 잠금(10초), 영옥 경고·창 재사용 회차 함정.
- [ ] C1 [②] 함정 "Git Bash sed -i 가 CRLF 를 LF 로" — 사운드 담당과 중복. 유니티 일반 담당 한 곳으로 모음
- [ ] C2 [②] 함정 "중첩 프리팹 fileID = XOR…" — hub-general 에도 있음, `prefab-dump` 툴이 처리
- [ ] C3 [②] 함정 "프리팹 글자 로컬라이즈 m_StringKey·(NULL) 키" — 질문 3
- [ ] C4 [③] 검증 방법 "unity-offline-compile 은 지정 안 한 asmdef 를 Library dll 로 참조" — 툴 사용 주의라 유지할 만함(지울지 선택)
> 답변:

### 1-3. 펫 담당 (`content-pet`, 기억 12줄, 대기 메모 14개)
요약: 펫 객체 파일 분할, `PetTable` Useable 필터(partial), 영물 시전 requestID·대기 수 짝짓기 함정, `ExWhere` null 반환.
- [ ] T1 [④] 함정 "몬스터 사망은 HP 0 피해 통보만으로 IsDead" — 전투 쪽(대미지계산공식) 소관
- [ ] T2 [②] 핵심 파일 "Unity CSV 는 Assets/DataTable/CSV, DataGenerator 로 맞춤" — 테이블 제너레이터 담당과 중복
> 답변:

### 1-4. 무쌍 담당 (`c-8tbz35`, 기억 17줄, 대기 메모 13개)
요약: 무쌍 스캔 연출은 극한 회피·튜토리얼 대시 전용(패리 아님), 교대 버튼·교대 쿨타임 함정, 스캔 설정 팝업 라벨 키.
- [ ] M1 [②] 핵심 파일 "로컬라이징 원본 xlsm → CSV", 함정 "프리팹 키 순서 바꿔도 CSV 문구가…" — 질문 3
- [ ] M2 [④] 핵심 파일 "스캔 설정 팝업 UIPopupScanSetting" — PVP 담당과 중복(스캔 설정은 PVP 기능)
- [ ] M3 [②] 함정 "MT_SZScan 머티리얼… 실제로 켜는 건 컴포넌트" — 유지 추천(아트 관련)
> 답변:

## 2. 전투 팀

### 2-1. 일반스킬 담당 (`combat-skill`, 기억 20줄, 대기 메모 40개 상한)
요약: 대시·회피·패리 패킷 송신 경로, 대시 FOV 복구 함정, 서버 Ans 대기 잠금, 버프 툴팁 여는 경로, CombatCore 바인딩·플러그인 교체.
- [ ] S1 [②④] CombatCore 핵심 파일 2줄·함정 2줄(ApiVersion·v5 Matchup)·검증 방법 2줄(SHA·.so 디스어셈블) — 대미지계산공식 담당과 겹침. 한쪽으로 모음
- [ ] S2 [⑤] 함정 "2026-11-17 Windows v5, Android v4" — 공식 담당은 ABI v6 이라 적혀 있어 서로 다름(날짜 지난 값)
- [ ] S3 [④] 함정 `TutorialManager.TryStart` 보류, `InputEX.CursorLock`, `PopupManager.IsAnyWindowPopupOpen` — 스킬과 무관. 유니티 일반 담당으로 옮김
- [ ] S4 [③] 검증 방법 "번들 Roslyn… QualityManager.cs·LauncherEditorFunction.cs --add" — `combat-skill-offline-compile` 툴로 대체(툴이 이미 처리하는지 확인 필요)
> 답변:

### 2-2. 패시브스킬 담당 (`combat-passive`, 기억 20줄, 대기 메모 38개)
요약: 기공 상세 버프 칸 클릭·툴팁 Desc 흐름·다음 레벨 강조, 현재/다음 옵션 짝짓기 규칙, 프리셋 드롭다운·`PASSIVE_SKILL_PRESET_MAX` 원본 불일치 함정.
- [ ] A1 [③] 검증 방법 "`unity-clone-test --edit …` 로 확인" — 클론테스터는 비활성(inactive)·사용자 요청 때만 사용
- [ ] A2 [③] 검증 방법 "csc.dll·rsp -out 은 C:/ 형식, unity-bridge.sh 없음" — `combat-passive-offline-compile` 로 대체
- [ ] A3 [④] 함정 "몬스터 CombatRank", "몬스터 피격 HP 는 서버 확정" — 대미지계산공식 담당 소관
- [ ] A4 [④] 핵심 파일 "공격 스킬 시간 배율 BeginCastTimeScale", "서버 전투 스탯 ApplyServerStats" — 일반스킬 또는 공식 담당 소관
> 답변:

### 2-3. 대미지계산공식 담당 (`combat-formula`, 기억 21줄, 대기 메모 8개)
요약: 대미지 폰트 에셋·색 세트·슬롯 판정 우선순위, 수집 효과 Formula 레이어와 전투력 합산, CombatCoreC DLL 교체·ABI 검증.
- [ ] F1 [⑤] 함정 "회피·도트는 아직 슬롯 지정 안 됨(작업은 중단된 상태)" — 다시 할 계획이 없으면 지움
- [ ] F2 [⑤] 함정 "Android libCombatCoreC.so 는 2026-08-18 빌드 그대로" — 지금도 맞는지 확인 필요
- [ ] F3 [③] 검증 방법 "오프라인 Roslyn 컴파일 시 -out 은 Assembly-CSharp.dll 이름…" — `combat-offline-compile` 로 대체
> 답변:

### 2-4. PVP 담당 (`combat-pvp`, 기억 21줄, 대기 메모 32개)
요약: 필드 PvP 스캔 설정 저장, MMO·무쌍 스캔 프리팹 구분, `UtilEffect.PlayScreenScan` 공통 진입점, 시간 기준(unscaledTime), 스캔 연출 재사용·소유 확인.
- [ ] V1 [①] 함정 "Codex 검토가 AgentHubPG 폴더에서 실행되면 YulGangS 파일을 못 읽음" — 허브 실행 설정 문제
- [ ] V2 [②] 함정 LocalizingTextTable 같은 문장 2줄 반복 + (NULL) 키 — 질문 3
- [ ] V3 [③] 검증 방법 "%TEMP%/ygs_compile/mkrsp.pl", "NetCoreRuntime/dotnet.exe 로 csc 실행" — 툴로 대체(`unity-offline-compile` 실행 줄 1개만 남김)
- [ ] V4 [②] 함정 "Constants.cs 는 YGSTable Output 과 이미 다름" — 테이블 제너레이터 담당과 중복
> 답변:

### 2-5. 스킬툴 담당 (`combat-skilltool`, 기억 8줄, 대기 메모 35개)
요약: 스킬툴 캐릭터 소환 경로와 `ApplyPrefabWorldScale` 크기 보정, 기준점 scale 함정.
- [ ] K1 [③] 검증 방법 중 "unity-bridge.sh 없어 csc.dll…" 의 경로 부분, "AINode CS0507", "perl 스크립트는 Write 도구로" — 툴로 대체. 단 "새 공개 멤버가 보이게 Assembly-CSharp 를 먼저 빌드한 뒤 그 dll 로 Editor 를 컴파일" 조건은 남김(질문 2 참고)
> 답변:

## 3. 유니티·테이블 팀

### 3-1. 유니티 일반 담당 (`unity-general`, 기억 5줄, 대기 메모 1개)
요약: ParrelSync 클론이 DLL 을 잠금, 에디터 켠 채 pull 시 `unable to unlink`, Addressables 실패 핸들 차이, 어드레서블 폴더 엔트리 방식.
- [ ] U1 [①] 함정 2줄(ParrelSync 클론 DLL 잠금, git pull DLL 실패) — 클론 테스트를 안 쓰면 첫 줄은 불필요
- [ ] U2 [①] 검증 방법 "git merge-tree 로 충돌 미리 확인" — git 작업 요령(클라이언트와 무관)
> 답변:

### 3-2. 네트워크/패킷 담당 (`c-94d27e`, 기억 12줄, 대기 메모 2개)
요약: Zone RmiID 는 IDL 순서라 패킷 삭제 시 밀림, `TableDeserializer` vtable 함정, 수신 경로·RmiID 매핑 위치.
- [ ] N1 [②] "Zone RmiID… 함께 재생성" 같은 내용 3줄(함정 2·관례 1) → 1줄로
- [ ] N2 [②] "TableDeserializer vtable…" 같은 내용 3줄 → 1줄로
- [ ] N3 [①] 함정 "git 저장소 루트는 YulGangS/" — 허브 실행 위치 설명
- [ ] N4 [①] 검증 방법 "git diff -w 로 공백 변경 확인" — git 요령
> 답변:

### 3-3. 사운드 담당 (`c-13p9e8`, 기억 11줄, 대기 메모 0개)
요약: Sonity 경유 재생, 파라미터 전달 경로, 스킬 사운드 속도 반영 지점, 믹서에 Pitch Shifter 없음.
- [ ] D1 [②] 함정 "Git Bash sed -i CRLF" — 수집 담당과 중복(질문: 유니티 일반으로 모음)
- [ ] D2 [③] 검증 방법 "unity-bridge.sh 없음, Roslyn csc, AINode CS0507" — 툴로 대체
> 답변:

### 3-4. 테이블 제너레이터 담당 (`table-gen`, 기억 20줄, 대기 메모 16개)
요약: Edit_Yaml_Cli 위치·인자, 표 Load 등록 위치, enum·Constants 생성 경로, ClassGenerator 가 Output 전체를 덮는 함정, CSV enum 파싱 실패.
- [ ] G1 [③] 검증 방법 "Unity Roslyn csc… AINode 를 protected override 로" — 툴로 대체
- [ ] G2 [①] 함정 "Constants.txt 바꾸면 서버 상수도 ClassGenerator_Server.bat" — 서버 쪽이지만 "사용자에게 안내" 규칙이라 유지 추천
- [ ] G3 [⑤] 관례 "FIELDPVP 스캔 자동 주기 상수" — PVP 담당 소관
> 답변:

## 4. 허브 팀 (대부분 기준 ① 후보 — 질문 1 답에 따름. H4·W1 은 Unity 지식이라 따로 판단)

### 4-1. 일반 담당 (`hub-general`, 기억 23줄, 대기 메모 40개 상한)
요약: 되묻기·모델 기본값·툴 등록 구조, `prefab-dump`·`unity-prefs-read` 사용법, 서버 재시작 함정, 문서 작성 검증 규칙.
- [ ] H1 [①] 서버 내부 줄(clarify.js, latest-models, role-models, tools-registry project "*", codex-cost 단가, 짧은 지시 글자 수, Codex 샌드박스 HKCU) — 허브 개발 때만 필요
- [ ] H2 [⑤] 함정 "migrate-hub-categories.js --apply 재실행 금지" — 일회성 끝남
- [ ] H3 [①] 함정 "'질문 방식' 규칙이 CLAUDE.md 3곳" — 규칙 고칠 때만 필요
- [ ] H4 `prefab-dump`·`unity-prefs-read` 사용법 4줄 — Unity 작업에 쓰이므로 유지 추천(지울지 선택)
> 답변:

### 4-2. UI 담당 (`hub-web`, 기억 19줄, 대기 메모 25개)
요약: 허브 웹 화면(새 작업 폼 되묻기·첨부·변경파일 탭·모델 드롭다운) 함정과 헤드리스 Chrome 검증법.
- [x] W1 [④] (일반스킬로 옮김) 함정 첫 2줄(YulGangS `EntityUseSkillNoti`, `FormulaComponent.GetSignedCombatStat`) — 허브 화면과 무관, 전투 담당으로 옮김
- [ ] W2 [①] 나머지 허브 화면 항목 전부 — 질문 1
- [ ] W3 머리말 `paths` 에 설명 문장이 들어가 있고 "React 18", "Astryx 설치되기 전에는 import 하지 않음"(지금은 설치됨) — 경로만 남기게 정리
> 답변:

### 4-3. 클론테스터 담당 (`hub-clone-test`, 기억 7줄, 대기 메모 0개)
요약: 클론 테스트는 요청 때만, 툴 등록 2곳 맞추기, testCommand 비어 있음. 툴 `unity-clone-test` 는 지금 inactive.
- [x] L1 담당 프로필 통째로 삭제 — 적용함(2026-11-24)
> 답변:

### 4-4. 기타 담당 (`hub-other`) / YulGangS 기타 담당 (`other`)
요약: 둘 다 `shared: true`, 기억 0줄. 대기 메모만 쌓여 있음.
- `other` 대기 40개 주제: 친구·문파·파티 캐릭터 요약 패킷(약 14개), 이펙트 번호(4), 버프·상태이상·모듈(7), 네트워크 암호화·소켓(4), 주간보고(2), 오프라인 컴파일(3).
- `hub-other`(허브) 대기 40개: 허브 서버 구조(약 20개) + YulGangS 스킬·키매핑·클론 테스트(약 20개) 섞임.
- `hub-other`(YulGangS 쪽) 대기 21개: 예전 agent-hub 런타임, 보안 분석(libsodium·ACTk), CombatCore v5.
- [ ] O1 `other` 메모를 주제별 담당으로 옮기고 친구·문파는 새 "소셜" 담당 신설 — 질문 4
- [ ] O2 `hub-other` 두 곳 메모 중 허브·agent-hub·클론 테스트 관련은 버림
- [ ] O3 YulGangS 스킬·키매핑·CombatCore 메모는 해당 담당(일반스킬·공식)으로 옮김
> 답변:

### 4-5. 주간보고 담당 (`c-a22e81`, 기억 0줄)
- [ ] R1 삭제 — 질문 4. reportsa 는 `template.html` 이 없어 그대로는 대체가 안 될 수 있음(같은 내용의 대기 메모가 `other` 에도 있음)
> 답변:

---

## 5. 서브에이전트 (참고, `YulGangS/.claude/agents`)

상주 담당과 별개로 작업 중 불러 쓰는 정의서입니다. 지울 것만 체크해 주세요.
- [ ] docsa — 문서 작성·검수(docs·tasks·results 쓰기)
- [ ] findsa — 코드·에셋·GUID·테이블 위치 찾기(읽기 전용)
- [ ] reportsa — 주간 업무보고 HTML (정의서가 쓰는 template.html 이 같은 폴더에 없음)
- [ ] scenesa — 씬·프리팹 참조 점검(읽기 전용)
- [ ] tablegensa — Edit_Yaml_Cli 로 표 yaml 편집
- [ ] tablesa — 테이블 정합성 검증(읽기 전용)
- [ ] testsa — C# 코드 정리·검증 게이트
> 답변:
