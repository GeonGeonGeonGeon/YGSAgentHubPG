// git 실행 도우미 (선택 커밋 commit.js·셸 변경 감지 shell-changes.js 가 씀). 독립 작업 공간 기능은 2026-11-14 삭제
import { execFile } from 'node:child_process';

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
