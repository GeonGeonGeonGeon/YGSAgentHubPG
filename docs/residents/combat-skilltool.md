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

### 함정
- 테스트씬 캐릭터는 @CharacterRocation 기준점의 자식이라 기준점 scale 이 곱해지고, CreateCharacter 의 각 분기가 Vector3.one 을 SetScale 에 넘기면 프리팹 루트 scale 이 1로 덮인다.
- 기준점을 자식에서 떼면 RemoveTestCharacter 의 기준점 자식 순회 삭제와 로컬 좌표 배치가 깨지므로, 기준점 scale 문제는 떼지 말고 localScale 보정으로 푼다.
- 부모 scale 이 축마다 다르면(특히 회전과 겹칠 때) localScale 보정으로 월드 크기를 정확히 맞출 수 없어 ApplyPrefabWorldScale 이 경고 로그만 남긴다. Assets/Scenes 의 @CharacterRocation 119개 씬은 모두 균일 scale 이다.
- InputEX 마우스 인덱스는 GetMouseButton(1)=좌클릭, (2)=우클릭이고 휠클릭 매핑은 없음(InputEX.cs:273). 레거시 Input 번호(1=우, 2=휠)로 쓰면 어긋나므로 Mouse.current 를 직접 읽을 것.
- URP FreeCamera 는 Input System 경로에서 켜져 있으면 버튼과 무관하게 마우스 delta 로 회전하고 좌클릭을 10배 가속으로 읽음. Shift 가속은 leftShiftBoost 가 항상 false 라 동작하지 않음.
- 사가 캐릭터 소환 시 프리캠 조작 입력(우클릭 Parry, WASD 이동, Q/E 스킬)이 KeyMapping.inputactions 로 함께 들어가며 입력 차단 토글(LocalUser.IsBlockInput)로만 막힘.
- InputEX 는 등록된 키 상태만 들고 있어(InputEX.cs:98 CheckGetKey) Tab 같은 비등록 키는 UnityEngine.InputSystem.Keyboard.current 로 읽어야 함.

### 검증 방법
- Editor 코드 확인은 `node tools/unity-offline-compile/run.js <YulGangS/YulGangS 경로> Assembly-CSharp Assembly-CSharp-Editor` 처럼 런타임을 앞에 함께 줘서 새 공개 멤버가 든 새 dll 을 참조하게 함. 런타임 빌드가 실패하면 Editor 는 Library 의 옛 dll 을 참조하므로(출력에 표시) 런타임 에러 0 을 먼저 확인.
- 오프라인 Roslyn 은 AINode.cs:129 CS0507 선언 오류 때문에 메서드 본문을 검사하지 않으므로, protected override 로 고친 AINode.cs 사본으로 바꿔 넣어야 본문 오류까지 나옴. Unity 2022.3.62f2 는 C:/Unity/Hub/Editor/2022.3.62f2 에 있음.
- 마우스·키보드 카메라 조작은 자동 재현이 안 돼 에디터 Play 모드 수동 확인이 필요함(unity-bridge.sh 없음). 코드·컴파일 검증만으로는 실동작이 확인되지 않음.
