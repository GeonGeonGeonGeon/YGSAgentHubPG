// batch-edit 테스트: node tools/batch-edit/test.js (종료 코드 0 이면 통과)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-edit-test-'));
const file = (name) => path.join(dir, name);
const read = (name) => fs.readFileSync(file(name), 'utf8');
const write = (name, text) => fs.writeFileSync(file(name), text);

// 편집 목록을 파일로 넘겨 실행 (cwd 는 임시 폴더라 file 은 상대 경로)
function run(edits, { flags = [], stdin } = {}) {
  const input = stdin === undefined ? (write('edits.json', typeof edits === 'string' ? edits : JSON.stringify(edits)), 'edits.json') : '-';
  const result = spawnSync(process.execPath, [RUN, input, ...flags], { cwd: dir, encoding: 'utf8', input: stdin });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

const tests = {
  '여러 파일 치환 + $ 기호 그대로 + 같은 파일 순차 적용'() {
    write('a.md', '# 제목\n옛 문장\n');
    write('b.js', 'const x = 1;\n');
    const r = run([
      { file: 'a.md', find: '옛 문장', replace: '새 문장 $& $1' },
      { file: 'a.md', find: '새 문장', replace: '고친 문장' },
      { file: path.join(dir, 'b.js'), find: 'x = 1', replace: 'x = 2' },
    ]);
    assert.equal(r.code, 0, r.out);
    assert.equal(read('a.md'), '# 제목\n고친 문장 $& $1\n');
    assert.equal(read('b.js'), 'const x = 2;\n');
  },
  '없는 문자열이 하나라도 있으면 아무 파일도 안 씀'() {
    write('a.md', 'alpha\n');
    write('b.md', 'beta\n');
    const r = run([
      { file: 'a.md', find: 'alpha', replace: 'ALPHA' },
      { file: 'b.md', find: 'gamma', replace: 'GAMMA' },
      { file: 'c.md', find: 'x', replace: 'y' },
    ]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /#2 b\.md: 없음/);
    assert.match(r.out, /#3 c\.md: 파일을 읽지 못함/);
    assert.equal(read('a.md'), 'alpha\n');
  },
  '하드링크 두 경로의 편집은 한 파일에 순서대로 모두 적용'() {
    write('h.txt', 'A B');
    fs.rmSync(file('alias.txt'), { force: true });
    fs.linkSync(file('h.txt'), file('alias.txt'));
    const r = run([
      { file: 'h.txt', find: 'A', replace: 'X' },
      { file: 'alias.txt', find: 'B', replace: 'Y' },
    ]);
    assert.equal(r.code, 0, r.out);
    assert.equal(read('h.txt'), 'X Y');
    assert.equal(read('alias.txt'), 'X Y');
  },
  '여러 곳 일치는 실패, all 이면 모두 치환'() {
    write('a.md', 'foo foo foo\n');
    const multi = run([{ file: 'a.md', find: 'foo', replace: 'bar' }]);
    assert.equal(multi.code, 1, multi.out);
    assert.match(multi.out, /여러 곳\(3\)/);
    assert.equal(read('a.md'), 'foo foo foo\n');
    const all = run([{ file: 'a.md', find: 'foo', replace: 'bar', all: true }]);
    assert.equal(all.code, 0, all.out);
    assert.equal(read('a.md'), 'bar bar bar\n');
  },
  'cutUntil 구간 삭제·치환 (끝 표시는 남김)'() {
    write('doc.md', '## 가\n내용1\n## 나\n지울 내용\n지울 내용2\n## 다\n끝\n');
    const r = run([
      { file: 'doc.md', find: '## 나\n', cutUntil: '## 다' },
      { file: 'doc.md', find: '내용1\n', cutUntil: '## 다', replace: '새 내용\n' },
    ]);
    assert.equal(r.code, 0, r.out);
    assert.equal(read('doc.md'), '## 가\n새 내용\n## 다\n끝\n');
    const missing = run([{ file: 'doc.md', find: '## 가', cutUntil: '## 없음' }]);
    assert.equal(missing.code, 1, missing.out);
    assert.match(missing.out, /find 뒤에 없음/);
  },
  'CRLF 파일에서 \\n 으로 쓴 find 도 일치하고 CRLF 유지'() {
    write('win.txt', 'line1\r\nline2\r\nline3\r\n');
    const r = run([{ file: 'win.txt', find: 'line1\nline2', replace: 'one\ntwo' }]);
    assert.equal(r.code, 0, r.out);
    assert.equal(read('win.txt'), 'one\r\ntwo\r\nline3\r\n');
  },
  'stdin(-) 입력과 --dry-run 은 쓰지 않음'() {
    write('a.md', 'keep\n');
    const dry = run(null, { stdin: JSON.stringify([{ file: 'a.md', find: 'keep', replace: 'changed' }]), flags: ['--dry-run'] });
    assert.equal(dry.code, 0, dry.out);
    assert.match(dry.out, /모두 적용 가능/);
    assert.equal(read('a.md'), 'keep\n');
    const real = run(null, { stdin: JSON.stringify([{ file: 'a.md', find: 'keep', replace: 'changed' }]) });
    assert.equal(real.code, 0, real.out);
    assert.equal(read('a.md'), 'changed\n');
  },
  '입력 오류는 종료 코드 2'() {
    assert.equal(run('{ 깨진 json').code, 2);
    assert.equal(run([]).code, 2);
    assert.equal(run([{ file: 'a.md', find: 'x' }]).code, 2);
    assert.equal(run([{ file: 'a.md', find: 'x', cutUntil: 'y', all: true }]).code, 2);
    assert.equal(spawnSync(process.execPath, [RUN], { cwd: dir }).status, 2);
  },
};

let failed = 0;
for (const [name, test] of Object.entries(tests)) {
  try {
    test();
    console.log(`통과 ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`실패 ${name}\n${error.message}`);
  }
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `실패 ${failed}건` : `모두 통과 (${Object.keys(tests).length}건)`);
process.exit(failed ? 1 : 0);
