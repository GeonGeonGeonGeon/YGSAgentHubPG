---
id: unity-general
name: 일반 담당
team: 유니티
project: YulGangS
order: 11
keywords: 에디터,빌드,어드레서블,Addressable,에셋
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
- 어드레서블 그룹(Assets/AddressableAssetsData/AssetGroups)은 폴더 엔트리 방식이며 주소는 에셋 전체 경로라, 등록된 폴더에 파일을 넣으면 주소가 자동으로 생긴다.
- ESC 입력 경로: StarterAssets.inputactions 의 Gamepad1/Back(<Keyboard>/escape, Value/Integer) → InputEX.OnBack → GameManager.ProcKeyUp → Module.OnKeyUp 순서이며, KeyMapping.inputactions 의 Close 액션도 escape 를 쓰지만 ESC 처리 경로는 Back 하나뿐이다.
- Assets/Resources/InputSystem.prefab 은 InputEX 와 PlayerInput(패키지) 두 컴포넌트이고, ESC 는 PlayerInput SendMessages → InputEX.OnBack 으로만 들어온다.
- 터치(UI)는 Assets/External/Mobile/Prefabs/EventSystem/UI_EventSystem.prefab 의 InputSystemUIInputModule 이 패키지 DefaultInputActions.inputactions 를 쓰고, ESC 는 InputSystem.prefab 의 PlayerInput 이 StarterAssets 를 쓴다.
- 프리팹 텍스트 로컬라이징은 TextMeshProExtensions.m_StringKey(Assets/Scripts/Extension/TextMeshProExtensions.cs:12)에 LocalizingTextTable 키를 넣어 연결하며, 플레이 중 ReplaceLocalString 으로 교체된다.
- 피격 림라이트 경로: DamageReceiverComponent.Presentation.cs PlayHitRimlight → RenderComponent.ChangeRimlight → RendererInfo.SetRimlightData, 데이터는 Assets/ScriptableObject/Preference/RimlightData.asset.
- URPSZToon 림은 RimlightData.RimlightSetting.toonRim* 와 RendererInfo.Material.cs MaterialInfo.InitToonRim 으로 적용하고, 피격 중 머티리얼 인스턴스에 _RIM 키워드를 켠다.
- InputSystem 패키지는 에디터 코드까지 Unity.InputSystem.dll 한 어셈블리에 들어 있다(PlayerInputEditor 등 네임스페이스 UnityEngine.InputSystem.Editor).

### 함정
- Unity 에디터가 열려 있을 때 `git pull --rebase` 가 DLL(예: Assets/Plugins/CombatC/Plugins/x86_64/CombatCoreC.dll)을 되돌리다 `unable to unlink old ... Invalid argument` 로 실패하면 작업 트리는 그대로이고 병합 충돌이 아니다.
- AddressablesManager.GetAssetsHandleAsync(AddressablesManager.cs:176)는 실패 핸들을 await 하면 예외를 내지만, GameObjectPool.GetHandle(:570)은 실패 시 default 를 반환하고 _failedAddresses 에 캐시한다.
- TutorialManager.TryStart 는 이벤트 대사 등 연출 중이면 SetPending 으로 보류하고 Update 에서 재시도함. 보류 중엔 게임이 멈추지 않고 로그도 없음(TutorialManager.cs:256-259,343-352).
- InputEX.CursorLock.cs 는 Esc·포커스 이탈 등 외부 잠금 해제 때 내부 상태만 맞추고 Ctrl 보기 설정은 바꾸면 안 됨. 조건이 사라지면 설정대로 재잠금하며, 설정 변경은 Ctrl 키·던전 이탈뿐임.
- PopupManager.IsAnyWindowPopupOpen(:814)은 열린 팝업 목록 기준이라 활성 상태를 보지 않음. 안 보이는 팝업이 목록에 남으면 커서가 계속 보일 수 있음.
- Git Bash 의 sed -i 는 CRLF 파일의 CR 을 지워 LF 로 바꾸므로, 수집 스크립트 치환은 node 로 하거나 sed 뒤에 CRLF 를 되돌려야 함.
- 이 프로젝트는 도메인 리로드가 꺼져 있어(EnterPlayModeOptions: 1) Play 세션 사이에 static·에셋 상태가 남을 수 있다. 입력 액션 에셋도 예외가 아닐 수 있다.
- InputSystem 에셋을 리임포트하면 StarterAssets.inputactions.meta 의 generateWrapperCode 가 1→0, importer script 참조가 {instanceID: 0} 으로 바뀔 수 있어 git diff 로 확인해야 한다.
- StarterAssets.inputactions 는 ProjectSettings/EditorBuildSettings.asset 에 project-wide actions 로도 지정되어 있고, InputSystem 1.14.1 이상은 ISXB-920 수정이 되돌려져 플레이 시작 때 모든 맵(Gamepad·Gamepad1·Keyboard1)이 켜진다.
- StarterAssets.inputactions.meta 의 generateWrapperCode 를 켜면 StarterAssets.cs(Shinzi.InputActions)가 생성되나 게임 코드에서 이 클래스를 참조하는 곳은 없다. .inputactions 임포터는 확장자로 정해져 meta 의 script 값과 무관하다.
- 패키지를 여러 번 바꾼 뒤 InputSystem.prefab 의 Missing Script 나 .inputactions.meta 의 script {instanceID: 0} 이 나오면 Library 의 스크립트 연결이 깨진 것이다. 리임포트·파일 복구로는 안 되고 Library 재생성으로 해결됐다(2026-12-01). Library/Artifacts 의 .inputactions 임포트 결과에서 ScriptedImporter 스크립트 인덱스가 -1 이어도 InputActionAsset 본체는 정상이며 같은 원인이다.
- 프리팹 YAML 의 한글은 m_text: "\uBCF4\uC0C1" 처럼 \u 이스케이프로 저장돼 한글 그대로 grep 하면 찾을 수 없다.
- 테이블에 없는 키를 m_StringKey 에 넣으면 화면에 (NULL) 이 표시된다. 키 존재 여부는 Unity 사본과 03_Data 원본 LocalizingTextTable.csv 양쪽에서 확인하고, 없으면 기획이 추가한 뒤 연결한다.
- LocalizingTextTableCH.csv 에서 RealTimeRank·RewardListText 값이 Empty 라 중국어 화면(필드 보스 실시간 기여도 HUD)에 'Empty' 로 표시된다.
- 피격 림 값은 첫 피격 뒤 PropertyBlock 에 남아 Play 중 머티리얼 Inspector 림 수정이 반영되지 않고, 림 키가 겹치면 먼저 끝난 키가 값을 복원해 다른 림이 일찍 꺼진다.
- Assets/_Art/URP_Sader/URPNPRsader/SZToon/URPSZToon.shader 는 림 프로퍼티가 _UseRim·_RimOffset·_RimThreshold·_RimIntensity 뿐이라 RendererInfo.Material.cs SetRimlightData 의 피격 림라이트가 적용되지 않는다.
- 원본과 ParrelSync 클론(YulGangS_clone_0)은 Assets·ProjectSettings 가 junction 이고 Packages 는 내용이 같다. 차이는 Library·UserSettings·메모리 상태뿐이다.

### 검증 방법
- 병합 충돌 여부는 `git merge-tree` 로 HEAD 와 origin/master 를 미리 병합해 확인하고, 특정 파일을 바꾼 커밋은 `git log -- <경로>` 로 작성자·push 여부까지 추적한다.
- Unity 브리지(Tools/unity-bridge.sh)가 없으면 오프라인 컴파일은 C:/Unity/Hub/Editor/2022.3.62f2/Editor/Data/DotNetSdkRoslyn/csc.dll 로 하며, AINode.cs:129 CS0507 은 오프라인 전용 기존 오류다.
