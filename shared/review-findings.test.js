import test from 'node:test';
import assert from 'node:assert/strict';
import { lowConfidenceNote, parseFindings, reviewPassed } from './review-findings.js';

test('pass verdict keeps the strict first-line rule', () => {
  assert.equal(reviewPassed('**문제 없음**\n근거'), true);
  assert.equal(reviewPassed('문제 없음이 아닙니다'), false);
  assert.deepEqual(parseFindings('문제 없음\n- 확인함'), { passed: true, findings: [], withRepro: 0, withoutRepro: 0 });
});

test('findings with and without reproduction steps', () => {
  const parsed = parseFindings([
    '지적 3건',
    '- server/a.js:10 null 이면 터짐',
    '  - 근거: 호출부가 null 을 넘김',
    '  - 재현: `node -e "require(\'./a\').run(null)"`',
    '- web/b.jsx:5 키가 겹침',
    '  재현: 없음',
    '1. docs 설명이 다름',
  ].join('\n'));
  assert.equal(parsed.passed, false);
  assert.equal(parsed.findings.length, 3);
  assert.match(parsed.findings[0].repro, /node -e/);
  assert.equal(parsed.findings[1].repro, null);
  assert.equal(parsed.findings[2].repro, null);
  assert.equal(parsed.withRepro, 1);
  assert.equal(parsed.withoutRepro, 2);
  assert.match(lowConfidenceNote(parsed), /2개는 낮은 신뢰/);
});

test('multi-line repro in a code block and heading-style findings', () => {
  const parsed = parseFindings('### 1. 회귀\n설명\n**재현**:\n```\nnpm test\n```\n### 2. 오타\n재현: a.md:3 을 열어 확인');
  assert.equal(parsed.findings.length, 2);
  assert.equal(parsed.findings[0].repro, 'npm test');
  assert.equal(parsed.findings[1].repro, 'a.md:3 을 열어 확인');
  assert.equal(lowConfidenceNote(parsed), '');
});

test('free text without a list is one finding', () => {
  const parsed = parseFindings('반영이 안 됐습니다.\n재현: npm test');
  assert.deepEqual(parsed.findings, [{ title: '반영이 안 됐습니다.', repro: 'npm test' }]);
});
