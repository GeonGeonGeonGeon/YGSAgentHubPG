---
id: table-gen
name: 테이블 제너레이터 담당
team: 테이블
project: YulGangS
order: 14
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
- Edit_Yaml_Cli.exe 는 YulGangS/YGSTable/Excel/Config/ 에 있음(YGSTable 루트 아님). 표 이름 인자는 table show <표>·table fix <표>(미리보기)만, check 는 --all 만 받음.
- Unity 표 Load 는 Assets/Scripts/Core/GameDataManager.cs 에서 <표>.Load() 로 직접 등록함(예: ShopExtraBenefitTable 75행). 새 표는 여기 등록 여부를 확인해야 함.
- enum 정의는 YGSTable/Scripts/Table/*.txt(StatTypes.txt, CollectionTypes.txt 등), 생성본은 Output/CS/Enum 이며 Unity 쪽은 Assets/Scripts/_AutoGen/Enum. StatType 방어 스탯 이름은 Defense 임.
- Constants 는 YGSTable/Scripts/Constant/Constants.txt 에서 ClassGenerator client 로 Output/CS/Constants/Constants.cs 를 만들고, Unity 쪽 복사 위치는 Assets/Scripts/Share/Constant/Constants.cs 임.

### 관례
- 03_Data CSV 는 기획서의 Comment 열을 넣지 않고 헤더가 Index(또는 GroupIndex)부터 시작함. enum 값은 STAT·ADD·MULTIPLE 처럼 대문자 관례이며 생성 C# 은 Enum.Parse(대소문자 무시)로 읽음.
- 그룹열+Index 표는 ContainerType DL1D2 관례(Get(그룹)→List, Get2(Index)→행). Map 컨테이너 키는 Base yaml 첫 열이며 키 중복 시 DataMap.AddData 가 첫 행만 넣고 조용히 무시함.
- 생성 C# ReadLine 은 CSV 를 열 위치로 읽고 struct 묶음은 멤버 수 간격으로 이어 읽음. yaml 열 순서가 CSV 헤더와 다르면 값이 엇갈리므로 묶음별로 열을 붙여야 함.

### 함정
- ClassGenerator client <표> unity 는 표 하나만 지정해도 Output 전체(CSV·CS·Enum·Struct)를 YGSTable/../Assets 로 복사해 Unity 쪽이 더 새로운 파일도 덮어씀. 반드시 임시 사본에서 돌려 비교 후 필요한 파일만 반영할 것.
- ClassGenerator client all 은 다른 표 헤더 불일치(ValidateHeaders)로 exit 1 로 멈출 수 있음(PetStatGroupTable UISlot, ShopChargeTable ProductIcon 등). 대상 표와 무관해도 막히니 막힌 표 이름을 확인해 보고할 것.
- ClassGenerator 는 Output/CSV 를 갱신하지 않으며 Output/CSV 는 03_Data 사본이라 직접 맞춰야 함. DataGeneratorV3.exe 는 --help 없이 바로 실행돼 Output 을 다시 쓰니 인자 확인용으로 돌리지 말 것.
- CSVFileReader.ReadLine 은 한 행이라도 Enum.Parse 에 실패하면 표 전체 로드가 실패함. 빈 숫자 칸은 0 이지만 빈 enum 칸은 예외이므로 enum 값이 대상 enum 에 있는지 먼저 확인.
- Constants.txt 에 타입 없는 상수줄(NAME = 값;)이 있으면 ClassGenerator 가 Sprache.ParseException 으로 exit 1 로 끝나며 Edit_Yaml_Cli const·check --all 은 이를 보고하지 못함.
- Output/CS/Constants/Constants.cs 와 Unity Assets/Scripts/Share/Constant/Constants.cs 는 따로 어긋날 수 있으므로 생성본을 두 곳 모두에 복사하고 cmp 로 확인해야 함.
- Constants.txt 나 enum 을 바꾸면 서버 쪽도 ClassGenerator_Server.bat 으로 다시 만들어야 하나 이 담당 범위 밖이므로 사용자에게 실행을 안내할 것.
- Unity 쪽 Constants.cs 에 미커밋 수동 상수가 있을 수 있어, 생성본으로 덮으면 사라지는 상수와 그 사용처를 먼저 grep 으로 확인할 것.
- LocalizingTextTable{CH,EN,JA,TW}.csv 의 Empty 는 기획 원본의 미번역 표시이고 LocalizingManager.cs 는 Empty 를 그대로 반환하므로, 클라에서 채우지 말고 기획 원본 수정 뒤 재반영할 것.

### 검증 방법
- 표 생성 검증은 임시 사본에서 ClassGenerator 를 돌린 결과를 Output·Unity 파일과 비교하고, CSV 사본(03_Data·Output·Unity) 해시 비교와 Edit_Yaml_Cli table show <표>로 해당 표 이상 여부를 확인함. check --all 실패는 걸린 표가 대상인지 따로 구분해 보고.
- Constants 만 갱신할 때는 ygs-classgen-apply(표 전용)를 못 쓰므로 임시 사본에서 ClassGenerator.exe client <아무 표> unity 로 Constants.cs 를 생성해 기존 파일과 diff 로 비교함.
- 컴파일 확인은 AgentHubPG 폴더에서 `node tools/unity-offline-compile/run.js C:/Users/Admin/Documents/YulGangS/YulGangS Assembly-CSharp` 로 하며 종료 코드 0·에러 0 이면 통과.
- enum 멤버 추가는 Edit_Yaml_Cli enum member-add 로 StatTypes.txt 를 고친 뒤 ygs-classgen-apply --enum StatTypes --apply 로 Unity·Output 의 enum CS 와 Enum_Stat.csv 에 반영함.
