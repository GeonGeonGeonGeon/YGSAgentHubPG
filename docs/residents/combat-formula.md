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
- DamageFontSettings.asset 은 Addressables 에 개별이 아니라 폴더 단위(Assets/ScriptableObject, DamageTextUI.prefab 은 Assets/UI/Prefabs)로 등록돼 있음.
- CombatCoreC 바인딩은 YulGangS/Assets/Scripts/Formula/CombatCoreNative.cs, 입력 조립은 DamageCalculator.Native.cs 의 ComputeNativeRawDamage, x64 DLL은 Assets/Plugins/CombatC/Plugins/x86_64/CombatCoreC.dll.
- 내 캐릭터 소스별 전투력 합은 MMOCharacterComponent.Formula.cs 의 SumSourceBattlePoint 이고 수집은 SumCollectionBattlePoint(효과 수치×전투력 정수, 후광과 같은 방식)로 더함.

### 관례
- DamageTextUI.GetRepresentativeOption(DamageTextUI.cs:422-435)이 숫자 색 세트와 DamageFontSettings.GetSlotType 슬롯 판정의 공용 기준이며 우선순위는 회복>본인피격>그로기>절격>치명>강>중>약>일반, 회피·도트 비트는 대표 종류가 되지 않음.
- DamageFontSettings.asset 의 _AssignedOptions 는 DamageUIOption 비트 마스크이며 전부 -1(Everything)이면 모든 타격이 3슬롯 중 무작위로 배정됨.
- DamageFontSettings 슬롯 오프셋은 월드 m 단위이고 8m 거리에서 1m≈145 UI 단위(FOV 50, UICanvas 1080 높이 기준), 폰트 크기는 거리 보정이 없음(DamageTextUI.UpdateFollowScale 빈 구현).
- 수집 달성 효과는 FormulaType.Collection=5 레이어(Halo 뒤·Skill 앞)에 MMOCharacterComponent.ApplyCollectionFormulaValue 가 내 캐릭터에만 적용하고, CollectionManager.StateChanged 구독으로 UpdateFormula(Collection)을 호출함.
- 발사체 피격 이펙트 위치는 EffectComponent.CreateHitEffect(79-95행)가 attacker is Projectile 이면 공격박스, 없으면 HIT 본을 쓰며 모드 분기가 없어 무쌍 포함 전 모드 공통임.

### 함정
- DamageUIController.DetermineDamageOption 은 비그로기 타격에 강도 비트(없으면 Normal)를 항상 추가하므로, 대표 종류 판정이 아닌 비트 겹침으로 슬롯을 고르면 본인 피격이 Normal 슬롯으로도 샌다.
- AttackStrength 는 Weak=0 이라 new DamageInfoData() 기본값이 약(Weak)이 됨. DamageInfoBuilder 는 None 으로 시작하도록 고쳤고 _AttackStrength 를 읽는 곳은 DamageUIController.cs:171,233 뿐.
- 공격 강도(강중약)는 AttackTriggerImpl.cs:498 SagaSkillInfo 에서만 설정돼 MMO·서버통보 타격은 일반(흰색)으로 표시됨.
- Android libCombatCoreC.so(Assets/Plugins/CombatC/Plugins/Android/libs/*)는 2026-08-18 빌드 그대로라 ABI v6 바인딩과 맞지 않아 Android에서 네이티브 대미지가 0이 될 수 있음.
- Formula 레이어에 스탯을 넣어도 Formula.BattlePoint.cs:34 의 Base 환산에 SumSourceBattlePoint 로 따로 더하지 않으면 전투력·CombatPowerWatcher 팝업이 갱신되지 않음.
- Unity 에디터는 이미 불러온 CombatCoreC.dll 을 다시 읽지 않으므로 DLL 교체 후 에디터를 재시작해야 적용됨.
- CommonEnum(_AutoGen/Enum/StatTypes.cs)은 Enum_Stat.csv 등 Index 와 일치하게 생성되고 EntityModel.cs:214 가 수신 statType 을 그대로 변환하므로, ID 재할당 시 서버 번호 체계와 맞는지 확인해야 함.
- Projectile.TravelDirection 이 실제 이동 방향이며 transform.forward 는 궤도 RotateType·RotationOffset 때문에 달라질 수 있어 방향 계산에 쓰면 안 됨.
- Owner.collider(CollisionComponent.cs:65)는 루트 우선, 없으면 자식에서 처음 찾은 콜라이더라 몸통이 아닐 수 있어 표면 보정이 어긋날 수 있음.
- 내 레벨은 몸의 EntityLevel 이 아니라 CharacterManager.MyCharacterInfo.CharacterLevel(PlayableCharacter.Entity.cs:614 에서 갱신)을 읽어야 함: 화신 변신·풀 재사용·맵 이동 때 EntityLevel 은 0이거나 옛 값.

### 검증 방법
- CombatCoreC.dll 교체 시 받은 파일과 넣은 파일의 SHA-256 을 비교하고 ABI 버전(6)·함수 5개·구조체 레이아웃을 확인하고, 구·신 DLL에 무작위 입력 20만 건을 넣어 피해·판정·남은 HP·난수 소비가 같은지 비교함.
- 코드 수정 후 combat-offline-compile Assembly-CSharp 로 오프라인 컴파일을 확인하며 에러 0개가 기준이고 기존 경고(3246개)는 무시함.
