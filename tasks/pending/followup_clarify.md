---
title: 추가 지시 실행 전 되묻기 구현
date: 2026-11-18
tags: [clarify, session]
---

# 추가 지시 실행 전 되묻기 구현

- task-type: implementation
- 상태: 설계 완료, 구현 대기
- 설계안: `docs/project/followup_clarify_design.md` (먼저 읽고 시작. 표·규칙은 여기서 반복하지 않음)

## 목표

세션 입력창 `보내기` 로 바로 실행되는 추가 지시에도 새 작업처럼 haiku 객관식 되묻기 카드를 띄운다. 모호하거나 결과가 크게 달라질 때만 묻고, 답은 `[실행 전 확인한 사항]` 으로 지시 끝에 붙인다.

## 범위

- 작업 폴더: AgentHubPG 허브 폴더 (허브 관리 작업으로 실행)
- 고칠 파일
  - `server/clarify.js` — `clarifyPrompt` 에 선택 인자 `followUp`, 건너뛰기 판정 함수(예: `followUpSkipReason(session, prompt)`) 추가
  - `server/index.js` — `POST /api/sessions/:id/clarify` (`/api/clarify` 옆, `preflightInput` 재사용)
  - `server/notes.test.js` 또는 새 `server/clarify.test.js` — 단위 테스트 (지금 `parseClarifyOutput` 테스트가 notes.test.js 에 있음)
  - `web/src/api.js` — `clarifyFollowUp(sessionId, prompt)`
  - `web/src/SessionView.jsx` — `send` 흐름, `되묻기` 체크(`useStoredState('followUp:clarify', true)`), 카드 표시·건너뜀 안내
  - `web/src/ClarifyPanel.jsx` — 버튼 라벨 props (기본값은 지금 문구)
  - 필요할 때만 `web/src/legacy.css` 또는 `web/src/styles.css` 의 legacy 층 (카드 위치)
  - 문서: `docs/guide/04-new-task.md` `실행 전 되묻기` 절, `docs/guide/06-sessions.md` 추가 지시 설명, `docs/maps/server-core.md`·`docs/maps/web-shell.md`(+ `session-runner.md` 의 clarify 줄)
- 고치지 않음: `POST /api/sessions/:id/messages`·`/inject`·대기열(`queueIfCannotRun`, App.jsx `flushQueuedMessage`), `/api/clarify` 의 동작, `NewSessionForm.jsx`, `data/**`
- 새 CSS 에 맨 요소 선택자·`.상자 button` 같은 자손 선택자 금지 (CLAUDE.md UI 규칙)

## 구현 단계

1. `clarifyPrompt(input)` — `input.followUp` 이 없으면 지금과 글자 하나 다르지 않은 출력. 있으면 `<conversation>`(제목·첫 요청·마지막 응답·남은 체크리스트) 블록과 설계안 `질문 기준` 의 추가 규칙을 넣는다. 상한은 설계안 `맥락` 표
2. 건너뛰기 판정 — `answer`(`endsWithQuestion(lastWorkerResult(events)?.text)`), `confirm`(지시 전체가 확인·진행 표현만으로 됨, 정규식 상수. 글자 수 기준은 쓰지 않음 — 짧은 모호한 지시가 빠짐), `answered`(`[실행 전 확인한 사항]` 포함), `quick`(`session.options?.quick`)
3. 라우트 — 404 세션 없음, 400 빈 지시, 409 `kind 'hub'`. 건너뛰면 `{ questions: [], skipped }`, 아니면 `askClarifyingQuestions(...)` 결과 그대로(실패해도 200)
4. 화면 — `send` 에서 바로 보낼 상황(`!isBusy && !isPending`)이고 체크가 켜져 있을 때만 호출. 질문이 있으면 카드, 없으면 `sendNow`. 카드: `답 반영해 보내기`(지시 + `clarifiedSuffix` → 다시 `send` 흐름), `되묻기 없이 보내기`, `지시 고치기`. 입력 글이 바뀌면 카드 닫기, 카드가 떠 있으면 Enter 무시. 실패 시 `되묻기를 건너뜀 (이유)` 표시 후 바로 전송
5. 문서·지도 갱신 후 `node scripts/map-check.js --stamp <지도>` (코드와 맞는 것을 확인했을 때만)

## 완료 조건

- followUp 없는 `clarifyPrompt` 출력 불변(테스트로 확인)
- 질문으로 끝난 세션에 보낸 지시는 haiku 를 부르지 않음(`skipped: 'answer'`)
- "네 진행"·"커밋해줘" 는 `skipped: 'confirm'`, "저거 다른 방식으로 바꿔줘" 는 건너뛰지 않음(테스트로 확인)
- 멈춘 작업에 모호한 지시를 보내면 카드가 뜨고, 답 반영 후 사용자 이벤트 끝에 `[실행 전 확인한 사항]` 이 남음
- 실행 중 작업의 `대기열 추가`·`지금 반영` 은 지금처럼 카드 없이 동작
- 안내서 4·6장과 지도에 새 라우트·화면 동작이 적혀 있음

## 검증

- `node --test server/clarify.test.js` (또는 notes.test.js) 통과
- 서버 재시작 후 API: 질문으로 끝난 세션 → `skipped`, 모호한 지시 → 질문 1개 이상, 404·400·409
- 화면: 헤드리스 CDP 또는 직접 조작으로 카드 표시·답 반영·대기열 경로 확인
- 서버(`server/`)를 고쳤으므로 재시작해야 적용되고, 재시작하면 같은 서버 위에서 도는 작업이 중단됨을 보고에 적는다

## 중단 규칙

막히거나 중간에 멈춰야 하면 더 고치지 말고, 끝낸 단계·남은 단계·확인 못 한 항목을 보고에 남긴다.

## 출력 형식

- Done: yes / partial / no
- Changed files: (실제 존재 확인한 경로만)
- Verification: 실행한 명령과 결과
- Remaining:
