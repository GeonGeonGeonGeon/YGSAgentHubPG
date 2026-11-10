import test from 'node:test';
import assert from 'node:assert/strict';
import { toEvents } from './adapters/codex.js';
import * as sessions from './sessions.js';

test('Codex 완료 이벤트의 토큰을 저장하고 캐시를 중복 합산하지 않음', () => {
  const session = sessions.createSession({ kind: 'hub', provider: 'codex', cwd: '.', title: 'token test' });
  try {
    const message = { type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 80, output_tokens: 20 } };
    const [event] = toEvents(message, { threadId: 'thread', lastMessage: 'done' });
    sessions.appendEvent(session, event, () => {});
    sessions.appendEvent(session, event, () => {});
    assert.deepEqual(session.events[0].tokenUsage, { inputTokens: 100, cachedInputTokens: 80, outputTokens: 20 });
    assert.equal(sessions.summarize(session).totalTokens, 240);
    assert.equal(session.contextTokens, undefined);
    const [legacy] = toEvents({ type: 'turn.completed' }, {});
    sessions.appendEvent(session, legacy, () => {});
    assert.equal(session.totalTokens, 240);
  } finally { sessions.deleteSession(session.id); }
});
