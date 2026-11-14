import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkCitations, citationNote } from './citations.js';
import { docsUpdateGap, relativeTo, reportOverLimit, untestedLogic } from './task-checks.js';
import { decideRead, readRange, REREAD_MARKER, rereadReason } from '../shared/reread.js';
import { findingBlocks } from '../shared/review-findings.js';
import { detectStall } from './stall.js';

test('citations: missing file, out-of-range line and missing symbol are suspects; basename-only paths are skipped', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cite-'));
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'export function realName() {}\nconst x = 1;\n');
  const review = [
    '- src/a.js:2 에서 `realName` 이 x 를 덮어씀',
    '  재현: 열어 확인',
    '- src/missing.js:3 이 없음',
    '- src/a.js:99 줄이 틀림',
    '- src/a.js 의 `ghostFunction` 이 null 을 반환',
    '- index.js:5 이름만 적은 경로',
  ].join('\n');
  const result = checkCitations(review, [dir]);
  assert.equal(result.findings, 5);
  assert.deepEqual(result.suspects.map((suspect) => suspect.problems[0].split(':')[0]), ['없는 파일', '줄 범위 밖', '가리킨 파일에 없는 심볼']);
  assert.match(citationNote(result), /3개 지적의 근거/);
  assert.equal(checkCitations('문제 없음\n근거', [dir]), null);
  // URL 안의 경로는 확인하지 않음
  assert.equal(checkCitations('- https://example.com/lib/missing.js:123 문서 참고', [dir]).suspects.length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('findingBlocks keeps each finding body', () => {
  const blocks = findingBlocks('- 첫 지적 a.js:1\n  세부\n  재현: 없음\n- 둘째');
  assert.equal(blocks.length, 2);
  assert.match(blocks[0].text, /세부/);
});

test('docs gap: hub code without guide/map update', () => {
  const maps = [{ name: 'session-runner', paths: ['server/sessions.js', 'server/adapters/'] }, { name: 'web-shell', paths: ['web/src/App.jsx'] }];
  assert.deepEqual(docsUpdateGap(['server/adapters/claude.js'], maps), { code: ['server/adapters/claude.js'], guide: true, maps: ['session-runner'] });
  assert.equal(docsUpdateGap(['server/sessions.js', 'docs/guide/04-new-task.md', 'docs/maps/session-runner.md'], maps), null);
  assert.equal(docsUpdateGap(['docs/ideas.md'], maps), null);
  assert.equal(docsUpdateGap(['server/x.test.js'], maps), null);
  assert.equal(relativeTo('C:\\p', 'C:\\p\\server\\a.js'), 'server/a.js');
});

test('untested logic: needs a test file, a check command or a passing auto check', () => {
  const tool = (text) => ({ kind: 'tool', text });
  assert.deepEqual(untestedLogic(['server/a.js', 'README.md'], [tool('Read {"file_path":"x"}')]), { files: ['server/a.js'], count: 1 });
  assert.equal(untestedLogic(['server/a.js', 'server/a.test.js'], []), null);
  assert.equal(untestedLogic(['server/a.js'], [tool('Bash {"command":"node --test server/a.test.js"}')]), null);
  assert.equal(untestedLogic(['server/a.js'], [{ ...tool('shell npm run build'), source: 'Codex 검증' }]), null);
  assert.equal(untestedLogic(['Assets/A.cs'], [], [{ name: '테스트 명령 (npm test)', ok: true, skipped: false }]), null);
  assert.equal(untestedLogic(['docs/a.md'], []), null);
});

test('report limit allows 20% slack', () => {
  assert.equal(reportOverLimit(1800, 1500), false);
  assert.equal(reportOverLimit(1801, 1500), true);
  assert.equal(reportOverLimit(5000, 0), false);
});

test('reread: second read of an unchanged covered range is replaced once, then allowed', () => {
  const stat = { mtimeMs: 1, size: 10 };
  const base = { conversation: 's1:main', filePath: 'a.js', stat };
  let { deny, state } = decideRead(null, { ...base, range: readRange({}) });
  assert.equal(deny, false);
  ({ deny, state } = decideRead(state, { ...base, range: readRange({ offset: 10, limit: 20 }) }));
  assert.equal(deny, true);
  assert.equal(state.replaced, 1);
  ({ deny, state } = decideRead(state, { ...base, range: readRange({ offset: 10, limit: 20 }) }));
  assert.equal(deny, false);
  // 파일이 바뀌면 다시 읽음
  assert.equal(decideRead(state, { ...base, stat: { mtimeMs: 2, size: 10 }, range: readRange({}) }).deny, false);
  // 다른 대화(새 세션·서브에이전트)는 앞 기록이 없음
  assert.equal(decideRead(state, { ...base, conversation: 's1:agent-1', range: readRange({}) }).deny, false);
  // 앞 범위를 넘는 범위는 읽음
  assert.equal(decideRead(state, { ...base, range: readRange({ offset: 1990, limit: 50 }) }).deny, false);
  assert.ok(rereadReason('a.js', { start: 1, end: 2001, pages: '' }, readRange({ offset: 10, limit: 20 })).startsWith(REREAD_MARKER));
});

test('reread denials are not counted as repeated errors', () => {
  const denied = { kind: 'tool_result', isError: true, text: `${REREAD_MARKER} a.js 의 이 범위` };
  assert.equal(detectStall([denied, denied, denied, denied]), null);
});
