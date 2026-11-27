---
id: unity-general
name: 일반 담당
team: 유니티
project: YulGangS
order: 10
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
### 함정
- Unity 에디터가 열려 있을 때 `git pull --rebase` 가 DLL(예: Assets/Plugins/CombatC/Plugins/x86_64/CombatCoreC.dll)을 되돌리다 `unable to unlink old ... Invalid argument` 로 실패하면 작업 트리는 그대로이고 병합 충돌이 아니다.
- AddressablesManager.GetAssetsHandleAsync(AddressablesManager.cs:176)는 실패 핸들을 await 하면 예외를 내지만, GameObjectPool.GetHandle(:570)은 실패 시 default 를 반환하고 _failedAddresses 에 캐시한다.
- TutorialManager.TryStart 는 이벤트 대사 등 연출 중이면 SetPending 으로 보류하고 Update 에서 재시도함. 보류 중엔 게임이 멈추지 않고 로그도 없음(TutorialManager.cs:256-259,343-352).
- InputEX.CursorLock.cs 는 Esc·포커스 이탈 등 외부 잠금 해제 때 내부 상태만 맞추고 Ctrl 보기 설정은 바꾸면 안 됨. 조건이 사라지면 설정대로 재잠금하며, 설정 변경은 Ctrl 키·던전 이탈뿐임.
- PopupManager.IsAnyWindowPopupOpen(:814)은 열린 팝업 목록 기준이라 활성 상태를 보지 않음. 안 보이는 팝업이 목록에 남으면 커서가 계속 보일 수 있음.
- Git Bash 의 sed -i 는 CRLF 파일의 CR 을 지워 LF 로 바꾸므로, 수집 스크립트 치환은 node 로 하거나 sed 뒤에 CRLF 를 되돌려야 함.
- 이 프로젝트는 도메인 리로드가 꺼져 있어(EnterPlayModeOptions: 1) Play 세션 사이에 static·에셋 상태가 남을 수 있다. 입력 액션 에셋도 예외가 아닐 수 있다.
- InputSystem 에셋을 리임포트하면 StarterAssets.inputactions.meta 의 generateWrapperCode 가 1→0, importer script 참조가 {instanceID: 0} 으로 바뀔 수 있어 git diff 로 확인해야 한다.
- 테이블 CSV 10종(Monster·NPC·MMOCharacter 등)의 주소 500건 교차 확인(2026-11-09) 결과 파일 없음 20건, 파일은 있는데 미등록 0건이었다.

### 검증 방법
- 병합 충돌 여부는 `git merge-tree` 로 HEAD 와 origin/master 를 미리 병합해 확인하고, 특정 파일을 바꾼 커밋은 `git log -- <경로>` 로 작성자·push 여부까지 추적한다.

### 핵심 파일
- 어드레서블 그룹(Assets/AddressableAssetsData/AssetGroups)은 폴더 엔트리 방식이며 주소는 에셋 전체 경로라, 등록된 폴더에 파일을 넣으면 주소가 자동으로 생긴다.
- ESC 입력 경로: StarterAssets.inputactions 의 Gamepad1/Back(<Keyboard>/escape) → InputEX.OnBack → GameManager.ProcKeyUp → Module.OnKeyUp 순서로 전달된다.
