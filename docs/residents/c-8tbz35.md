---
id: c-8tbz35
name: 무쌍 담당
team: 컨텐츠
project: YulGangS
order: 4
keywords: 무쌍,무쌍모드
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
- 무쌍 화면 스캔 연출(Assets/Cameras/SZProcessingScan.prefab)은 SimryuComponent.ActivePerfectEffect(SimryuComponent.cs:306)에서만 생성되며 ADDRESS_SCANEFFECT 사용처도 이 한 곳뿐이다.
- ActivePerfectEffect 호출처는 CheckPerfectTiming(:282, SkillEventOnAttack:65 극한 회피 판정)과 ExecuteTutorialPerfectDash(:323, 판정 없이 force=true 직접 호출) 두 곳이다.
- 패리 경로는 SkillEventCheckParry:47 → SuccessParry(:77) → ActiveParryMode(:104)이며 패리 카메라와 슬로우존만 실행하고 스캔·안광 이펙트·심류 사운드는 실행하지 않는다.
- 스캔 설정 팝업은 Assets/UI/Prefabs/Popup/UIPopupScanSetting.prefab이며 라벨은 TextMeshProExtensions.m_StringKey(ScanOption_*, Monster_* 키)로 지정하고, UIPopupScanSetting.cs는 초/미터 단위만 런타임 설정한다.
- 로컬라이징 원본은 YGSTable/Excel/01_Table/01_YGS_언어 산출.xlsm이고 Excel/03_Data/LocalizingTextTable*.csv(5개 언어)를 거쳐 Output/CSV·Assets/DataTable/CSV로 복사되므로, CSV만 고치면 다음 산출 때 덮일 수 있다.
- 무쌍 교대절기 버튼은 HUDUI_SAGA.prefab PnlRight/SkillButtons/TagCharacterN/BtnUltimate이며 서브 CharacterInfoUI._UpGauge와 같은 오브젝트라 UP 노출은 CharacterInfoUI.SetCurrentRpValue가 제어한다.
- 교대 버튼 꺼짐 표시는 SkillButtonUI.cs의 SkillButtonInfo.SetTagSwapLock(Tag 분기)이 맡고, SagaUI.cs가 서브 슬롯 CharacterInfoUI.onTagingOutOnSwapChanged를 Tag1/Tag2 버튼에 연결한다(슬롯 0→Tag1, 1→Tag2).

### 함정
- '극한 패리'에 스캔이 붙어 있다고 가정하지 말 것: 스캔은 극한 회피·튜토리얼 대시 전용이다. 패리 때 스캔처럼 보이면 ParryCamera1/2.prefab, ParrySlowzone.asset, HUD 심류 UI를 의심한다.
- MT_SZScan 머티리얼이 URP ForwardRenderer 3종(Low, Medium, Very High)의 풀스크린 패스에 등록돼 있어도 실제로 켜는 건 SZProcessingScan 컴포넌트다.
- 프리팹 키 순서를 바꿔도 CSV 문구가 안 맞으면 버튼 문구가 밀려 보인다(ScanOption_Player_Text_001/002 사례, LocalizingTextTable.csv 4463~4464). CSV에 없는 키는 라벨이 빈칸이나 키 이름으로 보일 수 있다.
- 교대 쿨타임은 나간 캐릭터 자신의 SkillController에 TagInIdle로 걸리고(StartCoolTime TagOut 분기) CharacterTagState.cs:88의 CopyCoolTime은 주석 처리돼 공유되지 않으므로, 스킬 중 교대하면 퇴장이 끝나야 쿨타임이 시작된다.
- KeyCommandComponent.HandleTag는 현재 메인 캐릭터 기준으로 쿨타임을 확인하므로 들어올 서브 캐릭터의 교대 쿨타임은 입력 단계에서 막지 않는다.
- Tag 버튼은 _Off가 켜지면 하위 Disable 아래 Cool(게이지)·CoolTime(숫자)이 함께 보이고 OnCoolTimeEnd는 게이지를 최댓값으로 채우므로, 쿨타임 없이 _Off만 켤 땐 CoolTimeUI.SetActiveAll(false)로 숨겨야 한다.

### 검증 방법
- 스캔 프리팹·스크립트의 GUID(e488f302…, cfce1d66…)는 프리팹·asset·playable·씬 어디에서도 자기 외에 참조되지 않으므로, 스킬 타임라인이나 카메라 프리팹에서 띄우는 경로는 없다.
- 로컬라이징 키 변경 후엔 프리팹 m_StringKey와 CSV 키·문구 행을 대조하고, 프리팹 diff와 CRLF 유지 여부를 확인하며, 문구 표시는 Unity 플레이 모드에서 확인해야 한다.
- 교대 버튼 UI 변경은 content-musang-offline-compile(csc)로 컴파일 오류·경고만 확인되고, 스킬 중 교대 시 게이지 없이 꺼지는지·쿨타임으로 넘어가는지는 무쌍맵 Play에서 확인해야 한다.

### 관례
- 라벨 로컬라이징 키 변경 요청에서 CSV 수정 금지 지시가 있으면 프리팹의 m_StringKey만 바꾸고, 문구·키 추가는 기획 몫으로 보고서 남은 문제에 적는다.
