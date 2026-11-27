---
id: content-collect
name: 수집 담당
team: 컨텐츠
project: YulGangS
order: 2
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
- 자동 분해 판정은 InventoryManager.IsAutoSalvageTarget 하나이며 SalvageInventory·AutoSalvage·QuickEquipAcquired 3곳이 공용으로 씀. 설정은 UIPopupAutoSalvage 의 IsAutoSalvageKeepCollection 에 저장됨.
- 도감 정보 요청은 CharacterNetwork.cs:222 에서 접속 시 보내고, 응답은 ContentsNetwork.cs:284 근처에서 슬롯별 등록량을 CollectionManager 에 채움(수신 때 기존 등록량을 비우고 다시 반영).
- CollectionManager.IsUnregisteredTarget(아이템 Index)은 그 아이템을 받는 슬롯(TargetIndex 별 캐시) 중 등록량이 NeedAmount 미만인 것이 하나라도 있으면 true 이고, 강화 단계는 보지 않음.
- 수집 슬롯 상태·등록 판정은 CollectionSlotState.cs: 등록 불가는 착용·잠금·분해 예약이며 GetRegisterableAmount·FindRegisterItemKey 가 이를 제외하고 센다(:201-205).
- 수집 목록 정렬 보유 판정은 CreateTargetOwnershipGetter(CollectionSlotState.cs:91-99)가 맡고 착용 장비만 건너뜀. 잠금 장비는 보유로 세고, 분류는 CollectionManager.cs:481-485(일치·불일치 장비 없으면 NotOwned).
- 수집 송신은 NetworkManager.instance.GetSubsystem<ContentsNetwork>().SendCollectionInfo/Favorite/Register/Reward 이고, 응답은 CollectionManager.InfoAnswered/RegisterAnswered/FavoriteAnswered/RewardAnswered 이벤트로 발행됨.
- 수집 등록 송신 전 영옥 경고는 UIWindowCollection.RequestRegisterWithRuneWarning(단일·일괄 공통)이 처리하며 UIPopupWarningNotice 를 재사용하고, OnResult 를 SetWarning 보다 먼저 지정해야 함.
- 즐겨찾기는 UIWindowCollection.OnCreate 에서 _selection.FavoriteClicked=OnFavoriteClicked 로 연결돼 SendCollectionFavorite 를 보냄.

### 함정
- CollectionInfo 수신 전에는 등록량이 비어 있어 수집 대상 장비가 모두 미등록으로 판정됨. 도감 연동 분해 제외는 이 상태에서 안전한 쪽(분해 안 함)으로 동작함.
- 설정값이 저장만 되고 판정 로직에서 안 쓰이는 어긋남이 있었음(IsAutoSalvageKeepCollection). 설정 항목을 건드릴 때는 저장 경로뿐 아니라 실제 소비처까지 확인할 것.
- FindWonSlotIndex 는 후보가 0개이거나 여러 개면 첫 응답 슬롯 같은 대체 추측을 하지 말고 경고 로그 후 연출을 건너뛰어야 함(다른 아이템 연출 방지, Codex 검증에서 지적됨).
- 클라 등록량이 서버와 어긋나면(예: 수집 정보 재수신 중) 당첨 판정이 틀어지므로 CollectionRewardDraw 는 재수신 중 포상품 요청을 보내지 않음. 완전 보장은 서버가 응답에 당첨 슬롯을 따로 넣어야 가능.
- 프리팹 로컬 fileID 는 int64 범위(9.22e18 이하)여야 함. 9410… 처럼 넘는 값은 Unity long 범위 밖이라 쓰면 안 됨(UIWindowCollection.prefab 은 7410…001~015 사용).
- 중첩 프리팹 stripped 항목 fileID = (원본 fileID XOR PrefabInstance fileID) & 0x7FFFFFFFFFFFFFFF.
- 수집 창을 닫았다 풀에서 같은 인스턴스를 다시 열면 지연 팝업 콜백이 isActiveAndEnabled 검사를 통과하므로, 닫을 때 올리는 _openSession 회차를 비교해 이전 요청을 버려야 함.
- 프리팹 글자 로컬라이즈는 Label 의 TextMeshProExtensions m_StringKey 로 하며, LocalizingTextTable*.csv 10개(Assets/DataTable/CSV, YGSTable/Excel/03_Data)에 없는 키는 LocalizingManager.cs:274 가 '(NULL) 키' 로 보여줌.

### 검증 방법
- 수집·분해 코드 변경은 unity-offline-compile 로 Assembly-CSharp 에러 0개까지만 확인 가능하고, 실제 동작(Play 에서 미등록 장비 획득 시 분해 여부)은 에디터 실행이 필요해 사용자 확인으로 남김.
- 포상품 연출의 실제 당첨 아이템 일치는 오프라인 컴파일로 확인 불가이며 인게임에서 포상품을 받아 연출 아이템과 등록 슬롯을 비교해야 함.
- 오프라인 컴파일(unity-offline-compile)은 지정하지 않은 asmdef 를 Library 의 기존 dll 로 참조하므로, 로컬에서 바뀐 다른 어셈블리 csproj 를 앞에 같이 넣어야 거짓 에러가 없음.

### 관례
- 정렬 그룹 순서: 장비 보유+강화단계 정확히 일치 → 보유+불일치 → 미보유. 착용 장비는 보유로 세지 않고, 잠금 장비는 등록에서만 제외하며 정렬에서는 보유로 센다.
- 수집 응답 대기 잠금은 CollectionManager.IsAnswerPending/MarkRequestSent(10초 시간 초과)이 공용으로 맡고, 실패 처리는 UIWindowCollection.HandleFailedAnswer(NeedsInfoResync 면 Info 재요청).
- UIWindowCollection.prefab PnlCenter/Sorting/<등급> 의 글자색은 Text 의 m_Color·m_fontColor32·m_fontColor 3곳을 같이 바꾸고, 체크색은 CheckBox/Check 의 ImageExtensions m_Color 임.
