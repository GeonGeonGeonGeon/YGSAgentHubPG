import test from 'node:test';
import assert from 'node:assert/strict';
import * as sessions from './sessions.js';
import { activeChildrenOf, approveAllProposals, approveProposal, beginWorktreeClose, childrenOf, endWorktreeClose, inheritFromParent, isReadOnlyTask, parseProposalBatch, rejectProposal, storeSubtaskProposals, validateParent, workspaceKey, workspaceWorktreeOf } from './subtasks.js';
import { createScheduler, dependencyState, runBlocker } from './scheduler.js';

// 테스트가 만든 세션은 끝날 때 모두 지움 (deleteSession 이 대기 중인 저장도 취소). 동기 assert 실패도 then 안에서 잡아야 지워짐
function withSessions(run) {
  const created = [];
  const make = (fields = {}, { kind = 'single', cwd = 'C:/project' } = {}) => {
    const session = sessions.createSession({ kind, provider: 'claude', cwd, title: `subtask test ${created.length}`, status: 'completed' });
    Object.assign(session, { project: cwd }, fields);
    created.push(session.id);
    return session;
  };
  return Promise.resolve().then(() => run(make)).finally(() => {
    for (const id of created) sessions.deleteSession(id);
  });
}

const settings = { maxConcurrent: 5, oneTaskPerProject: false };
const tickOnce = (scheduler) => new Promise((resolve) => {
  scheduler.tick();
  setImmediate(resolve);
});

test('부모 검증: 없음·kind·깊이·준비 중·정리된 작업 공간·자식 한도', () => withSessions((make) => {
  assert.equal(validateParent('missing').status, 400);
  assert.equal(validateParent(undefined).status, 400);
  assert.equal(validateParent(make({}, { kind: 'hub' }).id).status, 400);
  const parent = make();
  assert.equal(validateParent(parent.id).parent, parent);
  const child = make({ parentId: parent.id });
  assert.match(validateParent(child.id).error, /하위 작업에는/);
  assert.equal(validateParent(make({ status: 'preparing' }).id).status, 409);
  assert.equal(validateParent(make({ worktree: { state: 'merged', cwd: 'C:/wt' } }).id).status, 409);
  // 부모당 개수 제한 없음
  for (let index = 1; index < 12; index += 1) make({ parentId: parent.id });
  assert.equal(childrenOf(parent.id).length, 12);
  assert.equal(validateParent(parent.id).parent, parent);
}));

test('worktree 정리 중에는 자식 생성·묶음 실행·중복 정리를 막고, 끝나면 풀림', () => withSessions((make) => {
  const parent = make({ worktree: { state: 'active', cwd: 'C:/wt/close' }, cwd: 'C:/wt/close' });
  const child = make({ parentId: parent.id, cwd: 'C:/wt/close' });
  assert.equal(beginWorktreeClose(parent.id), true);
  try {
    assert.equal(beginWorktreeClose(parent.id), false, '같은 정리 요청 중복 거부');
    assert.match(validateParent(parent.id).error, /정리하는 중/);
    assert.match(runBlocker(child, settings), /정리하는 중/);
    assert.match(runBlocker(parent, settings), /정리하는 중/);
  } finally { endWorktreeClose(parent.id); }
  assert.equal(validateParent(parent.id).parent, parent);
  assert.equal(runBlocker(child, settings), null);
}));

test('상속은 허용 목록만: startNow·dependsOn·worktree·budgetUsd 제외', () => withSessions((make) => {
  const parent = make({
    cwd: 'C:/wt/abc', project: 'C:/project', category: 'ui', purpose: 'fix', startNow: true, dependsOn: 'x',
    worktree: { state: 'active', cwd: 'C:/wt/abc' },
    options: { models: { claude: 'opus' }, noMcp: true, noSubagents: true, budgetUsd: 3, isolate: true, timeLimitMinutes: 10 },
  });
  const inherited = inheritFromParent(parent);
  assert.deepEqual(inherited, {
    cwd: 'C:/wt/abc', project: 'C:/project', isolated: true, category: 'ui', purpose: 'fix',
    models: { main: { provider: 'claude', model: 'opus' }, review: { provider: 'codex', model: '' } }, noMcp: true, noSubagents: true,
  });
  inherited.models.main.model = 'haiku';
  assert.equal(parent.options.models.claude, 'opus', '부모 모델 객체를 공유하지 않음');
  // 부모 worktree 폴더에서 일하는 자식은 worktree 를 소유하지 않고 부모 것을 참조만 함
  const child = make({ parentId: parent.id, cwd: 'C:/wt/abc' });
  assert.equal(child.worktree, null);
  assert.equal(workspaceWorktreeOf(child), parent.worktree);
  assert.equal(workspaceWorktreeOf(make({ parentId: parent.id, cwd: 'C:/other' })), null);
}));

test('요약에 parentId 포함, 대기·실행 중 자식만 활성 자식', () => withSessions((make) => {
  const parent = make();
  assert.equal('parentId' in sessions.summarize(parent), false, '하위 작업이 아니면 parentId 를 붙이지 않음');
  const queued = make({ parentId: parent.id, status: 'queued' });
  make({ parentId: parent.id, status: 'stopped' });
  assert.equal(sessions.summarize(queued).parentId, parent.id);
  assert.deepEqual(activeChildrenOf(parent.id).map((child) => child.id), [queued.id]);
}));

test('runBlocker: 같은 작업 공간의 부모·자식은 설정·허브 작업과 무관하게 하나씩', () => withSessions((make) => {
  const parent = make({ status: 'running' });
  const child = make({ parentId: parent.id });
  const sibling = make({ parentId: parent.id });
  assert.equal(workspaceKey(child), workspaceKey(parent));
  assert.match(runBlocker(child, settings), /같은 작업 공간/);
  assert.match(runBlocker({ ...child, hubTask: true }, settings), /같은 작업 공간/);
  parent.status = 'completed';
  sibling.status = 'running';
  assert.match(runBlocker(parent, settings), /같은 작업 공간/);
  sibling.status = 'completed';
  assert.equal(runBlocker(child, settings), null);
  // 같은 폴더라도 다른 묶음은 기존 규칙(oneTaskPerProject 꺼짐)대로 허용
  make({ status: 'running' });
  assert.equal(runBlocker(child, settings), null);
}));

test('스케줄러: startNow 여도 같은 작업 공간이 실행 중이면 대기, 같은 틱에 자식 둘을 함께 시작하지 않음', () => withSessions(async (make) => {
  const started = [];
  const scheduler = createScheduler({
    readSettings: () => settings,
    start: (session) => { started.push(session.id); session.status = 'running'; },
    block: () => {},
  });
  const parent = make({ status: 'running', cwd: 'C:/sched' });
  const first = make({ parentId: parent.id, status: 'queued', startNow: true, cwd: 'C:/sched', createdAt: '2026-01-01T00:00:01.000Z' });
  const second = make({ parentId: parent.id, status: 'queued', cwd: 'C:/sched', createdAt: '2026-01-01T00:00:02.000Z' });
  const other = make({ status: 'queued', cwd: 'C:/sched', createdAt: '2026-01-01T00:00:03.000Z' });
  await tickOnce(scheduler);
  assert.deepEqual(started, [other.id], '다른 묶음만 시작');
  parent.status = 'completed';
  await tickOnce(scheduler);
  assert.deepEqual(started, [other.id, first.id], '먼저 만든 자식 하나만 시작');
  first.status = 'completed';
  await tickOnce(scheduler);
  assert.deepEqual(started, [other.id, first.id, second.id]);
}));

test('읽기 전용 하위 작업: 같은 작업 공간·같은 폴더 규칙 없이 병렬, 동시 실행 한도는 지킴', () => withSessions(async (make) => {
  const started = [];
  let current = { maxConcurrent: 5, oneTaskPerProject: true };
  const scheduler = createScheduler({
    readSettings: () => current,
    start: (session) => { started.push(session.id); session.status = 'running'; },
    block: () => {},
  });
  const parent = make({ status: 'running', cwd: 'C:/ro' });
  const readA = make({ parentId: parent.id, status: 'queued', cwd: 'C:/ro', options: { readOnly: true }, createdAt: '2026-01-01T00:00:01.000Z' });
  const readB = make({ parentId: parent.id, status: 'queued', cwd: 'C:/ro', options: { readOnly: true }, createdAt: '2026-01-01T00:00:02.000Z' });
  const writer = make({ parentId: parent.id, status: 'queued', cwd: 'C:/ro', createdAt: '2026-01-01T00:00:03.000Z' });
  // 부모가 아니면 readOnly 는 무시 (일반 작업)
  assert.equal(isReadOnlyTask(make({ options: { readOnly: true } })), false);
  await tickOnce(scheduler);
  assert.deepEqual(started, [readA.id, readB.id], '읽기 전용 둘은 부모 실행 중에도 시작, 쓰는 자식은 대기');
  parent.status = 'completed';
  await tickOnce(scheduler);
  assert.deepEqual(started, [readA.id, readB.id, writer.id], '실행 중인 읽기 전용 작업은 쓰는 작업을 막지 않음');
  // runBlocker: 재시도·추가 지시도 같은 규칙, 한도는 지킴
  readA.status = 'completed';
  assert.equal(runBlocker(readA, current), null);
  assert.match(runBlocker(parent, current), /같은 작업 공간/, '쓰는 자식이 실행 중이면 부모는 여전히 막힘');
  assert.match(runBlocker(readA, { ...current, maxConcurrent: 2 }), /동시 실행 한도/);
  const third = make({ parentId: parent.id, status: 'queued', cwd: 'C:/ro', options: { readOnly: true }, createdAt: '2026-01-01T00:00:04.000Z' });
  current = { ...current, maxConcurrent: 2 };
  await tickOnce(scheduler);
  assert.equal(started.includes(third.id), false, '한도(2)가 차 있으면 읽기 전용도 대기');
}));

test('계획 단계 하위 작업: 계획은 형제·부모와 동시에, 승인된 구현은 작업 공간 잠금대로 하나씩', () => withSessions(async (make) => {
  const started = [];
  const current = { maxConcurrent: 5, oneTaskPerProject: true };
  const scheduler = createScheduler({
    readSettings: () => current,
    start: (session) => { started.push(session.id); session.status = 'running'; },
    block: () => {},
  });
  const parent = make({ status: 'running', cwd: 'C:/plan' });
  const planA = make({ parentId: parent.id, status: 'queued', cwd: 'C:/plan', planPending: true, launch: { prompt: 'a' }, createdAt: '2026-01-01T00:00:01.000Z' });
  const planB = make({ parentId: parent.id, status: 'queued', cwd: 'C:/plan', planPending: true, launch: { prompt: 'b' }, createdAt: '2026-01-01T00:00:02.000Z' });
  await tickOnce(scheduler);
  assert.deepEqual(started, [planA.id, planB.id], '계획 턴은 부모 실행 중에도 함께 시작');
  // 부모가 끝난 뒤 A 가 구현 중(planPending 지움)이면 B 의 계획 승인(구현)은 막히고, 계획 다시 세우기는 막히지 않음
  parent.status = 'completed';
  delete planA.planPending;
  planB.status = 'completed';
  assert.match(runBlocker(planB, current, { implementing: true }), /같은 작업 공간/);
  assert.equal(runBlocker(planB, current), null);
  // 구현 대기(launch.approvePlan)는 계획 단계가 아니라 잠금을 기다림
  Object.assign(planB, { status: 'queued', launch: { prompt: 'go', followUp: true, approvePlan: true } });
  await tickOnce(scheduler);
  assert.equal(started.filter((id) => id === planB.id).length, 1, 'A 구현 중에는 B 구현 대기');
  planA.status = 'completed';
  await tickOnce(scheduler);
  assert.equal(started.filter((id) => id === planB.id).length, 2, 'A 가 끝나면 B 구현 시작');
  // 계획만 세우고 승인을 기다리는 선행 작업은 끝난 것으로 보지 않음
  const dependent = make({ parentId: parent.id, status: 'queued', dependsOn: planA.id });
  planA.planPending = true;
  assert.equal(dependencyState(dependent), 'waiting');
  delete planA.planPending;
  assert.equal(dependencyState(dependent), 'ready');
}));

test('수정 범위: 겹치지 않으면 같은 폴더에서 병렬, 겹치면 만든 순서대로 (기다리는 앞 작업이 범위를 선점)', () => withSessions(async (make) => {
  const started = [];
  const scheduler = createScheduler({
    readSettings: () => ({ maxConcurrent: 8, oneTaskPerProject: true }),
    start: (session) => { started.push(session.id); session.status = 'running'; },
    block: () => {},
  });
  const parent = make({ status: 'running', cwd: 'C:/scope' });
  const at = (second) => `2026-01-01T00:00:0${second}.000Z`;
  const child = (paths, second) => make({ parentId: parent.id, status: 'queued', cwd: 'C:/scope', options: { paths }, createdAt: at(second) });
  const ui = child(['Assets/UI'], 1);
  const net = child(['Assets/Net'], 2);
  const uiAndNet = child(['Assets/UI/Inventory', 'Assets/Net/Packet.cs'], 3);
  const fx = child(['Assets/FX'], 4);
  const netLater = child(['assets/net'], 5);
  // 부모(범위 없음 = 전체)가 실행 중이면 모두 대기
  await tickOnce(scheduler);
  assert.deepEqual(started, []);
  parent.status = 'completed';
  await tickOnce(scheduler);
  // ui·net·fx 는 서로 안 겹쳐 함께 시작. uiAndNet 은 둘과 겹쳐 대기하며 범위를 선점해, 뒤에 만든 netLater(대소문자 무시로 net 과 겹침)도 대기
  assert.deepEqual(started, [ui.id, net.id, fx.id]);
  ui.status = 'completed';
  await tickOnce(scheduler);
  assert.deepEqual(started, [ui.id, net.id, fx.id], 'net 이 아직 실행 중이라 uiAndNet 대기, netLater 는 앞지르지 못함');
  net.status = 'completed';
  await tickOnce(scheduler);
  assert.deepEqual(started, [ui.id, net.id, fx.id, uiAndNet.id], '먼저 만든 uiAndNet 먼저');
  uiAndNet.status = 'completed';
  await tickOnce(scheduler);
  assert.deepEqual(started.at(-1), netLater.id);
  // runBlocker: 범위가 겹치는 실행 중 형제만 막음, 다른 묶음은 같은 폴더 하나씩 규칙
  assert.equal(runBlocker(ui, { maxConcurrent: 8, oneTaskPerProject: true }), null, 'fx·netLater 와 안 겹침');
  assert.match(runBlocker(uiAndNet, { maxConcurrent: 8, oneTaskPerProject: true }), /수정 범위가 겹치는/);
  assert.match(runBlocker(parent, { maxConcurrent: 8, oneTaskPerProject: true }), /수정 범위가 겹치는/, '부모는 전체 범위');
  assert.match(runBlocker(make({ cwd: 'C:/scope' }), { maxConcurrent: 8, oneTaskPerProject: true }), /같은 프로젝트의 다른 작업/);
}));

test('runBlocker: 먼저 만든 겹치는 대기 작업이 범위를 선점하면 재실행도 앞지르지 않음', () => withSessions((make) => {
  const parent = make({ cwd: 'C:/reserve' });
  const child = (paths, second, fields = {}) => make({ parentId: parent.id, cwd: 'C:/reserve', options: { paths }, createdAt: `2026-01-01T00:00:0${second}.000Z`, ...fields });
  child(['a'], 1, { status: 'running' });
  child(['a', 'b'], 2, { status: 'queued' });
  const later = child(['b'], 3, { status: 'failed' });
  const disjoint = child(['c'], 4, { status: 'failed' });
  assert.match(runBlocker(later, settings), /먼저 만든 하위 작업/);
  assert.equal(runBlocker(disjoint, settings), null);
  // 같은 밀리초에 만든 두 작업은 id 순서로 정해, 한쪽만 다른 쪽을 기다림 (서로 막거나 둘 다 통과하지 않음)
  const tieA = child(['t'], 5, { status: 'queued' });
  const tieB = child(['t'], 5, { status: 'failed' });
  const [first, second] = [tieA, tieB].sort((a, b) => a.id.localeCompare(b.id));
  first.status = 'queued';
  second.status = 'failed';
  assert.match(runBlocker(second, settings), /먼저 만든 하위 작업/);
  second.status = 'queued';
  first.status = 'failed';
  assert.equal(runBlocker(first, settings), null);
}));

test('대기 지시(launch.followUp): 선행 조건 무시, 취소하면 이전 상태로', () => withSessions((make) => {
  const dependency = make({ status: 'failed' });
  const session = make({ dependsOn: dependency.id, status: 'queued', launch: { prompt: '추가 지시', followUp: true, previousStatus: 'completed' } });
  assert.equal(dependencyState(session), 'ready');
  assert.equal(dependencyState({ ...session, launch: { prompt: '처음 요청' } }), 'failed');
  assert.equal(sessions.summarize(session).launch.followUp, true);
  assert.equal(sessions.stopSession(session.id, () => {}), true);
  assert.equal(session.status, 'completed');
  assert.equal(sessions.summarize(session).launch, null);
}));

// ── 하위 작업 제안 ────────────────────────────────────────────────
const proposal = (key, extra = {}) => ({ key, title: `제목 ${key}`, prompt: `요청 ${key}`, ...extra });
const batch = (...items) => JSON.stringify(items);

test('제안 태그: 작업 턴에서만 로그에서 지우고 마지막 원문을 모음', () => withSessions(async (make) => {
  const { text, blocks } = sessions.extractSubtaskBlocks('보고\n<agenthub-subtasks>[1]</agenthub-subtasks>\n끝 <agenthub-subtasks> [2] </agenthub-subtasks>');
  assert.equal(text, '보고\n\n끝');
  assert.deepEqual(blocks, ['[1]', '[2]']);
  const session = make({ status: 'running' });
  const adapter = (reply) => ({
    id: 'fake',
    label: 'Fake',
    run: ({ onEvent, onExit }) => {
      setImmediate(() => {
        onEvent({ kind: 'text', text: reply });
        onEvent({ kind: 'result', text: reply });
        onExit(0);
      });
      return { kill() {} };
    },
  });
  const tagged = `결론\n<agenthub-subtasks>${batch(proposal('a'))}</agenthub-subtasks>`;
  const work = await sessions.runTurn(session, adapter(tagged), '작업', () => {});
  assert.equal(work.resultText, '결론');
  assert.ok(session.events.filter((event) => event.kind !== 'user').every((event) => !String(event.text ?? '').includes('agenthub-subtasks')));
  // Codex 검증 응답의 태그는 모으지 않음
  await sessions.runTurn(session, adapter(`문제 없음\n<agenthub-subtasks>${batch(proposal('b'))}</agenthub-subtasks>`), '검증', () => {}, '검증', {}, { review: true });
  assert.equal(sessions.takeSubtaskDraft(session.id), batch(proposal('a')));
  assert.equal(sessions.takeSubtaskDraft(session.id), null);
}));

test('제안 묶음 검증: 형식·key 중복·없는 의존성·자기참조·순환·한도', () => {
  assert.match(parseProposalBatch('not json').error, /JSON/);
  assert.match(parseProposalBatch('[]').error, /비어/);
  assert.match(parseProposalBatch(batch(proposal('a b'))).error, /key 형식/);
  assert.match(parseProposalBatch(batch(proposal('a'), proposal('a'))).error, /key 중복/);
  assert.match(parseProposalBatch(batch(proposal('a', { prompt: ' ' }))).error, /요청 내용 없음/);
  assert.match(parseProposalBatch(batch(proposal('a', { dependsOnKey: 'zz' }))).error, /없는 선행/);
  assert.match(parseProposalBatch(batch(proposal('a', { dependsOnKey: 'a' }))).error, /자기 자신/);
  assert.match(parseProposalBatch(batch(proposal('a', { dependsOnKey: 'b' }), proposal('b', { dependsOnKey: 'c' }), proposal('c', { dependsOnKey: 'a' }))).error, /순환/);
  // 개수 제한 없음
  const many = Array.from({ length: 12 }, (_, index) => proposal(`k${index}`));
  assert.equal(parseProposalBatch(JSON.stringify(many)).items.length, 12);
  // 거절한 제안은 의존 대상이 될 수 없음
  assert.match(parseProposalBatch(batch(proposal('x', { dependsOnKey: 'r' })), [{ key: 'r', status: 'rejected' }]).error, /없는 선행/);
  // 거절된 key 를 묶음에 다시 넣어도 건너뛰어지므로 그 key 에 의존하는 새 항목은 거부
  assert.match(parseProposalBatch(batch(proposal('r'), proposal('x', { dependsOnKey: 'r' })), [{ key: 'r', status: 'rejected' }]).error, /없는 선행/);
  // 건너뛸 항목의 선행 값은 무시 (기존 제안 기준)
  assert.equal(parseProposalBatch(batch(proposal('p', { dependsOnKey: 'x' }), proposal('x', { dependsOnKey: 'p' })), [{ key: 'p', status: 'pending', dependsOnKey: null }]).items.length, 1);
  const ok = parseProposalBatch(batch(proposal('b', { dependsOnKey: 'a' }), proposal('a')), [{ key: 'old', status: 'approved' }]);
  assert.deepEqual(ok.items.map((item) => [item.key, item.dependsOnKey]), [['b', 'a'], ['a', null]]);
  // readOnly: 참일 때만 항목에 남고, 불리언이 아니면 묶음 거부
  assert.match(parseProposalBatch(batch(proposal('a', { readOnly: 'yes' }))).error, /readOnly/);
  const flagged = parseProposalBatch(batch(proposal('a', { readOnly: true }), proposal('b', { readOnly: false })));
  assert.deepEqual(flagged.items.map((item) => item.readOnly), [true, undefined]);
  // paths: 정규화·중복 제거, 틀린 경로는 묶음 거부, 읽기 전용이면 버림
  const scoped = parseProposalBatch(batch(proposal('a', { paths: ['.\\Assets\\UI\\', 'Assets/UI'] }), proposal('b', { paths: ['x'], readOnly: true })));
  assert.deepEqual(scoped.items.map((item) => item.paths), [['Assets/UI'], undefined]);
  assert.match(parseProposalBatch(batch(proposal('a', { paths: ['../up'] }))).error, /\.\./);
  assert.match(parseProposalBatch(batch(proposal('a', { paths: ['C:/abs'] }))).error, /상대 경로/);
  assert.match(parseProposalBatch(batch(proposal('a', { paths: 'Assets' }))).error, /배열/);
});

test('읽기 전용 제안 승인: readOnly 를 넘기고 subtaskIsolate 여도 작업 공간은 만들지 않음', () => withSessions(async (make) => {
  const plain = make();
  storeSubtaskProposals(plain, batch(proposal('s', { paths: ['Assets/UI'] })));
  const scopedRequests = [];
  await approveProposal(plain, 's', async (body) => { scopedRequests.push(body); return { session: make({ parentId: plain.id }) }; });
  assert.deepEqual(scopedRequests[0].options.paths, ['Assets/UI'], '같은 폴더 자식에는 수정 범위를 넘김');
  const parent = make({ options: { subtaskIsolate: true } });
  storeSubtaskProposals(parent, batch(proposal('r', { readOnly: true }), proposal('w', { paths: ['Assets/UI'] })));
  const requests = [];
  const create = async (body) => {
    requests.push(body);
    return { session: make({ parentId: body.options.parentId, status: 'queued', options: body.options }) };
  };
  await approveProposal(parent, 'r', create);
  await approveProposal(parent, 'w', create);
  assert.deepEqual(requests.map((body) => body.options), [
    { parentId: parent.id, dependsOn: null, readOnly: true },
    { parentId: parent.id, dependsOn: null, isolate: true },
  ]);
}));

test('제안 저장: 같은 key 는 건너뛰고, 하위 작업이 보낸 제안은 거부', () => withSessions((make) => {
  const parent = make();
  assert.deepEqual(storeSubtaskProposals(parent, batch(proposal('a'), proposal('b', { dependsOnKey: 'a' }))), { added: 2, skipped: 0 });
  assert.deepEqual(storeSubtaskProposals(parent, batch(proposal('a', { title: '바뀐 제목' }), proposal('c', { dependsOnKey: 'b' }))), { added: 1, skipped: 1 });
  assert.deepEqual(parent.subtaskProposals.map((item) => [item.key, item.status, item.title]), [['a', 'pending', '제목 a'], ['b', 'pending', '제목 b'], ['c', 'pending', '제목 c']]);
  const child = make({ parentId: parent.id });
  assert.match(storeSubtaskProposals(child, batch(proposal('a'))).error, /하위 작업에는/);
  assert.equal(child.subtaskProposals, undefined);
}));

test('제안 승인·거절: 선행 형제 id 변환·중복 승인·중단된 부모', () => withSessions(async (make) => {
  const parent = make();
  storeSubtaskProposals(parent, batch(proposal('a'), proposal('b', { dependsOnKey: 'a' })));
  const requests = [];
  const create = async (body) => {
    requests.push(body);
    return { session: make({ parentId: body.options.parentId, status: 'queued', dependsOn: body.options.dependsOn, title: body.title }) };
  };
  assert.equal((await approveProposal(parent, 'b', create)).status, 409);
  assert.equal((await approveProposal(parent, 'missing', create)).status, 404);
  const [first, again] = await Promise.all([approveProposal(parent, 'a', create), approveProposal(parent, 'a', create)]);
  assert.ok(first.child);
  assert.equal(again.status, 409);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0], { prompt: '요청 a', title: '제목 a', options: { parentId: parent.id, dependsOn: null } });
  const second = await approveProposal(parent, 'b', create);
  assert.equal(second.child.dependsOn, first.child.id);
  assert.deepEqual(parent.subtaskProposals.map((item) => [item.status, item.childId]), [['approved', first.child.id], ['approved', second.child.id]]);
  // 생성 실패는 그대로 돌려주고 제안은 대기로 남음
  storeSubtaskProposals(parent, batch(proposal('c'), proposal('d')));
  assert.deepEqual(await approveProposal(parent, 'c', async () => ({ status: 409, error: '막힘' })), { status: 409, error: '막힘' });
  assert.equal(parent.subtaskProposals.find((item) => item.key === 'c').status, 'pending');
  assert.equal(rejectProposal(parent, 'c').proposal.status, 'rejected');
  assert.equal(rejectProposal(parent, 'c').status, 409);
  parent.status = 'stopped';
  assert.equal((await approveProposal(parent, 'd', create)).status, 409);
  assert.equal(requests.length, 2);
}));

test('제안 모두 승인: 선행 순서대로, 선행이 거절된 사슬은 건너뜀', () => withSessions(async (make) => {
  const parent = make();
  storeSubtaskProposals(parent, batch(proposal('b', { dependsOnKey: 'a' }), proposal('a'), proposal('c'), proposal('d', { dependsOnKey: 'c' }), proposal('e', { dependsOnKey: 'd' })));
  rejectProposal(parent, 'c');
  const create = async (body) => ({ session: make({ parentId: body.options.parentId, status: 'queued', dependsOn: body.options.dependsOn, title: body.title }) });
  const result = await approveAllProposals(parent, create);
  assert.deepEqual(result.approved.map((child) => child.title), ['제목 a', '제목 b']);
  assert.equal(result.approved[1].dependsOn, result.approved[0].id);
  assert.deepEqual(result.failed.map((item) => item.key), ['d', 'e']);
  assert.deepEqual(parent.subtaskProposals.map((item) => item.status), ['approved', 'approved', 'rejected', 'pending', 'pending']);
  parent.status = 'stopped';
  assert.equal((await approveAllProposals(parent, create)).status, 409);
}));
