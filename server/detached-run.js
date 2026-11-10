// 분리 실행 (설정 detachedRuns): CLI 를 scripts/run-detached.js 중계 프로세스 밑에서 실행해 서버가 재시작해도 끊기지 않게 함
// 서버와는 실행 폴더(data/runs/<id>)의 파일로만 주고받으므로, 새 서버는 같은 폴더를 이어 읽어(attachDetached) 다시 붙음
// 반환값은 어댑터가 쓰는 ChildProcess 일부를 흉내 낸 객체: stdin.write/end/writableEnded, stderr 'data', 'close'·'error', kill(), onLines(handler)
// 출력 줄은 onLines 로 직접 넘기고, 넘긴 바이트 위치를 onOffset 으로 알려 세션 기록(session.detachedTurn.offset)에 남김 (다시 붙을 때 그 뒤부터)
import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RUNS_DIR = fileURLToPath(new URL('../data/runs', import.meta.url));
const RELAY = fileURLToPath(new URL('../scripts/run-detached.js', import.meta.url));
const POLL_MS = 250;
const START_GRACE_MS = 15_000;
const STALE_RUN_MS = 24 * 60 * 60_000;

const isAlive = (pid) => {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

class DetachedChild extends EventEmitter {
  constructor(dir, { offset = 0, onOffset = () => {} } = {}) {
    super();
    this.dir = dir;
    this.offset = offset;
    this.onOffset = onOffset;
    this.startedAt = Date.now();
    this.closed = false;
    this.stderr = new EventEmitter();
    const file = (name) => path.join(dir, name);
    this.file = file;
    const stdin = {
      writableEnded: fs.existsSync(file('in.end')),
      destroyed: false,
      on: () => stdin,
      write: (data) => {
        if (stdin.writableEnded) return false;
        fs.appendFileSync(file('in.data'), data);
        return true;
      },
      end: (data) => {
        if (stdin.writableEnded) return;
        if (data !== undefined) fs.appendFileSync(file('in.data'), data);
        stdin.writableEnded = true;
        fs.writeFileSync(file('in.end'), '');
      },
    };
    this.stdin = stdin;
  }

  get pid() {
    return readJson(this.file('state.json'))?.relayPid ?? null;
  }

  // 출력 줄을 handler 로 넘기기 시작 (한 번만)
  onLines(handler) {
    if (this.timer) return;
    let missingRelayPolls = 0;
    const poll = () => {
      if (this.closed) return;
      this.drain(handler);
      const exit = readJson(this.file('exit.json'));
      if (exit) {
        this.drain(handler);
        return this.finish(exit.code, exit.error);
      }
      // 중계가 비정상 종료(작업 관리자에서 끝냄 등)해 끝 표시 없이 사라졌으면 실패로 끝냄
      const state = readJson(this.file('state.json'));
      const relayGone = state ? !isAlive(state.relayPid) : Date.now() - this.startedAt > START_GRACE_MS;
      missingRelayPolls = relayGone ? missingRelayPolls + 1 : 0;
      if (missingRelayPolls >= 3) {
        this.drain(handler);
        this.finish(-1, '분리 실행 중계 프로세스가 끝 표시 없이 종료되었습니다');
      }
    };
    this.timer = setInterval(poll, POLL_MS);
    // 첫 확인은 다음 차례에 (어댑터가 close·stderr 를 듣기 전에 끝 표시를 보고 닫아 버리지 않게)
    setImmediate(poll);
  }

  drain(handler) {
    let handle;
    try {
      const size = fs.statSync(this.file('out.jsonl')).size;
      if (size <= this.offset) return;
      handle = fs.openSync(this.file('out.jsonl'), 'r');
      const buffer = Buffer.alloc(size - this.offset);
      fs.readSync(handle, buffer, 0, buffer.length, this.offset);
      let start = 0;
      for (let index = buffer.indexOf(10); index !== -1; index = buffer.indexOf(10, start)) {
        const line = buffer.subarray(start, index).toString('utf8');
        this.offset += index - start + 1;
        start = index + 1;
        try {
          handler(line.replace(/\r$/, ''));
        } catch (error) {
          console.error(`분리 실행 출력 처리 실패: ${error.message}`);
        }
        this.onOffset(this.offset);
      }
    } catch {
      // 아직 출력 파일이 없음
    } finally {
      if (handle !== undefined) fs.closeSync(handle);
    }
  }

  finish(code, error) {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    let stderrText = '';
    try {
      stderrText = fs.readFileSync(this.file('err.log'), 'utf8');
    } catch {
      // 없음
    }
    if (error) stderrText = [stderrText, error].filter(Boolean).join('\n');
    if (stderrText) this.stderr.emit('data', stderrText);
    this.emit('close', code);
    fs.rm(this.dir, { recursive: true, force: true }, () => {});
  }

  // 중계와 그 밑의 CLI 를 함께 끝냄. 끝 표시(exit.json)는 중계가 쓰지 못하므로 바로 닫음
  kill() {
    const pid = this.pid;
    if (pid) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
      else {
        try {
          process.kill(-pid, 'SIGTERM');
        } catch {
          try { process.kill(pid, 'SIGTERM'); } catch { /* 이미 끝남 */ }
        }
      }
    }
    setTimeout(() => this.finish(readJson(this.file('exit.json'))?.code ?? -1), 500).unref?.();
    return true;
  }
}

// 새 실행: 실행 폴더를 만들고 중계를 detached 로 띄움
export function startDetached({ command, args, cwd, env, dir, onOffset }) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify({ command, args, cwd, env }));
  const child = new DetachedChild(dir, { onOffset });
  try {
    const relay = spawn(process.execPath, [RELAY, dir], { cwd, detached: true, stdio: 'ignore', windowsHide: true });
    relay.on('error', (error) => child.emit('error', error));
    relay.unref();
  } catch (error) {
    setImmediate(() => child.emit('error', error));
  }
  return child;
}

// 서버가 다시 켜진 뒤 이어 붙기: offset 바이트 뒤의 출력부터 다시 읽음
export function attachDetached({ dir, offset = 0, onOffset }) {
  return new DetachedChild(dir, { offset, onOffset });
}

// 실행 폴더가 아직 쓸 수 있는지 (중계가 살아 있거나 끝 표시가 남아 있음)
export function runAlive(dir) {
  if (!dir || !fs.existsSync(dir)) return false;
  if (fs.existsSync(path.join(dir, 'exit.json'))) return true;
  return isAlive(readJson(path.join(dir, 'state.json'))?.relayPid);
}

// 어느 세션도 쓰지 않는 오래되거나 끝난 실행 폴더 정리 (서버 시작 때)
export function cleanupRuns(activeDirs) {
  const active = new Set([...activeDirs].map((dir) => path.resolve(dir)));
  let entries = [];
  try {
    entries = fs.readdirSync(RUNS_DIR);
  } catch {
    return;
  }
  for (const name of entries) {
    const dir = path.join(RUNS_DIR, name);
    if (active.has(path.resolve(dir))) continue;
    try {
      const age = Date.now() - fs.statSync(dir).mtimeMs;
      if (fs.existsSync(path.join(dir, 'exit.json')) || !runAlive(dir) || age > STALE_RUN_MS) fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 다음 시작 때 다시 시도
    }
  }
}
