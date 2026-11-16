# YulGangProjectHub 따라하기

YulGangS 작업에 필요한 설정·확인 절차를 순서대로 적은 문서. 기능 설명은 README 4장 `YulGangS 작업 분류`.

## 1. 분야별 코드 출발점 다듬기 (패킷 분야부터)

분야마다 넣어 둔 `코드 출발점` 은 AI 가 먼저 볼 폴더·파일이다. 패킷 분야는 아직 중심 경로가 확정되지 않았다.

1. `+ 새 작업`
   - 실행 방식 `단일 실행`, AI `Claude`(또는 Codex), 프로젝트 `YulGangS`
   - 작업 분야 `패킷`, 작업 목적 `조사·파악`
   - 작업 내용:

     ```
     YulGangS 클라이언트의 패킷 구조를 조사해 주세요. 파일은 수정하지 마세요.
     1. 패킷 정의(클래스·enum·ID 테이블)가 있는 폴더·파일
     2. 직렬화·송신 진입점과 수신·분배(디스패치) 진입점
     3. 전투(스킬 사용·대미지·피격) 패킷의 송수신 처리 위치
     4. 위 내용을 바탕으로 "코드 출발점" 한 줄 (쉼표로 구분한 경로 목록, YulGangS/Assets/... 형식)
     ```

2. 결과를 확인하고 `완료 처리` 를 누른다 (완료 처리한 작업만 다음 패킷 작업의 참고 자료로 쓰인다)
3. 🛠 설정 → `작업 분야` → `패킷` 줄의 코드 출발점 칸에 4번 결과를 붙여 넣고 `저장`
4. 다른 분야도 같은 방법으로 다듬는다. 분야를 고르지 않고 `자동` 으로 둘 때 잘 맞지 않으면 그 분야의 `추정 단어` 에 자주 쓰는 단어(시스템 이름·클래스 이름)를 쉼표로 더한다
5. 바꾼 출발점은 새로 만드는 작업부터 적용된다

## 2. 참고 작업이 쌓이게 쓰기

- 같은 분야의 **완료 처리한** 작업만 다음 작업의 참고 자료가 된다 (실패·중단·확인 안 한 결과는 섞이지 않음)
- 결과를 확인한 작업은 작업 화면 위 `완료 처리`, 여러 개면 목록 `완료` 그룹의 `✓ 모두 완료 처리`
- 분야를 잘못 골랐으면 작업 화면 머리줄의 분야 선택으로 고친다 (참고 대상 분류에 바로 반영)
- 작업 패널 `같은 분야` 탭에서 비슷한 작업을 보고, 시작 때 참고 자료로 넘어간 작업은 `참고함` 표시로 구분된다

## 3. 고친 내용 적용하기

- 서버(server/)나 화면(web/src/)을 고친 뒤에는 허브 관리 대화 제목 줄 `⋯ → 빌드 + 서버 재시작` 한 번으로 적용한다. 따로 빌드할 필요는 없다 (빌드가 실패하면 재시작하지 않고 오류를 보여줌)
- 재시작하면 응답 중인 허브 대화도 중단된다

## 4. 완료 전 클론 인게임 테스트 (2026-11-16)
작업 AI 가 파일을 고친 턴이 끝나면 허브 자동 확인이 ParrelSync 클론 에디터로 컴파일·EditMode·PlayMode(인게임) 테스트를 돌리고, 실패하면 Claude 가 고친 뒤 다시 확인한 다음 Codex 검증·완료로 넘어갑니다.
- 설정: 프로젝트 설정(YulGangS)의 테스트 명령 `node C:/Users/Admin/Documents/YGSAgentHubPG/scripts/unity-clone-test/run.js --edit !FunctionObjectPlayTests` + `autoTest` 켬(맵 플레이 테스트 FunctionObjectPlayTests 는 1186초라 10분 한도를 넘어 제외). 직접 돌릴 때도 같은 명령
- 준비: 원본 에디터의 ParrelSync > Clones Manager 로 클론(`YulGangS_clone_<n>`)을 한 번 만듦. 클론 에디터가 꺼져 있으면 run.js 가 켜고 브리지가 응답할 때까지 기다림. 처음 설치할 때 클론 에디터가 이미 켜져 있으면 클론 창을 한 번 눌러야 컴파일됨
- YulGangS git 은 바뀌지 않음: 브리지·인게임 테스트 원본은 허브의 `scripts/unity-clone-test/unity/AgentHubCloneTest` 이고, run.js 가 `YulGangS/Assets/AgentHubCloneTest` 로 복사한 뒤 `.git/info/exclude`(이 PC 전용 무시 목록)에 등록. 원본 에디터도 이 폴더를 컴파일하지만 브리지는 `.clone` 이 있는 클론에서만 동작
- 인자: `--edit <필터>`(EditMode, 그룹 정규식·전체 테스트 이름) · `--no-edit` · `--play <필터>` · `--no-play` · `--no-launch` · `--timeout-min 9`(허브 자동 확인 한도 10분 안) · `--save-baseline`(지금 실패하는 테스트 이름을 EditMode·PlayMode 별로 `<클론>/CloneTest/baseline.json` 에 저장, 컴파일 오류면 그 단계는 저장 안 함)
- 종료 코드: 0 통과(기준선에 있는 실패만 났을 때도 0 — 기준선 밖의 새 실패가 있거나, 실패인데 실패 이름이 없을 때만 1. 기준선 실패가 통과하면 `--save-baseline 으로 갱신` 안내만 출력), 1 컴파일 오류·새 테스트 실패(Claude 가 고침), 77 실행 못 함(클론·Unity 없음, 응답 없음, 시간 초과, 맞는 테스트 없음 → 허브가 `건너뜀` 표시)
- 인게임 테스트(`InGameSmokeTests`): 빌드 설정 0번 장면(Launcher)을 Play 로 띄워 20초 동안 예외·Debug.LogError 가 없는지 확인. 게임 코드는 Assembly-CSharp 라 장면 단위로만 봄. 게임 코드를 쓰는 Play 검증은 YulGangS Editor 폴더 EditMode 테스트에서 `yield return new EnterPlayMode()`
- 주의: PlayMode 동안 브리지가 그 클론 에디터에서만 ParrelSync 저장 차단 창을 끄고 저장을 직접 막음. 테스트 러너 임시 씬 `Assets/InitTestScene<guid>.unity` 는 원본 Assets 에 잠깐 생겼다 지워짐. 클론 에디터에서 사람이 Play 중이면 실행 못 함(77)
- 테스트: `node --test scripts/unity-clone-test/run.test.js` (가짜 브리지, Unity 불필요)
