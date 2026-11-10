// 고아 작업 공간 청소 (설정 화면 `고아 작업 공간 청소`, /api/orphans)
// - 스냅숏: data/snapshots/<세션 id> 중 그 세션이 없는 폴더 (snapshots.js)
// - 독립 작업 공간: <저장소>.agenthub-worktrees/<id> 중 어떤 세션도 active 로 쓰지 않는 폴더 (worktree.js)
//   기록만 삭제한 작업의 작업 공간이 여기에 남음. 병합 안 한 변경이 있을 수 있어 변경 파일·고유 커밋 수를 보여 주고 사람이 골라 지움
// 만든 직후(세션에 기록되기 전)의 폴더를 지우지 않게 RECENT_MS 안에 바뀐 폴더는 목록에서 뺌
import fs from 'node:fs';
import path from 'node:path';
import { git, removeWorktree } from './worktree.js';

export const RECENT_MS = 10 * 60_000;
const key = (target) => path.resolve(target).toLowerCase();

function folderSize(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {}
      }
    }
  }
  return total;
}

const subdirs = (dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => path.join(dir, entry.name));
  } catch {
    return [];
  }
};
const modifiedAt = (dir) => {
  try {
    return fs.statSync(dir).mtimeMs;
  } catch {
    return 0;
  }
};

export const worktreesDirOf = (root) => path.join(path.dirname(root), `${path.basename(root)}.agenthub-worktrees`);

// git worktree list --porcelain → Map(경로 키 → 브랜치 짧은 이름 또는 null)
async function registeredWorktrees(root) {
  const result = new Map();
  try {
    let current = null;
    for (const line of (await git(root, ['worktree', 'list', '--porcelain'])).split('\n')) {
      if (line.startsWith('worktree ')) {
        current = key(line.slice(9).trim());
        result.set(current, null);
      } else if (line.startsWith('branch ') && current) result.set(current, line.slice(7).trim().replace(/^refs\/heads\//, ''));
    }
  } catch {}
  return result;
}

// sessions: 모든 세션, projectRoots: 등록 프로젝트의 git 최상위 폴더들
export async function findOrphans({ sessions, projectRoots = [], snapshotsDir, now = Date.now() }) {
  const sessionIds = new Set(sessions.map((session) => session.id));
  const fresh = (dir) => now - modifiedAt(dir) < RECENT_MS;
  const snapshots = subdirs(snapshotsDir)
    .filter((dir) => !sessionIds.has(path.basename(dir)) && !fresh(dir))
    .map((dir) => ({ sessionId: path.basename(dir), sizeBytes: folderSize(dir), modifiedAt: new Date(modifiedAt(dir)).toISOString() }));

  const activePaths = new Set(sessions.filter((session) => session.worktree?.state === 'active' && session.worktree.path).map((session) => key(session.worktree.path)));
  const roots = new Map();
  for (const root of [...sessions.map((session) => session.worktree?.root).filter(Boolean), ...projectRoots]) roots.set(key(root), path.resolve(root));
  const worktrees = [];
  for (const root of roots.values()) {
    // <id>.agenthub-worktrees 는 하위 작업이 부모 작업 공간에서 갈라 만든 작업 공간들을 담는 폴더 (그 부모 작업 공간이 root 일 때 따로 살핌)
    const dirs = subdirs(worktreesDirOf(root)).filter((dir) => !dir.endsWith('.agenthub-worktrees') && !activePaths.has(key(dir)) && !fresh(dir));
    if (!dirs.length) continue;
    const registered = await registeredWorktrees(root);
    for (const dir of dirs) {
      const isRegistered = registered.has(key(dir));
      const branch = registered.get(key(dir)) ?? null;
      let changedFiles = null;
      let uniqueCommits = null;
      if (isRegistered) {
        changedFiles = await git(dir, ['status', '--porcelain']).then((out) => out.split('\n').filter(Boolean).length).catch(() => null);
        // 다른 어떤 브랜치에도 없는 커밋 수 (병합 안 한 작업)
        if (branch) uniqueCommits = await git(root, ['rev-list', '--count', branch, '--not', `--exclude=${branch}`, '--branches']).then((out) => Number(out.trim()) || 0).catch(() => null);
      }
      worktrees.push({ root, path: dir, branch, registered: isRegistered, changedFiles, uniqueCommits, sizeBytes: folderSize(dir), modifiedAt: new Date(modifiedAt(dir)).toISOString() });
    }
  }
  return { snapshots, worktrees };
}

// 고른 항목 중 지금도 고아인 것만 지움 (목록을 본 뒤 상태가 바뀌었을 수 있어 다시 찾음). { removed: [...], failed: [{ target, error }] }
export async function cleanOrphans({ sessions, projectRoots, snapshotsDir, snapshotIds = [], worktreePaths = [] }) {
  const current = await findOrphans({ sessions, projectRoots, snapshotsDir });
  const removed = [];
  const failed = [];
  const wantedSnapshots = new Set(snapshotIds);
  for (const item of current.snapshots.filter((snapshot) => wantedSnapshots.has(snapshot.sessionId))) {
    try {
      fs.rmSync(path.join(snapshotsDir, item.sessionId), { recursive: true, force: true });
      removed.push(`스냅숏 ${item.sessionId}`);
    } catch (error) {
      failed.push({ target: `스냅숏 ${item.sessionId}`, error: error.message });
    }
  }
  const wantedWorktrees = new Set(worktreePaths.map(key));
  for (const item of current.worktrees.filter((worktree) => wantedWorktrees.has(key(worktree.path)))) {
    try {
      if (item.registered && item.branch) await removeWorktree({ root: item.root, path: item.path, branch: item.branch });
      else {
        if (item.registered) await git(item.root, ['worktree', 'remove', '--force', item.path]).catch(() => {});
        fs.rmSync(item.path, { recursive: true, force: true });
        await git(item.root, ['worktree', 'prune']).catch(() => {});
      }
      if (fs.existsSync(item.path)) throw new Error('폴더가 남아 있음 (다른 프로그램이 파일을 쓰는 중일 수 있음)');
      removed.push(item.path);
    } catch (error) {
      failed.push({ target: item.path, error: error.message });
    }
  }
  return { removed, failed };
}
