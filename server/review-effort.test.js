import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewEffortFor } from './review-effort.js';

const file = (path, added = 5, removed = 1, extra = {}) => ({ path, status: 'M', added, removed, flags: [], ...extra });
const passed = [{ name: '테스트', ok: true, skipped: false }];

test('검증 effort: 변경 없음·문서만·작은 변경+자동 확인 통과는 low', () => {
  assert.equal(reviewEffortFor({}).effort, 'low');
  assert.equal(reviewEffortFor({ files: [file('docs/guide/04.md', 200, 10)] }).effort, 'low');
  assert.equal(reviewEffortFor({ files: [file('web/src/A.jsx')], autoChecks: passed }).effort, 'low');
  // 자동 확인이 없거나 줄 수를 모르면(셸 변경) 작은 변경도 medium
  assert.equal(reviewEffortFor({ files: [file('web/src/A.jsx')] }).effort, 'medium');
  assert.equal(reviewEffortFor({ files: [file('web/src/A.jsx', null, null)], autoChecks: passed }).effort, 'medium');
});

test('검증 effort: 큰 변경·자동 확인 실패·삭제·위험 명령·위험 경로·동기화는 high', () => {
  const many = Array.from({ length: 8 }, (_, index) => file(`src/f${index}.js`));
  assert.equal(reviewEffortFor({ files: many }).effort, 'high');
  assert.equal(reviewEffortFor({ files: [file('src/a.js', 250, 60)] }).effort, 'high');
  assert.match(reviewEffortFor({ files: [file('src/a.js')], autoChecks: [{ name: '빌드', ok: false }] }).reason, /자동 확인 실패\(빌드\)/);
  assert.equal(reviewEffortFor({ files: [file('src/a.js', 0, 0, { status: 'D' })] }).effort, 'high');
  assert.equal(reviewEffortFor({ files: [file('src/a.js')], dangerCommands: 1 }).effort, 'high');
  assert.equal(reviewEffortFor({ files: [file('Assets/Scripts/PacketHandler.cs')], autoChecks: passed }).effort, 'high');
  assert.equal(reviewEffortFor({ files: [file('src/a.js', 1, 1, { flags: ['protected'] })] }).effort, 'high');
  assert.equal(reviewEffortFor({ files: [file('src/a.js')], purpose: 'sync', autoChecks: passed }).effort, 'high');
});

test('검증 effort: 반영 확인은 high 가 아니면 low', () => {
  assert.equal(reviewEffortFor({ files: [file('src/a.js', 30, 30), file('src/b.js'), file('src/c.js')], confirming: true }).effort, 'low');
  assert.equal(reviewEffortFor({ files: [file('src/a.js', 400, 0)], confirming: true }).effort, 'high');
});
