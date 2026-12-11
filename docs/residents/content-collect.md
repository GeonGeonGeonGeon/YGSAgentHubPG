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
- 자동 분해 판정은 InventoryManager.IsAutoSalvageTarget 하나이며 SalvageInventory·AutoSalvage·QuickEquipAcquired 3곳이 공용으로 씀. 수집대상 설정은 IsAutoSalvageIncludeCollection(체크=수집 미등록도 분해)임.
- 도감 정보 요청은 CharacterNetwork.cs:222 에서 접속 시 보내고, 응답은 ContentsNetwork.cs:284 근처에서 슬롯별 등록량을 CollectionManager 에 채움(수신 때 기존 등록량을 비우고 다시 반영).
- stub.CollectionInfo_Start 는 TutorialList_Start 와 달리 (HostID, CollectionInfoStartAns) 를 통째로 받음(Contents_generated_rmi_node_Client.cs:942). 표에 없는 slotIndex 거르기는 CollectionItemTable.TryGet2(Index 가 key2)로 함.
- CollectionManager.IsUnregisteredTarget(아이템 Index)은 그 아이템을 받는 슬롯(TargetIndex 별 캐시) 중 등록량이 NeedAmount 미만인 것이 하나라도 있으면 true 이고, 강화 단계는 보지 않음.
- 수집 슬롯 상태·등록 판정은 CollectionSlotState.cs: 등록 불가는 착용·잠금·분해 예약이며 GetRegisterableAmount·FindRegisterItemKey 가 이를 제외하고 센다(:201-205).
- 수집 목록 정렬 보유 판정은 CreateTargetOwnershipGetter(CollectionSlotState.cs:91-99)가 맡고 착용 장비만 건너뜀. 잠금 장비는 보유로 세고, 분류는 CollectionManager.cs:481-485(일치·불일치 장비 없으면 NotOwned).
- 수집 송신은 NetworkManager.instance.GetSubsystem<ContentsNetwork>().SendCollectionInfo/Favorite/Register/Reward 이고, 응답은 CollectionManager.InfoAnswered/RegisterAnswered/FavoriteAnswered/RewardAnswered 이벤트로 발행됨.
- 송신 델리게이트 CollectionSlotActions.SendRegisterRequest(uint 카드 ID, entries)·CollectionRewardDraw.SendRequest 는 ContentsNetwork.RegisterStubDelegates 에서 지정함.
- CollectionRegisterEntry(SlotIndex, ItemKey) 는 UI/Collection/CollectionSlotActions.cs:26 의 Shinzi.UI 네임스페이스에 있고, ContentsNetwork 가 이미 using Shinzi.UI 라 송신 인자로 바로 쓸 수 있음.
- 수집 등록 송신 전 영옥 경고는 UIWindowCollection.RequestRegisterWithRuneWarning(단일·일괄 공통)이 처리하며 UIPopupWarningNotice 를 재사용하고, OnResult 를 SetWarning 보다 먼저 지정해야 함.
- 업스트림 881144416b(2026-11-19)에서 StatType 이 Scripts.CommonEnum 으로 통합됨(CollectionTable.ApplyType 도 CommonEnum, SEnum_Stat.StatType 필드 이름은 그대로). Collection/CollectionManager.cs:21,24 와 UI/Collection/CollectionStatRowBuilder.cs 가 영향받음.
- UICollectionStatItem.cs(guid 5a07b87df164d5fcec18970858ef29d4)가 있고 UICollectionSummaryPanel 은 _statItemTemplate 하나를 씀(UIWindowCollection 프리팹에서 CollectionStatItem 인스턴스를 연결해야 함).
- UIPopupMenu 는 ButtonExtensions 오브젝트 이름을 PopupType 으로 바꾸고, PopupFactory 가 Addressables 주소 Assets/UI/Prefabs/Popup/UIWindow{이름}.prefab 을 열어 루트의 IPopup 을 TryGetComponent 함.
- UIWindowCollection.prefab 루트 자식 이름이 Root 라 IPopup.OnCreate 의 세이프에어리어·BtnClose 자동 연결(이름 검색)이 걸림.
- UIWindowCollection.prefab 의 수집 UI 컴포넌트: UICollectionRewardPanel 은 RewardBox(GO 2604091928604042707)의 7410000000000000004, UICollectionRewardDrawEffect 는 RewardReceive 에 붙음.
- UIWindowCollection.prefab 중첩 프리팹: UIListSlotCollection 5·UIListSlotCollectionCard 5·CollectionStatItem 16·RedDotUI 7·CollectionItem 1.
- CollectionItem.prefab(guid 3ae218c724cc1354dbe097f74ed5c019)은 UIListSlotCollectionCard.prefab(1개)·UIListSlotCollection.prefab(5개)에 중첩되어 있어, 부모에서 UISlotCollectionItem 을 참조하려면 stripped MonoBehaviour 항목이 필요함.
- 수집 프리팹 fileID: CollectionItem 의 UISlotCollectionItem=5284209723000000001, CollectionStatItem 의 UICollectionStatItem=5070000000000000001, 슬롯 줄 UICollectionSlotRow=…011.
- 수집 튜토리얼은 TutorialTable 그룹 1028(Type Collection, QuestAccept 310202003): Hud_Menu→Menu_Collection→Collection_List_01→Collection_Bonus. 메뉴 오픈은 PopupOpenCondition QuestClear 310202002.
- 수집 데이터(Assets/DataTable/CSV) 기준 카드당 슬롯은 최대 5개(CollectionItemTable Index 끝 01~05), Step 은 최대 3개이며 UIListSlotCollection.prefab 의 CollectionItem 5개·ConditionList/Slot1~3 과 일치함.
- ButtonExtensions(Assets/Scripts/Extension/ButtonExtensions.cs:34)의 m_LockGraphic/m_UnLockGraphic 은 IsLock 값에 따라 GameObject 를 켜고 끔. 수집 슬롯 줄의 BtnEnhance·BtnRegister/Disabled 를 여기에 연결하면 비활성 모양을 따로 코드로 처리하지 않아도 됨.
- 아이템 상세(ItemDetail)의 영옥·기본 옵션 줄은 인벤토리 공용 InventoryRuneSlot·InventoryStatSlot 을 붙여 재사용하며 UICollectionSlotInfoPanel 이 직접 채움.

### 함정
- CollectionInfo 수신 전에는 등록량이 비어 있어 수집 대상 장비가 모두 미등록으로 판정됨. 도감 연동 분해 제외는 이 상태에서 안전한 쪽(분해 안 함)으로 동작함.
- 자동 분해 수집대상 설정은 의미가 반대로 구현돼 있던 적이 있음. 설정 항목을 건드릴 때는 저장 경로뿐 아니라 실제 소비처(IsAutoSalvageTarget 조건)와 체크 의미까지 확인할 것.
- FindWonSlotIndex 는 후보가 0개이거나 여러 개면 첫 응답 슬롯 같은 대체 추측을 하지 말고 경고 로그 후 연출을 건너뛰어야 함(다른 아이템 연출 방지, Codex 검증에서 지적됨).
- 클라 등록량이 서버와 어긋나면(예: 수집 정보 재수신 중) 당첨 판정이 틀어지므로 CollectionRewardDraw 는 재수신 중 포상품 요청을 보내지 않음. 완전 보장은 서버가 응답에 당첨 슬롯을 따로 넣어야 가능.
- 프리팹 로컬 fileID 는 int64 범위(9.22e18 이하)여야 함. 9410… 처럼 넘는 값은 Unity long 범위 밖이라 쓰면 안 됨(UIWindowCollection.prefab 은 7410…001~015 사용).
- 중첩 프리팹 stripped 항목 fileID = (원본 fileID XOR PrefabInstance fileID) & 0x7FFFFFFFFFFFFFFF.
- 수집 창을 닫았다 풀에서 같은 인스턴스를 다시 열면 지연 팝업 콜백이 isActiveAndEnabled 검사를 통과하므로, 닫을 때 올리는 _openSession 회차를 비교해 이전 요청을 버려야 함.
- 프리팹 글자 로컬라이즈는 Label 의 TextMeshProExtensions m_StringKey 로 하며, LocalizingTextTable*.csv 10개(Assets/DataTable/CSV, YGSTable/Excel/03_Data)에 없는 키는 LocalizingManager.cs:274 가 '(NULL) 키' 로 보여줌.
- 수집 '특수'(UIGroup 5) 분류는 Enum_Stat.csv 에 행이 없어 안 나옴. MMOInfoUI_Text_009·Collection_Massage_007 키도 표에 없음.
- InventoryModel 저장 필드 IsKeepCollection 은 이름을 바꾸면 기존 저장값이 유실되므로 유지하고, InventoryManager 에서 읽고 쓸 때 반전해 IsAutoSalvageIncludeCollection 과 매핑함(Codex 지적).
- UIListSlotCollection.prefab 루트 RectTransform(8780510699756825191)은 앵커가 점(0,0)이라 sizeDelta.x 가 곧 폭이며, 0 이면 OSA(CollectionCardListView) Awake 가 'reports a zero or negative width' 로 실패함.
- DOTween 은 시작 전(IsInitialized=false) tween 을 Restart 하면 Rewind 안에서 Startup 이 돌아 시작값을 그 시점 위치로 잡음. 같은 오브젝트의 Move+Shake 조합은 첫 재생에서 Restart 하지 말 것(UICollectionRewardDrawEffect.RestartIfPlayed).
- DOTweenAnimation 은 tween 을 Awake 에서 만들고(useTargetAsV3 인 Move 만 Start), DORestart/DOComplete 는 대상 GameObject 에 붙은 tween 전부에 적용됨.
- CollectionItem.prefab 의 CompleteAnim/BG·Image 에는 DOTweenVisualManager(onEnable=Restart)와 DOTweenAnimation(autoPlay)이 있어 등록 연출은 CompleteAnim 을 껐다 켜기만 하면 재생됨.
- UIWindowCollection.prefab RewardReceive 루트 CanvasGroup m_BlocksRaycasts=0 이라 하위 그래픽이 터치를 받지 못함.
- UIWindowCollection.prefab RewardBox 에 VerticalLayoutGroup 이 있어 자식 추가 시 LayoutElement ignoreLayout 필요. 튜토리얼용 TutorialBox 는 7410000000000000101~104.
- UIPopupTutorial.GetTargetButton 은 대상 자신·자식의 ButtonExtensions 를 클릭 대상으로 씀. 패널 전체 강조는 버튼 없는 TutorialBox 자식(강호·시련의탑 방식)이라야 하위 버튼 클릭 없이 넘어감.
- CollectionCardSelection.FavoriteClicked 를 설정하는 곳이 없어 즐겨찾기 송신(ContentsNetwork.SendCollectionFavorite(requiredIndex, isFavorite))이 UI 에 연결되지 않은 상태였음(작업 전 재확인).
- UIWindowCollection.prefab 의 git 원본은 CRLF 이고, Git Bash 의 sed -i 를 쓰면 전체가 LF 로 바뀌므로 줄바꿈을 유지하는 node 스크립트로 고칠 것. 수집 작업 파일이 git 원본으로 세 번 되돌려진 적이 있으니(2026-12-03) 작업 전후 git diff --stat 로 확인할 것.
- 수집 등급 필터(UIWindowCollection.ShowFilteredCards)로 선택 카드가 목록에서 빠지면 ResetSelection 을 불러야 우측 상세의 등급 글자·줄이 남지 않음. 탭 변경은 OnTabChanged 가 따로 ResetSelection 을 부름.

### 검증 방법
- 수집·분해 코드 변경은 unity-offline-compile 로 Assembly-CSharp 에러 0개까지만 확인 가능하고, 실제 동작(Play 에서 미등록 장비 획득 시 분해 여부)은 에디터 실행이 필요해 사용자 확인으로 남김.
- 포상품 연출의 실제 당첨 아이템 일치는 오프라인 컴파일로 확인 불가이며 인게임에서 포상품을 받아 연출 아이템과 등록 슬롯을 비교해야 함.
- 오프라인 컴파일(unity-offline-compile)은 지정하지 않은 asmdef 를 Library 의 기존 dll 로 참조하므로, 로컬에서 바뀐 다른 어셈블리 csproj 를 앞에 같이 넣어야 거짓 에러가 없음.

### 관례
- 정렬 그룹 순서: 장비 보유+강화단계 정확히 일치 → 보유+불일치 → 미보유. 착용 장비는 보유로 세지 않고, 잠금 장비는 등록에서만 제외하며 정렬에서는 보유로 센다.
- 수집 응답 대기 잠금은 CollectionManager.IsAnswerPending/MarkRequestSent(10초 시간 초과)이 공용으로 맡고, 실패 처리는 UIWindowCollection.HandleFailedAnswer(NeedsInfoResync 면 Info 재요청).
- UIWindowCollection.prefab PnlCenter/List/Top/Sorting/<등급> 의 글자색은 Text 의 m_Color·m_fontColor32·m_fontColor 3곳을 같이 바꾸고, 체크색은 CheckBox/Check 의 ImageExtensions m_Color 임. 등급 정렬 키는 Collection_Grade_Option_001(전체)~005.
- 수집 상세(UICollectionSlotInfoPanel) 상단 Top/Grade/BG 는 프리팹 색(검정 50%)을 유지하고 등급색은 TitleText·Grade/Line 만 칠함. Show 에서 아이템이 null 이면 이 둘을 끄고, _rarityBackground 필드는 없앴음.
- 수동 분해 패널(InventorySalvagePanel.cs:323)과 자동 분해 팝업 모두 수집대상 체크=포함 의미로 통일돼 있음.
