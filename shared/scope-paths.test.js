import test from 'node:test';
import assert from 'node:assert/strict';
import { inScope, normalizeScopePath, normalizeScopePaths, scopesOverlap } from './scope-paths.js';

test('수정 범위 정규화: 구분자·앞뒤 정리, 절대 경로·..·와일드카드·전체는 거부', () => {
  assert.deepEqual(normalizeScopePath(' ./Assets\\UI/ '), { path: 'Assets/UI' });
  assert.deepEqual(normalizeScopePath('/server//index.js'), { path: 'server/index.js' });
  for (const bad of ['C:/x', '//host/share', 'a/../b', 'Assets/*.cs', '.', '', 3]) assert.ok(normalizeScopePath(bad).error, String(bad));
  assert.deepEqual(normalizeScopePaths(['a', 'a/', 'b']), { paths: ['a', 'b'] });
  assert.deepEqual(normalizeScopePaths(undefined), { paths: [] });
  assert.ok(normalizeScopePaths(Array.from({ length: 21 }, (_, index) => `p${index}`)).error);
});

test('겹침: 같은 경로·상위/하위 폴더는 겹치고, 이름만 비슷한 형제는 안 겹침, 범위 없음은 전체', () => {
  assert.equal(scopesOverlap(['Assets/UI'], ['assets/ui/Inventory']), true);
  assert.equal(scopesOverlap(['Assets/UI'], ['Assets/UIKit']), false);
  assert.equal(scopesOverlap(['a', 'b'], ['c', 'b/x.cs']), true);
  assert.equal(scopesOverlap([], ['a']), true);
  assert.equal(inScope(['Assets/UI'], 'assets/ui/a.cs'), true);
  assert.equal(inScope(['Assets/UI'], 'Assets/UIKit/a.cs'), false);
  assert.equal(inScope([], 'anything'), true);
});
