import test from 'node:test';
import assert from 'node:assert/strict';
import { applyUserOps, checklistInstructions, checklistReviewRequest, depsMet, describeChanges, fallbackItems, readChecklistReport, readChecklistReview, splitOpenReport } from './checklist.js';
import * as sessions from './sessions.js';
import { checklistProgress, checklistStepProgress } from '../web/src/checklist-model.js';

const item = (id, status = 'pending') => ({ id, label: `작업 ${id}`, status });
const report = (items) => `<agenthub-checklist>${JSON.stringify({ items })}</agenthub-checklist>`;

test('체크리스트 생성·부분 갱신·재작업 및 중복 보고', () => {
  const first = readChecklistReport(`${report([item('1', 'in_progress'), item('2')])}\n일반 답변`, [], 'claude');
  assert.equal(first.text, '일반 답변');
  assert.equal(first.items.length, 2);
  const next = readChecklistReport(report([item('1', 'done')]), first.items, 'claude');
  assert.equal(next.items[1].status, 'pending');
  assert.equal(next.items[0].status, 'done');
  assert.equal(readChecklistReport(report([item('1', 'done')]), next.items, 'claude').changed, false);
  assert.equal(readChecklistReport(report([item('1', 'in_progress')]), next.items).items[0].status, 'in_progress');
  assert.equal(first.items[0].status, 'in_progress', '기존 스냅샷은 변경하지 않음');
});

test('틀린 보고는 항목 단위로 건너뛰고 사유를 남김 (태그는 화면에서 지움)', () => {
  const previous = [item('1', 'done')];
  for (const raw of [
    '<agenthub-checklist>{oops}</agenthub-checklist>',
    '<agenthub-checklist>null</agenthub-checklist>',
    report([item('2', 'unknown')]), report([{ ...item('2'), detail: {} }]), report([]),
    report([{ id: 'ghost', status: 'done' }]), report([{ ...item('bad id!') }]),
  ]) {
    const result = readChecklistReport(raw, previous);
    assert.deepEqual(result.items, previous, raw);
    assert.equal(result.changed, false);
    assert.equal(result.text, '');
    assert(result.rejects.length > 0 && result.rejects.every((reject) => reject.reason), raw);
  }
  // 중복 id 는 두 번째만 거부, 맞는 항목은 반영
  const duplicate = readChecklistReport(report([item('2'), item('2', 'done'), item('3')]), previous);
  assert.deepEqual(duplicate.items.map((entry) => [entry.id, entry.status]), [['1', 'done'], ['2', 'pending'], ['3', 'pending']]);
  assert.equal(duplicate.rejects.length, 1);
  // 모르는 id 에 label 없는 갱신 (초기화 뒤 옛 id 로 보낸 변경분): 사유에 id 확인 안내
  assert.match(readChecklistReport(report([{ id: '9', status: 'done' }]), []).rejects[0].reason, /label/);
  // 상위 항목은 20개까지
  const many = readChecklistReport(report(Array.from({ length: 21 }, (_, index) => item(`i${index}`))), []);
  assert.equal(many.items.length, 20);
  assert.equal(many.rejects.length, 1);
});

test('한 답변의 연속 갱신과 항목 이름 변경', () => {
  const result = readChecklistReport(report([item('1')]) + report([{ ...item('1', 'done'), label: '바뀐 이름' }]));
  assert.equal(result.items[0].status, 'done');
  assert.equal(result.items[0].label, '바뀐 이름');
  assert.equal(result.text, '');
});

test('작업별 완료 조건·관련 파일·세부 작업·근거의 부분 갱신 및 부모 완료 방지', () => {
  const first = readChecklistReport(report([{
    ...item('auth', 'in_progress'), label: '로그인 만료 처리 수정',
    acceptance: '만료 시 로그인 화면으로 이동', files: ['src/auth.js'],
    steps: [item('auth-1', 'done'), item('auth-2')],
  }]), [], 'claude');
  const next = readChecklistReport(report([{ id: 'auth', status: 'done', steps: [
    { id: 'auth-1', evidence: '401 응답 분기 확인' },
  ] }]), first.items, 'codex');
  assert.equal(next.items[0].status, 'in_progress');
  assert.match(next.rejects[0].reason, /세부 작업이 남아/);
  assert.equal(next.items[0].steps[0].evidence, '401 응답 분기 확인');
  assert.equal(next.items[0].acceptance, '만료 시 로그인 화면으로 이동');
  assert.deepEqual(next.items[0].files, ['src/auth.js']);
  assert.deepEqual(checklistStepProgress(next.items), { done: 1, total: 2 });
  assert.deepEqual(checklistProgress(next.items), { done: 0, total: 1 });
  assert.equal(first.items[0].steps[0].evidence, undefined);
  const completed = readChecklistReport(report([{ id: 'auth', steps: [
    { id: 'auth-2', status: 'done', evidence: '로그인 회귀 테스트 2개 통과' },
  ] }]), next.items, 'claude');
  assert.equal(completed.items[0].status, 'done');
  assert.equal(completed.items[0].steps[1].owner, 'claude');
  assert.deepEqual(checklistStepProgress(completed.items), { done: 2, total: 2 });
  assert.deepEqual(checklistProgress(completed.items), { done: 1, total: 1 });
});

test('세부 작업 막힘·재작업 반영과 오래된 완료 근거 제거', () => {
  const initial = readChecklistReport(report([{
    ...item('fix', 'done'), evidence: '이전 검사 통과',
    steps: [{ ...item('fix-1', 'done'), evidence: '이전 테스트 통과' }, item('fix-2', 'done')],
  }])).items;
  const blocked = readChecklistReport(report([{ id: 'fix', steps: [{ id: 'fix-1', status: 'blocked' }] }]), initial).items;
  assert.equal(blocked[0].status, 'blocked');
  assert.equal(blocked[0].evidence, undefined);
  assert.equal(blocked[0].steps[0].evidence, undefined);
  assert.equal(initial[0].evidence, '이전 검사 통과');
  const retried = readChecklistReport(report([{ id: 'fix', steps: [{ id: 'fix-1', status: 'in_progress' }] }]), blocked).items;
  assert.equal(retried[0].status, 'in_progress');
});

test('부적절한 상세 필드는 그 항목 갱신만 거부하고, 틀린 세부 작업은 세부만 건너뜀', () => {
  const previous = readChecklistReport(report([{ ...item('1'), steps: [item('1-1')] }])).items;
  for (const invalid of [
    { id: '1', acceptance: {} }, { id: '1', evidence: 'x'.repeat(1001) },
    { id: '1', files: [null] }, { id: '1', dependsOn: 'x' },
  ]) {
    const result = readChecklistReport(report([{ ...invalid, detail: '반영되면 안 됨' }]), previous);
    assert.deepEqual(result.items, previous);
    assert.equal(result.changed, false);
    assert.equal(result.rejects.length, 1);
  }
  const nested = readChecklistReport(report([{ id: '1', steps: [{ ...item('1-1'), steps: [item('nested')] }] }]), previous);
  assert.equal(nested.items[0].steps[0].steps, undefined);
  assert.match(nested.rejects[0].id, /1 › 1-1/);
  const invalidChild = readChecklistReport(report([{ id: '1', steps: [{ id: '1-1', status: 'invalid' }] }]), previous);
  assert.equal(invalidChild.items[0].steps[0].status, 'pending');
  assert.equal(invalidChild.rejects.length, 1);
  const tooMany = readChecklistReport(report([{ id: '1', steps: Array.from({ length: 13 }, (_, index) => item(`child-${index}`)) }]), previous);
  assert.equal(tooMany.items[0].steps.length, 12);
});

test('진행도: 큰 항목 기준·세부 작업 기준을 구분하고 제외·추정 항목은 세지 않음', () => {
  const list = [item('1', 'done'), { ...item('2', 'done'), steps: [item('2-1', 'done'), item('2-2')] }, item('3', 'cancelled'), { ...item('4'), source: 'report' }];
  assert.deepEqual(checklistProgress(list), { done: 2, total: 2 });
  assert.deepEqual(checklistStepProgress(list), { done: 2, total: 3 });
  assert.deepEqual(checklistProgress([]), { done: 0, total: 0 });
});

test('제외·선행 관계·재확인·시각·부모 다시 열기', () => {
  const now = '2026-10-27T01:00:00.000Z';
  const base = readChecklistReport(report([
    { ...item('a', 'in_progress'), acceptance: '조건', files: ['a.js'] },
    { ...item('b'), dependsOn: ['a', 'zz'] },
    { ...item('c'), dependsOn: ['d'] }, { ...item('d'), dependsOn: ['c'] },
    { ...item('p'), steps: [item('p-1', 'done'), item('p-2', 'done')] },
  ]), [], 'claude', { now, round: 1 });
  assert.equal(base.items[0].startedAt, now);
  assert.equal(base.items[0].round, 1);
  assert.equal(base.items[1].dependsOn, undefined, '없는 id 를 가리키면 선행 관계를 지움');
  assert.equal(base.items.filter((entry) => entry.dependsOn).length, 1, '순환은 한쪽만 끊음');
  assert(base.rejects.some((reject) => /없는 id/.test(reject.reason)) && base.rejects.some((reject) => /순환/.test(reject.reason)));
  assert.equal(base.items[4].status, 'done');
  const later = '2026-10-27T01:10:00.000Z';
  const done = readChecklistReport(report([{ id: 'a', status: 'done', evidence: '확인' }]), base.items, 'claude', { now: later });
  assert.equal(done.items[0].doneAt, later);
  // 완료 뒤 완료 조건만 바뀌면 다시 확인 대상
  const rescoped = readChecklistReport(report([{ id: 'a', acceptance: '새 조건' }]), done.items).items[0];
  assert.deepEqual([rescoped.status, rescoped.recheck, rescoped.evidence, rescoped.doneAt], ['in_progress', true, undefined, undefined]);
  // 부모를 직접 다시 열면 거부 사유, 세부를 되돌리면 다시 열림
  assert.match(readChecklistReport(report([{ id: 'p', status: 'in_progress' }]), base.items).rejects[0].reason, /세부 작업을/);
  assert.equal(readChecklistReport(report([{ id: 'p', steps: [{ id: 'p-2', status: 'in_progress' }] }]), base.items).items[4].status, 'in_progress');
  // 제외: 부모를 제외하면 끝나지 않은 세부도 제외, 선행 조건은 충족
  const cancelled = readChecklistReport(report([{ id: 'c', status: 'cancelled', reason: '범위 밖' }, { id: 'p', steps: [{ id: 'p-3', label: '추가', status: 'pending' }] }]), base.items).items;
  assert.equal(cancelled[2].reason, '범위 밖');
  assert(depsMet({ dependsOn: ['c'] }, cancelled));
  const parentCancelled = readChecklistReport(report([{ id: 'p', status: 'cancelled' }]), cancelled).items[4];
  assert.deepEqual(parentCancelled.steps.map((step) => step.status), ['done', 'done', 'cancelled']);
  assert.equal(parentCancelled.status, 'cancelled');
});

test('Codex 항목 판정·사용자 편집·결과 보고 추정·이어지는 태그 분리', () => {
  const items = [{ ...item('1', 'done'), steps: [item('1-1', 'done')] }, item('2', 'done')];
  const review = readChecklistReview('문제 없음\n<agenthub-checklist-review>{"items":[{"id":"1-1","verdict":"pass","note":"확인"},{"id":"2","verdict":"fail","note":"테스트 없음"},{"id":"x","verdict":"maybe"}]}</agenthub-checklist-review>', items);
  assert.equal(review.text, '문제 없음');
  assert.equal(review.items[0].steps[0].verified.state, 'passed');
  assert.equal(review.items[1].verified.state, 'failed');
  assert.equal(readChecklistReview('판정 없음', items).changed, false);
  assert.match(checklistReviewRequest(items), /\[1-1\][\s\S]*agenthub-checklist-review/);

  const edited = applyUserOps(items, [{ op: 'add', label: '사용자 추가 항목' }, { op: 'status', id: '2', status: 'cancelled', reason: '안 함' }, { op: 'move', id: 'u3', delta: -1 }], { round: 2 });
  assert.deepEqual(edited.map((entry) => entry.id), ['1', 'u3', '2']);
  assert.deepEqual([edited[1].owner, edited[1].round, edited[2].status, edited[2].reason], ['user', 2, 'cancelled', '안 함']);
  const withStep = applyUserOps(edited, [{ op: 'add', parentId: '1', label: '세부 추가' }]);
  assert.equal(withStep[0].status, 'in_progress');
  assert.equal(applyUserOps(withStep, [{ op: 'remove', parentId: '1', id: withStep[0].steps[1].id }])[0].status, 'done');
  assert.throws(() => applyUserOps(items, [{ op: 'status', id: '2', status: 'nope' }]));
  assert.throws(() => applyUserOps(items, [{ op: 'edit', id: 'missing', label: 'x' }]));

  assert.deepEqual(fallbackItems('결론\n## 변경 사항\n- **a.js** 고침\n- b.js 추가\n## 남은 문제\n없음', { round: 3 }).map((entry) => [entry.label, entry.status, entry.source, entry.round]), [['a.js 고침', 'pending', 'report', 3], ['b.js 추가', 'pending', 'report', 3]]);
  assert.deepEqual(fallbackItems('## 변경 사항\n없음'), []);
  assert.deepEqual(splitOpenReport('앞 <agenthub-checklist>{"items"'), { text: '앞 ', carry: '<agenthub-checklist>{"items"' });
  assert.deepEqual(splitOpenReport(`앞 ${report([item('1')])}`).carry, '');
  assert.deepEqual(describeChanges([item('1')], [item('1', 'done'), item('2')]), ['작업 1: 대기 → 완료', '+ 작업 2 (대기)']);
});

function adapterFor(events, inspect = () => {}) {
  return {
    run(options) {
      inspect(options);
      setImmediate(() => {
        for (const event of events) options.onEvent(event);
        options.onExit(0);
      });
      return { kill() {} };
    },
  };
}

test('단일 실행: 실시간 요약 전파·메타데이터 보존·종료 시 미완료 유지·후속 실행 초기화', async () => {
  const session = sessions.createSession({ provider: 'claude', cwd: '.', title: 'checklist test' });
  const messages = [];
  try {
    await sessions.runTurn(session, adapterFor([
      { kind: 'text', text: report([item('1', 'done'), item('2', 'blocked')]) },
      { kind: 'result', text: '검증 실행 불가', costUsd: 0.1, providerSessionId: 'test-resume' },
    ], ({ prompt }) => assert(prompt.includes('agenthub-checklist'))), '원래 요청', (message) => messages.push(message));
    assert.equal(session.checklist[1].status, 'blocked');
    assert.equal(session.totalCostUsd, 0.1);
    assert.equal(session.providerSessionId, 'test-resume');
    assert.equal(session.events[0].text, '원래 요청');
    assert(!session.events.some((event) => event.text.includes('<agenthub-checklist>')));
    assert(messages.some((message) => message.type === 'session' && message.session.checklist?.length === 2));
    // 새 요청도 체크리스트를 이어 씀 (요청 번호만 올라감)
    let followPrompt = '';
    await sessions.runTurn(session, adapterFor([{ kind: 'result', text: '후속 답변' }], ({ prompt }) => { followPrompt = prompt; }), '새 요청', () => {});
    assert.equal(session.checklist.length, 2);
    assert.equal(session.checklistRound, 2);
    assert.match(followPrompt, /새 요청입니다/);
    assert.equal(session.checklistMissed, undefined, '변경 사항 없는 답은 미보고로 보지 않음');
  } finally { sessions.deleteSession(session.id); }
});

test('단일 실행: 이벤트에 걸친 보고 태그 이어 읽기 · 미보고 턴은 결과 보고로 추정하고 다음 턴에 안내 · 거부 사유 기록', async () => {
  const session = sessions.createSession({ provider: 'claude', cwd: '.', title: 'split test' });
  try {
    const whole = report([item('1', 'done'), { id: '2', status: 'done' }]);
    const cut = whole.indexOf('"status"');
    await sessions.runTurn(session, adapterFor([
      { kind: 'text', text: `시작 ${whole.slice(0, cut)}` },
      { kind: 'text', text: whole.slice(cut) },
      { kind: 'result', text: '끝', providerSessionId: 'split-resume' },
    ]), '요청', () => {});
    assert.deepEqual(session.checklist.map((entry) => [entry.id, entry.status]), [['1', 'done']]);
    assert.equal(session.checklistRejects.length, 1);
    assert.match(session.checklistLog.at(-1).lines[0], /label/);
    assert(session.events.some((event) => event.checklistIds?.includes('1')));
    assert(!session.events.some((event) => String(event.text).includes('agenthub-checklist')));

    const blank = sessions.createSession({ provider: 'claude', cwd: '.', title: 'fallback test' });
    try {
      await sessions.runTurn(blank, adapterFor([{ kind: 'result', text: '결론\n## 변경 사항\n- a.js 수정\n## 남은 문제\n없음', providerSessionId: 'fb' }]), '요청', () => {});
      assert.deepEqual(blank.checklist.map((entry) => [entry.label, entry.source]), [['a.js 수정', 'report']]);
      assert.equal(blank.checklistMissed, true);
      let nextPrompt = '';
      await sessions.runTurn(blank, adapterFor([{ kind: 'text', text: report([{ id: 'report-1', status: 'done', evidence: '확인' }]) }, { kind: 'result', text: '끝' }], ({ prompt }) => { nextPrompt = prompt; }), '다음', () => {});
      assert.match(nextPrompt, /지난 턴에는 체크리스트 보고가 없었습니다[\s\S]*report-1/);
      assert.deepEqual([blank.checklist[0].status, blank.checklist[0].source, blank.checklistMissed], ['done', undefined, undefined]);
    } finally { sessions.deleteSession(blank.id); }
  } finally { sessions.deleteSession(session.id); }
});

test('작업 후 Codex 검증 턴: holdOpen 으로 running 유지, 검증은 체크리스트·실행 옵션을 건드리지 않고 source 로 구분', async () => {
  const session = sessions.createSession({ provider: 'claude', cwd: '.', title: 'review test', runOptions: { model: 'sonnet', agents: { a: {} } } });
  try {
    const work = await sessions.runTurn(session, adapterFor([
      { kind: 'text', text: report([item('1', 'done')]) },
      { kind: 'result', text: '작업 보고', providerSessionId: 'claude-resume' },
    ]), '요청', () => {}, '요청', {}, { holdOpen: true });
    assert.deepEqual({ status: work.status, held: work.held }, { status: 'completed', held: true });
    assert.equal(session.status, 'running');
    assert.equal(session.checklist.length, 1);

    let seen;
    const review = await sessions.runTurn(session, { id: 'codex', label: 'Codex', ...adapterFor([{ kind: 'result', text: '문제 없음', providerSessionId: 'codex-thread', costUsd: 0.2 }], (options) => { seen = options; }) },
      '검증 요청', () => {}, '검증 요청', { relay: 'request', relayKind: 'review' }, { review: true, holdOpen: true, runOptions: { model: 'low' } });
    assert.equal(review.held, true);
    assert.equal(seen.resumeId, null);
    assert.equal(seen.model, 'low');
    assert.equal(seen.agents, undefined);
    assert(!seen.prompt.includes('agenthub-checklist') && !seen.prompt.includes('WORK_STAGE'));
    assert.equal(session.providerSessionId, 'claude-resume');
    assert.equal(session.checklist.length, 1);
    assert.equal(session.workflowStage, 'verification');
    const reviewResult = session.events.findLast((event) => event.kind === 'result');
    assert.deepEqual({ source: reviewResult.source, freshRun: reviewResult.freshRun }, { source: 'Codex 검증', freshRun: true });
    assert.equal(session.status, 'running');

    sessions.settleTurn(session, () => {});
    assert.equal(session.status, 'completed');

    const failing = { id: 'codex', label: 'Codex', run: (options) => { setImmediate(() => options.onExit(1)); return { kill() {} }; } };
    const failed = await sessions.runTurn(session, failing, '다시 검증', () => {}, '다시 검증', {}, { review: true, holdOpen: true });
    assert.deepEqual({ status: failed.status, held: failed.held, reviewFailed: failed.reviewFailed }, { status: 'completed', held: true, reviewFailed: true });
    assert.equal(session.status, 'running');
    sessions.settleTurn(session, () => {});
    assert.equal(session.status, 'completed');
  } finally { sessions.deleteSession(session.id); }
});

test('허브 대화에는 체크리스트 지시를 삽입하지 않음', async () => {
  const hub = sessions.createSession({ kind: 'hub', provider: 'claude', cwd: '.', title: 'hub test' });
  try {
    await sessions.runTurn(hub, adapterFor([{ kind: 'result', text: '응답' }], ({ prompt }) => assert.equal(prompt, '질문')), '질문', () => {});
    assert.equal(hub.checklist, undefined);
  } finally { sessions.deleteSession(hub.id); }
  assert(checklistInstructions([]).includes('agenthub-checklist'));
});
