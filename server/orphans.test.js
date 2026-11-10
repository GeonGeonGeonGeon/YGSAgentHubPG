import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { RECENT_MS, cleanOrphans, findOrphans } from './orphans.js';

const makeDir = (dir, { old = true } = {}) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'abc');
  if (old) {
    const time = new Date(Date.now() - RECENT_MS * 2);
    fs.utimesSync(dir, time, time);
  }
};

test('세션 없는 스냅숏·쓰는 세션 없는 작업 공간만 고아로 찾고, 고른 것만 지움', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orphans-'));
  const repo = path.join(root, 'repo');
  const worktrees = path.join(root, 'repo.agenthub-worktrees');
  const snapshotsDir = path.join(root, 'snapshots');
  fs.mkdirSync(repo);
  makeDir(path.join(snapshotsDir, 'live'));
  makeDir(path.join(snapshotsDir, 'gone'));
  makeDir(path.join(snapshotsDir, 'gone2'));
  makeDir(path.join(snapshotsDir, 'just-made'), { old: false });
  makeDir(path.join(worktrees, 'active1'));
  makeDir(path.join(worktrees, 'left1'));
  makeDir(path.join(worktrees, 'active1.agenthub-worktrees'));
  const sessions = [
    { id: 'live', worktree: { root: repo, path: path.join(worktrees, 'active1'), state: 'active' } },
    { id: 'merged', worktree: { root: repo, path: path.join(worktrees, 'merged1'), state: 'merged' } },
  ];
  const found = await findOrphans({ sessions, snapshotsDir });
  assert.deepEqual(found.snapshots.map((item) => item.sessionId).sort(), ['gone', 'gone2']);
  assert.equal(found.snapshots[0].sizeBytes, 3);
  assert.deepEqual(found.worktrees.map((item) => path.basename(item.path)), ['left1']);
  assert.equal(found.worktrees[0].registered, false);
  // 등록 프로젝트 경로로도 같은 저장소를 찾음 (세션 기록이 모두 지워진 경우)
  assert.equal((await findOrphans({ sessions: [], projectRoots: [repo], snapshotsDir })).worktrees.length, 2);

  const result = await cleanOrphans({ sessions, snapshotsDir, snapshotIds: ['gone', 'live'], worktreePaths: [path.join(worktrees, 'left1'), path.join(worktrees, 'active1')] });
  assert.equal(result.failed.length, 0);
  assert.equal(result.removed.length, 2);
  assert.ok(!fs.existsSync(path.join(snapshotsDir, 'gone')));
  assert.ok(fs.existsSync(path.join(snapshotsDir, 'gone2')));
  assert.ok(fs.existsSync(path.join(snapshotsDir, 'live')));
  assert.ok(!fs.existsSync(path.join(worktrees, 'left1')));
  assert.ok(fs.existsSync(path.join(worktrees, 'active1')));
  fs.rmSync(root, { recursive: true, force: true });
});
