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
- 화면 스캔 연출 공통 진입점은 `YulGangS/Assets/Scripts/Effect/UtilEffect.cs`의 `PlayScreenScan(Vector3, string address)`(:238)이며 화면 연출만 만들고 사운드는 재생하지 않음
- MMO PvP 스캔은 FieldPvPScan.cs:183 이 Cameras/SZProcessingScan_MMOField.prefab 을, 무쌍 SimryuComponent.cs:306 은 Cameras/SZProcessingScan.prefab 을 PlayScreenScan 으로 재생함(서로 다른 프리팹)
- 스캔 셰이더 컴포넌트는 `YulGangS/Assets/_Art/URP_Sader/URPScanSader/Scripts/URP_SZProcessingScan.cs`
- PVP 스캔 실행 지점은 FieldPvPScan.Scan()(FieldPvPScan.cs:172) 하나이며 버튼(RequestScan)·자동 스캔(Tick)·자동 켜기(SetAutoScan)가 모두 여기로 들어옴. 스캔 관련 연출·사운드는 여기에 넣음
- UI 쪽 스캔 호출은 ScanPanelUI.cs:32(버튼)와 UIPopupScanSetting.cs:96(자동 설정)에서 RequestScan·SetAutoScan 으로 들어옴. 마을·MMO 던전에서도 스캔 패널 HUD 탭은 보임
- 스캔 사운드는 SoundKeyType.SFX_Scan_SE(=3149, SoundTableData.asset 등록)이며 FieldPvPScan.cs:186 한 곳에서 PlayScreenScan 직후 SoundManager.instance.PlayUISoundFx 로 재생하므로 필드 밖에서는 소리도 나지 않음
- ScanItem.prefab(Assets/UI/Prefabs/Common/Scan) 루트 아래 BG_NonTarget(주황)·BG_Target(붉은색, 기본 비활성)·Icon·Name·NumberText 순. ScanItem 필드 targetBg·nonTargetBg·iconImage·playerIconSprite·monsterIconSprite·nameText 로 연결됨
- 스캔 설정 팝업 문구는 Assets/UI/Prefabs/Popup/UIPopupScanSetting.prefab 의 TMP m_StringKey 로 지정함. 협객 대상 BtnGroup/1~6 은 ScanOption_Player_Text_001~006, 몬스터 대상 LayoutGroup/3,2,1 은 Monster_Normal/Elite/Boss
- 전투 모드 설정 팝업은 Assets/UI/Prefabs/Popup/UIPopupCombatModeSetting.prefab 이며 m_StringKey 로 CombatMode_* 키를 지정함
- UIPopupMenu.prefab 교전록 버튼은 FieldPVPRecord/NameText(TMP, m_StringKey 3146줄). 기존 키 FieldPVP_Record_UI_001~008 은 교전록 창 내부 문구용
- HUD 채널 라벨은 MMOUI.SetChannelText(:542)가 MMOChannel_Simple_00N+번호+Channel_Name 을 조합함. 어순이 코드에 고정된 곳은 MMOUI.cs:548, TableHelper.cs:139, UIPopupScanSetting.cs:168
- 몬스터 타게팅 버튼(TargetCycleButtonUI)은 스캔 목록 몬스터(FieldPvPManager.GetNextScanMonster)를 먼저 쓰고, 없으면 주변 Enemy 관계 전투 객체를 거리순으로 순환(TargetCycleButtonUI.cs:119 RefreshTargetsCache, 시야 sightDistance_ 반경). CycleToNextTarget 호출처는 같은 파일 :31 _Button 리스너뿐
- 인게임 캐릭터 변경 경로는 UIPopupMenu.cs:435 → Restarter.Restart → DestroyAllSingletons 뿐이고, SendCharacterSelectReq 호출처는 UIWindowMMOCharacterSelect.cs:264, CharacterNetwork.cs:94 둘뿐
- HP바 공개는 FieldPvPManager._hpRevealedCharKeys(charKey 기준)이며 MMOCharacterComponent.Hud.cs:33 RefreshDisplay 가 읽음 → OnSpawn 의 ResetHpReveal 만 건너뛰면 공개 유지
- AutoPlayContext.Owner = LocalCharacter.MyCharacter(AutoPlay/Fsm/AutoPlayContext.cs:11)이므로 자동전투 타겟은 이 객체의 Target 컴포넌트
- 자동전투 협객 탐색은 AutoCombatState.FindNearestPlayer(거리만, 관계 순서 무시). 우선순위(FieldPvPTargetPriority)는 자동전투에만 쓰이고 수동 UpdateAutoTarget(OMS.FindTarget)은 팀 적만 찾음
- 필드PvP 수동 스킬 차단: SkillComponent.IsBlockedByFieldPvP→FieldPvPManager.CanAttackTarget(안전지역·IsAttackableByMode). 직접 선택(isUserSelected_)한 협객은 TargetComponent.CanUpdateAutoTarget 이 자동 교체 안 함
- HUD 자동이동 순간이동 버튼은 Teleport/TeleportManager.cs 의 TryGetAutoMoveTeleport·RequestAutoMoveTeleport 가 처리하며, 숙적 추적이 다른 맵이면 FieldPvPChase.TryGetOtherMapTeleportTarget 으로 대상 맵·좌표를 보냄
- UIListSlotFieldPvP.prefab(UI/Prefabs/ListSlot/PVP)에 활성 상태 FactionIcon 오브젝트가 있으나 UIListSlotFieldPvP.cs 에 연결된 필드가 없음. 아이콘은 faction.ToIcon()(UI/Util/Extension/FactionExtension.cs)으로 그릴 수 있음

### 관례
- FieldPvPManager 시간 기준은 Time.unscaledTime(교전 상태·모드 잠금·스캔 Tick)이고 자동전투는 Time.time 을 씀. 제한 시간 판정은 `Time.unscaledTime - 시작시각 >= 상수_SEC` 형태
- FieldPvPManager.Update(:815-820)가 매 프레임 Scan.Tick·Chase.Tick·UpdateAlertPopup 순서로 호출함
- 스캔 연출 속도·최대 반경·페이드 시간은 코드 인자로 넘기지 않고 프리팹 값 그대로 재생함(사용자가 인자 방식을 명시적으로 제거시켰음)
- 스캔 연출 오브젝트는 연속 클릭 시 쌓이지 않도록 하나만 만들어 재사용하며 재생은 스캔 시작 때 한 번. 버튼·자동 스캔 모두 같은 프리팹을 씀
- 협객 순환 CyclePlayerTarget·FieldPvPScan 결과는 전투 모드·안전지역을 거르지 않음(스캔 기본 순서에 파티·길드·중립 포함)
- FieldPvPManager 문파(SameGuild) 판정은 서버 관계 비트만 사용(SERVER_RELATIONS, :21), 클라 GuildManager 구독 없음. 파티(SameParty)만 PartyManager.FindMember 로 클라 계산
- 내 캐릭터 타겟 변경 알림은 ObjectEvent.Type.SetTarget(TargetComponent.OnSetTarget/ResetAll)이며 sender 가 타겟 주인이라 LocalCharacter.IsMyCharacter 로 걸러야 함
- CharacterUseSkillAns(Zone_generated.cs:350)는 result·entityType 만 있고 targetID 없음. 거절 대상은 응답 시점 LocalCharacter.MyCharacter.Target 으로만 알 수 있음
- 영물(Pet) 마스터는 주인에게 Formula 가 있을 때만 주인, 없으면 자기 자신(Pet.Entity.cs:32-38). 내 영물 근접·범위 타격은 CanHitPlayer 에 attacker=Pet, owner=내 캐릭터로 들어옴
- 영물 CastSkill 의 Target.Set 은 TargetComponent.Set → CanHitPlayer(Owner=영물)를 거침(Pet.Battle.cs:250, TargetComponent.cs:119-121). CanHitPlayer 변경은 영물 타겟 지정에도 반영됨. IsSkillCasting(TargetComponent.cs:200)은 MMO+내 조작 객체만 참이라 영물 Set 은 시전 잠금에 걸리지 않음
- PetConfig.SkillTargetPriority = {Self, Enemy}(PetConfig.cs:14): 영물은 Self 스킬이 쿨 중일 때만 Enemy 스킬을 예약함. Pet.CastSkill 호출처는 UpdateBattle(Pet.Battle.cs:182) 하나이고 진입 즉시 _reservedSkill=null 이라 거절 시 다음 프레임에 재예약함

### 함정
- YulGangS/Assets/Scripts/Share/Constant/Constants.cs 는 YGSTable/Output/CS/Constants/Constants.cs 와 이미 달라(COLLECTION_COMPLETE_BONUS_* 추가 등) 재생성 파일을 복사하면 덮어써짐. 상수는 원본(Constants.txt)에서 관리할 것
- UtilEffect 는 재생 중인 화면 스캔 연출을 하나만 추적하고 다른 주소 연출이 재생되면 교체됨. IsScreenScanPlaying 은 주소 비교라 MMOField 연타 방지는 무쌍 스캔 재생에 막히지 않음
- URP_SZProcessingScan.OnDisable 은 연출 소유자를 확인해 처리함. 오브젝트를 재사용하므로 이 소유 확인을 지우면 다른 호출자의 연출이 끊길 수 있음
- FieldPvPScan.Scan() 호출 경로 SetAutoScan(:90)·RequestScan(:167)·Tick(:213)은 모두 IsMMOFieldModule() 검사 뒤에 있음. 스캔 제한 조건은 이 세 곳에 함께 넣어야 하며 Scan() 안만 막으면 부족함
- LocalizingTextTable*.csv(03_Data·Assets/DataTable/CSV 두 벌)는 YGSTable/Excel/01_Table/01_YGS_언어 산출.xlsm 에서 생성되므로 CSV만 고치면 재생성·pull 때 지워짐. 새 키는 xlsm 에 넣을 것
- 로컬라이징 키가 테이블에 없으면 LocalizingManager.cs:274 가 '(NULL) 키' 문자열을 화면에 표시함. 프리팹 키를 먼저 바꾸면 테이블 추가 전까지 이 표기로 보임
- 프리팹의 한글 기본값 중 키 없는 것(UIListSlotFieldPvP.prefab TypeText '처치or사망' 등)은 런타임 덮어쓰기용 자리 표시값이며 UIListSlotFieldPvP.cs:51 이 Kill/Dead 키로 교체함. 키 누락 버그가 아님
- EN·JA·TW 로컬라이징 표는 PVP 키 대부분이 값 'Empty', CH 는 한글 그대로(EN 12325줄 중 11915줄 Empty)로 프로젝트 전체 상태임. FieldPvPManager.ATTACK_ALERT_OFF_KEY 는 저장 키라 표에 없는 게 정상
- CharacterNetwork.OnCharacterInfoAns 성공 분기(CharacterNetwork.cs:188)가 FieldPvPRecordNetwork.Instance.Clear()를 호출해 접속 정보 응답마다 교전록·숙적 목록을 비움
- 발사체 마스터는 시전자(Projectile.cs:352)라 내 발사체도 CanHitPlayer 에서 attacker!=owner 임. '시전자≠주인' 조건으로 영물을 가려내면 내 발사체까지 걸림. 영물 발사체는 owner=Pet → CanSelectPlayer false 라 협객을 원래 못 침(FieldPvPManager.cs:248-252)
- 타 유저 화신 교체 뒤 새 객체의 CanTargetFocus 는 Reset(BaseObjectImpl.cs:596)+OnSpawn 의 IDLE 전환 뒤에 참이므로 타겟 이관은 OnSpawn 다음에 해야 CanSelectPlayer 를 통과함(FieldPvPManager.cs:237)
- 타 유저 객체 교체 시 타겟 해제 경로: Entity.OnDestroyed→DestroyObject는 SetValid(false)만, 다음 프레임 OMS.Proc→SetActive(false)→CombatComponent.AfterDeactivate→Focus.ClearFocusParents→내 TargetComponent.ResetAll
- TargetComponent.isUserSelected_ 는 외부 getter 가 없고, ApplyTarget 이 대상 바뀌면 잠금 해제하며 시전 중엔 CanChangeTarget 이 교체를 거부함(TargetComponent.cs:127-194)
- FieldPvPChase.OnTeleportAns(:197)는 Success 에도 호출되며, 같은 맵 토령부 성공 시 End()·false 로 추적 종료가 정상 경로이므로 실패 분기 수정 시 Success 를 따로 남겨야 함
- CharacterNetwork.OnCharacterTeleportAns(:540-545)는 Chase.OnTeleportAns 가 true 면 TryShowFailToast·ShowErrorCodeMessageOk 를 둘 다 건너뛰므로 토스트는 Chase 쪽에서 띄워야 함
- FieldPvPChase 의 WaitServerChannel 진입은 MoveToward :250(다른 맵 도착 뒤, Tick 의 _isResumePending 경유)과 OnChannelListEvent :312(같은 맵) 둘뿐이며 이 단계에서는 CHASE 자동이동 경로를 쓰지 않음. ResolveChannel 단계(ChannelListAns 대기, :74-76)에도 제한 시간이 없음
- UIPopupWarningNotice.OnClose 는 OnResult 를 null 로 비울 뿐 콜백을 부르지 않아(:81-95) CloseOverMaxCount 로 강제로 닫혀도 OnResult(false) 는 오지 않음. 늦게 로드된 팝업은 CloseOverMaxCount→열기→열기 콜백 순으로 동기 실행되어(PopupManager.cs:327-336,423) 콜백 시점에 밀려난 같은 타입 팝업은 이미 비활성임
- URP_SZProcessingScan.cs 는 전역 네임스페이스라 Shinzi 로그를 쓰려면 `using Log = Shinzi.Log;` 별칭이 필요하고, URP_Sader.asmdef 에 ShinziEngine 참조가 있어야 컴파일됨. 스크립트만 따로 커밋하면 컴파일 오류가 남
- Shinzi `Log.*` 호출은 로그를 뺀 빌드에서 호출 자체가 제거되므로, 안드로이드 실기기에서 스캔 주입 실패 경고를 보려면 로그를 포함한 빌드가 필요함
- 숙적 추적 다른 맵 토령부는 성공 응답 시 FieldPvPChase.OnTeleportAns 가 Stop()으로 추적 이동만 끝내고 해제는 보내지 않음. 대상 채널 배치는 서버가 맵 입장 때 처리한다는 전제라 서버 동작 확인이 필요함
- 토령부 창(UIPopupTeleport)에서 다른 맵 슬롯으로 이동하면 지금도 추적 해제가 서버로 나감. HUD 순간이동과 동작이 다르므로 추적 관련 수정 시 두 경로를 구분할 것
- 교전록 CharacterPvPRecordInfo(Character_generated.cs:560)와 숙적 CharacterRivalInfo(:593)에는 FactionType 필드가 없음. 진영이 있는 패킷은 CharacterDetailInfoAns·EntitySpawnNoti·OtherCharSummary. 교전록 진영 표기는 서버 필드 추가가 선행돼야 함
- 클라이언트 작업 폴더에는 프로토콜 원본 정의가 없고 생성 C# 만 있어, 서버 정의가 더 새로운지는 클라에서 확인할 수 없음. 기록마다 CharacterDetailInfoReq 를 보내는 대안은 목록 수만큼 요청이 나가 비권장

### 검증 방법
- Unity 에디터 없이 컴파일 검증: AgentHubPG 폴더에서 `node tools/unity-offline-compile/run.js C:/Users/Admin/Documents/YulGangS/YulGangS URP_Sader Assembly-CSharp` 실행, 종료 코드 0과 어셈블리별 에러 0이면 성공
- Unity 2022.3.62f2 는 C:/Unity/Hub/Editor 에 있고 오프라인 컴파일 csc.dll 은 .../2022.3.62f2/Editor/Data/DotNetSdkRoslyn/csc.dll. 출력 이름을 Assembly-CSharp.dll 로 해야 NodeEditor InternalsVisibleTo 때문에 생기는 AINode CS0507 가짜 에러가 나지 않음
- 연출 동작(버튼 스캔·자동 스캔·심류 연출이 프리팹 값대로 나오는지)은 오프라인 컴파일로 확인할 수 없고 Unity 에디터에서 직접 실행해야 함
