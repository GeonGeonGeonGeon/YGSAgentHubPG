---
id: combat-skill
name: 일반스킬 담당
team: 전투
project: YulGangS
order: 5
keywords: 스킬,skill,쿨타임,캐스팅,스킬이벤트
paths: YulGangS/Assets/Scripts/Skill (Com·Items), YulGangS/Assets/Scripts/Object/New/Components/CombatComponent.cs, YulGangS/Assets/Scripts/Module/CombatRule.cs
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
- 대시·회피·패리는 State 진입 시 StateBase 공통 전송(SendMmoUseSkillReq, 자신 대상·정면 1m)으로 UseSkillReq 를 보냄(CharacterDashState.cs:65, CharacterParryState.cs:26).
- UIWindowSkill 우측 상세 Root/PnlRight/DetailView/Default/LevelLayout/LevelText 는 MMOSkillDetailView._levelText(RefreshInfo)가 액티브·기공 공통으로 씀. 기공 상세 본문은 PassiveSkillDetailView 별도.
- 공격 스킬 시간 배율은 SkillComponent.OnUseSkill 이 FormulaComponent.BeginCastTimeScale 로 시전 동안 고정하며, 남·몬스터는 EntitySkill.AttackSpeedRate 를 OnActiveSkillFromNetwork 3번째 인자로 넘긴다.
- 서버 전투 스탯은 FormulaComponent.ApplyServerStats 로 보관하고 TryGetServerStat·GetSignedCombatStat 으로 읽는다(서버 권위가 아니면 false·Formula 값).
- 시전 Ans 는 ZoneNetwork._pendingCastRequests 전역 FIFO 로만 매칭함(push 는 SendCharacterUseSkillReq 안뿐). CharacterUseSkillAns 에는 result·entityType 만 있고 skillID·requestID 가 없으며 채널 이동 때도 큐를 비우지 않음. 거절되면 PlayableCharacter.Entity.cs:332 CancelPredictedSkill 이 현재 스킬과 번호가 같을 때 ForceStop+IDLE 함.
- 퀵슬롯 자동사용·물약 판정은 LocalCharacter.Potion.cs 의 GetMyBuffController 로 버프를 가진 몸(변신 중엔 화신)을 봄. 호출부는 LocalCharacter.QuickSlot.cs:181, Potion.cs:98, InventoryInfoPanel.cs:890.
- SkillComponent.OnRemoveObject 의 CurrentSkillIndex=0 은 setter 라 OnActiveSkill(0)→OnEndSkill→RevertDatas·Stop 까지 돎. 풀 반납 시 진행 중이던 시전은 이걸로 정리됨(SkillComponent.cs:35-38,142-147).
- MMO 대미지 숫자는 클라가 계산해 바로 띄움(DamageEventComponent.OnHitObjectEvent→OnDamage). 서버 HitTargets 응답은 실패 로그만 남김(ZoneNetwork.cs:236).
- 발사체 히트 제거는 Projectile.OnPublishAfterAttackEvent(Projectile.cs:805) 하나뿐이고 realDamage>0 일 때만 관통을 차감함. MISS·타 유저 발사체·기물(FunctionObject)·무적은 통과함.
- 스킬 이벤트 시전자 사본은 SkillController.casterSkillEventsBySkillIndex_ 에 오브젝트별로 저장(MemberwiseClone 얕은 복사, SkillController_EventDeliver.cs:419). 같은 프리팹 화신 두 개도 사본을 공유하지 않음.
- 카메라 상태의 Owner·Target 추적 대상은 CameraState.cameraOwner_ = ActiveSkillCamera 에 넘긴 시전자(CameraState.cs:140). MyCharacter 계열은 LocalCharacter.MyCharacter 를 매 프레임 조회.
- MMO 존에서 내 캐릭터 이동을 막는 것은 보스 몸통뿐(MovementComponent.cs:61-74)이고 일반·엘리트 몬스터는 트리거(Monster.cs:224). 존 서버 없는 MMO 콘텐츠(시련의 탑 등)는 모든 장애물에 막힘(:67).
- MMO 존 보스 밀어내기: Monster.cs:395 OnLateUpdate→PushOutMyCharacter(410)가 매 프레임 ComputePenetration 겹침량만큼 SetCurrentPos(기본 USE_MOVABLE_POS)+SendMoveData 를 호출함.
- 자동사냥 복귀(AutoCombatState.TryStartReturnToAnchor, COMBAT_RETURN_PATH_ID) 중엔 타겟 탐색을 안 함. AutoCombatState.IsReturnStalled 는 2초간 기준점 방향으로 1m 이상 못 가까워지면 복귀를 멈추고 기준점을 현재 위치로 옮김(AutoCombatState.cs:189-203).
- 제자리 사냥(StationaryHuntPolicy)은 기준에서 5m 넘으면 복귀 대기(IsReturnPending), 대기 반경 0.5m·복귀 도착 반경 2m. 복귀 중(AutoCombatState.cs:155)엔 교전 대상 null. 수동 이동 시 OnResume 이 기준을 현재 위치로 옮김.
- 자동전투 타겟 스킬 추적 CharacterChaseState: 사거리 = 스킬 사거리 + GetTargetHitRange(몬스터는 MonsterTable.HitRange). 못 닿으면 5초(CHASE_TIMEOUT) 후 IDLE. 보스 콜라이더에 붙으면 사거리 안으로 보는 접촉 판정(:230-234)은 보스에만 적용됨.
- 화신 변신 시 본체 시전은 기다리지 않고 HidePlayerCharacterByAvatar(LocalCharacter.Avatar.cs:745)의 ForceStop 으로 끊기며, 끊기는 쪽은 변신이 아니라 본체 스킬임. 지속시간 종료만 StartAvatarTransformTimer 가 시전 종료를 기다림.
- 변신 요청 응답 대기·예약 중 스킬 시전은 TryBeginSkillCast(SkillComponent.cs:363)와 CharacterChaseState.cs:200 이 막고, 자동전투는 AutoCombatState.cs:443 에서 대기 표시를 보고 멈춤. 이 검사를 안 거치는 시작 경로는 펫 스킬·무쌍 태그뿐.

### 함정
- CharacterDashState 는 타 플레이어 대시에도 진입하고(Util.cs:1388 원격 스킬 경로) CameraManager.StartExtraFOV 는 내 메인 카메라에 바로 걸리므로, 카메라·화면 효과는 IsMyCharacter 로 막아야 함.
- 대시 FOV 복구는 퇴장 시점 IsMyCharacter 재검사나 무조건 복구를 쓰면 안 됨. 대시 중 태그로 캐릭터가 바뀌면 FOV 가 남고, 타 플레이어 종료가 내 FOV 를 끊음. 시작 때 남긴 isExtraFovApplied_ 표시로만 복구함.
- MMOCharacterComponent.Skill.cs:240-242 의 SendSkillPacket 은 패리 State 일 때 보내지 않음. State 에서 이미 보내므로 중복 방지용이며, 패리 State 를 거치지 않는 STATE.SKILL 시전은 이 경로로 보냄.
- 서버 승인(Ans) 대기 잠금이 걸린 스킬은 서버가 Ans 를 안 보내면 5초간 잠김. 새 스킬 패킷을 State 에서 보내도록 바꾸면 서버의 Ans 응답 여부를 따로 확인해야 함.
- PassiveSkillDetailView.cs:132,145-149 는 첫 두 버프 중 하나라도 바뀌면 공통 isChanged 로 모든 칸이 CurrentAndNext 로 열림(칸별 판단 아님, IsTriggerEffectChanged 주석 '비교 기준 미확정').
- YulGangS 내 캐릭터는 EntityUseSkillNoti 를 무시함(Entity/EntityManager.cs:542). 시전 배율은 서버 attackSpeedRate 가 아니라 클라 Formula 의 AttackSpeed+ActionSpeed 로 정해짐(FormulaComponent.cs:228)
- UI 프리팹에 넣은 VFX 의 Effect 컴포넌트는 SetData 로 초기화하지 않으면 LateUpdate 가 파티클 isPlaying=false 를 종료로 보고 멈춤(Effect.cs:310-352). 중첩 인스턴스의 Effect 를 끄고 UIParticle.Play() 로 재생함.
- Effect.SetData(Effect.cs:454)는 대상이 무효면 설정도 반납도 하지 않고 돌아가, 풀에서 꺼낸 이펙트가 남을 수 있음.
- 기공 레벨업은 PassiveSkillModel.ApplyAnswer(:134-135)가 StateChanged(다시 그림)를 RequestAnswered 보다 먼저 보내 응답 시점엔 새 레벨이 이미 그려져 있음. CharacterPassiveAns 에 기공 번호가 없어 PassiveSkillSlot.IsLevelRaised 로 판단함.
- Git Bash sed -i 는 .prefab·CSV 의 CRLF 를 LF 로 바꾸고 heredoc 안의 \\ 도 줄임. 프리팹 수정은 Edit 도구나 정규식 없이 indexOf 를 쓰는 node 로 함.
- MMOSkillEvents.json·SagaSkillEvents.json 은 "$type" 으로 클래스명을 저장하므로 SkillEvent 클래스 이름 변경·중첩 타입 이동 시 로드가 깨짐.
- SkillEvent*.Editor.cs 는 #if UNITY_EDITOR partial 이라 런타임 코드에서 호출하면 플레이어 빌드만 깨짐.
- SkillController.StartCoolTime(:683)은 회피가 대시 스킬로 주인을 바꾸는데 대시가 없으면 skill=null NRE. 정리 전부터 있던 문제.
- 서버 AvatarTransformEndNoti 는 시전 중이어도 LocalCharacter.EndAvatarTransform(Avatar.cs:524)이 즉시 ForceStop 함. 시전이 끝날 때까지 해제를 미루는 건 로컬 타이머뿐.
- 화신 변신 시 버프는 즉시 화신으로 옮기지만 MyCharacter 교체·서버 통지 대상은 0.8초 뒤라, 그 사이 MyCharacter 버프를 보는 주기 판정(자동사용 0.5초)은 비어 보여 재사용함. 본체 버프 통지는 GetBuffReceiverByAvatar 로 화신에 반영함.
- 화신 생성 중 CreateFormula→ResetAllRP(FormulaComponent.cs:77)는 값이 같아도 HP 통지를 보내 CombatComponent.OnResourcePointChanged 의 사망 판정이 돎. 생성 시점의 화신은 MyCharacter 가 아니라 IsMyControlObject 가 false.
- 화신 2606(부용)·2610(하연)은 MMOSkillEvents.json 에 대시(2606301·2606401·2610301) 외 무공이 전부 없어, 시전하면 Req 만 나가고 CharacterSkillState.OnEnter 가 IsSkillEnded 로 즉시 IDLE 됨.
- 화신 무쌍절기(2601701~2612701, 2606·2610 제외)는 모두 0ms 에 ArmorType Invincible 이벤트가 있어 피격 리액션으로 끊기지 않음.
- 화신 한비광 무쌍절기 2602701(MOVE_CHANNELING)은 표 길이 2600ms 지만 1533ms LoopSection 이 900ms 부터 6회 되풀이해 실제 약 5.8초(서버 SkillTimeline.csv EndOffsetMs 6051).
- 끌어당기기는 어빌리티 22 PullForce(Ability/PullForce.cs)가 ExternalVelocity 로 구현하며, MMO 존 몬스터는 GravityBehavior 만 막혀 있어 피격 중 DirectionBehavior(이동 시간 0=제한 없음)에서 힘이 그대로 적용됨. MMO 화신 스킬 데이터 중 어빌리티 22 가 남은 곳은 SaveDatas/MMO/Playable/2607.json 의 2607202 하나뿐.
- SkillEventMonochrome.cs·SkillEventRadialBlur.cs 는 시전자 확인 없이 CameraManager 화면 효과를 켜고 끔. 타 유저 스킬도 내 화면에 적용되고 그 Revert 가 내 효과를 끔(ActiveVirtualCamera·CameraShake 는 IsMyCharacter 로 차단됨).
- MMOCharacterComponent.AfterSetMyCharacter(:82)의 OnSkillUsed+=SendSkillPacket 구독은 AfterDestroy(실제 파괴)에서만 풀려 풀 재사용 후에도 남음. 화신처럼 타 유저가 같은 인스턴스를 받으면 그 시전이 내 UseSkillReq 로 나갈 수 있음.
- 타격 대미지 비율(_HitRatio)은 타격 시점의 attacker.AttackCountFactorRatio(DamageEventComponent.cs:111)를 쓰고, SkillController.Stop()이 이 값을 1로 되돌림.
- PlayableCharacter.ServerHealth(Object/Combat/ServerHealth.cs)는 풀에서 다시 꺼낼 때 초기화되지 않음. IsDead 는 MaxHp!=0 이고 조작 대상이 아니면 ServerHealth.Hp==0 으로 판정함(PlayableCharacter.Entity.cs:52).
- Projectile 의 IsDisappearWithMaster 는 주인 DeadObject·OnTagOut 만 구독하고 풀 반납·RemoveObject 는 듣지 않음(이 플래그의 발사체 0·32·34·35·36 은 MMO 스킬이 안 씀).
- ProjectileSaveDatas.json 108·109(2051014·2051015)와 11107(2612701 경유)은 소멸 시 0번 Arrow(테스트용 arrow.prefab, 직선 LifeTime 200초, 경로 점 없음)를 만들어 화살이 제자리에 약 200초 남음.
- LocalPoints 가 빈 직선 궤도는 ProjectilePath 가 null 이라 ProjectileMoveBehavior.OnUpdate 가 바로 Completed 를 돌려 움직이지 않고, 중력 무시라 IsDestroyGround 도 동작하지 않아 수명만으로 사라짐.
- SteeringBehavior.SetCurrentPos(SteeringBehavior.Accessor.cs:227~233)는 USE_MOVABLE_POS·이동불가 영역·이동량 0.2m 초과면 이동을 버려, 벽 쪽으로 깊게 겹치면 보스 밀어내기가 매 프레임 버려질 수 있음.
- CharacterMoveAns 실패(ZoneNetwork.cs:114)는 EntityManager.OnLocalMoveFailed(EntityManager.cs:277)에서 이벤트만 보내고 소비처가 없음. 내 위치를 서버가 되돌리는 클라 경로는 OnCharacterTeleportNotify 뿐.
- SkillEventCreateProjectile.RevertDatas 는 발사체 주인(GetMaster())이 시전자의 주인과 같은지로 자기 발사체를 가려, 같은 주인의 소환체 둘이 같은 스킬을 쓰고 발사체가 풀에서 재사용되면 구분하지 못함(현 데이터엔 해당 이벤트 없음).
- Projectile.Reset(Projectile.cs:237)은 풀에서 꺼낼 때 ProjectileEvents 를 비움. 소환 해제 반납 경로가 이벤트를 안 비워도 다음 사용자에게 넘어가지 않음.
- SkillEventCreateProjectile.CreateRandomObjects 는 생성한 발사체를 리스트로 들고 대기 루프 직후 취소를 확인하며, RevertDatas 가 리스트 전체에서 SkillFinished 이벤트를 뗌. 단일 필드 projectile_ 로 되돌리면 앞 발사체 이벤트가 남음.
- 변신 응답이 5초 넘게 늦으면 대기가 풀려 재요청이 나가고 서버가 '이미 변신 중'으로 거절하며 클라는 무시함. 이때 첫 응답이 뒤늦게 오면 'AvatarTransformAns 성공인데 클라 변신 실패' 경고가 잘못 뜰 수 있으나 동작엔 영향 없음.

### 검증 방법
- 패킷 송신 변경은 오프라인 컴파일로는 문법만 확인됨. 실제 송수신과 Ans 성공은 로그인한 에디터 Play 에서 Editor.log 로 확인해야 함.
- UI 로컬라이징 미적용 점검은 프리팹 YAML 에서 m_text 가 있고 m_StringKey 가 빈 텍스트를 뽑아 코드 덮어쓰기와 대조함(키 없는 Lv.99·Option A 는 런타임 자리표시자).
- 서버 타이밍 검증표 YGSTable/Output/ServerData/SkillTimeline.csv 는 SkillTimelineExporter 가 배속을 반영한 실제 ms 로 만들므로, 스킬 길이·타격 시점 변경은 이 표의 EndOffsetMs 와 대조함.
- Editor 전용 파일(SkillEvent*.Editor.cs)은 Assembly-CSharp.csproj 에 속하고 UNITY_EDITOR 가 정의돼 있어 Assembly-CSharp 와 Assembly-CSharp-Editor 를 함께 오프라인 컴파일함(combat-skill-offline-compile --keep, 안 쓰면 임시 폴더가 지워져 로그가 안 남음).
- 스킬툴 UI 라벨·토글 변경은 컴파일로 확인되지 않으므로 Unity 스킬툴(F6)에서 해당 이벤트를 열어 직접 봐야 함.
- 발사체 이벤트 정리 변경은 스킬툴(F6)에서 랜덤 생성 발사체에 '스킬 종료 시 제거' 소환 이벤트를 임시로 달아, 스킬 도중 적중은 소환되고 종료 후 적중은 안 되는지 직접 확인함.

### 관례
- 버프 툴팁은 ToolTipData(Current/Next, LevelDisplay Current/Next/CurrentAndNext, Side Left/Right)로 열림. 기본값은 Current·Left. Next 표시는 항상 Current 와 비교해 MMOSkillHelper.VALUE_CHANGED_COLOR 로 강조.
- 스킬 타임라인 원본은 Assets/Tools/SkillTool/SaveDatas/{MMO/Playable,Saga}/**.json 이고, Assets/DataTable/Json/MMO·SagaSkillEvents.json 은 gitignore 된 자동 생성물이라 이력은 SaveDatas 에서 추적함.
- 스킬 코드 이력은 YulGangS/YulGangS 안쪽이 git 저장소이고 바깥 YulGangS 폴더는 아님. git log --author=이름 으로 추적함.
- 애니메이션 클립 Loop Time 은 .anim YAML 의 m_AnimationClipSettings.m_LoopTime(1=켜짐)이고 Loop Pose 는 m_LoopBlend 라 별개임. 파일이 CRLF 라 한 줄만 바꾸고 git diff 로 확인함.
- EndAvatarTransform 은 변신 처리·네트워크·맵/채널 이동·도둑추격 종료에서만 불리며 스킬 쪽에서 변신을 끝내는 경로는 없음. 채널·맵 이동 해제는 의도된 동작.
