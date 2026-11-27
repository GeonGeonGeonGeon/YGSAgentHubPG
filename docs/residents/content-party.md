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

### 관례
- 내 캐릭터 레벨업 UI 갱신 패턴: EntityManager.instance.RegisterEvent(TargetType.Local, handler) 후 args.Execute == ExecuteType.LevelUp 필터(MMOPartyUI.cs:216, UIWindowParty.cs:234, MMOUI.cs:218)
- 내 캐릭터 변경은 서버가 나에게 패킷을 보내지 않으므로 파티 데이터를 건드리지 말고 내 화면 표기만 바꾼다. 다른 파티원 데이터 문제는 서버 소관이라 results/ 에 보고서로 남김
- LocalizingTextTable{,CH,EN,JA,TW}.csv 는 Excel/03_Data·YGSTable/Output/CSV·Assets/DataTable/CSV 3벌(CRLF·BOM). 기획이 관리해 커밋 전 되돌려질 수 있으니 키 추가는 목록을 기획에 전달
- 모집 목록 새로고침 남은 시간은 Chat_Cooltime 키를 써서 코드로 넣음(UIWindowParty.cs:61), UIWindowArena 와 같은 방식

### 함정
- EntityLevelUpNoti.entityID 는 엔티티 ID 라 파티 charKey 와 다름. PlayableCharacter.EntityCharKey 로 변환해야 함(ZoneNetwork.cs:607)
- UIWindowParty.Show(:252)는 _recruitTab/_myPartyTab.isOn 을 바꿔 onValueChanged 리스너(:99-100)가 Show 를 다시 부름. Show 안 1회성 처리는 토글 설정 전에 판정·기록해야 중복 안 됨
- CharacterDisplayController.LoadCharacterModel(:119)은 같은 주소 모델이면 재로드 안 함. 레벨업 갱신 시 모델은 다시 불러오지 말고 슬롯만 다시 그리면 됨
- UIWindowParty.prefab 텍스트는 TextMeshProExtensions.m_StringKey 로 로컬라이징하며 OnEnable 마다 덮어씀. 코드가 포맷하는 텍스트(TimeText)엔 키를 넣지 말고 코드에서 GetLocalString 사용
- LocalizingTextTable*.csv 의 "Empty" 는 GetLocalString(:272)이 그대로 반환해 화면에 Empty 로 보임. 포맷 전용 키({0}s 등)는 미번역 언어에도 포맷 문자열을 넣어야 함

### 검증 방법
- 로컬 캐릭터 레벨은 LocalCharacter.MyCharacter.EntityLevel(PlayableCharacter.Entity.cs:38). OnLocalLevelUp 이 이 값을 먼저 반영한 뒤 LevelUp 이벤트를 보냄(EntityManager.cs:351)
- 변경 범위는 git diff HEAD 로 확인함. 작업 중 git status 의 스테이징 표시가 바뀔 수 있어 최종 보고 직전에 다시 확인해야 함. 허브 파일 존재 판정은 YulGangS/ 접두 경로로 해야 함
