import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionSegments } from './insights.js';
import { endsWithQuestion, isAwaitingAnswer, questionOf } from '../shared/questions.js';
import { contextSpikes, tokenBreakdown, toolNameOf } from '../shared/token-breakdown.js';

test('contextSpikes: 직전 응답 대비 급증·원인 도구 출력·자동 요약, 검증 AI 기록 제외', () => {
  const { points, spikes } = contextSpikes([
    { kind: 'result', contextTokens: 30_000 },
    { kind: 'tool', text: 'Read {"file_path":"big.cs"}', toolUseId: 't1' },
    { kind: 'tool_result', text: 'x'.repeat(2000), chars: 90_000, toolUseId: 't1' },
    { kind: 'tool', text: 'Grep {"pattern":"a"}', toolUseId: 't2' },
    { kind: 'tool_result', text: 'hit', toolUseId: 't2' },
    { kind: 'tool', text: 'shell rg', source: 'Codex 검증' },
    { kind: 'tool_result', text: 'y'.repeat(2000), chars: 500_000, source: 'Codex 검증' },
    { kind: 'result', contextTokens: 62_000 },
    { kind: 'result', contextTokens: 64_000 },
    { kind: 'result', contextTokens: 20_000 },
  ]);
  assert.deepEqual(points.map((point) => [point.delta, point.spike, point.compacted]), [[null, false, false], [32_000, true, false], [2_000, false, false], [-44_000, false, true]]);
  assert.equal(spikes.length, 1);
  assert.deepEqual(spikes[0].causes.map((cause) => [cause.name, cause.tokens]), [['Read', 30_000], ['Grep', 1]]);
  assert.equal(spikes[0].toolCount, 2);
});

const at = (minute) => new Date(Date.UTC(2026, 9, 23, 0, minute)).toISOString();

test('질문 판별: 태그·WORK_STAGE 줄 제외, 마지막 문단 추출', () => {
  assert.equal(endsWithQuestion('확인했습니다.\n\n어느 쪽으로 할까요?\nWORK_STAGE: done\n<agenthub-lessons>["x"]</agenthub-lessons>'), true);
  assert.equal(endsWithQuestion('완료했습니다.'), false);
  assert.equal(questionOf('앞 내용\n\nA 와 B 중 무엇으로 할까요?'), 'A 와 B 중 무엇으로 할까요?');
});

test('isAwaitingAnswer: 작업 AI 의 마지막 응답 기준, 완료 처리·보관 제외', () => {
  const events = [{ kind: 'result', text: '진행할까요?' }, { kind: 'result', text: '문제 없음', source: 'Codex 검증' }];
  assert.equal(isAwaitingAnswer({ kind: 'single', status: 'completed', events }), true);
  assert.equal(isAwaitingAnswer({ kind: 'single', status: 'completed', closed: true, events }), false);
  assert.equal(isAwaitingAnswer({ kind: 'hub', status: 'completed', events }), false);
});

test('sessionSegments: 지시마다 구간, 검증 턴은 review, 나중 stage 는 구간을 늘리지 않음', () => {
  const session = {
    provider: 'claude', status: 'completed',
    events: [
      { kind: 'user', text: '고쳐줘', at: at(0) },
      { kind: 'tool', text: 'Read {"file_path":"a.js"}', at: at(1) },
      { kind: 'result', text: '완료', turnCostUsd: 0.1, usageBreakdown: { input: 1, cacheWrite: 2, cacheRead: 3, output: 4 }, at: at(5) },
      { kind: 'user', text: '검증 요청', at: at(6) },
      { kind: 'tool', text: 'shell npm test', source: 'Codex 검증', at: at(7) },
      { kind: 'tool_result', text: 'fail', isError: true, source: 'Codex 검증', at: at(8) },
      { kind: 'result', text: '문제 없음', source: 'Codex 검증', tokenUsage: { inputTokens: 10, cachedInputTokens: 5, outputTokens: 2 }, at: at(9) },
      { kind: 'stage', text: '병합 완료', at: at(300) },
    ],
  };
  const [work, review] = sessionSegments(session);
  assert.deepEqual([work.start, work.end, work.who, work.role, work.tools, work.tokens], [at(0), at(5), 'claude', 'work', 1, 10]);
  assert.deepEqual([review.end, review.who, review.role, review.tokens, review.marks[0].name], [at(9), 'codex', 'review', 12, 'shell']);
  // 도구 실패는 눈금·개수로만, 구간 오류 아님
  assert.deepEqual([review.toolErrors, review.marks[0].failed, review.error], [1, true, false]);
});

test('tokenBreakdown: 도구 출력은 원래 글자 수, 반복 읽기·검증 분리', () => {
  const events = [
    { kind: 'user', text: 'abc' },
    { kind: 'tool', text: 'Read {"file_path":"C:/x/a.js"}', toolUseId: 't1' },
    { kind: 'tool_result', text: 'x'.repeat(2000), chars: 9000, toolUseId: 't1' },
    { kind: 'tool', text: 'Read {"file_path":"C:/x/a.js"}', toolUseId: 't2' },
    { kind: 'tool_result', text: 'y'.repeat(2000), toolUseId: 't2' },
    { kind: 'result', text: 'done', usageBreakdown: { input: 1, cacheWrite: 2, cacheRead: 3, output: 4 }, contextTokens: 9000 },
    { kind: 'tool', text: 'shell rg foo', source: 'Codex 검증' },
    { kind: 'tool_result', text: 'hit', source: 'Codex 검증' },
  ];
  const data = tokenBreakdown(events);
  assert.equal(data.work.parts.find((part) => part.key === 'tool:Read').chars, 11000);
  assert.equal(data.review.parts.find((part) => part.key === 'tool:shell').chars, 3);
  assert.deepEqual(data.repeatedReads, [{ file: 'C:/x/a.js', count: 2 }]);
  assert.equal(data.legacyTruncated, true);
  assert.equal(data.biggestOutputs[0].chars, 9000);
  assert.deepEqual([data.measuredTurns, data.totals.cacheRead, data.lastWorkContext], [1, 3, 9000]);
  assert.equal(toolNameOf('mcp__agenthub_permission__approve {}'), 'approve');
  assert.equal(toolNameOf('mcp codegraph.codegraph_explore'), 'codegraph.codegraph_explore');
});
