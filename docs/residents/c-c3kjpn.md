---
id: c-c3kjpn
name: 버프 담당
team: 전투
project: YulGangS
order: 10
keywords: 버프,디버프,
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
- 클라 버프 로직은 YulGangS/Assets/Scripts/Buff/MMOBuffController.cs(서버 노티 처리 OnServerEnter·OnServerUpdate, 클라 판정 AddLocal, Proc 루프)이고 HUD는 MMOBuffHudUI, 프리팹은 HUDUI_MMO.prefab 의 BuffList 임.

### 관례
- MMOBuffController 의 buffs_ 는 0번이 HUD 가장 왼쪽 칸이며(BuffList 는 HorizontalLayoutGroup MiddleLeft), 신규 부여·재부여·상위 교체·남은 시간 증가 갱신은 MoveToFront/Insert(0) 로 맨 앞에 둠.
- 버프는 그룹당 하나만 유지: RemoveSameGroupBuffs 를 서버 신규 인스턴스, 상위 교체, 서버 스냅샷(OnServerEnter), AddLocal 신규 부여에서 호출해 같은 GroupId 의 다른 등급을 지움. 새 부여 경로를 추가하면 반드시 호출.
- MMOBuffTable 은 GroupId 0 행이 없고 같은 GroupId 는 같은 아이콘의 등급 차이임. LogoutType 은 REMOVE 311 / FREEZE 24 / CONTINUE 1 이며 비 REMOVE 는 전부 물약 BUFF(Item_Potion_*)임.

### 함정
- 채널 이동(ChannelNetwork.cs OnChannelChangeAns)은 내 캐릭터를 재생성하지 않고, 버프 목록은 서버 EntityBuffEnterNoti(OnServerEnter)로만 교체됨. 클라 보존·정렬 코드는 없음.
- MMOBuffController.OnServerUpdate 는 기존 버프 갱신 노티마다 조건 없이 MoveToFront 하므로, 서버가 주기 동기화 노티를 보내면 버프 순서가 계속 바뀜.
- MMOBuffController.Proc 은 사망 중(parent_.IsDead) FREEZE 버프의 Advance 를 건너뛰어 남은 시간을 멈춤. 서버의 FREEZE 처리와 어긋날 수 있어 서버 확인 필요.
- Proc 루프 중 목록이 줄 수 있으므로 ReferenceEquals 검사로 루프를 멈추는 기존 방어를 유지해야 하며, 지워진 버프의 루프 이펙트는 effect_.Sync 가 회수함.

### 검증 방법
- Unity 는 C:/Unity/Hub/Editor/2022.3.62f2 에 설치돼 있고 YulGangS/Tools/unity-bridge.sh 는 없음. Assembly-CSharp 오프라인 컴파일 시 AINode.cs:129 CS0507 1건은 기존 에러라 무시.
- 서버 판정 동작(연달아 사용 시 해제 노티, 스냅샷 중복 그룹, 재접속 FREEZE·CONTINUE 시간)은 클라 코드로 확인 불가라 에디터 Play 또는 서버 담당 확인이 필요하고, 서버는 수정 대신 results/ 보고서로 남김.
