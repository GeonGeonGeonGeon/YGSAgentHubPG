// 세션 기록을 실행 구간으로 나누는 집계 (허브 자기 진단 server/diagnostics.js 에서 사용)
// 세션 객체는 읽기만 함 (sessions.allSessions() 의 원본)
import { toolNameOf, usageOf, usageTotal } from '../shared/token-breakdown.js';

// 실행 구간의 끝을 늘리는 기록 종류. stage(커밋·병합 안내 등)는 나중에 붙을 수 있어 제외
const LIVE_KINDS = new Set(['system', 'text', 'tool', 'tool_result', 'result', 'error']);
const MAX_MARKS = 400;
const clip = (text, max) => {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
};

const tokensOf = (event) => usageTotal(usageOf(event));

// 사용자 입력(끼워 넣은 메시지 제외)부터 다음 입력 전까지를 한 실행 구간으로 봄
// who: 실행한 AI, role: work(작업·허브 대화) | review(Codex 검증 등 source 가 붙은 턴)
export function sessionSegments(session, now = new Date().toISOString()) {
  const segments = [];
  let current = null;
  let lastMark = null;
  const marksById = new Map();
  for (const event of session.events ?? []) {
    if (event.kind === 'user' && !event.injected) {
      current = { start: event.at, end: event.at, who: session.provider, role: 'work', tools: 0, marks: [], costUsd: 0, tokens: 0, error: false, relayKind: event.relayKind ?? null, label: clip(event.text, 100) };
      segments.push(current);
      continue;
    }
    if (!current || !LIVE_KINDS.has(event.kind)) continue;
    current.end = event.at;
    if (event.source) {
      current.role = 'review';
      current.who = /^codex/i.test(event.source) ? 'codex' : 'claude';
    }
    if (event.kind === 'tool') {
      current.tools += 1;
      lastMark = current.marks.length < MAX_MARKS ? { at: event.at, name: toolNameOf(event.text) } : null;
      if (lastMark) {
        current.marks.push(lastMark);
        if (event.toolUseId) marksById.set(event.toolUseId, lastMark);
      }
    }
    // 실패한 도구 실행은 눈금 색·개수로만 표시 (검색 결과 없음 등 흔하고 AI 가 이어서 처리하므로 구간 전체를 오류로 보지 않음)
    if (event.kind === 'tool_result' && event.isError) {
      current.toolErrors = (current.toolErrors ?? 0) + 1;
      const mark = (event.toolUseId && marksById.get(event.toolUseId)) || lastMark;
      if (mark) mark.failed = true;
    }
    if (event.kind === 'result') {
      current.costUsd += event.turnCostUsd ?? 0;
      current.tokens += tokensOf(event);
      if (event.isError) current.error = true;
    }
    if (event.kind === 'error') current.error = true;
  }
  // 실행 중이면 마지막 구간은 지금까지
  const last = segments.at(-1);
  if (last && session.status === 'running') {
    last.end = now;
    last.open = true;
  }
  return segments;
}
