---
id: c-hib1cl
name: 깃매니저 담당
team: 깃허브
project: YulGangS
order: 19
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
- YGSTable 은 YulGangS 의 submodule(.gitmodules, branch=master)이고 별도 origin 을 가짐. 최신 받기는 두 저장소를 따로 fetch·merge 해야 함
- UIPopupMenu 는 Assets/UI/Prefabs/Popup/UIPopupMenu.prefab 과 Assets/Scripts/UI/Popup/UIPopupMenu.cs 로 나뉘어 있어, 오브젝트 추가자와 제어 코드 추가자가 다를 수 있음
- ParrelSync 클론 YulGangS_clone_0 은 Assets·ProjectSettings 만 원본과 JUNCTION 으로 연결되고 Library 는 따로 써서, Library/ShaderCache 파일로 원본과 부딪히지 않음(dir /AL 로 확인)
- YulGangS 의 기본 브랜치는 main 이 아니라 master 임. 최신 받기는 origin/master 기준으로 함
- 019ea02eda 부터 SkillController_EventDeliver.cs 는 Assets/Scripts/Skill/Controller/SkillEventPlayer.cs 로 분리되고 필드명이 procEvents_ 에서 _procEvents 식으로 바뀜
- 019ea02eda 이후 이벤트 재생 API(GetRecordObject·IsSkillEnded·CurrentSkill 등)는 SkillController.EventPlayer 로 옮겨졌고, CancelInputs·CoolTimes·HasReuseCount·IsInCoolTime 은 SkillController 에 남음

### 함정
- YulGangS 는 core.autocrlf=true 에 CRLF 로 저장된 blob 이라 git merge-file 로 미리 합쳐 보면 파일 전체가 가짜 충돌로 나옴
- 옛 SkillController_EventDeliver.cs 를 고친 stash 는 이름 변경과 LF 전환 때문에 파일 전체가 충돌함. 원격 SkillEventPlayer.cs 를 기준으로 로컬 수정 지점만 새 이름 규칙으로 옮겨야 함
- YulGangS 에서 stash 할 때 YGSTable 서브모듈(M YGSTable)은 ':(exclude)YGSTable' 로 빼야 함
- 상위 저장소가 기록한 YGSTable 포인터(081e5090c1)는 origin/master 에서도 안 바뀌어 로컬 체크아웃(eb7c550a0)과 어긋남. 맞추려면 상위 저장소에 git add YGSTable 후 커밋이 필요해 승인이 있어야 하고, 새 클론은 옛 커밋을 받음

### 검증 방법
- 병합 전 충돌 사전 확인은 git stash create + git merge-tree --write-tree 로 해야 정확함 (exit 0 이면 충돌 없음)
- 병합 후에는 git status 가 병합 전과 같은지, origin/master 와 0/0 차이인지, 임시 stash 와 index.lock 이 남지 않았는지 확인함
- 프리팹 오브젝트 추가자는 git log -S "m_Name: 이름" -- 프리팹경로 로 찾고, 코드는 git blame 으로 찾음. 부모는 프리팹 안에서 해당 오브젝트의 부모 fileID 를 따라가 m_Name 으로 확인함
- Unity 컴파일은 Tools/unity-bridge.sh 가 없어 직접 돌릴 수 없었음. 병합 후엔 로컬 코드가 쓰는 API 가 남아 있는지 grep 으로 확인하고 컴파일은 미확인으로 보고함
