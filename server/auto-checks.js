// 작업 턴이 끝난 뒤 Codex 검증 전에 허브가 직접 돌리는 확인 (README 4장 `자동 확인`)
// - 테스트 명령: 프로젝트 설정의 테스트 명령을 작업 폴더에서 실행 (프로젝트 설정 autoTest 를 켰을 때만)
// 결과는 { name, ok, skipped?, summary, text? }. text 는 실패 내용 (Claude 에게 그대로 돌려줌)
import { spawn } from 'node:child_process';

const TEST_TIMEOUT_MS = 10 * 60_000;
// 테스트 명령이 '실행할 수 없음'(환경 문제)을 알리는 종료 코드. 실패가 아니라 건너뜀으로 처리해 Claude 에게 고치라고 돌려보내지 않음
// (scripts/unity-clone-test/run.js: 클론 에디터·Unity 없음, 응답 없음 등)
export const SKIP_EXIT_CODE = 77;
const OUTPUT_TAIL_CHARS = 4000;

// 셸로 실행 (사용자가 프로젝트 설정에 직접 적은 명령). 끝부분 출력만 남김
export function runTestCommand(cwd, command, { timeoutMs = TEST_TIMEOUT_MS } = {}) {
  const name = `테스트 명령 (${command})`;
  return new Promise((resolve) => {
    let output = '';
    let timedOut = false;
    const collect = (chunk) => { output = (output + chunk).slice(-OUTPUT_TAIL_CHARS * 2); };
    let child;
    try {
      child = spawn(command, { cwd, shell: true, windowsHide: true, env: { ...process.env, CI: process.env.CI ?? '1' } });
    } catch (error) {
      resolve({ name, skipped: true, summary: `실행하지 못함: ${error.message}` });
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ name, skipped: true, summary: `실행하지 못함: ${error.message}` });
    });
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      const tail = output.slice(-OUTPUT_TAIL_CHARS).trim();
      if (timedOut) return resolve({ name, ok: false, summary: `${timeoutMs / 60_000}분 시간 초과`, text: tail || '(출력 없음)' });
      if (exitCode === SKIP_EXIT_CODE) {
        const reason = tail.split(/\r?\n/).pop().trim() || '실행할 수 없음';
        return resolve({ name, skipped: true, summary: `건너뜀: ${reason.slice(0, 300)}` });
      }
      resolve(exitCode === 0
        ? { name, ok: true, summary: '통과' }
        : { name, ok: false, summary: `실패 (종료 코드 ${exitCode})`, text: tail || '(출력 없음)' });
    });
  });
}
