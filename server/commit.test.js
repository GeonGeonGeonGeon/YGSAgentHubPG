import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { commitFiles, fileHunks, gitStates } from './commit.js';

const run = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agenthub-commit-'));
  run(dir, 'init', '-q');
  run(dir, 'config', 'user.name', 'tester');
  run(dir, 'config', 'user.email', 'tester@example.com');
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b\n');
  fs.writeFileSync(path.join(dir, 'sub', 'gone.txt'), 'gone\n');
  run(dir, 'add', '-A');
  run(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

test('선택한 파일만 커밋하고 다른 변경·스테이징은 그대로 둔다', async () => {
  const dir = makeRepo();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a2\n');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b2\n');
  run(dir, 'add', 'b.txt');
  fs.writeFileSync(path.join(dir, 'new.cs'), 'class A {}\n');
  fs.writeFileSync(path.join(dir, 'new.cs.meta'), 'guid: 1\n');
  fs.rmSync(path.join(dir, 'sub', 'gone.txt'));

  const files = [{ path: 'a.txt' }, { path: 'new.cs' }, { path: 'sub/gone.txt' }, { path: '../outside.txt' }];
  const states = await gitStates(dir, files);
  assert.deepEqual(states.files, ['changed', 'new', 'deleted', 'outside']);

  const result = await commitFiles(dir, files, 'AI 변경 커밋');
  assert.deepEqual(result.files, ['a.txt', 'new.cs', 'sub/gone.txt']);
  assert.deepEqual(result.metaFiles, ['new.cs.meta']);
  assert.deepEqual(result.skipped, ['../outside.txt']);
  assert.deepEqual(run(dir, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort(), ['a.txt', 'new.cs', 'new.cs.meta', 'sub/gone.txt']);
  // 스테이징해 둔 b.txt 는 커밋에 들어가지 않고 스테이징 상태로 남음
  assert.equal(run(dir, 'diff', '--cached', '--name-only').trim(), 'b.txt');
  assert.deepEqual((await gitStates(dir, files)).files.slice(0, 3), ['clean', 'clean', 'clean']);
});

test('줄 고르기: 고른 줄만 커밋하고 나머지 줄·다른 스테이징은 그대로 둔다', async () => {
  const dir = makeRepo();
  const base = Array.from({ length: 20 }, (_, index) => (index === 9 ? '한글 10' : `l${index + 1}`));
  fs.writeFileSync(path.join(dir, 'code.txt'), `${base.join('\n')}\n`);
  run(dir, 'add', '-A');
  run(dir, 'commit', '-q', '-m', 'code');
  const changed = [...base];
  changed[1] = 'human';
  changed[9] = '한글 바뀜';
  changed[10] = 'agent 11';
  fs.writeFileSync(path.join(dir, 'code.txt'), `${changed.join('\n')}\n`);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a2\n');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b2\n');
  run(dir, 'add', 'b.txt');

  const hunks = await fileHunks(dir, 'code.txt', dir, { isMine: (line) => line.text !== 'human' && line.text !== 'l2' });
  const picks = hunks.map((hunk) => ({ id: hunk.id, lines: hunk.lines.flatMap((line, index) => (line.mine ? [index] : [])) })).filter((pick) => pick.lines.length);
  assert.ok(hunks.some((hunk) => hunk.lines.some((line) => line.text === '한글 바뀜' && line.sign === '+')));

  const result = await commitFiles(dir, [{ path: 'code.txt' }, { path: 'a.txt' }], '부분 커밋', dir, { 'code.txt': picks });
  assert.deepEqual(result.partialFiles, ['code.txt']);
  assert.deepEqual(run(dir, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort(), ['a.txt', 'code.txt']);
  const committed = [...base];
  committed[9] = '한글 바뀜';
  committed[10] = 'agent 11';
  assert.equal(run(dir, 'show', 'HEAD:code.txt'), `${committed.join('\n')}\n`);
  // 고르지 않은 줄은 작업 폴더에 남은 변경, 스테이징해 둔 b.txt 는 그대로
  assert.equal(fs.readFileSync(path.join(dir, 'code.txt'), 'utf8'), `${changed.join('\n')}\n`);
  assert.equal(run(dir, 'diff', '--name-only').trim(), 'code.txt');
  assert.equal(run(dir, 'diff', '--cached', '--name-only').trim(), 'b.txt');

  // 고른 뒤 파일이 바뀌면(조각 id 불일치) 거부
  await assert.rejects(() => commitFiles(dir, [{ path: 'code.txt' }], 'm', dir, { 'code.txt': [{ id: '0:stale', lines: [0] }] }), /다시 여세요/);
});

const allPicks = (hunks) => hunks.map((hunk) => ({ id: hunk.id, lines: hunk.lines.flatMap((line, index) => (line.sign === '+' || line.sign === '-' ? [index] : [])) }));

test('줄 고르기: 같은 저장소 동시 요청은 차례로 커밋, 병합 중이면 거부하고 MERGE_HEAD 를 지우지 않는다', async () => {
  const dir = makeRepo();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a2\n');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b2\n');
  const [hunksA, hunksB] = await Promise.all([fileHunks(dir, 'a.txt', dir), fileHunks(dir, 'b.txt', dir)]);
  const before = Number(run(dir, 'rev-list', '--count', 'HEAD').trim());
  await Promise.all([
    commitFiles(dir, [{ path: 'a.txt' }], 'a', dir, { 'a.txt': allPicks(hunksA) }),
    commitFiles(dir, [{ path: 'b.txt' }], 'b', dir, { 'b.txt': allPicks(hunksB) }),
  ]);
  assert.equal(Number(run(dir, 'rev-list', '--count', 'HEAD').trim()), before + 2);
  assert.equal(run(dir, 'status', '--porcelain').trim(), '');

  const main = run(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
  run(dir, 'checkout', '-q', '-b', 'other');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b3\n');
  run(dir, 'commit', '-q', '-am', 'other');
  run(dir, 'checkout', '-q', main);
  run(dir, 'merge', '--no-commit', '--no-ff', '-q', 'other');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a3\n');
  const hunks = await fileHunks(dir, 'a.txt', dir);
  await assert.rejects(() => commitFiles(dir, [{ path: 'a.txt' }], 'm', dir, { 'a.txt': allPicks(hunks) }), /진행 중/);
  assert.ok(fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD')));
});

test('커밋할 변경이 없으면 오류, 저장소가 아니면 null', async () => {
  const dir = makeRepo();
  await assert.rejects(() => commitFiles(dir, [{ path: 'a.txt' }], 'm'), /커밋할 변경이 없음/);
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'agenthub-plain-'));
  assert.equal(await gitStates(plain, [{ path: 'a.txt' }]), null);
});
