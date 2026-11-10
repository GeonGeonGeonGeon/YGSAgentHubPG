// 분리 실행 중계 (설정 detachedRuns, server/detached-run.js 가 detached 로 띄움): 허브 서버가 재시작해도 CLI 실행이 끊기지 않게
// 서버 대신 이 프로세스가 CLI 를 자식으로 들고, 입출력을 실행 폴더의 파일로 주고받음. 새 서버는 파일을 이어 읽어 다시 붙음
//   spec.json  { command, args, cwd, env }   서버가 씀 (env 는 전체 환경)
//   in.data    CLI stdin 으로 보낼 바이트 (서버가 덧붙임) · in.end 가 생기면 in.data 를 다 보낸 뒤 stdin 을 닫음
//   out.jsonl  CLI stdout 그대로 · err.log  CLI stderr 그대로
//   state.json { relayPid, childPid, startedAt } · exit.json { code, at, error? }  CLI 가 끝나면 씀 (이 파일이 끝 표시)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const POLL_MS = 200;
const dir = process.argv[2];
if (!dir) process.exit(2);
const file = (name) => path.join(dir, name);
const writeExit = (code, error) => {
  try {
    fs.writeFileSync(file('exit.json'), JSON.stringify({ code, at: new Date().toISOString(), ...(error && { error }) }));
  } catch {
    // 실행 폴더가 지워졌으면 알릴 곳이 없음
  }
};

let spec;
try {
  spec = JSON.parse(fs.readFileSync(file('spec.json'), 'utf8'));
} catch (error) {
  writeExit(-1, `spec.json 을 읽지 못했습니다: ${error.message}`);
  process.exit(1);
}

const out = fs.openSync(file('out.jsonl'), 'a');
const err = fs.openSync(file('err.log'), 'a');
let child;
try {
  child = spawn(spec.command, spec.args, { cwd: spec.cwd, env: spec.env, windowsHide: true, stdio: ['pipe', out, err] });
} catch (error) {
  writeExit(-1, error.message);
  process.exit(1);
}
fs.writeFileSync(file('state.json'), JSON.stringify({ relayPid: process.pid, childPid: child.pid, startedAt: new Date().toISOString() }));
child.stdin.on('error', () => {});

// in.data 의 새 바이트를 CLI stdin 으로 넘김. in.end 가 있으면 남은 바이트까지 보낸 뒤 닫음
let sent = 0;
let ended = false;
const pump = () => {
  if (ended) return;
  try {
    const size = fs.existsSync(file('in.data')) ? fs.statSync(file('in.data')).size : 0;
    if (size > sent) {
      const handle = fs.openSync(file('in.data'), 'r');
      const buffer = Buffer.alloc(size - sent);
      fs.readSync(handle, buffer, 0, buffer.length, sent);
      fs.closeSync(handle);
      sent = size;
      child.stdin.write(buffer);
    }
    if (fs.existsSync(file('in.end')) && (fs.existsSync(file('in.data')) ? fs.statSync(file('in.data')).size : 0) === sent) {
      ended = true;
      child.stdin.end();
    }
  } catch {
    // 다음 차례에 다시 시도
  }
};
const timer = setInterval(pump, POLL_MS);
pump();

child.on('error', (error) => {
  clearInterval(timer);
  writeExit(-1, error.message);
  process.exit(1);
});
child.on('close', (code) => {
  clearInterval(timer);
  writeExit(code ?? -1);
  process.exit(0);
});
