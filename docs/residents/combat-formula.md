---
id: combat-formula
name: 대미지계산공식 담당
team: 전투
project: YulGangS
order: 7
keywords: 대미지,데미지,공식,Formula,CombatCore,스탯
paths: YulGangS/Assets/Scripts/Formula/CombatCoreNative.cs, docs/context/formula_stat_system_context.md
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
- 대미지 폰트 에셋: DamageTextUI.prefab(Assets/UI/Prefabs)의 TMP가 Resources/Shinzi/Fonts & Materials/Font/font_damage.asset(스프라이트 0~99)을 참조, DamageUIController.cs의 <sprite=N> 세트가 10개 단위로 색 구분.
- DamageTextUI 프리팹은 루트 직속 Text(pivot 0.5,0)·Miss 이고 상승·가로 이동은 SetTextAnchoredPosition 하나로 두 자식에 반영됨. 모든 알파 변경(PrepareFont·ResetFontState·ApplyFadeOut)은 SetFontAlpha 하나를 거치며, 표시 전에 DamageUIController 가 항상 SetFollower 로 target_ 을 지정함.
- CombatCoreC 바인딩은 YulGangS/Assets/Scripts/Formula/CombatCoreNative.cs, 입력 조립은 DamageCalculator.Native.cs 의 ComputeNativeRawDamage, x64 DLL은 Assets/Plugins/CombatC/Plugins/x86_64/CombatCoreC.dll.
- CombatCore 전달 묶음은 Downloads/android(.so)와 Downloads/'window 1'(v7 DLL)이고 Downloads/window 는 v6 구판임. 2026-11-30 기준 클라 DLL·.so·CombatCoreNative.cs 모두 v7(1e1a4a41+dmg_multiplier_r1 9bbb676a).
- 내 캐릭터 소스별 전투력 합은 MMOCharacterComponent.Formula.cs 의 SumSourceBattlePoint 이고 수집은 SumCollectionBattlePoint(효과 수치×전투력 정수, 후광과 같은 방식)로 더함.
- 화신 스킬 강화 레벨은 CharacterItem.AvatarSkill(Item/CharacterItem.cs:83)에 저장되고 MMOCharacterComponent.Avatar.cs SetUnion→ApplyAvatarSkillLevels 가 AddSkill(index, level)로 덮어씀. 합일 전투력 쪽은 SagaAvatarStatApplier.GetCombatPower 가 같은 레벨을 셈.
- SagaAvatarAwakeningTable.csv AvatarStatMultiple 은 2026-12-03 기준 10000~25000(만분율). 화신 스킬 그룹(SagaAvatarTable.AvatarSkillGroupId 2601~2612)은 MMOContentSkillTable.csv 에 있고 149행 모두 Active, 화신 고유 패시브 없음.
- MMOCharActiveSkillLevelTable.csv 의 TypeCategory_1/2 에 STAT 행 0개(DMG·VARIANT·None 만)이며 액티브 스킬 전투력은 (레벨-1)×ACTIVESKILL_LEVELUP_POWER 고정값뿐.
- ObjectPicker.TryGetRendererBounds(Object/Selection/ObjectPicker.cs:148, public)는 대상의 켜진 MeshRenderer·SkinnedMeshRenderer 월드 범위를 합치고(RenderComponent 캐시 우선), 타겟 추적 발사체 몸 표면 판정이 이 범위의 내접 타원체를 사용함.
- 그래픽 옵션 Low/Mid/High 는 QualityManager.cs:451 의 QualityLevels {1,2,4}로 Low·Medium·Very High 파이프라인에 대응하며, 최하 옵션은 Very Low 가 아니라 레벨 1(Low)임.
- 필드PvP 스캔 연출은 URP FullScreenPassRendererFeature(MT_SZScan)에 URP_SZProcessingScan 이 머티리얼을 주입하고 월드 위치는 _CameraDepthTexture 로 복원하며, Low 파이프라인은 m_RequireDepthTexture:1 이라 requirements 에 Depth 가 없어도 깊이 텍스처가 생김.

### 관례
- DamageTextUI.GetRepresentativeOption(DamageTextUI.cs:422-435)이 숫자 색 세트와 DamageFontSettings.GetSlotType 슬롯 판정의 공용 기준이며 우선순위는 회복>본인피격>그로기>절격>치명>강>중>약>일반, 회피·도트 비트는 대표 종류가 되지 않음.
- DamageFontSettings.asset 의 _AssignedOptions 는 DamageUIOption 비트 마스크이며 전부 -1(Everything)이면 모든 타격이 3슬롯 중 무작위로 배정됨.
- DamageFontSettings 슬롯 오프셋은 월드 m 단위이고 8m 거리에서 1m≈145 UI 단위(FOV 50, UICanvas 1080 높이 기준), 폰트 크기는 거리 보정이 없음(DamageTextUI.UpdateFollowScale 빈 구현).
- 수집 달성 효과는 FormulaType.Collection=5 레이어(Halo 뒤·Skill 앞)에 MMOCharacterComponent.ApplyCollectionFormulaValue 가 내 캐릭터에만 적용하고, CollectionManager.StateChanged 구독으로 UpdateFormula(Collection)을 호출함.
- 발사체 피격 이펙트 위치는 EffectComponent.CreateHitEffect(79-95행)가 attacker is Projectile 이면 공격박스, 없으면 HIT 본을 쓰며 모드 분기가 없어 무쌍 포함 전 모드 공통임.
- 범위 타격 피격 이펙트는 시전자 공격 판정 박스(대상 루트 위치)+attacker.ToAxisVector(0,1,2) 위치(CreateHitEffect)라 큰 몬스터 몸 안에 뜨며 GetProjectileEntryPoint·발사체 경로를 타지 않음. a518394ebc(11-25)로 MMOCharActiveSkillLevelTable 51행(202~206 계열 2021005xx 등)이 AreaRootType None→Enemy·TargetAmount 0→1 이 되어 발사체 스킬도 SkillEventCreateProjectile.TryAttackSkillArea 를 탐.
- 피격 이펙트 Local 오프셋 부모 @Effect 는 프리팹에 없고 EffectParent.GetBipedEffect 가 런타임에 루트 직속으로 생성(Effect.cs:91-124)하며, 피격 이펙트 프리팹에는 ParentConstraint 없음.
- 펫은 Pet.CanTargetFocus=false(Pet.cs:21)로 타겟 불가이며, 범위기는 MMOAreaTargetSelector.cs:98·AttackTriggerImpl.cs:269 AttackDamager·DamageEventComponent.cs:75 가드로 펫을 제외함.
- 타 유저 펫은 팀이 NeutralHostile 로 남음: Create<Pet> 팀 미지정→GetDefaultTeam(ObjectFactory.cs:215), 타 유저 캐릭터는 Formula 없음→Pet.BindMasterToOwner(Pet.Entity.cs:90)가 SetMaster(this).
- 클라 전투력 표시는 모두 Formula.GetBattlePoint() 경유이며 값은 Base 레이어 환산(Formula.BattlePoint.cs:34-37) + SumSourceBattlePoint 합 - 60000(BattlePointCalculator.cs:21). Buff 레이어(버프·디버프·Ability)는 환산에서 제외됨.
- 변신 화신의 Base 원천은 본체와 같은 MyCharacterInfo(LocalCharacter.Avatar.cs:610)이고 기공 프리셋은 PassiveSkillModel.cs:244·278 에서 화신 컨트롤러에도 넣으므로 패시브 전투력은 본체와 같게 반영됨.
- CombatPowerWatcher.cs:140 은 조작 몸이 화신인데 변신 상태가 이미 풀린 구간의 전투력 통지를 버리며, 조작이 본체로 넘어가면 본체를 재구독해 이후 변화는 정상 팝업으로 뜸.
- 파티창 내 슬롯 레벨은 LocalCharacter.MyCharacter.EntityLevel(>0)로, 0이면 PartyMemberData.Level 로 표기함(UIListSlotParty.GetLevel:120, UIListSlotPartyWindowMember:101).
- MMO 카메라 LookAt 은 캐릭터 루트 + CameraSettingPreset.lookatOffset(기본 y 1.2, 프리셋별 1.3~3.1 또는 0)이고 CameraState.cs:461-468 에서 composer_.m_TrackedObjectOffset 으로 들어감.

### 함정
- DamageUIController.DetermineDamageOption 은 비그로기 타격에 강도 비트(없으면 Normal)를 항상 추가하므로, 대표 종류 판정이 아닌 비트 겹침으로 슬롯을 고르면 본인 피격이 Normal 슬롯으로도 샌다.
- AttackStrength 는 Weak=0 이라 new DamageInfoData() 기본값이 약(Weak)이 됨. DamageInfoBuilder 는 None 으로 시작하도록 고쳤고 _AttackStrength 를 읽는 곳은 DamageUIController.cs:171,233 뿐.
- 공격 강도(강중약)는 AttackTriggerImpl.cs:498 SagaSkillInfo 에서만 설정돼 MMO·서버통보 타격은 일반(흰색)으로 표시됨.
- Formula 레이어에 스탯을 넣어도 Formula.BattlePoint.cs:34 의 Base 환산에 SumSourceBattlePoint 로 따로 더하지 않으면 전투력·CombatPowerWatcher 팝업이 갱신되지 않음.
- Unity 에디터는 이미 불러온 CombatCoreC.dll 을 다시 읽지 않아 DLL 교체 후 에디터를 재시작해야 적용되며, 에디터가 켜져 있으면 덮어쓰기가 'Device or resource busy'로 실패하므로 로드된 DLL을 mv 로 옮긴 뒤 복사하면 교체됨.
- CommonEnum(_AutoGen/Enum/StatTypes.cs)은 Enum_Stat.csv 등 Index 와 일치하게 생성되고 EntityModel.cs:214 가 수신 statType 을 그대로 변환하므로, ID 재할당 시 서버 번호 체계와 맞는지 확인해야 함.
- Projectile.TravelDirection 이 실제 이동 방향이며 transform.forward 는 궤도 RotateType·RotationOffset 때문에 달라질 수 있어 방향 계산에 쓰면 안 됨.
- Owner.collider(CollisionComponent.cs:65)는 루트 우선, 없으면 자식에서 처음 찾은 콜라이더라 몸통이 아닐 수 있어 표면 보정이 어긋날 수 있음.
- 2026-11-26 기준 _Resources/Character/Monster 의 18개 프리팹(Bear·Tiger·Wolf 계열, RedFox, RedScorpion, LittleBlackTortoise, TigerClanBossGreatSword_M)은 루트 CapsuleCollider 가 반지름·높이 0.0001 하나뿐이라 Owner.collider 기반 표면·트리거 판정이 사실상 중심점에서만 걸리며, HitBone 이 있는 건 BattleWolf.
- 몬스터 루트 CapsuleCollider 는 isTrigger=false 가 '살아 있는 몸통' 표시임: PositionBehavior.TryGetMaxDistRestrict 이동 차단(QueryTriggerInteraction.Ignore)·Monster.CanTestOverlap 보스 밀어내기가 비트리거만 보고, RagdollComponent 가 사망·랙돌 때 바꿈.
- 내 레벨은 몸의 EntityLevel 이 아니라 CharacterManager.MyCharacterInfo.CharacterLevel(PlayableCharacter.Entity.cs:614 에서 갱신)을 읽어야 함: 화신 변신·풀 재사용·맵 이동 때 EntityLevel 은 0이거나 옛 값.
- 내 캐릭터·타 유저 캐릭터는 GetMyBaseObjectPool(MY_CHARACTER)에서 프리팹주소+종류 키로 꺼내고(ObjectFactory.cs:390), 풀은 Stack(LIFO)이며 OMS.Reset(ObjectManagementSystem.cs:376)이 역순 반납해 맵 이동 시 먼저 등록된 내 캐릭터 껍데기가 풀 맨 위로 가 다음 맵에서 재사용됨. 채널 이동(ChannelNetwork.cs:123)은 내 캐릭터를 반납하지 않고 그대로 씀(ObjectManagementSystem.cs:430).
- PET 은 DamageReceiverComponent.State.cs:146-180 의 피격 리액션 그룹이 빈 문자열이라 CommonDamageState.cs:89 Log.Error 가 나므로, 펫이 피격 상태로 들어오는 경로를 먼저 의심할 것.
- 변신 화신 합일 전투력은 MMOCharacterComponent.Formula.cs GetAvatarUnionBattlePoint 에서 각성 배율 없이 1배로 셈(기획: 증폭 스탯은 전투력 미반영). 실제 능력치 증폭은 ApplyAvatarUnionFormulaValue 가 Equipment 레이어에 적용하고 이는 전투력 환산 대상이 아님.
- 변신 중 액티브스킬 전투력은 SumActiveSkillBattlePoint 에서 IsAvatar 면 LocalCharacter.MyMMOCharacter(숨긴 본체) 컨트롤러로 계산함. 화신 오브젝트 자체는 InitSkills(group)로 전 스킬 1레벨이라 그대로 쓰면 0이 됨.
- SumSourceBattlePoint 의 강호(GanghoAbilityHelper.GetCombatPower) 합산은 주석 처리돼 강호 스탯은 전투력에 미반영됨(MMOCharacterComponent.Formula.cs:188).
- 대미지 폰트가 커졌다 작아지는 건 코드가 아니라 DamageTextUI.prefab 루트 DOTweenAnimation(Scale From 3→1, 0.3초 OutBounce, prefab:907)이며 _FontSizeRange min·max가 같아도 재생됨.
- DamageTextUI.prefab 루트 DOTweenVisualManager onEnableBehaviour=3 이라 DamageUIPool.cs:38 의 SetActive(true)마다 트윈이 처음부터 재생되므로 풀 재사용에도 연출이 매번 나옴.
- DamageFontSettings.asset 슬롯의 _FontSizeRange 는 70~70 상수이고 DamageTextUI.cs:380 Lerp 도 항상 70이므로 폰트 크기 변화 원인은 설정값이 아니라 프리팹 트윈·스케일 쪽에서 찾을 것.
- 변신 해제 EndAvatarTransform(LocalCharacter.Avatar.cs:516~550)은 _avatarCharacter 를 먼저 비우고 조작 대상을 본체로 넘기는 건 그 뒤라, 사이 구간엔 MyMMOCharacter 가 화신을 가리켜 SumActiveSkillBattlePoint 가 1레벨 화신 스킬로 계산됨.
- 화신 해제 시 ForceStop→ActiveSkill.OnEndSkill 이 MarkFormulaDirty, 이어 TakeOverResourcePointByAvatar 가 화신 최대 HP 를 읽어 재계산하며 NotifyBattlePointChanged 로 가짜 전투력 하락이 통지됨.
- 화신 해제 시 가짜 전투력 하락 팝업을 막는 CombatPowerWatcher.cs:140 가드는 한 번 원인 불명으로 되돌려진 적이 있으므로, 팝업이 다시 보이면 가드가 남아 있는지 먼저 확인할 것.
- 최하(Low) 렌더러(Assets/Settings/Low_PipelineAsset_ForwardRenderer.asset)의 스캔 FullScreenPassRendererFeature requirements 에 Depth(5)가 있으면 URP 14 가 CopyDepth 를 반투명 뒤로 밀어 화면 전체가 뿌옇게 물듦. Medium·Very High 와 같은 4(Color)여야 함.
- Unity 에디터가 켜진 상태에서 URP 렌더러 asset 을 디스크에서 고치면 에디터가 메모리 값으로 다시 저장해 되돌릴 수 있으므로, 수정 후 인스펙터와 git diff 로 값이 남았는지 확인할 것.
- 최하 옵션은 HDR·톤매핑이 꺼져 있어 스캔 머티리얼 _Colour(0,14,21)가 1에서 잘려 링이 하늘색 단색으로 날아갈 수 있음. 깊이 수정 후에도 뿌옇다면 다음 원인 후보.
- CLAUDE.md 가 안내하는 YulGangS/Tools/unity-bridge.sh 는 2026-11-28 기준 없고(Tools 에 EnumConverterGen·UnityTest·YgsCli 만 있음) Assets/Editor 에 CliBridgeCommand 메서드도 없음.

### 검증 방법
- CombatCoreC.dll 교체 시 받은 파일과 넣은 파일의 SHA-256 을 비교하고 ABI 버전(현재 v7)·함수 5개·구조체 레이아웃을 확인하고, 구·신 DLL에 무작위 입력 20만 건을 넣어 피해·판정·남은 HP·난수 소비가 같은지 비교함.
- 코드 수정 후 combat-offline-compile Assembly-CSharp 로 오프라인 컴파일을 확인하며 에러 0개가 기준이고 기존 경고(3246개)는 무시함.
