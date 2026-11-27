import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMemoryChanges, generateProposal, memoryHash, memoryProposalPrompt, parseMemoryProposal, parseNewResident, proposalInput, proposalTarget } from './memory-proposals.js';

const memory = '### 핵심 파일\n- SkillManager.cs 가 시작점\n\n### 함정\n- 쿨타임은 서버 기준';
const resident = { id: 'combat-skill', name: '스킬 담당', team: '전투', memory, shared: false };
const shared = { id: 'other', name: '기타 담당', team: '기타', memory: '', shared: true };
const events = [
  { kind: 'user', text: '스킬 쿨타임 버그 고쳐 줘' },
  { kind: 'result', text: '중간 보고' },
  { kind: 'user', relay: 'request', text: '검증 요청' },
  { kind: 'result', source: 'Codex 검증', text: '지적: 버프 중첩 확인 안 함' },
  { kind: 'user', text: '지적 반영해 줘' },
  { kind: 'user', injected: true, text: '끼워 넣은 말' },
  { kind: 'result', text: '최종 보고: SkillCooldown.cs 수정' },
];
const session = { id: 's1', kind: 'single', status: 'completed', title: '스킬 쿨타임', category: 'combat-skill', events };

test('proposalTarget: 완료한 일반 작업만, shared 는 새 상주 제안', () => {
  assert.equal(proposalTarget(session, resident), 'memory');
  assert.equal(proposalTarget(session, shared), 'resident');
  assert.equal(proposalTarget({ ...session, options: { quick: true } }, resident), null, '빠른 답 제외');
  assert.equal(proposalTarget({ ...session, parentId: 'p' }, resident), null, '하위 작업 제외');
  assert.equal(proposalTarget({ ...session, status: 'failed' }, resident), null);
  assert.equal(proposalTarget(session, null), null, '프로필 없음');
});

test('proposalInput: 첫 요청·이어진 지시·마지막 작업 보고·검증 지적 (검증 요청·끼워 넣은 말 제외)', () => {
  const input = proposalInput(events);
  assert.equal(input.request, '스킬 쿨타임 버그 고쳐 줘');
  assert.deepEqual(input.followUps, ['지적 반영해 줘']);
  assert.equal(input.report, '최종 보고: SkillCooldown.cs 수정');
  assert.deepEqual(input.reviews, ['[Codex 검증] 지적: 버프 중첩 확인 안 함']);
  const prompt = memoryProposalPrompt({ resident, title: session.title, input, notes: [{ id: 'n1', text: '노트 하나' }], memoryMax: 3000 });
  assert.match(prompt, /\[1\] 노트 하나/);
  assert.match(prompt, /지금 \d+자/);
  assert.match(prompt, /<memory>\n### 핵심 파일/);
});

test('parseMemoryProposal: 없는 줄·잘못된 절·중복은 버리고 노트 번호를 항목으로', () => {
  const notes = [{ id: 'n1', text: 'a' }, { id: 'n2', text: 'b' }];
  const output = `설명 앞글 ${JSON.stringify({
    summary: '쿨타임 함정 추가',
    changes: [
      { op: 'add', section: '함정', text: '버프 중첩은 BuffStack.cs 에서 셈' },
      { op: 'add', section: '없는 절', text: '- 버림' },
      { op: 'add', section: '함정', text: '- 쿨타임은 서버 기준' },
      { op: 'remove', line: '- 기억에 없는 줄' },
      { op: 'edit', line: '- SkillManager.cs 가 시작점', text: '- SkillManager.cs·SkillCooldown.cs 가 시작점' },
      { op: 'remove', line: '- SkillManager.cs 가 시작점' },
    ],
    usedNotes: [2, 2, 9, 'x'],
  })} 뒷글`;
  const parsed = parseMemoryProposal(output, memory, notes);
  assert.equal(parsed.summary, '쿨타임 함정 추가');
  assert.deepEqual(parsed.changes, [
    { op: 'add', section: '함정', text: '- 버프 중첩은 BuffStack.cs 에서 셈' },
    { op: 'edit', line: '- SkillManager.cs 가 시작점', text: '- SkillManager.cs·SkillCooldown.cs 가 시작점' },
  ]);
  assert.deepEqual(parsed.usedNotes, [notes[1]]);
  assert.equal(parseMemoryProposal('{"summary":"x","changes":[]}', memory), null, '바꿀 것 없음');
  assert.equal(parseMemoryProposal('JSON 아님', memory), null);
});

test('applyMemoryChanges: 절 끝에 추가·없는 절은 새로·고치기·지우기, 없는 줄은 skipped', () => {
  const { memory: next, skipped } = applyMemoryChanges(memory, [
    { op: 'add', section: '핵심 파일', text: '- BuffStack.cs' },
    { op: 'add', section: '검증 방법', text: '- SkillTests 실행' },
    { op: 'edit', line: '- 쿨타임은 서버 기준', text: '- 쿨타임은 서버 값 우선' },
    { op: 'remove', line: '- 사라진 줄' },
  ]);
  assert.equal(next, '### 핵심 파일\n- SkillManager.cs 가 시작점\n- BuffStack.cs\n\n### 함정\n- 쿨타임은 서버 값 우선\n\n### 검증 방법\n- SkillTests 실행');
  assert.equal(skipped, 1);
  assert.equal(applyMemoryChanges('', [{ op: 'add', section: '관례', text: '- 첫 줄' }]).memory, '### 관례\n- 첫 줄');
  assert.equal(applyMemoryChanges(memory, [{ op: 'remove', line: '- 쿨타임은 서버 기준' }]).memory, '### 핵심 파일\n- SkillManager.cs 가 시작점\n\n### 함정');
});

test('parseNewResident: 담당 접미사 떼고, 기존 이름·null 은 버림', () => {
  const residents = [{ name: '스킬 담당' }];
  assert.deepEqual(parseNewResident('{"newResident":{"label":"우편 담당","team":"UI","keywords":"우편,mail","reason":"우편 작업 3개"}}', residents),
    { label: '우편', team: 'UI', keywords: '우편,mail', reason: '우편 작업 3개' });
  assert.equal(parseNewResident('{"newResident":{"label":"스킬"}}', residents), null);
  assert.equal(parseNewResident('{"newResident":null}', residents), null);
});

test('generateProposal: sonnet 한 번, 미리보기·기준 해시·상한 초과 표시, 오류·변경 없음', async () => {
  let calls = 0;
  const ask = async () => {
    calls += 1;
    return { output: JSON.stringify({ summary: '추가', changes: [{ op: 'add', section: '함정', text: '- 새 함정' }], usedNotes: [1] }) };
  };
  const notes = [{ id: 'n1', text: '노트', from: 'x', at: '2026-11-16' }];
  const { proposal } = await generateProposal({ session, resident, notes, ask, memoryMax: 3000, now: '2026-11-16T00:00:00.000Z' });
  assert.equal(calls, 1);
  assert.equal(proposal.kind, 'memory');
  assert.equal(proposal.status, 'pending');
  assert.equal(proposal.baseHash, memoryHash(memory));
  assert.equal(proposal.eventCount, events.length);
  assert.deepEqual(proposal.notes, [{ id: 'n1', text: '노트' }]);
  assert.match(proposal.preview, /- 쿨타임은 서버 기준\n- 새 함정$/);
  assert.equal(proposal.overLimit, false);
  assert.equal((await generateProposal({ session, resident, ask, memoryMax: 10 })).proposal.overLimit, true);
  assert.deepEqual(await generateProposal({ session, resident, ask: async () => ({ error: '시간 초과' }) }), { error: '시간 초과' });
  assert.deepEqual(await generateProposal({ session, resident, ask: async () => ({ output: '{"changes":[]}' }) }), { proposal: null });
  assert.deepEqual(await generateProposal({ session: { ...session, parentId: 'p' }, resident, ask }), { proposal: null }, '하위 작업은 호출하지 않음');
  assert.equal(calls, 2);
  const created = await generateProposal({ session: { ...session, category: 'other' }, resident: shared, ask: async () => ({ output: '{"newResident":{"label":"우편","team":"","keywords":"우편","reason":"반복"}}' }) });
  assert.equal(created.proposal.kind, 'resident');
  assert.deepEqual(created.proposal.newResident, { label: '우편', team: '기타', keywords: '우편', reason: '반복' }, '팀이 비면 접수 담당의 팀');
});
