// 자리 비움 모드 (설정 awayMode): 켜 두면 작업이 질문으로 끝나도 사람을 기다리지 않고, 되돌리기 쉬운 쪽으로 AI 가 정해 이어가게 함
// 계획 승인 대기도 질문 없이 끝난 계획이면 자동 승인. 대신 정한 결정은 session.awayDecisions 에 쌓고, 돌아온 사용자가 설정 화면(실행 자동화)에서 한 번에 확인
// 작업마다 확인 안 한 결정이 AWAY_DECISIONS_MAX 개 쌓이면 더 진행하지 않고 기다림 (같은 질문을 계속 대신 답하며 멀리 가지 않게)
import { randomUUID } from 'node:crypto';
import { endsWithQuestion, isAwaitingAnswer, lastWorkerResult, questionOf } from '../shared/questions.js';
import { reportHeadline, reportSection } from '../shared/workflow.js';

export const AWAY_DECISIONS_MAX = 3;
const DECISIONS_KEPT = 30;
const SWEEP_MAX_AGE_MS = 24 * 60 * 60_000;
export const AWAY_PROMPT = '(자리 비움 모드: 사용자가 자리를 비워 지금은 답할 수 없습니다. 방금 한 질문은 되돌리기 쉽고 안전한 쪽을 스스로 골라 진행하세요. 파일·데이터 삭제, 외부 전송·배포, git push·강제 되돌리기처럼 되돌리기 어려운 일은 하지 말고, 안전한 선택지가 없는 부분은 건너뛰고 나머지를 진행하세요. 최종 보고에 ## 대신 내린 결정 소제목을 두고 질문마다 고른 쪽과 이유를 한 줄씩 적으세요. 다시 질문으로 끝내지 마세요.)';
export const AWAY_DISPLAY = '자리 비움: 답할 사람이 없어 AI 가 안전한 쪽으로 정해 진행';
const DECISION_SECTION = ['대신 내린 결정'];

const unacknowledged = (session) => (session.awayDecisions ?? []).filter((decision) => !decision.ack);

// deps: { readSettings, listSessions, approvePlan(session), sendPrompt(session, prompt, displayText), publish(session), stage(session, text) }
export function createAwayMode({ readSettings, listSessions, approvePlan, sendPrompt, publish, stage }) {
  const record = (session, decision) => {
    session.awayDecisions = [...(session.awayDecisions ?? []), { id: randomUUID(), at: new Date().toISOString(), ack: false, answer: null, ...decision }].slice(-DECISIONS_KEPT);
    publish(session);
  };

  // 작업의 한 지시(runTaskTurn)가 끝난 뒤. prompt: 그 지시, autoApproved: 계획 자동 승인 옵션이 이미 승인함
  function handleTurnEnd(session, { prompt, autoApproved = false } = {}) {
    const last = lastWorkerResult(session.events);
    // 자리 비움 답을 받은 지시: AI 가 적은 '대신 내린 결정' 을 그 결정 기록에 붙임
    if (prompt === AWAY_PROMPT) {
      const pending = (session.awayDecisions ?? []).findLast((decision) => decision.kind === 'question' && decision.answer === null);
      if (pending) {
        pending.answer = (reportSection(last?.text ?? '', DECISION_SECTION) || reportHeadline(last?.text ?? '') || '(보고에 결정 내용 없음)').slice(0, 1200);
        publish(session);
      }
    }
    if (!readSettings().awayMode) return;
    if (session.kind !== 'single' || session.status !== 'completed' || session.closed || session.archived || session.held) return;
    if (session.planPending && session.planReady) {
      // 자율 개선 루프의 계획 승인은 사람이 하는 관문이라 자리 비움이어도 자동 승인하지 않음 (improve-loop.js)
      if (session.improveRound) return;
      if (autoApproved || endsWithQuestion(last?.text)) {
        if (!autoApproved) answerQuestion(session, last);
        return;
      }
      if (unacknowledged(session).length >= AWAY_DECISIONS_MAX) {
        stage(session, `자리 비움 모드: 이 작업에서 대신 정한 결정이 ${AWAY_DECISIONS_MAX}개 쌓여 계획을 자동 승인하지 않고 기다립니다. 설정 → 실행 자동화에서 확인하면 다시 이어갈 수 있습니다`);
        return;
      }
      record(session, { kind: 'plan', question: '계획 승인', answer: reportHeadline(last?.text ?? '') || '계획대로 구현 시작' });
      stage(session, '자리 비움 모드: 질문 없이 끝난 계획을 자동 승인해 구현을 시작합니다');
      approvePlan(session);
      return;
    }
    if (isAwaitingAnswer(session)) answerQuestion(session, last);
  }

  function answerQuestion(session, last) {
    if (unacknowledged(session).length >= AWAY_DECISIONS_MAX) {
      stage(session, `자리 비움 모드: 이 작업에서 대신 정한 결정이 ${AWAY_DECISIONS_MAX}개 쌓여 더 진행하지 않고 기다립니다. 설정 → 실행 자동화에서 확인하면 다시 이어갈 수 있습니다`);
      return;
    }
    record(session, { kind: 'question', question: questionOf(last?.text ?? '') });
    stage(session, '자리 비움 모드: 질문에 답할 사람이 없어 AI 가 안전한 쪽으로 정해 이어갑니다');
    sendPrompt(session, AWAY_PROMPT, AWAY_DISPLAY);
  }

  // 자리 비움을 켠 순간 이미 질문·계획 승인을 기다리던 작업도 이어가게 함 (SWEEP_MAX_AGE_MS 안에 멈춘 작업만. 오래된 작업까지 한꺼번에 깨우지 않게)
  function sweep() {
    const now = Date.now();
    for (const session of listSessions()) {
      if (session.kind === 'single' && session.status === 'completed' && now - new Date(session.updatedAt).getTime() < SWEEP_MAX_AGE_MS) handleTurnEnd(session);
    }
  }

  // 확인 안 한 결정이 있는 작업 목록 (설정 화면 실행 자동화)
  function pendingList() {
    return listSessions()
      .filter((session) => unacknowledged(session).length)
      .map((session) => ({ sessionId: session.id, title: session.title, status: session.status, decisions: unacknowledged(session) }));
  }

  // decisionId 없으면 그 작업의 결정을 모두 확인 처리
  function acknowledge(session, decisionId) {
    let changed = false;
    for (const decision of session.awayDecisions ?? []) {
      if (!decision.ack && (!decisionId || decision.id === decisionId)) {
        decision.ack = true;
        changed = true;
      }
    }
    if (changed) publish(session);
    return changed;
  }

  return { handleTurnEnd, sweep, pendingList, acknowledge };
}
