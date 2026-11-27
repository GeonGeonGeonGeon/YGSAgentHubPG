---
title: 추가 지시 실행 전 되묻기 설계
date: 2026-11-18
tags: [clarify, session, design]
---

# 추가 지시 실행 전 되묻기 설계

새 작업 폼의 `실행 전 되묻기`(haiku 객관식 질문 카드)를, 이미 만든 작업에 보내는 추가 지시(세션 입력창 `보내기`)에도 적용하는 설계안. 구현은 `tasks/pending/followup_clarify.md` 지시서로 넘긴다.

## 결론

- 새 라우트 `POST /api/sessions/:id/clarify { prompt }` 가 세션 기록(제목·첫 요청·마지막 작업 AI 응답·남은 체크리스트)을 맥락으로 붙여 기존 `askClarifyingQuestions` 를 부른다. 응답 모양은 `/api/clarify` 와 같다
- 화면은 세션 입력창의 `보내기`(바로 실행되는 경우)에서만 묻고, 기존 `ClarifyPanel` 을 입력창 위에 재사용한다. 답은 새 작업과 같은 `[실행 전 확인한 사항]` 꼴로 지시 끝에 붙는다
- 질문 기준은 새 작업과 같다: 결과가 크게 갈리는데 요청·맥락만으로 정할 수 없을 때만 0~3개. 추가로 "이전 대화로 이미 정해진 것은 묻지 않음" 규칙을 둔다
- 작업 AI 가 질문으로 끝낸 뒤 사용자가 답하는 지시, 짧은 확인·명령은 haiku 를 부르지 않고 건너뛴다(비용·지연 절약)

## 현재 구조 (2026-11-18 코드 확인)

| 위치 | 하는 일 |
| :--- | :--- |
| `server/clarify.js:15` `clarifyPrompt` | 요청·프로젝트·분야·목적·지침 앞 2000자로 haiku 지시문 생성 |
| `server/clarify.js:33` `parseClarifyOutput` | JSON 출력 검사, 질문 최대 3개·선택지 2~4개 |
| `server/clarify.js:75` `askClarifyingQuestions` | `runHaikuOnce`(도구·MCP·세션 기록 없음, 45초) → `{ questions }` 또는 `{ questions: [], error }` |
| `server/index.js:607` `preflightInput` | 본문 `{ prompt, cwd, category, purpose }` → clarify 입력 (split-preview 도 씀) |
| `server/index.js:621` `POST /api/clarify` | 새 작업 되묻기. 실패해도 200 |
| `server/index.js:2262` `POST /api/sessions/:id/messages` | 추가 지시. 실행 중·대기 409, `queueIfCannotRun` 으로 막히면 대기열, 아니면 `runTaskTurn`. 되묻기 없음 |
| `web/src/NewSessionForm.jsx:179` `submit` | `newTask:clarify` 켜짐 → `api.clarify` → 질문 있으면 `ClarifyPanel`, 실패면 `되묻기를 건너뜀 (이유)` 후 실행 |
| `web/src/ClarifyPanel.jsx:12` `clarifiedSuffix` | 답을 `\n\n[실행 전 확인한 사항]\n- 질문 → 답` 으로 만듦 |
| `web/src/SessionView.jsx:168` `sendNow` · `:185` `send` | 입력창 보내기. 실행 중·시작 전이면 `onQueue`(대기 지시), 아니면 `api.sendMessage` |
| `web/src/SessionView.jsx:217` `injectNow` | `지금 반영`(실행 중 턴에 끼워 넣기) |
| `web/src/App.jsx:870` `flushQueuedMessage` | 턴이 끝나면 대기 지시를 자동 전송 |
| `shared/questions.js` `isAwaitingAnswer` · `endsWithQuestion` · `lastWorkerResult` | 작업 AI 마지막 응답이 질문으로 끝났는지 |

## 적용 범위 (어느 전송 경로에서 묻는가)

| 경로 | 되묻기 | 이유 |
| :--- | :--- | :--- |
| 입력창 `보내기` (작업이 멈춰 있어 바로 실행) | 묻는다 | 사용자가 화면 앞에 있고, 맥락(마지막 결과)이 확정됨 |
| 입력창 `대기열 추가` (실행 중·시작 전) | 묻지 않음 | 지금 턴의 결과가 아직 없어 맥락이 낡음 |
| `지금 반영` (Alt+Shift+Enter) | 묻지 않음 | 즉시 반영이 목적 |
| 대기 지시 자동 전송 (`flushQueuedMessage`) | 묻지 않음 | 사용자가 자리에 없을 수 있음 |
| 대기 지시 `지금 보내기` | 묻지 않음 (2단계 후보) | 1단계는 단순하게 유지 |
| Ctrl+Enter 같은 설정 새 작업 (`sendAsNewTask`) | 묻지 않음 (2단계 후보) | 새 작업이라 `/api/clarify` 를 그대로 쓰면 됨 |
| 빠른 답 작업 (`options.quick`) · 지난 허브 대화(`kind 'hub'`) | 묻지 않음 | 빠른 답은 지연이 목적에 반함, 허브 대화는 409 |

## 건너뛰기 규칙 (haiku 호출 없이 `{ questions: [], skipped }`)

서버 라우트가 먼저 판정한다. 화면은 `skipped` 면 아무 표시 없이 바로 보낸다.

1. `answer` — 마지막 작업 AI 응답이 질문으로 끝남 (`endsWithQuestion(lastWorkerResult(events)?.text)`). 사용자가 AI 의 질문에 답하는 중이라 다시 물을 필요 없음
2. `confirm` — 지시 전체가 확인·진행 표현으로만 돼 있음 (예: "응", "네 진행", "그렇게 해줘", "계속", "커밋해줘"). 글자 수로 자르지 않는다: "저거 다른 방식으로 바꿔줘" 처럼 짧아도 모호한 지시는 묻는 대상이기 때문. 표현 목록은 상수(정규식)로 두고 실사용 뒤 늘린다
3. `answered` — 지시에 이미 `[실행 전 확인한 사항]` 이 있음
4. `quick` — 빠른 답 작업

## 질문 기준 (follow-up 지시문 추가 규칙)

새 작업 기준(`clarifyPrompt` 의 조건)을 그대로 두고 아래만 덧붙인다.

- 작업 AI 는 이 대화의 전체 기록을 보고 이어서 일한다. 이전 요청·결과로 정해지는 것은 묻지 않는다
- 묻는 경우의 예: 지시가 이전 결과의 어느 부분(여러 변경·남은 문제 중 무엇)을 가리키는지 불분명, 이전 결과를 되돌리는지 덧붙이는지 불분명, 이전 범위를 넓히는지(다른 화면·다른 파일까지) 불분명
- 지시가 이전 응답의 질문에 대한 답이면 빈 배열 (서버 규칙 1 이 놓친 경우 대비)

## 맥락 (서버가 세션에서 만듦)

| 항목 | 출처 | 상한 |
| :--- | :--- | :--- |
| 프로젝트·분야·목적·지침 | `preflightInput({ cwd: session.cwd, category: session.category, purpose: session.purpose })` 재사용 | 지침 2000자 (기존) |
| 작업 제목 | `session.title` | 100자 |
| 첫 요청 | 첫 `kind 'user'` 이벤트 text | 1500자 |
| 마지막 작업 AI 응답 | `lastWorkerResult(events)`, `cleanAnswerText` 로 태그 제거 | 끝쪽 2500자 (결론·남은 문제가 끝에 있음) |
| 남은 체크리스트 | `session.checklist` 중 done·cancelled 아닌 항목 label | 10개 |
| 새 지시 | 본문 `prompt` | 6000자 (기존) |

`clarifyPrompt` 에 선택 인자 `followUp { title, firstRequest, lastAnswer, openItems }` 를 받아 `<conversation>` 블록과 위 규칙을 넣는다. 인자가 없으면 지금 출력과 글자 하나 다르지 않게 유지한다.

## 화면 동작

- 입력창 액션 줄(`AttachmentBar` actions)에 작은 체크 `되묻기` (브라우저 `followUp:clarify`, 기본 켬). 새 작업의 `newTask:clarify` 와 따로 기억
- `보내기` 를 누르고 바로 실행할 상황이면: 버튼 `확인 중…` → 질문이 있으면 입력창 위에 `ClarifyPanel`, 없으면 그대로 `sendNow`
- 카드 버튼 이름만 바꾼다: `답 반영해 보내기` · `되묻기 없이 보내기` · `지시 고치기`. `ClarifyPanel` 에 라벨 props 를 추가하고 기본값은 지금 문구
- 카드가 떠 있는 동안 Enter 전송은 무시(새 작업 폼과 같은 규칙). 입력 글을 고치면 카드는 닫힘
- 카드가 떠 있는 사이 작업 상태가 바뀌면(다른 화면에서 재시도 등) 답 반영 시 기존 `send` 흐름을 다시 타서 대기열로 갈 수 있게 한다
- 실패(시간 초과·형식 오류·CLI 실패)는 막지 않고 바로 보내며 입력창 아래에 `되묻기를 건너뜀 (이유)`

## 고려한 다른 방법

- 작업 AI 에게 "모호하면 먼저 물어라" 지시만 강화: 이미 질문으로 끝내면 검증을 건너뛰는 구조가 있지만, 메인 모델이 전체 맥락을 다시 읽는 한 턴이 들어 haiku 1회보다 비싸고 객관식 카드가 아니다. 보완책으로만 남김
- `/messages` 서버에서 자동으로 haiku 를 돌려 작업을 `질문 대기` 로 멈춤: 대기 지시 자동 전송·자리 비움에서 작업이 멈추고 상태가 하나 늘어남. 비추천

## 비용·지연

- 바로 보내는 추가 지시마다 haiku 1회(최대 45초). 건너뛰기 규칙 1·2 로 AI 질문에 대한 답과 확인·진행 지시는 호출하지 않는다 (호출 비율은 추정, 실사용 후 확인)
- 맥락 상한 합계는 지시문 포함 약 1만 3천 자

## 단계

1. 서버: `clarifyPrompt` followUp 인자, 건너뛰기 판정 함수, `POST /api/sessions/:id/clarify` (+ 단위 테스트)
2. 화면: `api.clarifyFollowUp`, `SessionView` 보내기 흐름·체크·카드, `ClarifyPanel` 라벨 props
3. 문서: 안내서 4장 `실행 전 되묻기`·6장 추가 지시 설명, 지도 `server-core`·`web-shell`
4. (선택, 2단계) Ctrl+Enter 새 작업과 대기 지시 `지금 보내기` 에도 적용

## 검증 방법

- `node --test`: followUp 없는 `clarifyPrompt` 출력이 바뀌지 않음, followUp 블록 포함, 건너뛰기 4규칙 ("네 진행"·"커밋해줘" 는 `confirm`, "저거 다른 방식으로 바꿔줘" 는 건너뛰지 않음)
- API: 질문으로 끝난 세션에 `POST /api/sessions/:id/clarify` → `skipped: 'answer'`, 모호한 지시("저거 다른 방식으로 바꿔줘") → 질문 1개 이상, 없는 세션 404, 빈 지시 400, `kind 'hub'` 409
- 화면: 멈춘 작업에 모호한 지시 → 카드 → `답 반영해 보내기` 후 사용자 이벤트 끝에 `[실행 전 확인한 사항]`, 실행 중 작업은 카드 없이 대기열 추가
