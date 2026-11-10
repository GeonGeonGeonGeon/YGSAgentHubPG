import { execFile } from 'node:child_process';

const VERSION_TIMEOUT_MS = 15_000;

// 설치 여부만 확인. 로그인 상태는 CLI 를 실제로 호출해야 알 수 있어 점검하지 않음
// codex 는 npm 전역 설치본이 .cmd 래퍼라 Windows 에서 shell 필요 (adapters/codex.js 와 동일)
const CLI_CHECKS = [
  { id: 'claude', command: () => process.env.CLAUDE_CMD || 'claude', shell: false },
  { id: 'codex', command: () => process.env.CODEX_CMD || 'codex', shell: process.platform === 'win32' },
];

function checkCli({ id, command, shell }) {
  return new Promise((resolve) => {
    execFile(command(), ['--version'], { timeout: VERSION_TIMEOUT_MS, windowsHide: true, shell }, (error, stdout) => {
      resolve(error
        ? { id, available: false, error: error.code === 'ENOENT' ? '명령을 찾을 수 없음' : error.message.split('\n')[0] }
        : { id, available: true, version: stdout.trim().split('\n')[0] });
    });
  });
}

export async function checkClis() {
  return Promise.all(CLI_CHECKS.map(checkCli));
}
