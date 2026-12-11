---
id: combat-skilltool
name: 스킬툴 담당
team: 전투
project: YulGangS
order: 8
keywords: 스킬툴,SkillTool,AnimationTool,타임라인
paths: YulGangS/Assets/Tools/SkillTool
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
- 스킬툴 캐릭터 소환은 SkillTool.DataWindow.cs:1031 이 SkillTestSceneManager.CreateCharacter(OBJECT_TYPE, index)를 부르는 한 경로뿐이며, 생성 직후 ApplyPrefabWorldScale 이 크기를 맞춘다.
- 프리팹 원래 루트 scale 은 RenderComponent.InitScale(생성 직후 CaptureInitScale)에 있고, ApplyPrefabWorldScale 은 이를 부모 lossyScale 로 나눠 localScale 로 설정한다.
- 스킬테스트씬 프리캠 버튼 판정은 SkillTestSceneManager.UpdateFreeCameraHold 가 Mouse.current 우클릭·휠클릭을 직접 읽어 FreeCamera 를 켜고 끔(옵션 UI 위 입력은 무시).
- 테스트씬에서 커서 잠금은 InputEX.CursorLock.cs 가 SkillTestSceneManager 싱글턴 존재 시 마우스 시점 잠금을 꺼서 막음(싱글턴은 SkillTestSceneManager.cs:114 생성, :619 파괴).
- 스킬툴 CameraDirection 모드는 SkillTool.DefaultWindow.cs 의 ShowSkillCameraDirection 이 SkillEventActiveVirtualCamera.Editor.cs 의 ActiveSkillCamera(parent, duration)(에디터 전용 partial)로 무제한 스킬카메라를 띄우고 SkillCameraInspector.cs 로 편집함.
- 스킬툴 미리보기 스킬 정보(MMO·Saga)는 SkillTool.DataWindow.cs:1096,1114 에서 만들며 테이블의 스킬 타입을 넣어야 하고, 툴 재생은 SkillController_EventDeliver.cs:338 에서 현재 스킬 타입을 지정함.
- 스킬 등록 경로: CommonSharedData.cs:149-165 가 캐릭터 인덱스의 SkillTable 스킬 그룹으로 보유 목록을 채우고, SkillComponent.cs:180-205 는 보유 목록에 든 스킬만 등록함. 무쌍 캐릭터 1~12 그룹은 10001~10012.
- 스킬툴 미리보기 시 MMO 무공 슬롯은 SkillTool.DataWindow.cs:1083 이 AddSkill 직후 MMOSlots.Restore(new[]{skillInfo.Index})로 그 스킬만 1번칸에 채움(SkillController.MMOSlots=MMOSkillSlotBook, 장착 불가 무공은 거르고 변경 시 슬롯 이벤트 발생).

### 함정
- 테스트씬 캐릭터는 @CharacterRocation 기준점의 자식이라 기준점 scale 이 곱해지고, CreateCharacter 의 각 분기가 Vector3.one 을 SetScale 에 넘기면 프리팹 루트 scale 이 1로 덮인다.
- 기준점을 자식에서 떼면 RemoveTestCharacter 의 기준점 자식 순회 삭제와 로컬 좌표 배치가 깨지므로, 기준점 scale 문제는 떼지 말고 localScale 보정으로 푼다.
- 부모 scale 이 축마다 다르면(특히 회전과 겹칠 때) localScale 보정으로 월드 크기를 정확히 맞출 수 없어 ApplyPrefabWorldScale 이 경고 로그만 남긴다. Assets/Scenes 의 @CharacterRocation 119개 씬은 모두 균일 scale 이다.
- InputEX 마우스 인덱스는 GetMouseButton(1)=좌클릭, (2)=우클릭이고 휠클릭 매핑은 없음(InputEX.cs:273). 레거시 Input 번호(1=우, 2=휠)로 쓰면 어긋나므로 Mouse.current 를 직접 읽을 것.
- URP FreeCamera 는 Input System 경로에서 켜져 있으면 버튼과 무관하게 마우스 delta 로 회전하고 좌클릭을 10배 가속으로 읽음. Shift 가속은 leftShiftBoost 가 항상 false 라 동작하지 않음.
- 사가 캐릭터 소환 시 프리캠 조작 입력(우클릭 Parry, WASD 이동, Q/E 스킬)이 KeyMapping.inputactions 로 함께 들어가며 입력 차단 토글(LocalUser.IsBlockInput)로만 막힘.
- InputEX 는 등록된 키 상태만 들고 있어(InputEX.cs:98 CheckGetKey) Tab 같은 비등록 키는 UnityEngine.InputSystem.Keyboard.current 로 읽어야 함.
- SkillCameraInspector.cs 의 Save 는 MarkSkillDataDirty 로 미저장 표시를 붙여야 함. 안 붙이면 스킬 저장 버튼을 눌러도 고친 카메라 값이 저장되지 않음.
- 스킬툴 전용 함수를 '쓰는 곳이 없다'고 지우는 정리가 있었음(33719c1000 이 ActiveSkillCamera 삭제, 3b6c806be3 이 CameraDirection 분기 주석 처리). 에디터 전용 기능이 사라지면 git 이력부터 확인할 것.
- 편집용 카메라는 실제 실행 경로 SkillEventActiveVirtualCamera.cs 의 설정(LastPosToMainCamera·UseMapCollider·IsLockOnCamera·UseAutomaticFollowCamera)을 같이 적용해야 미리보기가 실제와 같음. HorizonFlipByDir 는 저장 오프셋을 그대로 보여야 해서 일부러 제외함.
- 미리보기 스킬 정보에 스킬 타입이 비면 기본값 Max 가 되고 SkillCancelRuleTable 의 Max 행 이동 규칙이 Cancel 이라, 이동 입력(LocalControlDriver.MoveUser→UpdateMove→CanMoveState→ChangeState(MOVE))이 오면 스킬이 즉시 풀림.
- 스킬툴 재생은 스킬 상태를 거치지 않아 스킬이 끝나도 현재 스킬 번호가 남으므로, SkillController_EventDeliver.cs:353 부근에서 종료 시 번호를 비워야 함. 안 비우면 스킬 종료 뒤에도 이동이 막힘.
- 실제 게임의 무쌍절기(UltimateSkill 규칙, MMO 존은 캔슬 구간 판정)는 MOVE 로 넘어가지 않고 IsControlMoving 만 켜져 SkillEventMoveThrough 가 입력 방향으로 움직임. 툴에서 이 규칙을 타게 하면 평타 등도 캔슬 구간 전 이동 입력이 먹지 않음.
- 스킬툴이 무쌍 캐릭터 CharacterInfo 를 항상 1번 캐릭터 인덱스로 만들면 보유 스킬 목록이 1번 그룹이라 다른 캐릭터 스킬이 등록되지 않음. SkillTestSceneManager.cs:393 은 createCharacterIndex 를 생성 정보와 캐릭터 생성에 같이 넘겨야 함.
- 스킬 폴더 재분류(5b6c59d9 12-09 5b5e1c59d9) 때 SkillController 의 RestoreMMOSkillSlots 가 MMOSlots.Restore 로 옮겨져 툴 호출이 CS1061 로 깨졌음. 런타임 리팩터링 뒤에는 툴이 부르는 SkillController 함수가 남아 있는지 Editor.log 로 확인할 것.
- 폴더 재분류 뒤에는 csproj 가 옛 소스 경로를 그대로 들고 있어 오프라인 컴파일 전에 옮겨진 파일 경로를 고치고 새 파일을 추가해야 함. 컴파일 확인용 임시 폴더 Temp/rtcheck_compile/ 는 사용자 허락 없이 지우지 말 것.

### 검증 방법
- Editor 코드 확인은 `node tools/unity-offline-compile/run.js <YulGangS/YulGangS 경로> Assembly-CSharp Assembly-CSharp-Editor` 처럼 런타임을 앞에 함께 줘서 새 공개 멤버가 든 새 dll 을 참조하게 함. 런타임 빌드가 실패하면 Editor 는 Library 의 옛 dll 을 참조하므로(출력에 표시) 런타임 에러 0 을 먼저 확인.
- 오프라인 Roslyn 은 AINode.cs:129 CS0507 선언 오류 때문에 메서드 본문을 검사하지 않으므로, protected override 로 고친 AINode.cs 사본으로 바꿔 넣어야 본문 오류까지 나옴. Unity 2022.3.62f2 는 C:/Unity/Hub/Editor/2022.3.62f2 에 있음.
- 마우스·키보드 카메라 조작은 자동 재현이 안 돼 에디터 Play 모드 수동 확인이 필요함(unity-bridge.sh 없음). 코드·컴파일 검증만으로는 실동작이 확인되지 않음.
- 오프라인 컴파일로 Assembly-CSharp·Assembly-CSharp-Editor 오류 0과 dll 생성 시각이 소스 수정 시각보다 늦은지까지 확인할 수 있으나, 편집 화면·Save·Cancel 동작은 에디터 Play 수동 확인이 필요함.
- 스킬툴 이동 캔슬 확인은 에디터 Play 모드에서 무쌍절기(예 2602701) 재생 중 이동 키를 눌러 스킬 유지·MoveThrough 방향 전환과, 종료 후 다시 걸을 수 있는지를 수동으로 봐야 함.
- 스킬툴 MMO 슬롯 동작은 에디터 Play 에서 스킬 실행 시 1번칸에만 해당 스킬이 있고 나머지가 비는지, 무쌍절기가 1번칸에 장착되는지를 수동 확인해야 함(오프라인 컴파일로는 확인 불가).
