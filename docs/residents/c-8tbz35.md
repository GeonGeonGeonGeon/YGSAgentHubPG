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
- 무쌍 HUD 공격 버튼은 HUDUI_SAGA.prefab PnlRight/SkillButtons/UI_Virtual_Button_Attack(ButtonExtensions+ButtonExtendBindingKey 같은 오브젝트)이며 공격 버튼 id는 BTN_S다.
- 키매핑 버튼 입력은 ButtonExtendBindingKey.ProcAction(Extension/ButtonExtendBindingKey.cs:242)이 액션 눌림/뗌을 ExecutePointerDown/Up으로 바꿔 ButtonExtensions.onPress/onRelease → CommandStream에 전달한다.
- InputEX 키 입력은 Resources/InputSystem.prefab의 PlayerInput(StarterAssets.inputactions, 맵 Gamepad1, Keyboard=<Keyboard>/anyKey)→InputEX.OnKeyboard로만 들어온다.
- 컨텐츠 툴 치트는 콘솔이 아닌 단축키이며 GameManager.Update(IsEditor)→GameCheatManager.ProcCheatKeyCode→InputEX.GetKeyUp 경로이고 키 기본값은 ContentData.cs CheatKeyCodeInfo(Delete·F11 등)다.
- GamePassTable(2026-11-29~)은 Normal/Addition1/Addition2_RewardID가 ItemTable 키이고 *_RewardAmount가 수량이며 RewardGroupTable을 거치지 않는다. 클라 조회는 GanghoManager.GetPassRewardItem(row,track)·EventRewardTables.GetPassReward.
- ShopPassTable은 2026-11-27(YGSTable c8eea8afc)에 RewardGroupID→ItemID+ItemAmount로 바뀌었고 클라 ShopPassRewardData.cs·ShopGachaPanel.cs가 ItemTable을 직접 조회한다.
- 화신 스탯은 Assets/Scripts/Avatar/SagaAvatarStatApplier.cs가 영웅 StatCode+SagaCharacterLevelTable(직업별) 레벨 스탯의 HP/Atk/Def/Sp를 합일 시 ×1, 변신 시 AvatarStatMultiple(풀각성 25000=×2.5)로 적용한다.
- SagaAvatarStatTable 상시 옵션은 현재 각성 단계 Index 그룹만 적용되고 누적되지 않으며(SagaAvatarStatApplier.cs:170-190), 풀각성 6단계 옵션이 7개다.
- 미고 평타 11101은 Casting 이벤트가 없고, 캐스팅은 차지공격 11102(차지캐스팅, ChargeAttack, CoolTime 3000)이며 공격키를 PressThreshold 넘게 누르면 KeyCommandComponent.cs:206-209 Pressed 경로로 시작한다.
- 무쌍 피해 공식은 DamageCalculator.cs:143 ComputeSagaRawDamage = Attack×SkillFactor%×치명이고, 스킬 피해는 타수로 균등 분배(SkillController_EventDeliver.cs:470)라 단일 대상 총피해는 타수와 무관하다.
- 무쌍 스킬 시전 시간·타격·FrameCancel은 Assets/Tools/SkillTool/SaveDatas/Saga/Playable/<SkillGroupIndex>.json이며, 실제 시간은 Speed 이벤트 FrameRate로 구간을 나눠 환산한다(SkillTimelineExporter.cs 규칙).
- 무쌍 영웅 공격력은 StatCodeTable[DefaultStat].Attack + SagaCharacterLevelTable(AttackStyle,Lv).AddAtk이며, AddAtk는 누적합이 아니라 그 레벨의 값이다(FormulaDescription.cs:54-77).
- 서버 권위 존의 스킬 사용 응답은 ZoneNetwork._pendingCastRequests FIFO 큐로 짝을 맞추며, 5초 만료 실패 처리는 ZoneNetwork.cs:170, 늦은 응답 폐기는 :214에 있다.
- SkillCancel.ApplyModuleRule(Skill/SkillCancel.cs:38)은 MMOZone(Town/Field/ZoneDungeon)만 FrameCancel을 강제하고 무쌍은 SkillCancelRuleTable 값 그대로이며, SkillEventFrameCancel도 MMOZone에서는 켜지지 않는다.
- CommandStream.Proc(Skill/CommandManager.cs:124)은 Down 결과가 None이면 상태를 유지해 매 프레임 OnHandleKeyCommand를 다시 부르고, Up 상태도 핸들러를 한 번 더 부른다.
- KeyCommandComponent.OnHandleKeyCommand는 첫 줄(95)에서 선입력을 지우고, 선입력을 저장한 Down 커맨드는 Success로 끝낸다(EndCommandIfBuffered). 이후 실행은 PlayableCharacter.Proc·ProcTrack 끝의 UseBufferedSkill이 캔슬 구간이 열릴 때 맡는다.

### 함정
- '극한 패리'에 스캔이 붙어 있다고 가정하지 말 것: 스캔은 극한 회피·튜토리얼 대시 전용이다. 패리 때 스캔처럼 보이면 ParryCamera1/2.prefab, ParrySlowzone.asset, HUD 심류 UI를 의심한다.
- MT_SZScan 머티리얼이 URP ForwardRenderer 3종(Low, Medium, Very High)의 풀스크린 패스에 등록돼 있어도 실제로 켜는 건 SZProcessingScan 컴포넌트다.
- 프리팹 키 순서를 바꿔도 CSV 문구가 안 맞으면 버튼 문구가 밀려 보인다(ScanOption_Player_Text_001/002 사례, LocalizingTextTable.csv 4463~4464). CSV에 없는 키는 라벨이 빈칸이나 키 이름으로 보일 수 있다.
- 교대 쿨타임은 나간 캐릭터 자신의 SkillController에 TagInIdle로 걸리고(StartCoolTime TagOut 분기) CharacterTagState.cs:88의 CopyCoolTime은 주석 처리돼 공유되지 않으므로, 스킬 중 교대하면 퇴장이 끝나야 쿨타임이 시작된다.
- KeyCommandComponent.HandleTag는 현재 메인 캐릭터 기준으로 쿨타임을 확인하므로 들어올 서브 캐릭터의 교대 쿨타임은 입력 단계에서 막지 않는다.
- Tag 버튼은 _Off가 켜지면 하위 Disable 아래 Cool(게이지)·CoolTime(숫자)이 함께 보이고 OnCoolTimeEnd는 게이지를 최댓값으로 채우므로, 쿨타임 없이 _Off만 켤 땐 CoolTimeUI.SetActiveAll(false)로 숨겨야 한다.
- TextMeshProExtensions.SetEnable(:376~)의 outlineColor 대입은 Awake 전(m_sharedMaterial null)에 호출되면 new Material(null) 예외가 나므로 m_sharedMaterial != null 조건으로 건너뛰며, 비활성 페이지 TMP를 먼저 켜는 경로에서 재발한다.
- UIPopupSystemSetting.prefab의 GraphicPage는 m_IsActive 0으로 저장돼 UIPagination.Start가 처음 켤 때 하위 TMP Awake가 처음 돈다. 그 전에 SettingQualityUI.OnEnable→ResetApply가 UIStatePreferenceElement.SetEnable을 부른다.
- SagaAvatarTable 2006 부용은 SagaAvatarAwakeningTable·SagaAvatarStatTable 행이 없고 SagaCharacterTable UseAble=False이므로 화신 효율 비교에서 제외한다.
- 캐스터 공격키 Up은 캐스팅 중 SkillCancelable 때문에 KeyCommandComponent.cs:115-123에서 선입력 버퍼로 가고, PlayableCharacter.cs:171 UseBufferedSkill(매 프레임)이 다음 프레임에 실행한다. GameManager.Update에서 MapManager.Proc이 CommandManager.Proc(키 Up 처리)보다 먼저라 한 프레임 늦는다(GameManager.cs:207-216).
- 미고 차지캐스팅 11102는 시전 시작에 쿨타임이 시작되고(SkillController.OnUseSkill:707) ChargeAttack 이동 캔슬 규칙 Move=None이라 캐스팅 중 이동이 불가하다.
- 캐스터는 공격키 Pressed(PressThreshold 초과) 경로에서 HandleAttack을 불러 진기대결이 누른 채 시작되고(KeyCommandComponent.CanHandleKeyCommandByStatus), 비캐스터는 Up에서 시작한다.
- ButtonExtensions.OnDisable(Extension/ButtonExtensions.cs:435)은 누르는 중이면 onRelease를 보내므로, HUD 교체로 버튼이 꺼지면 CommandStream에 Up이 들어간다.
- 키매핑 플레이어 변경은 PlayerPrefs KeyMapping.Keys(에디터는 레지스트리 HKCU\Software\Unity\UnityEditor\Shinzigames\YGS)에 저장되고 KeyMappingSettings.Load가 Resources/KeyMapping.inputactions 사본 위에 덮어쓰므로 asset 기본 키를 바꿔도 저장된 키가 우선한다. KeyMappingKeyData는 저장 당시 DefaultPaths를 함께 저장하며 LoadKeys가 지금 기본 키와 다르거나 기록이 없으면 그 항목을 버리고 Save로 정리한다(2026-11-23).
- InputSystem.prefab의 스크립트가 Missing이면 InputEX.Instance가 null이라 치트 단축키가 동작하지 않는다.
- 에디터 Game 뷰는 Esc를 받으면 뷰를 클릭할 때까지 Unsupported.SetAllowCursorLock(internal)·SetAllowCursorHide(public)로 커서 잠금·숨김을 막으며(Unity 2022.3.62f2), InputEX.CursorLock.cs가 리플렉션으로 이를 해제한다.
- StatCodeTable.csv에는 같은 StatCode(예: 1111001)가 같은 값으로 중복 행이 있을 수 있으니 집계 시 중복 여부를 먼저 확인한다.
- 스킬툴 json에 캔슬 시점(FrameCancel)이 없는 스킬(미고 강화스킬1 등)은 전체 길이를 시전 시간으로 잡게 되어 DPS가 낮게 계산될 수 있다.
- CharacterUseSkillAns에는 skillID·requestID가 없어(Zone_generated.cs:372) Ans가 하나라도 빠지거나 5초 만료로 큐가 밀리면 이후 응답이 이전 요청 스킬로 처리된다.
- 서버 권위 존에서 무타겟 상태로 무쌍절기를 쓰면 피해 0에 쿨타임만 소모되며, SkillComponent.cs 의 Self·Position 예외 처리(약 :437~445)가 원인이다.
- 화신 변신 중 숨긴 본체(SetActive false)도 ObjectManagementSystem.Proc(73-90)이 IsActive 검사 없이 돌려 SkillController 쿨타임·승인대기 5초 타임아웃이 계속 진행된다.
- 화신은 본체의 CombatPredictionSyncInfo 객체를 참조로 공유(LocalCharacter.Avatar.cs:408)하지만 ChannelNetwork.cs:243 재동기화는 MyCharacter(변신 중엔 화신)에만 새 객체를 넣어, 숨긴 본체는 옛 requestID를 계속 들고 있다.
- 화신 게이지 UI(AvatarTransformButtonUI)는 LocalCharacter.onAvatarPointChanged로만 갱신되므로 _avatarPoint를 직접 바꾸면 PublishAvatarPointChanged도 불러야 하며, ResetAvatarPoint()는 변경 알림까지 발행한다(LocalCharacter.Avatar.cs).
- 채널 이동(ChannelNetwork.OnChannelChangeAns)은 모듈·내 캐릭터를 재생성하지 않고 RestoreAvatarUnion도 MMOBaseModule.LoadCharacters에서만 호출되므로, LocalCharacter 상태(화신 게이지 등)는 ChannelNetwork.cs:116 부근에서 직접 정리해야 한다.
- 담화린 화신 가드 반격(2603203)의 반격 스킬 인덱스 10222는 Saga 태그아웃 스킬이라 MMO 화신에게 없어 반격이 발동해도 나가지 않는다(기획 데이터 확인 필요).
- KeyCommandComponent.OnHandleKeyCommand 181줄 같은 키 차단(PreSkillCommandType==키·스킬 미종료·Attack 제외)에 걸리면 첫 줄에서 지운 선입력을 다시 넣지 않아 선입력이 사라진다.
- MMO 존(Town/Field/ZoneDungeon)은 캔슬 구간이 없어 선입력이 현재 스킬이 끝난 뒤 PlayableCharacter.Proc의 UseBufferedSkill에서 실행되고, MMOSkillSlotButtonUI가 CommandManager.PressThreshold를 float.MaxValue로 둬 차지(Pressed) 경로가 없다. 캐스터 홀드 선입력은 사가 전용이다.
- 차지캐스팅 11102의 SkillTable.csv CoolTime은 0이고 0이면 Constants.DEFAULT_COOLTIME(0.0f)로 대체되므로(SkillController.cs:641-646) 쿨타임이 차지 재시전을 막지 않는다. SkillEventCasting.GetCurrentCastingSkill에서 CoolTimes를 건드리지 않는 것이 현재 상태다.

### 검증 방법
- 스캔 프리팹·스크립트의 GUID(e488f302…, cfce1d66…)는 프리팹·asset·playable·씬 어디에서도 자기 외에 참조되지 않으므로, 스킬 타임라인이나 카메라 프리팹에서 띄우는 경로는 없다.
- 로컬라이징 키 변경 후엔 프리팹 m_StringKey와 CSV 키·문구 행을 대조하고, 프리팹 diff와 CRLF 유지 여부를 확인하며, 문구 표시는 Unity 플레이 모드에서 확인해야 한다.
- 교대 버튼 UI 변경은 content-musang-offline-compile(csc)로 컴파일 오류·경고만 확인되고, 스킬 중 교대 시 게이지 없이 꺼지는지·쿨타임으로 넘어가는지는 무쌍맵 Play에서 확인해야 한다.
- TMP Material·outline 관련 수정은 오프라인 컴파일로는 에러만 확인되므로, 설정창을 여는 에디터 Play에서 에러 로그가 사라졌는지 확인해야 한다.
- 이벤트·패스 변경 테스트는 `tools/unity-clone-test/run.js --edit "Event"`로 클론 에디터에서 돌리고, 결과는 클론의 CloneTest/results/*.xml에서 확인한다(Logs/function_play_tests.txt는 별도 옛 로그).
- 배틀패스·강호록 화면은 자동 테스트가 없어 아이콘·수량·레드닷을 에디터 Play에서 직접 확인해야 한다. PlayMode의 SkillToolSceneTests는 Explicit이라 항상 건너뛴다.
- 에디터 KeyMapping 툴 설정 탭의 ClearPlayerKeys 버튼(KeyMappingTool_Settings.cs:59)이 KeyMappingSettings.ResetAll로 저장된 플레이어 키를 지우므로 저장 키 영향 확인 시 사용한다.
- 무쌍 이론 DPS 비교는 캔슬 시점 기준과 모션 종료 기준을 둘 다 계산해야 한다. 평타 연속기가 짧은 캐릭터(무영)가 캔슬 기준에서만 1위라 순위가 갈린다.

### 관례
- 라벨 로컬라이징 키 변경 요청에서 CSV 수정 금지 지시가 있으면 프리팹의 m_StringKey만 바꾸고, 문구·키 추가는 기획 몫으로 보고서 남은 문제에 적는다.
- 화신 효율 비교는 Enum_Stat.csv BattlePoint(공격 10, 생명/방어/내공 2, 실버·경험치 1)로 전투력 환산해 스탯 우선, 상시효과는 스탯 동률 시 비교한다. 변신 배율은 화신 공통이라 순위가 안 바뀌며, 화신 스킬(AvatarSkillGroupId 2601~2612)은 공식이 같아 비교 제외한다.
