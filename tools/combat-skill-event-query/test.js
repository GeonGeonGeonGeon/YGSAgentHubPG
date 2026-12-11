// combat-skill-event-query 테스트: node tools/combat-skill-event-query/test.js (허브 폴더에서 실행, 종료 코드 0 이면 통과)
// 인자 없이 실행한 결과(종료 코드·출력)가 원본 skill-event-query 와 같은지로 전달을 확인하고, 원본 툴의 테스트도 함께 실행
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const SOURCE_TEST = "node tools/skill-event-query/test.js";
const runNode = (file) => spawnSync(process.execPath, [file], { cwd: root, encoding: 'utf8', timeout: 120000 });

let failed = 0;
function test(title, fn) {
  try { fn(); console.log(`ok - ${title}`); } catch (error) { failed += 1; console.log(`not ok - ${title}\n${error.stack}`); }
}

test('인자 없이 실행하면 원본 skill-event-query 와 종료 코드·출력이 같음', () => {
  const mine = runNode(path.join(here, 'run.js'));
  const orig = runNode(path.join(here, '..', "skill-event-query", 'run.js'));
  assert.equal(mine.status, orig.status, `${mine.stdout}${mine.stderr}`);
  assert.equal(mine.stdout, orig.stdout);
  assert.equal(mine.stderr, orig.stderr);
});

if (SOURCE_TEST) {
  test(`원본 테스트 통과: ${SOURCE_TEST}`, () => {
    const r = spawnSync(SOURCE_TEST, { cwd: root, shell: true, encoding: 'utf8' });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  });
}

console.log(failed ? `${failed}개 실패` : '모두 통과');
process.exit(failed ? 1 : 0);
