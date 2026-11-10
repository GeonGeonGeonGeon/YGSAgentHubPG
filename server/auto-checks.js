// 작업 턴이 끝난 뒤 Codex 검증 전에 허브가 직접 돌리는 확인 (README 4장 `자동 확인`)
// - Unity 컴파일: 바뀐 .cs 가 Unity 프로젝트 안이면 브리지로 refresh 를 걸고 컴파일이 끝난 뒤 compileFailed·Editor.log 오류를 봄
// - 테스트 명령: 프로젝트 설정의 테스트 명령을 작업 폴더에서 실행 (프로젝트 설정 autoTest 를 켰을 때만)
// 결과는 { name, ok, skipped?, summary, text? }. text 는 실패 내용 (Claude 에게 그대로 돌려줌)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { callUnity, unityStatus } from './unity-bridge.js';
import { EDITOR_LOG, UNITY_PROJECT_DIR } from './unity-scratch.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const COMPILE_WAIT_MS = 3 * 60_000;
const POLL_MS = 1000;
const TEST_TIMEOUT_MS = 10 * 60_000;
const OUTPUT_TAIL_CHARS = 4000;
const COMPILE_ERRORS_MAX = 15;

const tryStatus = async () => {
  try {
    return (await callUnity('status', {}, { timeoutMs: 3000 }))?.unity ?? null;
  } catch {
    return null;
  }
};

const logSize = () => {
  try {
    return fs.statSync(EDITOR_LOG).size;
  } catch {
    return 0;
  }
};

// Editor.log 에서 logStart 뒤에 쓰인 컴파일 오류 줄. 못 읽으면 콘솔에서 (앞선 오류가 섞일 수 있음)
async function readCompileErrors(logStart) {
  let lines = [];
  try {
    const size = fs.statSync(EDITOR_LOG).size;
    const start = size < logStart ? 0 : logStart;
    const fd = fs.openSync(EDITOR_LOG, 'r');
    try {
      const buffer = Buffer.alloc(size - start);
      fs.readSync(fd, buffer, 0, size - start, start);
      lines = buffer.toString('utf8').split(/\r?\n/);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    lines = [];
  }
  if (!lines.some((line) => /error CS\d+/.test(line))) {
    try {
      lines = ((await callUnity('console_get', {}))?.entries ?? []).map((entry) => entry.message ?? '');
    } catch {
      lines = [];
    }
  }
  return [...new Set(lines.filter((line) => /error CS\d+/.test(line)).map((line) => line.trim()))].slice(0, COMPILE_ERRORS_MAX);
}

// Unity 프로젝트 안의 .cs 가 바뀌었는지 (독립 작업 공간 등 다른 폴더의 .cs 는 열려 있는 에디터와 무관)
export function touchesUnityScripts(cwd, files, projectDir = UNITY_PROJECT_DIR) {
  const root = path.resolve(projectDir).toLowerCase() + path.sep;
  return files.some((file) => /\.cs$/i.test(file) && path.resolve(cwd, file).toLowerCase().startsWith(root));
}

export async function unityCompileCheck() {
  const name = 'Unity 컴파일';
  const status = await unityStatus();
  if (status.state !== 'connected') return { name, skipped: true, summary: 'Unity 에디터가 연결되지 않아 건너뜀' };
  const before = status.status?.unity ?? {};
  if (before.compileFailed === undefined) return { name, skipped: true, summary: '브리지가 컴파일 상태를 알려 주지 않는 예전 버전이라 건너뜀' };
  // 플레이 중 컴파일은 도메인 리로드로 플레이를 깨거나 미뤄져 결과를 믿을 수 없음
  if (before.isPlaying) return { name, skipped: true, summary: '플레이 중이라 건너뜀' };
  const logStart = logSize();
  try {
    await callUnity('refresh', {});
  } catch (error) {
    return { name, skipped: true, summary: `refresh 요청 실패로 건너뜀: ${error.message}` };
  }
  // refresh 는 다음 에디터 틱에 예약되므로 컴파일이 시작될 틈을 둠
  await sleep(2000);
  const deadline = Date.now() + COMPILE_WAIT_MS;
  let unity = null;
  while (Date.now() < deadline) {
    unity = await tryStatus();
    if (unity && !unity.isCompiling && !unity.isUpdating) break;
    unity = null;
    await sleep(POLL_MS);
  }
  if (!unity) return { name, skipped: true, summary: `${COMPILE_WAIT_MS / 60_000}분 안에 컴파일이 끝나지 않아(또는 응답 없음) 건너뜀` };
  if (!unity.compileFailed) return { name, ok: true, summary: '통과' };
  const errors = await readCompileErrors(logStart);
  return {
    name,
    ok: false,
    summary: `컴파일 오류 ${errors.length || '?'}건`,
    text: errors.length ? errors.join('\n') : `오류 줄을 찾지 못했습니다 (Editor.log: ${EDITOR_LOG}). Unity 콘솔에서 확인하세요`,
  };
}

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
      resolve(exitCode === 0
        ? { name, ok: true, summary: '통과' }
        : { name, ok: false, summary: `실패 (종료 코드 ${exitCode})`, text: tail || '(출력 없음)' });
    });
  });
}
