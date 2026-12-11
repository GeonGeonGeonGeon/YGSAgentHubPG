---
id: content-party
name: 파티 담당
team: 컨텐츠
project: YulGangS
order: 1
keywords: 파티,party,사가,파티원,초대
paths: YulGangS/Assets/Scripts/Party, YulGangS/Assets/Scripts/UI/SagaParty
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
- 파티 슬롯 레벨은 PartyMemberStatusNoti 외에 ZoneNetwork.OnCharacterLevelUpNotify·OnEntityLevelUpNotify 에서 PartyManager.SetMemberLevel 로도 반영됨(PartyManager.cs:334)
- 파티 슬롯 내 레벨은 UIListSlotParty.cs:120·UIListSlotPartyWindowMember.cs:101 에서 LocalCharacter.MyCharacter.EntityLevel 로 표기하고, 로컬 캐릭터가 없으면 파티 정보 레벨을 씀
- 다른 파티원 HUD HP 게이지는 PartyChannelMemberNoti.vitalList(같은 채널, 바뀐 대상만)로만 갱신됨(PartyNetwork.cs:658→PartyManager.cs:335→MMOPartyUI.cs:268→UIListSlotParty.cs:179)
- 본인 파티 슬롯 HP는 HudEvent.HP 를 받아 로컬 ResourcePoint 로 다시 그림(UIListSlotParty.cs:168, MMOPartyUI.cs:209). 부활하면 PlayableCharacter.Resurrect → SetResourcePoint 에서 이벤트가 발행됨
- MMOPartyUI.prefab Lobby/AffiliationPanel/Title/Detail/On/ButtonList 버튼 키: BtnCurrent PartySettingUI_Text_003, BtnWithdraw Guild_Leave, BtnSetting Guild_Manage(HUDUI.prefab 오버라이드 없음)
- MMOPartyUI.prefab Lobby/UserSelectMenuPopup/Contents/BtnInformation·BtnExpulsion·BtnDelegate/Text 는 m_StringKey 가 비어 있고 MMOPartyUI.cs 도 문구를 넣지 않아 하드코딩 상태(유저 정보·내보내기·파티장 위임)
- 모집 슬롯 제한 색은 UIListSlotPartyRecruit.cs 직렬화 필드 _limitMetColor·_limitNotMetColor 를 SetLimitColor 가 적용함(프리팹에 값 없으면 코드 기본값). 프리팹 UIListSlotPartyRecruit.prefab 은 Information/Option/{Level,CombatPower}/Limit 아래 Icon·LimitText·IconUp 3개이고 기본색은 레벨 하늘(0.271,0.953,0.878)·전투력 붉은(1,0.671,0.573)
- 초대 팝업 후보는 UIPopupPartyInvite.ApplyDirectCandidates(:290)에서 구성, 친구 탭은 진입 시 FriendHome.RequestFriends 후 FriendsChanged 로 다시 그림
- 파티 초대 수락창은 UI/Prefabs/Popup/UIPopupPartyInvitation.prefab(HUDUI.prefab 에 중첩, m_StringKey 오버라이드 없음). 키: 본문 PartyInvitePopUpUI_Text_001·_002, 수락 Accept, 거절 Friend_Deny
- 파티 창 멤버 전투력은 UIListSlotPartyWindowMember.GetCombatPower(:92)가 내 캐릭터면 로컬 전투력, 다른 파티원이면 PartyMemberData.CombatPower(파티 정보 수신 값)만 씀
- PartyNetwork.OnPartyInfoChangeNoti(:208-214)는 내 파티와 ID 가 다른 알림을 무시하되 내가 대상인 Join 은 항상 반영함. 초대 수신은 가입 중에도 막지 않음(:548)
- 파티 주기 변동 상수는 Scripts.Constants.PARTY_*(Share/Constant/Constants.cs:300-313, Obscured 타입·non-const)이고 PartyDefines(PartyModel.cs:7)엔 MAX_MEMBER·TITLE_MIN/MAX_LENGTH·RESPONSE_TIMEOUT 만 있음
- 파티 컨텐츠 해금은 PopupOpenConditionSettings.asset 의 _partyUIQuestIndex 하나로 HUD MMOPartyUI 를 숨김(HUDUI.cs:384). 결의(파티) 창은 MMOPartyUI.cs:463 OpenPartyWindow 로만 열리고 UIPopupMenu·MMOUI 에는 Party 버튼이 없음
- 모집 목록 새로고침 남은 시간 TimeText 는 UIWindowArena 와 같은 Chat_Cooltime 키를 코드에서 넣음(UIWindowParty.cs:61). 프리팹에는 키 없음
- UIWindowParty.OnPartyRequestFailed(:242)는 PartyApplyCancel 실패 시 _waitingRequestPartyKey 해제 후 에러 팝업. Recruit 이벤트는 RefreshRecruitParties 로 버튼 재표시(:199)
- HUD 파티 슬롯 블라인드(UIListSlotParty Blind, 검정 a0.7)는 !IsConnected || PartyManager.IsOtherChannel 일 때 켜지며, IsOtherChannel 은 내가 콘텐츠 안(IsMyInContent)이면 다른 파티원 전원을 참으로 판정함
- MMOPartyUI 는 HUDUI.RefreshPartyUI 에서 MMOTown·MMOField 에서만 켜짐(IsMMOModule && !IsMMODungeonModule)
- 무쌍(사가) 던전은 MMO 서버 DungeonEnter/Leave(DungeonSession.SendEnterReq, DungeonNetwork) 경로이고 복귀는 MapManager.MoveMMOZone→CharacterEnterZone. 이 경로엔 파티 상태 갱신이 없어 내 InContent 는 PartyMemberStatusNoti 로만 바뀜

### 관례
- 내 캐릭터 레벨업 UI 갱신 패턴: EntityManager.instance.RegisterEvent(TargetType.Local, handler) 후 args.Execute == ExecuteType.LevelUp 필터(MMOPartyUI.cs:216, UIWindowParty.cs:234, MMOUI.cs:218)
- 내 캐릭터 변경은 서버가 나에게 패킷을 보내지 않으므로 파티 데이터를 건드리지 말고 내 화면 표기만 바꾼다. 다른 파티원 데이터 문제는 서버 소관이라 results/ 에 보고서로 남김
- LocalizingTextTable{,CH,EN,JA,TW}.csv 는 Excel/03_Data·YGSTable/Output/CSV·Assets/DataTable/CSV 3벌(CRLF·BOM). 기획이 관리해 커밋 전 되돌려질 수 있으니 키 추가는 목록을 기획에 전달
- PopupType(_AutoGen/Enum/PopupTypes.cs)은 값 미지정 enum 이라 설정 에셋의 _popupType 숫자는 선언 순서(0부터)로 이름을 맞춰야 함(예: Party=96, PartyCreate=93)
- UIDebugger.cs 의 [DebugCommand] Party·PartyCreate·PartyCurrent·PartyFilter 는 해금 검사 없이 OpenPopup 을 바로 부르므로 해금 경로 분석에서 제외해야 함
- 입력칸 placeholder 처럼 코드가 채우는 문구는 OnOpen 에서 SetPlaceholder 로 넣고 프리팹 m_StringKey 는 비워 둠(UIPopupPartyFilter 레벨 입력칸이 '{LEVEL_MIN} {More}' 사용). 키가 있으면 RefreshText 가 덮어씀
- 파티 모집 탭 키(UIWindowParty.prefab Pagination): 전체 InventoryMain_Text_002, 일반 Rarity_Normal, 사냥 PartySetUI_MainTagText_001, 보스 _002, 비경 Realm. UIPopupPartyCreate.MAIN_TAG_OPTIONS(:99-106)와 같은 키
- UIPopupPartyCreate.prefab Limit/Level·CombatPower/Contents/Active/Text 는 ValueText 로 연결돼 UIPopupPartyCreate.cs:483 에서 덮어쓰므로 키가 비어 있어도 정상. 같은 경로의 InputField (TMP)는 m_IsActive 0 이고 LimitWidget 도 참조하지 않아 placeholder 로컬라이징 대상이 아님
- UIPopupChat.prefab Side/Category/PartyTab/NameText '파티'만 키가 없음(다른 탭은 ChatUI_Channel_* 키). 키 Party 는 LocalizingTextTable.csv:567 에 있음

### 함정
- EntityLevelUpNoti.entityID 는 엔티티 ID 라 파티 charKey 와 다름. PlayableCharacter.EntityCharKey 로 변환해야 함(ZoneNetwork.cs:607)
- UIWindowParty.Show(:252)는 _recruitTab/_myPartyTab.isOn 을 바꿔 onValueChanged 리스너(:99-100)가 Show 를 다시 부름. Show 안 1회성 처리는 토글 설정 전에 판정·기록해야 중복 안 됨
- CharacterDisplayController.LoadCharacterModel(:119)은 같은 주소 모델이면 재로드 안 함. 레벨업 갱신 시 모델은 다시 불러오지 말고 슬롯만 다시 그리면 됨
- UIWindowParty.prefab 텍스트는 TextMeshProExtensions.m_StringKey 로 로컬라이징하며 OnEnable 마다 덮어씀. 코드가 포맷하는 텍스트(TimeText)엔 키를 넣지 말고 코드에서 GetLocalString 사용
- LocalizingTextTable*.csv 의 'Empty' 는 GetLocalString(:272)이 그대로 반환해 화면에 Empty 로 보임. 포맷 전용 키({0}s 등)는 미번역 언어에도 포맷 문자열을 넣어야 함. 현재 EN·JA·TW 에서 More·PartyFilterUI_Text_001~004 가 'Empty'라 파티 필터·생성 화면에 Empty 로 보이며 코드 예외가 아니라 기획의 번역 입력 대상
- Git Bash 의 sed -i 는 Unity 프리팹의 CRLF 를 LF 로 바꿈. 프리팹 YAML 은 node 로 \r\n 을 유지하며 고칠 것
- EntityReviveNoti(EntityManager.OnEntityRevive)는 캐릭터 몸의 HP만 채우고 PartyManager 의 HpRatio·IsDead 는 갱신하지 않음. 부활 후 파티 HP 반영은 서버 vitalList 에 의존함
- PartyNetwork.ToMemberData(:766)는 파티 정보를 다시 받아도 HpRatio·IsDead 를 이전 값으로 이어받음. 사망 시 받은 0이 PartyInfo 재수신으로는 풀리지 않음
- 파티 채널 ID에 맵이 들어 있어(TableHelper.cs:131, UIListSlotParty.cs:187) 마을 부활(UIPopupRevival.cs:176 맵 이동 요청) 후 채널이 달라지는지는 PartyMemberStatusNoti 로 확인해야 하며 코드만으로 단정 불가
- UIPopupPartyCreate.prefab 제목 placeholder 는 m_StringKey 가 비어 한글이 하드코딩돼 있어 OnOpen(:261-266)에서 GetDefaultTitle() 로 덮어씀. 키가 비면 TextMeshProExtensions 는 텍스트를 다시 쓰지 않음
- UIPopupPartyCreate.IsValidTitle(:505)은 한글·ASCII·한자(확장A·보충평면 서로게이트 쌍)·CJK/전각 문장부호만 허용하고 길이는 UTF-16 2~20자라 일본어 가나는 막힘. 서버 제목 오류 코드는 Fail_Party_InvalidTitleLength(18015) 하나뿐
- OtherCharSummary.combatPower(Common_generated.cs:776)는 목록·검색·파티 정보에서만 채워지고 문파원·친구 변경 알림에서는 0임
- LocalizingTextTable*.csv 를 Excel 로 열어 두면 쓰기가 EBUSY 로 실패함. 편집 전에 Excel 이 닫혀 있는지 확인할 것
- PartyMyInfo 요청 실패는 OnPartyRequestFailed 로 가지만 구독처(UIWindowParty·MMOPartyUI·UIPopupPartyCreate·UIPopupPartyCurrent) 어디서도 PartyMyInfo 를 처리하지 않아 경고 로그만 남음

### 검증 방법
- 로컬 캐릭터 레벨은 LocalCharacter.MyCharacter.EntityLevel(PlayableCharacter.Entity.cs:38). OnLocalLevelUp 이 이 값을 먼저 반영한 뒤 LevelUp 이벤트를 보냄(EntityManager.cs:351)
- 변경 범위는 git diff HEAD 로 확인함. 작업 중 git status 의 스테이징 표시가 바뀔 수 있어 최종 보고 직전에 다시 확인해야 함. 허브 파일 존재 판정은 YulGangS/ 접두 경로로 해야 함
- /tmp/locscan 같은 공용 임시 폴더는 다른 세션과 겹쳐 스크립트가 덮어써질 수 있으니 검증 스크립트는 작업마다 고유한 폴더에 둘 것
