---
id: combat-pvp
name: PVP 담당
team: 전투
project: YulGangS
order: 9
keywords: 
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
- 스캔 설정은 FieldPvPScan.Setting(FieldPvPScan.cs:19)을 캐릭터별 Local.Data JSON(FIELDPVP_SCAN_SETTING)으로 저장하며, 필드 기본값은 저장값이 없는 캐릭터에만 적용됨
- MMO PvP 스캔은 FieldPvPScan.cs:183 이 Cameras/SZProcessingScan_MMOField.prefab 을, 무쌍 SimryuComponent.cs:306 은 Cameras/SZProcessingScan.prefab 을 UtilEffect.PlayScreenScan 으로 재생함(서로 다른 프리팹)
- 화면 스캔 연출은 `YulGangS/Assets/Scripts/Effect/UtilEffect.cs`의 `PlayScreenScan(Vector3, string address)`가 공통 진입점이며, FieldPvPScan(`Assets/Scripts/FieldPvP/FieldPvPScan.cs`)과 SimryuComponent가 함께 쓴다.
- 스캔 셰이더 컴포넌트는 `YulGangS/Assets/_Art/URP_Sader/URPScanSader/Scripts/URP_SZProcessingScan.cs`이며, MMOField 스캔 프리팹은 `SZProcessingScan_MMOField`이다.
- 스캔 설정 팝업 문구는 Assets/UI/Prefabs/Popup/UIPopupScanSetting.prefab 의 TMP m_StringKey 로 지정함. 협객 대상 BtnGroup/1~6 은 ScanOption_Player_Text_001~006, 몬스터 대상 LayoutGroup/3,2,1 은 Monster_Normal/Elite/Boss
- 전투 모드 설정 팝업은 Assets/UI/Prefabs/Popup/UIPopupCombatModeSetting.prefab 이며 TMP 컴포넌트의 m_StringKey 로 로컬라이징 키를 지정함(CombatMode_* 묶음)

### 관례
- FieldPvPManager 시간 기준은 Time.unscaledTime(교전 상태·모드 잠금·스캔 Tick)이고 자동전투는 Time.time 을 씀. 제한 시간 판정은 `Time.unscaledTime - 시작시각 >= 상수_SEC` 형태
- FieldPvPManager.Update(FieldPvPManager.cs:815-820)가 매 프레임 Scan.Tick·Chase.Tick·UpdateAlertPopup 순서로 호출함
- 스캔 연출 속도·최대 반경·페이드 시간은 코드 인자로 넘기지 않고 프리팹에 들어 있는 값 그대로 재생한다(사용자가 인자 방식을 명시적으로 제거시켰음).
- 스캔 연출 오브젝트는 연속 클릭 시 쌓이지 않도록 하나만 만들어 재사용하며, 재생 시점은 스캔 시작 때 한 번이다. 버튼 스캔과 자동 스캔 모두 같은 프리팹을 쓴다.

### 함정
- YulGangS/Assets/Scripts/Share/Constant/Constants.cs 는 YGSTable/Output/CS/Constants/Constants.cs 와 이미 달라(COLLECTION_COMPLETE_BONUS_* 추가 등) 재생성 파일을 복사하면 덮어써짐. 상수는 원본(Constants.txt)에서 관리할 것
- UtilEffect 는 재생 중인 화면 스캔 연출을 하나만 추적하고 다른 주소 연출이 재생되면 교체됨. IsScreenScanPlaying 은 주소 비교라 MMOField 연타 방지는 무쌍 스캔 재생에 막히지 않음
- URP_SZProcessingScan.OnDisable은 연출 소유자를 확인해서 처리한다. 오브젝트를 재사용하므로 이 소유 확인을 지우면 다른 호출자의 연출이 끊길 수 있다.
- LocalizingTextTable*.csv(03_Data·Assets/DataTable/CSV 두 벌)는 YGSTable/Excel/01_Table/01_YGS_언어 산출.xlsm 에서 생성되므로 CSV만 고치면 재생성·pull 때 지워짐. 새 키는 xlsm 에 넣을 것
- 로컬라이징 키가 테이블에 없으면 LocalizingManager.cs:274 가 '(NULL) 키' 문자열을 화면에 표시함. 프리팹 키를 먼저 바꾸면 테이블 추가 전까지 이 표기로 보임

### 검증 방법
- Unity 에디터 없이 컴파일 검증: AgentHubPG 폴더에서 `node tools/unity-offline-compile/run.js C:/Users/Admin/Documents/YulGangS/YulGangS URP_Sader Assembly-CSharp` 실행, 종료 코드 0과 어셈블리별 에러 0이면 성공.
- 연출 동작(버튼 스캔·자동 스캔·심류 연출이 프리팹 값대로 나오는지)은 오프라인 컴파일로 확인할 수 없고 Unity 에디터에서 직접 실행해야 한다.
