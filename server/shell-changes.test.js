import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { filterDetected, pathKey, trackTurn } from './shell-changes.js';
import { listEdits } from './changes.js';

const run = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agenthub-shell-'));
  run(dir, 'init', '-q');
  run(dir, 'config', 'user.name', 'tester');
  run(dir, 'config', 'user.email', 'tester@example.com');
  fs.writeFileSync(path.join(dir, 'clean.prefab'), 'a\n');
  fs.writeFileSync(path.join(dir, 'gone.prefab'), 'g\n');
  fs.writeFileSync(path.join(dir, 'dirty.txt'), 'd\n');
  fs.writeFileSync(path.join(dir, 'still.txt'), 's\n');
  run(dir, 'add', '-A');
  run(dir, 'commit', '-q', '-m', 'init');
  // 턴 전부터 변경 상태인 파일
  fs.writeFileSync(path.join(dir, 'dirty.txt'), 'd2\n');
  fs.writeFileSync(path.join(dir, 'still.txt'), 's2\n');
  return dir;
}

const relative = (dir, files) => files.map((file) => ({ ...file, path: path.relative(dir, file.path).replace(/\\/g, '/') }))
  .sort((a, b) => a.path.localeCompare(b.path));

test('턴 동안 바뀐 파일만 찾고, 턴 전부터 변경 상태로 그대로인 파일은 뺀다', async () => {
  const dir = makeRepo();
  const tracker = trackTurn(dir);
  await new Promise((resolve) => setTimeout(resolve, 300)); // 시작 상태를 찍을 시간
  fs.writeFileSync(path.join(dir, 'clean.prefab'), 'a2\n');
  fs.writeFileSync(path.join(dir, 'dirty.txt'), 'd3 longer\n');
  fs.writeFileSync(path.join(dir, 'new.prefab'), 'n\n');
  fs.rmSync(path.join(dir, 'gone.prefab'));
  const found = await tracker.finish();
  assert.deepEqual(relative(dir, found), [
    { path: 'clean.prefab', status: 'M' },
    { path: 'dirty.txt', status: 'M' },
    { path: 'gone.prefab', status: 'D' },
    { path: 'new.prefab', status: 'A' },
  ]);
  assert.equal(await tracker.finish(), found);
});

test('저장소가 아니면 아무것도 찾지 않는다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agenthub-norepo-'));
  assert.deepEqual(await trackTurn(dir).finish(), []);
});

test('파일 도구로 잡힌 파일과 그 파일들의 .meta 는 뺀다', () => {
  const found = [
    { path: 'C:/p/a.prefab', status: 'A' },
    { path: 'C:/p/a.prefab.meta', status: 'A' },
    { path: 'C:/p/b.cs', status: 'M' },
    { path: 'C:/p/b.cs.meta', status: 'M' },
    { path: 'C:/p/Folder.meta', status: 'A' },
  ];
  const { files, omitted } = filterDetected(found, new Set([pathKey('C:/p/B.cs')]));
  assert.deepEqual(files.map((file) => file.path), ['C:/p/a.prefab', 'C:/p/Folder.meta']);
  assert.equal(omitted, 0);
});

test('shell_change 기록은 코드 없는 변경으로 목록에 들어간다', () => {
  const events = [
    { kind: 'tool', at: '2026-10-23T00:00:01Z', text: 'Edit {"file_path":"C:/p/a.cs","old_string":"x","new_string":"y"}' },
    { kind: 'tool', at: '2026-10-23T00:00:02Z', text: 'shell_change {"files":[{"path":"C:/p/ui/A.prefab","status":"A"},{"path":"C:/p/b.prefab","status":"D"}]}', detected: true },
  ];
  const { files } = listEdits([{ label: 'claude', events }], 'C:/p');
  const prefab = files.find((file) => file.path === 'ui/A.prefab');
  assert.equal(prefab.status, 'A');
  assert.equal(prefab.added, null);
  assert.equal(prefab.edits[0].tool, 'shell_change');
  assert.equal(files.find((file) => file.path === 'b.prefab').status, 'D');
  assert.equal(files.find((file) => file.path === 'a.cs').added, 1);
});
