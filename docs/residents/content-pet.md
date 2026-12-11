---
id: content-pet
name: 펫 담당
team: 컨텐츠
project: YulGangS
order: 3
keywords: 펫,pet,PetSkill,펫스킬
paths: YulGangS/Assets/Scripts/Object/Impl (Pet*.cs), YulGangS/Assets/Scripts/Skill/PetSkillHelper.cs, YulGangS/Assets/Scripts/Item/PetItem.cs, YulGangS/Assets/Scripts/UI/Pet, YulGangS/Assets/Scripts/UI/Popup/UIWindowPet.cs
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
- 펫 객체는 YulGangS/Assets/Scripts/Object/Impl/Pet*.cs(Pet.cs 이동, Pet.Battle.cs 전투·시전, Pet.Entity.cs 초기화)에 나뉘어 있고, 서버 응답은 Share/Network/Domain/ZoneNetwork.cs 가 처리함.
- PetTable 은 Useable 이 TRUE 가 아닌 행을 로드 단계에서 버림: CSVFileReader.IsReadableRow 가상 훅 + Assets/Scripts/Extension/DataGenerator/Partial/PetTable.Partial.cs (열 위치 1 기준).
- Unity 가 읽는 CSV 는 Assets/DataTable/CSV/*.csv 이며 YGSTable/Output/CSV 와 따로 갱신됨. DataGenerator 를 돌려야 맞춰짐.
- 내 펫 몸체는 EntityManager.GetLocalPetBody()(EntityManager.cs:225)로 조회하며 로컬 펫은 _entities 가 아니라 _localEntityPet 에 있음.

### 관례
- 생성 템플릿 YGSTable/Generator/template/cs_map.sbn 은 yaml Option.IsPartial 이 true 면 테이블 클래스를 partial 로 출력함. Edit_Yaml_Cli 에는 이 옵션을 바꾸는 명령이 없음.
- 펫은 team_ 을 설정하지 않아 TEAM.Character(0) 기본값, Kind=Pet 이고, collider 는 Initialize 에서 isTrigger=true 로 바뀜.
- ZoneNetwork.OnCharacterUseSkillAns 는 ans.entityType==Pet 이면 플레이어 큐와 별도인 _pendingPetCastCount 로 처리함. 서버가 entityType 을 그대로 돌려줘야 분리됨.
- 몬스터 사망 디졸브 흐름: 서버 OnDead→ChangeState(DIE)→사망 애니 종료→MonsterTable.DissolveDelayTime 대기→Render.SetToDissolve(1초 고정, CommonDieState.cs:77)→DestroyObject (MonsterDieState.cs). DissolveDelayTime 은 디졸브 길이가 아님.
- Pet 은 CreateFormula 를 호출하지 않고 FormulaComponent.Formula getter(FormulaComponent.cs:31-44)가 주인 Formula 를 돌려줌. 펫 피해·치명·속도와 타격 예측 난수 시드·CastRequestId 도 주인 것(DamageInput.cs:154-157).
- PetStatGroupTable 스탯은 착용 시 주인 Formula 의 Pet 레이어에 더해짐(PetItem.cs:66, MMOCharacterComponent.Formula.cs:71). 펫은 서버 스탯을 받지 않고 TryGetServerStat 가 주인으로 위임(FormulaComponent.cs:148-155).
- 주인 스탯 중 펫에 적용 안 하는 목록은 FormulaComponent.cs:175(ReduceCoolTimeRate·ActionSpeed·AttackSpeed·AddTargetAmount). 펫 스킬은 Skill.cs:435 에서 먼저 반환해 AddTargetAmount 가 대상 수에 안 붙음.
- 무쌍 전용 스킬이벤트는 SkillEventBase.IsSagaOnlyEvent(기본 false, [JsonIgnore])를 true 로 override 해 지정함(Monochrome·SlowZone·RadialBlur). SkillController_EventDeliver.cs ActiveSkillEvents 가 MMOZone 에서 생략하고 MMOLocalDungeon 은 발동함.

### 함정
- ListExtentions.ExWhere(Assets/Scripts/Extension/ListExtentions.cs:60)는 일치 항목이 0개면 빈 리스트가 아니라 null 을 반환함. 결과를 Select·foreach 에 바로 넘기면 NRE.
- 영물 시전 requestID(Pet.Battle.cs _skillRequestId)는 Initialize 에서 1로 초기화, 성공 응답 때만 증가하며 실패 시 재동기화가 없음. 다음 시전은 IsSkillEnded 만 보고 서버 응답을 기다리지 않음.
- CharacterUseSkillReq(Zone_generated.cs)에 시전자 위치 필드가 없고 영물 이동은 클라 전용(MoveIntoCircle, ApproachTarget)이라 서버 영물 위치와 다를 수 있음.
- 영물 시전 중복 방지는 Pet.Battle.cs UpdateBattle 의 IsCasting→IsSkillEnded 대기뿐이고, SkillComponent.UsePetSkill 은 쿨타임만 확인함. IsSkillEnded 는 지속시간·이벤트 소진 기준이라 애니메이션 종료와 다를 수 있음.
- 몬스터 사망은 HP 0 피해 통보(Monster.Entity.cs ApplyServerHp)만으로 IsDead()(BaseObjectImpl.cs:288)가 참이 됨. 별도 사망 노티를 기다린다고 가정하면 안 되고, 투사체 피해는 EntityManager.cs 에서 도달까지 보류됨.
- Pet.Battle.cs UpdateBattle 은 IsCasting 블록이 맨 앞이라 시전 중엔 대상·오너 사망과 전투모드 해제를 무시하고 끝까지 재생함. 시전을 끊는 경로는 서버 거절(OnSkillCastFail)·SetPaused·재소환뿐.
- 대상 HP 0 이면 CombatComponent.OnDead(:258)가 ClearFocusParents 로 그 대상을 잡은 플레이어·펫 Target 을 비움. 펫 HitOnlyTarget 타격은 AttackTriggerImpl.cs:192 에서 Target null 이면 생략되고, Self 범위 타격은 유지됨.
- 펫 시전 응답은 _pendingCastTargets 큐로 대상과 짝지음. 응답에 요청 ID·대상 ID 가 없어 OnSkillCastFail 은 대기 요청이 1개일 때만 거절 대상(_rejectedTarget)을 확정함.
- 서버가 영물 시전을 거절하면(Pet.Battle.cs OnSkillCastFail) StopCast 뒤 다음 프레임 UpdateBattle 이 같은 대상으로 즉시 재시전하며, 대기 시간이나 대상 제외가 없음.
- SkillEventBase 의 새 공개 get 속성은 Newtonsoft 가 스킬 JSON 에 저장하므로 [JsonIgnore] 가 필요함.
- SkillToolData.TryGetData(SkillSaveDatas.cs:91)는 현재 모드에 없으면 반대 모드(MMO↔Saga) 스킬이벤트까지 찾아 씀. MMOSkillEvents.json 에도 SlowZone·Monochrome·RadialBlur 가 실제로 들어 있어 무쌍 전용 이벤트가 MMO 에서도 발동 가능함.
- SkillController_EventDeliver.cs:214 ActiveSkillEvents 는 다음 이벤트 시각이 SkillDuration 을 넘으면 즉시 Stop() 해 이후 이벤트·선입력이 버려짐. 베이크 JSON 에 MMO 10개·Saga 22개 스킬이 해당.
- Stop() 은 RevertDatas 를 직접 부르지 않음. 상태 전환 시 StateBase.cs:31→SkillComponent.cs:576 OnEndSkill→RevertDatas 로 원복되므로 상태머신 없이 스킬을 돌리는 객체(펫 등)는 원복 경로 미확인.
- 펫 스킬 24개의 Animation 이벤트는 모두 BlendTimeMS 0 이라 AnimationController.SetCurrentAnimation 이 animator.Play 로 하드컷함. 펫 스킬 Delay 도 모두 0이라 UpdateBattle 이 IsSkillEnded 직후 바로 재시전함.
- Pet.Battle.cs GetOwnerTargetOrNull 은 IsDead 만, 시전 중 확인(133행)은 IsAliveTarget(유효·활성·!IsDead)을 씀. HP 가 남은 비활성 대상이면 StopCast 와 재시전이 반복될 수 있음.

### 검증 방법
- 컴파일 확인은 Unity 2022.3.62f2 의 Roslyn 으로 Assembly-CSharp 를 오프라인 컴파일함(unity-bridge.sh 는 없음). AINode.cs:129 CS0507 1건은 항상 나오는 기존 오류.
