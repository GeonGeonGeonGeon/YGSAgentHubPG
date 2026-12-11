// tool-thin-clone 테스트: node tools/tool-thin-clone/test.js (종료 코드 0 이면 통과)
// 임시 허브 폴더(--root)에 가짜 원본 툴·상주 프로필을 두고 얇은 툴 생성, 생성된 run.js 의 인자 전달·종료 코드,
// 생성된 tool.json 필드, 생성된 test.js 통과·실패, 입력 오류(종료 2)를 확인. 실제 허브 tools/ 는 건드리지 않음
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(here, 'run.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-thin-clone-test-'));

const files = {
  'package.json': '{ "type": "module" }\n',
  'docs/residents/combat-pvp.md': '---\nid: combat-pvp\nname: PVP 담당\nteam: 전투\n---\n',
  'tools/fake-src/run.js': [
    "const args = process.argv.slice(2);",
    "if (!args.length) { console.error('사용: node tools/fake-src/run.js <입력>'); process.exit(2); }",
    "console.log('받은 인자: ' + JSON.stringify(args));",
    "process.exit(args.includes('--fail') ? 1 : 0);",
    '',
  ].join('\n'),
  'tools/fake-src/test.js': "process.exit(process.env.FAKE_SRC_TEST_FAIL ? 1 : 0);\n",
  'tools/fake-src/tool.json': JSON.stringify({
    name: 'fake-src',
    purpose: '가짜 원본 용도',
    command: 'node tools/fake-src/run.js <입력> [--fail]',
    input: '가짜 입력 설명',
    category: 'combat-formula',
    noFailCount: true,
    test: 'node tools/fake-src/test.js',
  }, null, 2),
};
for (const [rel, text] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
}

const node = (file, args = [], env = {}) => {
  const r = spawnSync(process.execPath, [file, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};
const clone = (args) => node(RUN, [...args, '--root', root]);
const newDir = path.join(root, 'tools', 'fake-pvp');

let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`ok - ${name}`); } catch (error) { failed += 1; console.log(`not ok - ${name}\n${error.stack}`); }
}

test('입력 오류는 종료 2: 인자 수·이름 형식·원본 없음·분야 없음·같은 이름', () => {
  for (const [args, message] of [
    [['fake-src', 'fake-pvp'], /세 개가 필요합니다/],
    [['fake-src', 'Fake_PVP', 'combat-pvp'], /새 이름 "Fake_PVP"/],
    [['fake-src', 'a'.repeat(41), 'combat-pvp'], /40자 이내/],
    [['no-such-tool', 'fake-pvp', 'combat-pvp'], /원본 툴 실행 파일이 없습니다/],
    [['fake-src', 'fake-pvp', 'no-such-category'], /상주 프로필이 없습니다/],
    [['fake-src', 'fake-src', 'combat-pvp'], /원본 툴 이름과 같습니다/],
  ]) {
    const r = clone(args);
    assert.equal(r.status, 2, `${args.join(' ')}\n${r.out}`);
    assert.match(r.out, message);
  }
  assert.equal(fs.existsSync(newDir), false, '입력 오류면 폴더를 만들지 않아야 함');
});

test('생성: run.js·tool.json·test.js 를 만들고 tool.json 은 원본 설명을 이어받아 이름·분야·명령·테스트만 바뀜', () => {
  const r = clone(['fake-src', 'fake-pvp', 'combat-pvp']);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /분야 PVP 담당\(combat-pvp\)/);
  for (const file of ['run.js', 'tool.json', 'test.js']) assert.ok(fs.existsSync(path.join(newDir, file)), file);
  const json = JSON.parse(fs.readFileSync(path.join(newDir, 'tool.json'), 'utf8'));
  assert.deepEqual(json, {
    name: 'fake-pvp',
    purpose: '가짜 원본 용도',
    command: 'node tools/fake-pvp/run.js <입력> [--fail]',
    input: '가짜 입력 설명',
    category: 'combat-pvp',
    test: 'node tools/fake-pvp/test.js',
    noFailCount: true,
  });
  assert.match(fs.readFileSync(path.join(newDir, 'run.js'), 'utf8'), /PVP 담당\(combat-pvp\) 분야용 진입점\. 허브 툴 fake-src/);
});

test('생성된 run.js 는 인자를 그대로 넘기고 원본 종료 코드를 돌려줌', () => {
  const ok = node(path.join(newDir, 'run.js'), ['C:/경로 공백/a b', '--x']);
  assert.equal(ok.status, 0, ok.out);
  assert.match(ok.out, /받은 인자: \["C:\/경로 공백\/a b","--x"\]/);
  assert.equal(node(path.join(newDir, 'run.js'), ['a', '--fail']).status, 1);
  const none = node(path.join(newDir, 'run.js'));
  assert.equal(none.status, 2);
  assert.match(none.out, /사용: node tools\/fake-src\/run\.js/);
});

test('생성된 test.js 는 통과하고, 원본 테스트가 실패하면 실패함', () => {
  const pass = node(path.join(newDir, 'test.js'));
  assert.equal(pass.status, 0, pass.out);
  assert.match(pass.out, /원본 테스트 통과: node tools\/fake-src\/test\.js/);
  const fail = node(path.join(newDir, 'test.js'), [], { FAKE_SRC_TEST_FAIL: '1' });
  assert.equal(fail.status, 1, fail.out);
});

test('이미 있는 폴더는 덮어쓰지 않고 종료 2', () => {
  const before = fs.readFileSync(path.join(newDir, 'run.js'), 'utf8');
  const r = clone(['fake-src', 'fake-pvp', 'combat-pvp']);
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /이미 있는 폴더입니다/);
  assert.equal(fs.readFileSync(path.join(newDir, 'run.js'), 'utf8'), before);
});

fs.rmSync(root, { recursive: true, force: true });
console.log(failed ? `${failed}개 실패` : '모두 통과');
process.exit(failed ? 1 : 0);
