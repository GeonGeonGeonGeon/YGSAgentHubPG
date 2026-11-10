import test from 'node:test';
import assert from 'node:assert/strict';
import { awaitsApproval, canHold, categoryGroups, categoryPath, heldQueue, isHeld, isReviewNeeded, isRunningNow, markSubtaskWait, needsAttention, readStageReport, reportSection, stageLabel, stageOf, stripStageReport } from './workflow.js';
import { sanitizeCategories } from '../server/yulgang.js';

test('완료는 사용자 확정, 실패·중단은 마지막 단계 유지, 재실행은 완료 해제', () => {
  assert.equal(stageOf({ status: 'completed', workflowStage: 'verification' }), 'queued');
  assert.equal(stageOf({ status: 'waiting' }), 'queued');
  for (const status of ['failed', 'stopped', 'blocked']) assert.equal(stageOf({ status, workflowStage: 'implementation' }), 'implementation');
  assert.equal(stageOf({ status: 'completed', closed: true }), 'done');
  assert.equal(stageOf({ status: 'running', closed: true, workflowStage: 'analysis' }), 'analysis');
});
test('끝난 작업의 대기는 승인 대기(질문)·완료 대기(완료 처리 전)로 나눠 보임', () => {
  assert.equal(stageLabel({ status: 'waiting', workflowStage: 'planning' }), '승인 대기');
  assert.equal(stageLabel({ status: 'completed', awaitingAnswer: true }), '승인 대기');
  assert.equal(stageLabel({ status: 'completed', awaitingAnswer: true, held: '2026-10-28', kind: 'single' }), '보류');
  assert.equal(stageLabel({ status: 'completed', workflowStage: 'verification' }), '완료 대기');
  assert.equal(stageLabel({ status: 'completed', closed: true }), '완료');
  assert.equal(stageLabel({ status: 'completed', subtasksActive: 1 }), '대기');
  assert.equal(stageLabel({ status: 'queued' }), '대기');
  assert.equal(stageLabel({ status: 'running', workflowStage: 'implementation' }), '구현');
});

test('보류한 끝난 작업은 검토 대상에서 빠지고 보류 순서대로, 실행·대기 중이면 보류로 보지 않음', () => {
  const held = (id, at, extra = {}) => ({ id, kind: 'single', status: 'completed', held: at, ...extra });
  assert.equal(stageLabel(held('a', '2026-10-27T01:00:00Z')), '보류');
  assert.equal(isReviewNeeded(held('a', '2026-10-27T01:00:00Z'), true), false);
  assert.equal(isReviewNeeded(held('a', '2026-10-27T01:00:00Z', { status: 'failed' })), false);
  assert.equal(isHeld(held('a', '2026-10-27T01:00:00Z', { status: 'queued' })), false);
  assert.equal(isHeld(held('a', '2026-10-27T01:00:00Z', { closed: true })), false);
  assert.equal(canHold({ kind: 'single', status: 'waiting' }), true);
  assert.equal(canHold({ kind: 'single', status: 'running' }), false);
  assert.equal(canHold(held('a', '2026-10-27T01:00:00Z')), false);
  const order = heldQueue([held('b', '2026-10-27T02:00:00Z'), { id: 'x', kind: 'single', status: 'completed' }, held('a', '2026-10-27T01:00:00Z')]);
  assert.deepEqual(order.map((session) => session.id), ['a', 'b']);
});
test('세분화 단계: 대기·단일 보고', () => {
  assert.equal(stageOf({ status: 'queued', workflowStage: 'implementation' }), 'queued');
  assert.equal(stageOf({ status: 'failed', workflowStage: 'reporting' }), 'verification');
  assert.equal(stageOf({ status: 'running', workflowStage: 'planning' }), 'planning');
  assert.equal(readStageReport('WORK_STAGE: planning\nWORK_STAGE: reporting'), 'reporting');
});
test('분류를 대분류·소분류로 묶음', () => {
  assert.deepEqual(categoryGroups([{ id: 'a', label: '전투-스킬' }, { id: 'b', label: 'UI' }, { id: 'c', label: '전투-피격리액션' }]),
    [{ title: '전투', items: [{ id: 'a', label: '스킬' }, { id: 'c', label: '피격리액션' }] }, { title: 'UI', items: [{ id: 'b', label: 'UI' }] }]);
});
test('분류 ID를 유지하며 기존 이름과 명시적 대분류로 트리 구성', () => {
  assert.deepEqual(categoryPath({ label: '전투-스킬' }), { parent: '전투', child: '스킬' });
  assert.deepEqual(categoryPath({ label: '스킬', group: '전투' }), { parent: '전투', child: '스킬' });
  const categories = sanitizeCategories([{ id: 'skill', label: '스킬', group: '전투', template: '재현 조건:\n기대 동작:' }]);
  assert.equal(categories[0].id, 'skill'); assert.equal(categories[0].group, '전투'); assert.match(categories[0].template, /재현 조건/);
  assert.ok(categories.some(c => c.id === 'other'));
});
test('확인할 일은 승인·결과·문제 상태 포함, 보관·완료 처리 제외', () => {
  for (const status of ['waiting', 'completed', 'failed', 'stopped', 'blocked']) assert.ok(needsAttention({ status }));
  assert.equal(needsAttention({ status: 'running' }), false);
  assert.equal(needsAttention({ status: 'failed', closed: true }, true), false);
  assert.equal(needsAttention({ status: 'failed', archived: true }), false);
});
test('도구 승인 요청을 기다리는 실행 중 작업은 진행 중이 아니라 검토 필요', () => {
  const asking = { status: 'running', pendingPermissions: [{ id: 'r1' }] };
  assert.ok(awaitsApproval(asking)); assert.ok(needsAttention(asking)); assert.ok(isReviewNeeded(asking));
  assert.equal(isRunningNow(asking), false);
  const plain = { status: 'running', pendingPermissions: [] };
  assert.equal(isReviewNeeded(plain, true), false); assert.ok(isRunningNow(plain));
  assert.equal(awaitsApproval({ status: 'completed', pendingPermissions: [{ id: 'r1' }] }), false);
  assert.ok(isReviewNeeded({ status: 'completed' })); assert.equal(isReviewNeeded({ status: 'completed', closed: true }), false);
});
test('하위 작업이 대기·실행 중인 실행 종료·확인 대기 부모는 검토 대상이 아닌 대기', () => {
  const sessions = [
    { id: 'p1', status: 'completed' }, { id: 'c1', parentId: 'p1', status: 'running' }, { id: 'c2', parentId: 'p1', status: 'queued' },
    { id: 'p2', status: 'failed' }, { id: 'c3', parentId: 'p2', status: 'queued' },
    { id: 'p3', status: 'waiting' }, { id: 'c4', parentId: 'p3', status: 'completed' },
    { id: 'p4', status: 'waiting', closed: true }, { id: 'c5', parentId: 'p4', status: 'running' },
  ];
  const marked = new Map(markSubtaskWait(sessions).map((session) => [session.id, session]));
  assert.equal(marked.get('p1').subtasksActive, 2);
  assert.equal(needsAttention(marked.get('p1'), true), false);
  assert.equal(stageOf(marked.get('p1')), 'queued');
  for (const id of ['p2', 'p3', 'p4']) assert.equal(marked.get(id).subtasksActive, undefined);
  assert.ok(needsAttention(marked.get('p2')));
  const idle = [{ id: 'p', status: 'completed' }];
  assert.equal(markSubtaskWait(idle), idle);
});
test('단계 보고의 마지막 유효값과 결과 섹션 분리', () => {
  assert.equal(readStageReport('WORK_STAGE: analysis\nWORK_STAGE: implementation\nWORK_STAGE: done'), 'implementation');
  assert.equal(readStageReport('설명 안의 WORK_STAGE: verification'), undefined);
  assert.equal(stripStageReport('WORK_STAGE: verification\n## 변경 사항\n수정\n\n\n\nWORK_STAGE: done'), '## 변경 사항\n수정');
  // 서버가 읽지 못한 체크리스트 태그: 닫는 태그 없이 도구 호출 형식과 섞인 경우와 형식 오류인 경우
  assert.equal(stripStageReport('<agenthub-checklist>{"items":[{"id":"v1","status":"done"}]}</parameter>\n</invoke>\n\n검증 끝\n\n## 남은 문제\n없음'), '검증 끝\n\n## 남은 문제\n없음');
  assert.equal(stripStageReport('앞\n<agenthub-checklist>\n{oops}\n</agenthub-checklist>\n뒤'), '앞\n\n뒤');
  assert.equal(reportSection('## 변경 사항\n수정\n## 검증 결과\n테스트 통과\n## 남은 문제\nUnity 확인', ['검증 결과']), '테스트 통과');
});
