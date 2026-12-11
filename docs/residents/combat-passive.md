---
id: combat-passive
name: 패시브스킬 담당
team: 전투
project: YulGangS
order: 6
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
- 기공 상세 버프 칸 클릭은 BuffSlot.prefab(UI/Prefabs/Common/Buff) 루트 Button 이 칸 전체 이미지(raycast on)로 받고, 툴팁 데이터는 SkillBuffSlot.OnClickButton 이 결정한다.
- 패시브 다음 레벨 비교 데이터는 PassiveSkillDetailView.SetPassiveLevelData 가 칸에 넣고, 비교하지 않는 슬롯은 데이터를 null 로 초기화한다. 툴팁 프리팹은 UIPopupBuffToolTip.prefab.
- 버프 툴팁 Desc 흐름: BuffDetailData.Localize(:216)가 빈 키·없는 키를 빈 문자열로 바꾸고, UIPopupBuffToolTip.SetBuff(:186)가 DefaultPanel·PassiveSkillPanel/NowLevel·NextLevel 각 Contents/Desc/OptionText 에 넣음.
- 기공 툴팁 다음 레벨 변경값 강조는 UIPopupBuffToolTip.InitPassive(:156)가 HighlightChangedOptions 를 불러 처리하며, 변경된 옵션 ValueText 에 _nextLevelSection.Title(NextLevel InfoText) 색을 쓴다.
- 기공 프리셋 드롭다운은 PassiveSkillView.RefreshPreset(:291)가 채우고 프리셋이 1개 이상·Count<PASSIVE_SKILL_PRESET_MAX 일 때만 마지막 '+' 항목을 붙임. '+' → UIPopupPresetResetConfirm(Add, PASSIVE_SKILL_PRESET_ADDITEM 1개 보유 확인) → CharacterNetwork.SendCharacterPassivePresetAddReq(RMI CharacterPassivePresetAdd, 인자 없음), 응답은 공용 CharacterPassiveAns.
- 기공 전투력 경로: 레벨 변경 시 SkillController.RefreshPassiveSkillStats→SkillStatUtil.FillStatFields, 합산은 MMOCharacterComponent.Formula.cs SumPassiveSkillBattlePoint→Skill.CombatPower(Skill.cs:473, 스탯×BattlePoint+고정값).
- 정파/사파 선택 퀘스트는 QuestTable 의 310201005 '강호의 갈림길' 하나뿐이며 목표 310051(장문 대화)·310052(진영 선택, TutorialIndex 1005)이고, 팝업은 UIPopupSelectFaction.cs:35 가 목표 ID 를 상수로 가진다.
- 진영 선택 팝업 UIPopupSelectFaction.prefab 은 정파(Justice)·랜덤(None)·사파(Evil) 버튼 3개이며(:1419), 랜덤은 서버가 정파/사파 중 하나를 정해 준다.

### 관례
- NextLevelMark(+) 는 표시 전용이라 Button 을 붙이지 않고 raycastTarget=false 로 둔다. 그래야 클릭이 아래 칸 버튼으로 전달된다.
- 버프 툴팁 Desc 가 비면 UIPopupBuffToolTip.cs:188-193 에서 OptionText 오브젝트를 비활성화하고, 내용이 있으면 다시 활성화함. 팝업을 열 때마다 새로 정하며 프리팹은 수정하지 않음.
- 현재/다음 레벨 옵션 짝짓기는 SetOptions 가 행마다 기록한 키(대상·확률·지속시간 고정, 효과는 EnumTypeCategory·ApplyType·CalculateType·주기 여부)로 FindMatchingOption 이 맞추고, 같은 키가 여럿이면 등장 순서로 짝짓는다. 이름·순번만 비교하면 안 된다.
- 프리셋 추가 응답은 요청 종류가 아니라 내용으로 판별함: CharacterNetwork.cs:595 에서 성공 응답의 프리셋이 클라 목록에 없으면 추가로 보고 반영 후, 현재가 아니면 SendCharacterPassivePresetChangeReq 를 보냄
- 진영 선택 팝업은 튜토리얼 그룹 번호가 아니라 Faction 종류로 등록되므로(UIPopupSelectFaction.cs:42), 1005 를 고정할 필요 없이 TutorialTable 그룹 번호와 310052 의 TutorialIndex 값만 서로 맞으면 된다.
- 사용자가 문서 형식(표 등)을 직접 지정하면 docs/cards/readable_doc_rules.md 의 기본 규칙(표 금지)보다 사용자 지정을 우선하고, 표 아래에 같은 내용을 목록으로도 둔다.

### 함정
- BuffDetailData.Localize(BuffDetailData.cs:216)는 빈 키·(NULL) 없는 키를 빈 문자열로 바꾸고, UIPopupBuffToolTip.SetText 는 빈 값을 공백 " " 으로 넣어 오브젝트를 켜 둔다.
- 툴팁 Desc 의 OptionText 만 끄면 부모 Desc(VerticalLayoutGroup, 간격 10)와 형제 Line(구분선)은 그대로 보임. 완전히 숨기려면 끄는 대상을 부모 Desc 로 바꿔야 함.
- MMOSkillHelper.cs:14 VALUE_CHANGED_COLOR 는 기공 상세와 무공 비교의 변경값 색에 공용이라, 값을 바꾸면 두 화면이 같이 바뀐다.
- 현재 레벨에 버프가 없으면(0레벨) 다음 레벨 값이 전부 새 값으로 간주되어 모두 강조된다.
- PASSIVE_SKILL_PRESET_MAX 는 실행 때 Assets/Scripts/Share/Constant/Constants.cs:301(4)을 읽고 YGSTable Constants.txt:338 원본은 1이며 ADDITEM 도 없어, 생성기를 다시 돌리면 +가 사라지고 컴파일이 깨진다.
- PassiveSkillView 는 활성 동안만 이벤트를 구독하고 PassiveSkillModel 은 5초 넘은 응답의 요청 종류를 None 으로 처리하므로, 응답 후속 처리는 등록된 OnCharacterPassiveAns 에서 응답 내용으로 판단해야 함.
- UIPopupPassiveCategoryUnlock.prefab 의 Root/LayoutGroup/Title 은 복사 원본 UIPopupPresetResetConfirm.prefab 과 달리 m_IsActive 0 으로 커밋돼 있었고(65f1fba35c), 코드에서 켜고 끄지 않아 프리팹에서만 정해진다.
- 로컬라이징 키 행이 클라 CSV(LocalizingTextTable*.csv)에 없으면 LocalizingManager.cs:272 가 '(NULL) 키' 를 돌려주므로, 새 키를 쓰면 행 존재를 rg 로 먼저 확인한다.
- 패시브 레벨 표 SkillUseType_1 열은 SkillUseType enum 이 아니라 SkillPassiveData[0].StatType(CommonEnum)으로 읽힘(Share/CSVScript/MMOCharPassiveSkillLevelTable.cs:93).
- 전투력은 서버도 따로 계산하므로(랭킹·아레나·파티) 클라 규칙(StatType None 기공 스킬당 +100, Skill.cs:369)을 바꾸면 서버 반영을 별도 보고해야 함.
- 퀘스트 표(QuestTable.csv)에는 진영에 따라 갈리는 퀘스트가 없고 선행 조건 종류는 Quest·DungeonClear·None 세 가지뿐이라, 진영 분기는 표가 아니라 서버·클라 코드에서 처리된다.
