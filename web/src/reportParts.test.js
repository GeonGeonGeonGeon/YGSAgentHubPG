import test from 'node:test';
import assert from 'node:assert/strict';
import { partPlainText, splitReport } from './reportParts.js';

const shape = (parts) => parts.map((part) => [part.label, part.kind, part.empty]);

test('heading report splits into conclusion and named sections', () => {
  const parts = splitReport('결론 한 줄\n\n## 변경 사항\n- `a.js` 고침\n\n## 검증 결과\n- 통과\n\n## 남은 문제\n없음');
  assert.deepEqual(shape(parts), [['결론', 'conclusion', false], ['변경 사항', 'change', false], ['검증 결과', 'verify', false], ['남은 문제', 'warn', true]]);
  assert.equal(parts[1].text, '## 변경 사항\n- `a.js` 고침');
});

test('bold leads and list leads start sections, plain bold text does not', () => {
  const parts = splitReport('끝났습니다.\n\n**바꾼 점**\n- x\n\n**강조된** 문장은 본문\n\n- **남은 문제**: 테스트 추가\n- 문서 갱신');
  assert.deepEqual(shape(parts), [['결론', 'conclusion', false], ['바꾼 점', 'change', false], ['남은 문제', 'warn', false]]);
  assert.match(parts[1].text, /\*\*강조된\*\* 문장은 본문/);
  assert.equal(partPlainText(parts[2]), '테스트 추가\n- 문서 갱신');
});

test('code fences are never split and plain answers stay one block', () => {
  assert.deepEqual(shape(splitReport('설명\n```\n## 변경 사항\n```\n끝')), [[null, 'plain', false]]);
  const parts = splitReport('## Codex 검증\n- 통과');
  assert.deepEqual(shape(parts), [['Codex 검증', 'review', false]]);
});
