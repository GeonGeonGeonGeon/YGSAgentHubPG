// node --test tools/unity-clone-test/test.js — Unity 없이 가짜 브리지로 run.js 흐름 확인
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, beforeEach, afterEach } from 'node:test';
import { fileURLToPath } from 'node:url';
import { EXIT_FAIL, EXIT_PASS, EXIT_SKIP, excludeFromGit, syncBridge } from './run.js';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js');
let root;
let project;
let clone;
let bridge;

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'clone-test-'));
  project = path.join(root, 'Game');
  clone = path.join(root, 'Game_clone_0');
  write(path.join(project, 'Assets', 'A.cs'), '');
  write(path.join(project, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 2022.3.1f1\n');
  write(path.join(project, '.git', 'info', 'exclude'), '# local\n/Assets/Editor/AgentScratch/');
  write(path.join(clone, '.clone'), '');
});

afterEach(() => {
  clearInterval(bridge);
  fs.rmSync(root, { recursive: true, force: true });
});

// answer(request) → 결과 객체. 상태 파일을 계속 갱신하고 요청을 받은 순서대로 기록
function fakeBridge(answer) {
  const seen = [];
  const base = path.join(clone, 'CloneTest');
  const tick = () => {
    write(path.join(base, 'status.json'), JSON.stringify({ updatedAtUnixMs: Date.now() }));
    const dir = path.join(base, 'requests');
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir).filter((file) => file.endsWith('.json'))) {
      const req = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      fs.rmSync(path.join(dir, name));
      seen.push(req);
      const result = answer(req);
      // null 이면 브리지가 멈춘 것처럼 결과 없이 상태 시각을 5분 전으로 두고 더 갱신하지 않음
      if (!result) {
        clearInterval(bridge);
        write(path.join(base, 'status.json'), JSON.stringify({ updatedAtUnixMs: Date.now() - 300_000 }));
        return;
      }
      write(path.join(base, 'results', `${req.id}.json`), JSON.stringify({ id: req.id, type: req.type, ...result }));
    }
  };
  tick();
  bridge = setInterval(tick, 100);
  return seen;
}

function run(args = []) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [RUN, '--project', project, ...args], { encoding: 'utf8' });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { out += chunk; });
    child.on('close', (code) => resolve({ code, out }));
  });
}

const passed = (req) => (req.type === 'refresh' ? { status: 'refreshed' } : { status: 'passed', total: 2, passed: 2, failed: 0 });

test('컴파일 → EditMode → PlayMode 순서로 요청하고 모두 통과하면 0', async () => {
  const seen = fakeBridge(passed);
  const { code, out } = await run(['--edit', 'PotionCoolTimeTests']);
  assert.equal(code, EXIT_PASS, out);
  assert.deepEqual(seen.map((req) => [req.type, req.platform ?? '', req.filter ?? '']),
    [['refresh', '', ''], ['test', 'EditMode', 'PotionCoolTimeTests'], ['test', 'PlayMode', '']]);
  assert.match(out, /\[PlayMode\] passed 2\/2 통과/);
  assert.ok(fs.existsSync(path.join(project, 'Assets', 'AgentHubCloneTest', 'Editor', 'CloneTestBridge.cs')));
});

test('컴파일 오류면 테스트를 요청하지 않고 1, 오류 줄 출력', async () => {
  const seen = fakeBridge(() => ({ status: 'compileError', compileErrors: ['Assets/A.cs(1,1): error CS1002'] }));
  const { code, out } = await run();
  assert.equal(code, EXIT_FAIL, out);
  assert.equal(seen.length, 1);
  assert.match(out, /ERROR Assets\/A\.cs\(1,1\): error CS1002/);
});

test('테스트 실패면 1 과 실패 이름·메시지, --no-play 면 PlayMode 요청 없음', async () => {
  const seen = fakeBridge((req) => (req.type === 'refresh' ? { status: 'refreshed' }
    : { status: 'failed', total: 2, passed: 1, failed: 1, failures: [{ name: 'T.Fails', message: 'Expected 1 but was 2' }] }));
  const { code, out } = await run(['--no-play']);
  assert.equal(code, EXIT_FAIL, out);
  assert.equal(seen.filter((req) => req.platform === 'PlayMode').length, 0);
  assert.match(out, /FAIL T\.Fails\n\s+Expected 1 but was 2/);
});

test('EditMode 실패 뒤 PlayMode 중 브리지가 멈춰도 77 이 아닌 1', async () => {
  fakeBridge((req) => (req.type === 'refresh' ? { status: 'refreshed' }
    : req.platform === 'EditMode' ? { status: 'failed', total: 1, passed: 0, failed: 1, failures: [{ name: 'T.New', message: 'boom' }] }
      : null));
  const { code, out } = await run();
  assert.equal(code, EXIT_FAIL, out);
  assert.match(out, /FAIL T\.New/);
  assert.match(out, /결과: 실패 \(앞 단계 테스트 실패\)/);
});

test('맞는 테스트가 없으면 77 (건너뜀)', async () => {
  fakeBridge((req) => (req.type === 'refresh' ? { status: 'refreshed' } : { status: 'noTests', total: 0 }));
  const { code } = await run(['--no-edit']);
  assert.equal(code, EXIT_SKIP);
});

test('클론이 없거나 꺼져 있고 --no-launch 면 77', async () => {
  assert.equal((await run(['--no-launch'])).code, EXIT_SKIP);
  fs.rmSync(clone, { recursive: true });
  const { code, out } = await run();
  assert.equal(code, EXIT_SKIP);
  assert.match(out, /ParrelSync 클론이 없음/);
});

test('브리지 동기화: 바뀐 파일만 복사, 원본에 없는 파일은 .meta 와 삭제, exclude 는 한 번만 추가', () => {
  const src = path.join(root, 'src');
  write(path.join(src, 'Editor', 'B.cs'), 'v1');
  assert.equal(syncBridge(project, src), 1);
  assert.equal(syncBridge(project, src), 0);
  const dest = path.join(project, 'Assets', 'AgentHubCloneTest');
  write(path.join(dest, 'Editor', 'Old.cs'), '');
  write(path.join(dest, 'Editor', 'Old.cs.meta'), '');
  write(path.join(dest, 'Editor', 'B.cs.meta'), 'guid');
  assert.equal(syncBridge(project, src), 1);
  assert.equal(fs.existsSync(path.join(dest, 'Editor', 'Old.cs.meta')), false);
  assert.equal(fs.readFileSync(path.join(dest, 'Editor', 'B.cs.meta'), 'utf8'), 'guid');
  assert.equal(excludeFromGit(project), false);
  const exclude = fs.readFileSync(path.join(project, '.git', 'info', 'exclude'), 'utf8');
  assert.equal(exclude, '# local\n/Assets/Editor/AgentScratch/\n/Assets/AgentHubCloneTest/\n/Assets/AgentHubCloneTest.meta\n');
});

test('기준선: 저장한 기존 실패는 0, 새 실패가 생기면 1', async () => {
  let failures = [{ name: 'Old.Fails', message: 'old' }];
  fakeBridge((req) => (req.type === 'refresh' ? { status: 'refreshed' }
    : { status: 'failed', total: 3, passed: 3 - failures.length, failed: failures.length, failures }));
  let r = await run(['--no-play', '--save-baseline']);
  assert.equal(r.code, EXIT_PASS, r.out);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(clone, 'CloneTest', 'baseline.json'), 'utf8')), { EditMode: { filter: '', failures: ['Old.Fails'] } });
  r = await run(['--no-play']);
  assert.equal(r.code, EXIT_PASS, r.out);
  assert.match(r.out, /기존 실패\(기준선\) Old\.Fails/);
  // 같은 필터에서 기준선 실패가 사라지면 알리고, 담당 레시피처럼 필터가 다르면 알리지 않음
  failures = [];
  assert.match((await run(['--no-play'])).out, /기준선 실패 중 1개가 이번엔 통과/);
  assert.doesNotMatch((await run(['--no-play', '--edit', 'SkillTests'])).out, /이번엔 통과/);
  failures = [{ name: 'Old.Fails', message: 'old' }, { name: 'New.Fails', message: 'new' }];
  r = await run(['--no-play']);
  assert.equal(r.code, EXIT_FAIL, r.out);
  assert.match(r.out, /FAIL New\.Fails/);
  assert.doesNotMatch(r.out, /FAIL Old\.Fails/);
});
