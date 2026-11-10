import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { withCommitPrefix } from '../shared/commit-style.js';

const GIT_TIMEOUT_MS = 60_000;
export const FALLBACK_IDENTITY = ['-c', 'user.name=AgentHubPG', '-c', 'user.email=agenthub@localhost'];

// options: execFile 옵션 추가 (encoding·env 등. 부분 커밋이 임시 인덱스와 바이트 그대로의 diff 에 씀)
export function git(cwd, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, timeout: GIT_TIMEOUT_MS, windowsHide: true, maxBuffer: 10 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
      if (error) reject(new Error((stderr || stdout || error.message).trim().split('\n').slice(0, 3).join(' ')));
      else resolve(stdout);
    });
  });
}

// 작업 전용 브랜치와 작업 폴더를 원래 저장소 옆(<저장소>.agenthub-worktrees/<id>)에 만듦
// 원래 폴더의 커밋 안 된 변경은 따라오지 않음. 반환값은 session.worktree 로 저장
export async function createWorktree(projectCwd, sessionId) {
  let root;
  try {
    root = path.resolve((await git(projectCwd, ['rev-parse', '--show-toplevel'])).trim());
  } catch {
    throw new Error('git 저장소가 아니라 독립 작업 공간을 만들 수 없음');
  }
  try {
    await git(root, ['rev-parse', '--verify', 'HEAD']);
  } catch {
    throw new Error('커밋이 하나도 없는 저장소는 독립 작업 공간을 만들 수 없음. 먼저 첫 커밋을 만드세요');
  }
  const baseBranch = (await git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  const shortId = sessionId.slice(0, 8);
  const branch = `agenthub/${shortId}`;
  const worktreesDir = path.join(path.dirname(root), `${path.basename(root)}.agenthub-worktrees`);
  const worktreePath = path.join(worktreesDir, shortId);
  fs.mkdirSync(worktreesDir, { recursive: true });
  await git(root, ['worktree', 'add', '-b', branch, worktreePath, 'HEAD']);
  // 프로젝트 경로가 저장소 하위 폴더면 작업 공간에서도 같은 하위 폴더에서 실행
  const relativeCwd = path.relative(root, path.resolve(projectCwd));
  return { path: worktreePath, cwd: path.join(worktreePath, relativeCwd), branch, baseBranch, root, state: 'active' };
}

async function commitAll(worktree, message) {
  await git(worktree.path, ['add', '-A']);
  if (!(await git(worktree.path, ['status', '--porcelain'])).trim()) return false;
  try {
    await git(worktree.path, ['commit', '-m', message]);
  } catch {
    // 사용자 git 이름·이메일 설정이 없으면 기본 서명으로 커밋
    await git(worktree.path, [...FALLBACK_IDENTITY, 'commit', '-m', message]);
  }
  return true;
}

// 작업 공간 변경을 커밋해 원래 브랜치에 병합하고 작업 공간·브랜치 정리
// 충돌·원래 폴더의 미커밋 변경 등으로 실패하면 병합을 취소하고 브랜치는 남겨둠
// 변경 커밋과 병합 커밋 제목 모두 `[개발]` 로 시작 (병합 커밋은 끝에 병합한 브랜치 이름)
export async function mergeWorktree(worktree, message) {
  const subject = withCommitPrefix(message);
  await commitAll(worktree, subject);
  const currentBranch = (await git(worktree.root, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  if (currentBranch !== worktree.baseBranch) {
    throw new Error(`원래 저장소가 지금 ${currentBranch} 브랜치에 있음. ${worktree.baseBranch} 로 전환한 뒤 다시 시도하세요`);
  }
  try {
    await git(worktree.root, ['merge', '--no-ff', '-m', `${subject} (${worktree.branch} 병합)`, worktree.branch]);
  } catch (error) {
    await git(worktree.root, ['merge', '--abort']).catch(() => {});
    throw new Error(`병합 실패: ${error.message} · 브랜치 ${worktree.branch} 는 남겨두었으니 직접 병합할 수 있습니다`);
  }
  await removeWorktree(worktree, { forceDeleteBranch: false });
}

// 작업 공간 폴더와 브랜치 삭제. 병합하지 않은 변경은 사라짐
export async function removeWorktree(worktree, { forceDeleteBranch = true } = {}) {
  await git(worktree.root, ['worktree', 'remove', '--force', worktree.path]).catch(() => {
    fs.rmSync(worktree.path, { recursive: true, force: true });
  });
  await git(worktree.root, ['worktree', 'prune']).catch(() => {});
  await git(worktree.root, ['branch', forceDeleteBranch ? '-D' : '-d', worktree.branch]).catch(() => {});
}
