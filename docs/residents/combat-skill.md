---
id: combat-skill
name: 일반스킬 담당
team: 전투
project: YulGangS
order: 5
keywords: 스킬,skill,버프,디버프,쿨타임,캐스팅,스킬이벤트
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
- 버프 툴팁(UIPopupBuffToolTip)은 SkillBuffSlot.cs:64 한 경로로만 열림. 호출부: CharacterSkillDetailView·MMOSkillDetailView(기본 SetSkill), PassiveSkillDetailView(기공), SkillBuffView.SetSkill(강화창).
- 공격 스킬 시간 배율은 SkillComponent.OnUseSkill 이 FormulaComponent.BeginCastTimeScale 로 시전 동안 고정하며, 남·몬스터는 EntitySkill.AttackSpeedRate 를 OnActiveSkillFromNetwork 3번째 인자로 넘긴다.
- 서버 전투 스탯은 FormulaComponent.ApplyServerStats 로 보관하고 TryGetServerStat·GetSignedCombatStat 으로 읽는다(서버 권위가 아니면 false·Formula 값).
- 화신 변신 이름 컷인은 LocalCharacter.Avatar.Direction.cs ShowAvatarTransformNameUI가 PopupLayer에 AvatarNameUI를 붙이며, 팝업 숨김은 PopupVisualHandler(:91-97)가 집중선과 같은 값으로 호출함.

### 함정
- CharacterDashState 는 타 플레이어 대시에도 진입하고(Util.cs:1388 원격 스킬 경로) CameraManager.StartExtraFOV 는 내 메인 카메라에 바로 걸리므로, 카메라·화면 효과는 IsMyCharacter 로 막아야 함.
- 대시 FOV 복구는 퇴장 시점 IsMyCharacter 재검사나 무조건 복구를 쓰면 안 됨. 대시 중 태그로 캐릭터가 바뀌면 FOV 가 남고, 타 플레이어 종료가 내 FOV 를 끊음. 시작 때 남긴 isExtraFovApplied_ 표시로만 복구함.
- MMOCharacterComponent.Skill.cs:240-242 의 SendSkillPacket 은 패리 State 일 때 보내지 않음. State 에서 이미 보내므로 중복 방지용이며, 패리 State 를 거치지 않는 STATE.SKILL 시전은 이 경로로 보냄.
- 서버 승인(Ans) 대기 잠금이 걸린 스킬은 서버가 Ans 를 안 보내면 5초간 잠김. 새 스킬 패킷을 State 에서 보내도록 바꾸면 서버의 Ans 응답 여부를 따로 확인해야 함.
- PassiveSkillDetailView.cs:132,145-149 는 첫 두 버프 중 하나라도 바뀌면 공통 isChanged 로 모든 칸이 CurrentAndNext 로 열림(칸별 판단 아님, IsTriggerEffectChanged 주석 '비교 기준 미확정').
- YulGangS 내 캐릭터는 EntityUseSkillNoti 를 무시함(Entity/EntityManager.cs:542). 시전 배율은 서버 attackSpeedRate 가 아니라 클라 Formula 의 AttackSpeed+ActionSpeed 로 정해짐(FormulaComponent.cs:228)
- YulGangS FormulaComponent.GetSignedCombatStat(:176)은 남의 캐릭터만 서버 스탯(_serverStats)을 쓰고, 내 캐릭터는 받은 서버 스탯을 무시하고 클라 Formula 를 씀
- UI 프리팹에 넣은 VFX 의 Effect 컴포넌트는 SetData 로 초기화하지 않으면 LateUpdate 가 파티클 isPlaying=false 를 종료로 보고 멈춤(Effect.cs:310-352). 중첩 인스턴스의 Effect 를 끄고 UIParticle.Play() 로 재생함.
- 기공 레벨업은 PassiveSkillModel.ApplyAnswer(:134-135)가 StateChanged(다시 그림)를 RequestAnswered 보다 먼저 보내 응답 시점엔 새 레벨이 이미 그려져 있음. CharacterPassiveAns 에 기공 번호가 없어 PassiveSkillSlot.IsLevelRaised 로 판단함.
- PassiveSkillTreeView.Refresh 는 새 칸을 복제할 때(_cells.Count < cellCount)만 ParkSlots 로 모든 슬롯을 껐다 켬. 그 밖에는 HideSlotsFrom 으로 남는 슬롯만 끔. 슬롯 안 파티클을 켜 둔 채 두면 다시 그릴 때마다 재생될 수 있음.
- Git Bash sed -i 는 .prefab·CSV 의 CRLF 를 LF 로 바꾸고 heredoc 안의 \\ 도 줄임. 프리팹 수정은 Edit 도구나 정규식 없이 indexOf 를 쓰는 node 로 함.

### 검증 방법
- 패킷 송신 변경은 오프라인 컴파일로는 문법만 확인됨. 실제 송수신과 Ans 성공은 로그인한 에디터 Play 에서 Editor.log 로 확인해야 함.
- 오프라인 컴파일은 combat-skill-offline-compile 로 하고, 멀티 클라이언트 동작은 플레이로 확인.

### 관례
- 버프 툴팁은 ToolTipData(Current/Next, LevelDisplay Current/Next/CurrentAndNext, Side Left/Right)로 열림. 기본값은 Current·Left. Next 표시는 항상 Current 와 비교해 MMOSkillHelper.VALUE_CHANGED_COLOR 로 강조.
