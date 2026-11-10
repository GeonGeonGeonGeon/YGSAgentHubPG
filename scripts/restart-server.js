// 빌드 후 서버 재시작 도우미. server/index.js 가 분리 실행하며, 이전 서버(인자로 받은 pid)가 끝나면 그 콘솔 창을 닫고 새 서버를 띄운 뒤 종료
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rotateServerLog } from './rotate-log.js';

const POLL_INTERVAL_MS = 200;
const WAIT_MAX_MS = 30_000;
const previousPid = Number(process.argv[2]);
const rootDir = fileURLToPath(new URL('..', import.meta.url));

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};

const deadline = Date.now() + WAIT_MAX_MS;
while (previousPid && isAlive(previousPid) && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
}

if (process.platform === 'win32') {
  // 이전 서버의 콘솔 창(두 번째 인자 pid)을 닫음. start.bat 은 pause 로, 이전 재시작 창은 cmd /k 로 남아 있음
  // 이전 서버가 아직 살아 있으면(대기 시간 초과) 이 도우미도 그 자식이라 함께 죽을 수 있어 닫지 않음
  const consolePid = Number(process.argv[3]);
  if (consolePid && isAlive(consolePid) && !isAlive(previousPid)) {
    await new Promise((resolve) => {
      spawn('taskkill.exe', ['/PID', String(consolePid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
        .on('exit', resolve)
        .on('error', resolve);
    });
  }
  // start-hidden.vbs 로 숨겨 실행한 서버(AGENTHUB_HIDDEN)는 창 없이 다시 띄우고 로그를 data/server.log 에 남김
  if (process.env.AGENTHUB_HIDDEN) {
    fs.mkdirSync(path.join(rootDir, 'data'), { recursive: true });
    // 이전 서버가 끝나 로그 파일을 놓은 뒤라 회전할 수 있음 (scripts/rotate-log.js)
    rotateServerLog(path.join(rootDir, 'data'));
    const hiddenLog = fs.openSync(path.join(rootDir, 'data', 'server.log'), 'a');
    spawn(process.execPath, [path.join(rootDir, 'server', 'index.js')], {
      cwd: rootDir,
      detached: true,
      stdio: ['ignore', hiddenLog, hiddenLog],
      windowsHide: true,
    }).unref();
    process.exit(0);
  }
  // start.bat 처럼 콘솔 창에서 실행해 로그를 보고 창을 닫아 서버를 끌 수 있게 함 (/k: 오류로 끝나도 창이 남음)
  // 서버 경로는 절대 경로로 넘김. 다음 재시작 때 server/index.js 가 이 창을 명령줄로 알아보고 닫음
  const serverEntry = path.join(rootDir, 'server', 'index.js');
  const launcher = spawn('cmd.exe', ['/c', `start "AgentHubPG" cmd /k ""${process.execPath}" "${serverEntry}""`], {
    cwd: rootDir,
    stdio: 'ignore',
    windowsVerbatimArguments: true,
  });
  launcher.on('exit', () => process.exit(0));
} else {
  fs.mkdirSync(path.join(rootDir, 'data'), { recursive: true });
  rotateServerLog(path.join(rootDir, 'data'));
  const logFile = fs.openSync(path.join(rootDir, 'data', 'server.log'), 'a');
  spawn(process.execPath, ['server/index.js'], { cwd: rootDir, detached: true, stdio: ['ignore', logFile, logFile] }).unref();
}
