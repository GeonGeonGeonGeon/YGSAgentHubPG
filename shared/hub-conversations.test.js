import assert from 'node:assert/strict';
import test from 'node:test';
import { groupHubConversations } from './hub-conversations.js';

const session = (id, provider, seconds, extra = {}) => ({
  id, provider, createdAt: new Date(1_700_000_000_000 + seconds * 1000).toISOString(), retired: true, ...extra,
});

test('같은 묶음 ID 는 생성 시각과 무관하게 양쪽 대화를 연결하고 현재 대화는 제외한다', () => {
  const claude = session('a', 'claude', 0, { hubConversationId: 'pair' });
  const codex = session('b', 'codex', 30, { hubConversationId: 'pair' });
  const groups = groupHubConversations([codex, session('current', 'claude', 40, { retired: false }), claude]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].sessions, { claude, codex });
});

test('includeCurrent 면 지난 대화가 아닌 마지막 대화도 같은 묶음 ID 로 묶는다', () => {
  const claude = session('a', 'claude', 0, { hubConversationId: 'last', retired: false });
  const codex = session('b', 'codex', 5, { hubConversationId: 'last', retired: false });
  const groups = groupHubConversations([claude, codex], { includeCurrent: true });
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].sessions, { claude, codex });
});

test('공통 ID 가 다른 대화는 같은 시각에도 섞이지 않는다', () => {
  assert.equal(groupHubConversations([
    session('a', 'claude', 0, { hubConversationId: 'one' }),
    session('b', 'codex', 0, { hubConversationId: 'two' }),
  ]).length, 2);
});

test('이전 기록은 동시 생성된 것만 묶고 한쪽 기록 누락으로 다음 짝이 밀리지 않는다', () => {
  const groups = groupHubConversations([
    session('d', 'codex', 20.001), session('a', 'claude', 0),
    session('c', 'claude', 20), session('b', 'claude', 10),
  ]);
  assert.equal(groups.length, 3);
  assert.deepEqual(Object.keys(groups[0].sessions), ['claude', 'codex']);
  assert.equal(groups[1].sessions.codex, undefined);
  assert.equal(groups[2].sessions.codex, undefined);
});

test('한쪽 대화가 재사용되어 생성 시각이 다르면 다른 대화를 억지로 붙이지 않는다', () => {
  assert.equal(groupHubConversations([session('a', 'claude', 0), session('b', 'codex', 10)]).length, 2);
});

test('서로 다른 생성 묶음의 ID 없는 기록과 ID 있는 기록을 섞지 않는다', () => {
  assert.equal(groupHubConversations([
    session('a', 'claude', 0), session('b', 'codex', 0, { hubConversationId: 'new' }),
  ]).length, 2);
});
