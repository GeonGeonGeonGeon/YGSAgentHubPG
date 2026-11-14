// 동시 페어 리뷰 (작업 옵션 pairReview): Claude 가 작업하는 동안 파일 수정이 쌓이면 검증 모델의 AI 가 방금 바뀐 조각만 읽기 전용으로 짧게 리뷰
// 수정이 QUIET_MS 동안 멈추면(또는 MAX_WAIT_MS 가 지나면) 지난 리뷰 뒤의 수정 조각을 보냄. 한 번에 하나만 돌고 작업당 MAX_REVIEWS 회까지
// 지적이 있으면 실행 중인 Claude 턴에 바로 끼워 넣고(injectMessage, relayKind 'pair'), 못 넣으면 session.pairPending 으로 다음 턴 요청 앞에 붙임
// 리뷰 결과는 source '<검증 AI> 페어 리뷰' 결과 기록으로 남아 비용(검증 비용)에 합산되고, 작업의 변경·보고 계산에서는 빠짐
import { editsOfEvent, successfulToolEvents } from './changes.js';
import { compactEditSnippets } from './review-diff.js';

const QUIET_MS = 45_000;
const MAX_WAIT_MS = 4 * 60_000;
const MAX_REVIEWS = 8;
const SNIPPET_MAX_CHARS = 6000;
const PASS_LINE = '문제 없음';

const GUIDE = [
  '당신은 다른 AI(Claude)가 작업하는 동안 옆에서 보는 페어 리뷰어입니다. 작업은 아직 진행 중이라 미완성 부분이 있을 수 있습니다.',
  '아래 방금 바뀐 조각과 그 주변만 보고, 명백한 버그·회귀·요청과 어긋나는 점만 최대 3개 짧게 지적하세요. 미완성이라 아직 판단할 수 없는 것, 취향·스타일은 지적하지 마세요.',
  `지적할 것이 없으면 첫 줄에 "${PASS_LINE}" 네 글자만 쓰세요. 지적은 "- 파일:위치 — 문제와 근거" 한 줄씩. 파일을 고치지 마세요.`,
].join('\n');

const passed = (text) => (text ?? '').trim().split('\n')[0].trim().replace(/[.。]$/, '') === PASS_LINE;

// deps: { adapterOf(session) 검증 모델의 AI 어댑터, getSession, appendEvent(session, event), publish(session), injectMessage(sessionId, text, extra), requestOf(session), runOptionsOf(session) }
export function createPairReview({ adapterOf, getSession, appendEvent, publish, injectMessage, requestOf, runOptionsOf }) {
  // sessionId → { reviewedSeq, quietTimer, firstEditAt, running, dirty, count }
  const states = new Map();

  const eligible = (session) => session?.kind === 'single' && session.options?.pairReview && session.status === 'running' && session.provider !== 'codex';

  // 작업 기록이 하나 추가될 때마다 (handleSessionChange)
  function onEvent(session, event) {
    if (!eligible(session) || event.source || event.kind !== 'tool' || !editsOfEvent(event).length) return;
    let state = states.get(session.id);
    if (!state) {
      state = { reviewedSeq: event.seq - 1, quietTimer: null, firstEditAt: null, running: false, dirty: false, count: 0 };
      states.set(session.id, state);
    }
    if (state.count >= MAX_REVIEWS) return;
    if (state.running) {
      state.dirty = true;
      return;
    }
    state.firstEditAt ??= Date.now();
    clearTimeout(state.quietTimer);
    const wait = Math.max(0, Math.min(QUIET_MS, state.firstEditAt + MAX_WAIT_MS - Date.now()));
    state.quietTimer = setTimeout(() => review(session.id), wait);
    state.quietTimer.unref?.();
  }

  function review(sessionId) {
    const state = states.get(sessionId);
    const session = getSession(sessionId);
    if (!state) return;
    state.quietTimer = null;
    state.firstEditAt = null;
    if (!eligible(session)) return states.delete(sessionId);
    const fresh = session.events.slice(state.reviewedSeq + 1);
    const edits = successfulToolEvents(fresh).flatMap((event) => editsOfEvent(event));
    if (!edits.length) return;
    const files = [...new Set(edits.map((edit) => edit.path))];
    state.reviewedSeq = session.events.length - 1;
    state.running = true;
    state.count += 1;
    const prompt = [
      `작업 요청:\n${(requestOf(session) || '(없음)').slice(0, 1500)}`,
      `방금 바뀐 파일:\n${files.map((file) => `- ${file}`).join('\n')}`,
      compactEditSnippets(edits, SNIPPET_MAX_CHARS),
    ].filter(Boolean).join('\n\n');
    let resultEvent = null;
    let errorText = '';
    adapterOf(session).run({
      prompt,
      cwd: session.cwd,
      access: 'read-only',
      webSearch: false,
      ...runOptionsOf(session),
      appendSystemPrompt: GUIDE,
      onEvent: (event) => {
        if (event.kind === 'result') resultEvent = event;
        else if (event.kind === 'error') errorText = event.text;
      },
      onExit: () => {
        state.running = false;
        const current = getSession(sessionId);
        if (!current) return states.delete(sessionId);
        deliver(current, { files, resultEvent, errorText });
        // 리뷰하는 동안 더 고쳤으면 다음 리뷰를 예약
        if (state.dirty) {
          state.dirty = false;
          if (eligible(current) && state.count < MAX_REVIEWS) {
            state.firstEditAt = Date.now();
            state.quietTimer = setTimeout(() => review(sessionId), QUIET_MS);
            state.quietTimer.unref?.();
          }
        } else if (!eligible(current)) states.delete(sessionId);
      },
    });
  }

  function deliver(session, { files, resultEvent, errorText }) {
    const reviewer = adapterOf(session);
    const text = resultEvent?.text?.trim() ?? '';
    if (resultEvent) {
      const { providerSessionId, contextTokens, ...rest } = resultEvent;
      appendEvent(session, { ...rest, freshRun: true, source: `${reviewer.label} 페어 리뷰` });
    }
    const ok = Boolean(text) && !errorText;
    const clean = ok && passed(text);
    const entry = { at: new Date().toISOString(), files: files.slice(0, 20), verdict: !ok ? 'failed' : clean ? 'pass' : 'issues', text: (text || errorText).slice(0, 2000), delivered: null };
    if (ok && !clean) {
      const message = `[${reviewer.label} 페어 리뷰]\n${text}\n\n(작업 중 ${reviewer.label} 가 방금 바뀐 부분을 본 코멘트입니다. 타당하면 반영하고 아니면 무시하세요. 따로 답하지 않아도 됩니다.)`;
      if (session.status === 'running' && injectMessage(session.id, message, { relay: 'answer', relayKind: 'pair', relayFrom: reviewer.id })) entry.delivered = 'inject';
      else {
        session.pairPending = [session.pairPending, message].filter(Boolean).join('\n\n').slice(-6000);
        entry.delivered = 'next';
      }
    }
    session.pairReviews = [...(session.pairReviews ?? []), entry].slice(-20);
    publish(session);
  }

  // 작업을 멈추거나 지웠을 때 예약만 취소 (돌고 있는 리뷰는 끝까지 두고 결과는 다음 턴으로)
  function cancel(sessionId) {
    const state = states.get(sessionId);
    if (state && !state.running) {
      clearTimeout(state.quietTimer);
      states.delete(sessionId);
    }
  }

  return { onEvent, cancel };
}
