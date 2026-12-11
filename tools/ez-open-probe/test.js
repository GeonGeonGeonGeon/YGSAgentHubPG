// ez-open-probe 테스트: node tools/ez-open-probe/test.js (종료 코드 0 이면 통과, YulGangS·.NET 9 SDK 필요)
// 1) 로컬 Ez 서버(run.js --serve)에 접속 → 전부 open·종료 0
// 2) 접속만 받고 아무것도 안 보내는 TCP 서버 → timeout·state=TcpKeyExchanging·종료 1
// 3) 닫힌 포트 → openfail·종료 1   4) 입력 오류 → 종료 2   5) 같은 소스면 다시 빌드하지 않음
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(DIR, 'run.js');

function run(...args) {
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8', timeout: 400000 });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

async function freePort() {
  const s = net.createServer();
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const { port } = s.address();
  await new Promise((ok) => s.close(ok));
  return port;
}

// run.js --serve 를 띄우고 LISTENING 이 나올 때까지 기다림
function startEzServer(port) {
  const child = spawn(process.execPath, [RUN, '--serve', String(port), '--seconds', '30'], { windowsHide: true });
  let out = '';
  const ready = new Promise((ok, no) => {
    const timer = setTimeout(() => no(new Error(`Ez 서버가 안 뜸:\n${out}`)), 400000);
    const onData = (d) => { out += d; if (out.includes(`LISTENING ${port}`)) { clearTimeout(timer); ok(); } };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (c) => { clearTimeout(timer); no(new Error(`Ez 서버 종료 ${c}:\n${out}`)); });
  });
  return { child, ready };
}

const silent = net.createServer(() => {}); // 접속만 받고 응답하지 않음
let ez;
try {
  // 빌드(또는 캐시 확인)를 먼저 끝내 둠: 입력 오류도 함께 확인
  let r = run('127.0.0.1', '1', '--count', '0');
  assert.equal(r.code, 2, r.out);
  r = run('999.1.1.1', '80');
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /IP 주소가 아닙니다/);
  r = run('127.0.0.1', '70000');
  assert.equal(r.code, 2, r.out);
  r = run('127.0.0.1');
  assert.equal(r.code, 2, r.out);
  r = run('127.0.0.1', '80', '--project', path.join(DIR, 'no-such-project'));
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /Ez 소스.*찾지 못했습니다/);

  // 1) 정상 Ez 서버
  const ezPort = await freePort();
  ez = startEzServer(ezPort);
  await ez.ready;
  r = run('127.0.0.1', String(ezPort), '--count', '3', '--timeout', '5000', '--gap', '50');
  assert.equal(r.code, 0, r.out);
  assert.equal((r.out.match(/^\s+\d+: open\s+\d+ms/gm) || []).length, 3, r.out);
  assert.match(r.out, new RegExp(`요약 127\\.0\\.0\\.1:${ezPort}: open 3/3 \\(평균 \\d+ms, 최소 \\d+, 최대 \\d+\\) · timeout 0 · fail 0`));
  assert.doesNotMatch(r.out, /빌드 중/, '소스가 그대로인데 다시 빌드함');

  // 5) Unity 프로젝트 폴더를 줘도 같은 Ez 를 찾고 캐시를 씀
  r = run('127.0.0.1', String(ezPort), '--count', '1', '--project', 'C:/Users/Admin/Documents/YulGangS/YulGangS');
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /빌드 중/, r.out);

  // 2) 키 교환 응답 없는 서버
  await new Promise((ok) => silent.listen(0, '127.0.0.1', ok));
  const silentPort = silent.address().port;
  r = run('127.0.0.1', String(silentPort), '--count', '2', '--timeout', '800', '--gap', '0');
  assert.equal(r.code, 1, r.out);
  assert.equal((r.out.match(/: timeout\s+\d+ms\s+state=TcpKeyExchanging recvSize=0/g) || []).length, 2, r.out);
  assert.match(r.out, /open 0\/2 · timeout 2 · fail 0/);

  // 3) 닫힌 포트
  const closedPort = await freePort();
  r = run('127.0.0.1', String(closedPort), '--count', '1', '--timeout', '5000');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /: openfail:\S+/);
  assert.match(r.out, /open 0\/1 · timeout 0 · fail 1/);

  console.log('ez-open-probe 테스트 통과');
} finally {
  ez?.child.kill();
  silent.close();
}
