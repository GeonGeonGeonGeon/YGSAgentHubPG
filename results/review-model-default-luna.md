# 새 작업 기본 검증 모델: 솔·high → 루나·high (2026-11-24)

요청: 새 작업 폼이 처음 고르는 검증 모델을 Codex 솔(gpt-6.2-sol)·high 에서 루나(gpt-6-luna)·high 로 바꾼다. 이미 만든 작업(대기·실행 중 포함)은 바꾸지 않는다.

## 기본값 위치
- 이 허브에는 config.json·agents.yaml 이 없다. 기본값은 코드 `shared/role-models.js` 의 `DEFAULT_ROLE_MODELS` 에 있다.
- 같은 값을 쓰는 곳은 새 작업 폼(`web/src/NewSessionForm.jsx`)과 서버 설정 `hubModels` 의 기본값(`server/index.js` `DEFAULT_SETTINGS`)이다.

## 바꾼 내용
1. `shared/role-models.js` `DEFAULT_ROLE_MODELS.review.model` 를 `${CODEX_LATEST_BY_FAMILY.luna}:high`(= gpt-6-luna:high)로 바꿨다.
2. `web/src/NewSessionForm.jsx` 저장 키를 `newTask:roleModels2` 에서 `newTask:roleModels3` 로 옮겼다. 모듈을 불러올 때 `migrateRoleModels` 가 한 번 실행되어 예전 저장값을 옮긴다. 저장값 전체가 예전 기본값(메인 opus:high + 검증 gpt-6.2-sol:high)일 때만 검증을 루나·high 로 바꾸고, 그 밖에 사용자가 고른 조합은 그대로 둔다.
3. `data/settings.json` `hubModels.review.model` 이 예전 기본값 gpt-6.2-sol:high 여서 gpt-6-luna:high 로 고쳤다. 이 값은 허브 폴더를 고를 때 폼이 처음 고르는 모델이다.
4. 안내서 `docs/guide/04-new-task.md` 와 지도(web-shell·hub-chat·server-core·session-runner)의 설명도 고쳤다.

## 적용
- 화면은 빌드했으니 새로고침하면 적용된다. 서버 쪽 기본값(`hubModels` 가 비었을 때)은 서버를 재시작해야 적용된다.

## 되돌리기
- 1번의 `luna` 를 `sol` 로, 3번 값을 gpt-6.2-sol:high 로 되돌린다. 2번 저장 키는 그대로 두어도 된다.

## 알려진 한계
- 메인 Opus·high 와 검증 솔·high 를 직접 고른 경우도 예전 기본값과 구별할 수 없어 루나로 바뀐다.
- 허브 폴더를 고르면 `hubModels` 가 공용 저장값을 덮어쓰고, 일반 폴더로 돌아와도 복원하지 않는다. 이번 변경 전부터 있던 동작이다.
