// unity-prefs-read 테스트: node tools/unity-prefs-read/test.js (종료 코드 0 이면 통과)
// 1부: reg export 와 같은 형식(UTF-16, 긴 hex 줄 나눔)의 .reg 파일 + 임시 Unity 프로젝트(ProjectSettings·KeyMapping.inputactions)로
//      --reg-file 실행 출력 확인 (레지스트리를 건드리지 않음)
// 2부: 같은 .reg 를 reg import 로 HKCU 임시 키(Software\Unity\UnityEditor\AgentHubPrefsTest<pid>, Software\AgentHubPrefsTest<pid>)에 넣고
//      실제 레지스트리 읽기 확인. 쓰기 권한이 없는 계정(Codex 샌드박스 등)에서는 import 가 거부돼 건너뜀. 끝나면 키·폴더를 지움
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js');
const COMPANY = `AgentHubPrefsTest${process.pid}`;
const PRODUCT = 'Game Test';
const EDITOR_KEY = `HKEY_CURRENT_USER\\Software\\Unity\\UnityEditor\\${COMPANY}\\${PRODUCT}`;
const PLAYER_KEY = `HKEY_CURRENT_USER\\Software\\${COMPANY}\\${PRODUCT}`;

function djb2(name) {
  let hash = 5381;
  for (const byte of Buffer.from(name, 'utf8')) hash = (Math.imul(hash, 33) ^ byte) >>> 0;
  return hash;
}
// 실제 Unity 에디터가 쓴 값 이름 (YulGangS 에디터 PlayerPrefs, 2026-11-23): KeyMapping.Keys_h3414793460, Master_h2643318489
assert.equal(djb2('KeyMapping.Keys'), 3414793460);
assert.equal(djb2('Master'), 2643318489);

const hexList = (buffer) => [...buffer].map((byte) => byte.toString(16).padStart(2, '0'));
// reg export 처럼 80자 안쪽에서 줄 끝 \ 로 나누고 다음 줄은 공백 2칸으로 시작
function hexValue(head, buffer) {
  const lines = [];
  let line = head;
  for (const [index, byte] of hexList(buffer).entries()) {
    const piece = `${byte}${index < buffer.length - 1 ? ',' : ''}`;
    if (line.length + piece.length > 77) {
      lines.push(`${line}\\`);
      line = '  ';
    }
    line += piece;
  }
  return [...lines, line].join('\r\n');
}
const name = (key) => `"${key}_h${djb2(key)}"`;
const text = (key, value) => hexValue(`${name(key)}=hex:`, Buffer.concat([Buffer.from(value, 'utf8'), Buffer.from([0])]));
const float = (key, value) => {
  const buffer = Buffer.alloc(8);
  buffer.writeDoubleLE(Math.fround(value));
  return hexValue(`${name(key)}=hex(4):`, buffer);
};

const id = (n) => `aaaaaaaa-0000-0000-0000-${String(n).padStart(12, '0')}`;
const ATTACK = id(1);
const SKILL = id(2);
const MOVE = id(3);
const UNKNOWN = id(99);
const keyMapping = [
  { ActionID: ATTACK, Device: 1, Slot: 1, Paths: ['<Keyboard>/a'] },
  { ActionID: SKILL, Device: 1, Slot: 1, Paths: ['<Keyboard>/alt', '<Keyboard>/2'] },
  { ActionID: MOVE, Device: 1, Slot: 2, Paths: [] },
  { ActionID: UNKNOWN, Device: 2, Slot: 1, Paths: ['<Gamepad>/buttonSouth'] },
];
const binding = (action, bindingPath, groups, extra = {}) => ({ name: '', id: id(500), path: bindingPath, interactions: '', processors: '', groups, action, isComposite: false, isPartOfComposite: false, ...extra });
const inputActions = {
  name: 'KeyMapping',
  maps: [
    {
      name: 'Saga',
      id: id(100),
      actions: [{ name: 'Attack', type: 'Button', id: ATTACK }, { name: 'Skill', type: 'Button', id: SKILL }],
      bindings: [
        binding('Attack', '', 'Gamepad'),
        binding('Attack', '<Mouse>/leftButton', 'Keyboard'),
        binding('Skill', 'OneModifier', '', { name: 'OneModifier', isComposite: true }),
        binding('Skill', '<Keyboard>/ctrl', 'Keyboard', { name: 'Modifier', isPartOfComposite: true }),
        binding('Skill', '<Keyboard>/1', 'Keyboard', { name: 'Binding', isPartOfComposite: true }),
      ],
    },
    { name: 'Player', id: id(101), actions: [{ name: 'Move', type: 'Button', id: MOVE }], bindings: [binding('Move', '<Keyboard>/w', 'Keyboard')] },
  ],
};

const LONG = 'x'.repeat(2000);
const reg = [
  'Windows Registry Editor Version 5.00',
  '',
  `[${EDITOR_KEY}]`,
  text('KeyMapping.Keys', JSON.stringify(keyMapping)),
  float('Volume', 0.8),
  `${name('Count')}=dword:ffffffff`,
  text('Name', '한글 이름'),
  text('Data', '{"a":1,"b":[true,"x"]}'),
  text('Long', LONG),
  '"Plain"="REG_SZ \\"quoted\\" value"',
  '',
  `[${EDITOR_KEY}\\Sub]`,
  `${name('Ghost')}=dword:00000001`,
  '',
  `[${PLAYER_KEY}]`,
  `${name('Mode')}=dword:00000007`,
  '',
  '',
].join('\r\n');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unity-prefs-read-test-'));
const settings = (product) => `%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n--- !u!129 &1\nPlayerSettings:\n  m_ObjectHideFlags: 0\n  serializedVersion: 26\n  companyName: ${COMPANY}\n  productName: ${product}\n  defaultCursor: {fileID: 0}\n`;
function makeProject(rel, product = PRODUCT) {
  const root = path.join(dir, rel);
  fs.mkdirSync(path.join(root, 'ProjectSettings'), { recursive: true });
  fs.writeFileSync(path.join(root, 'ProjectSettings', 'ProjectSettings.asset'), settings(product));
  fs.mkdirSync(path.join(root, 'Assets', 'Resources'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Assets', 'Resources', 'KeyMapping.inputactions'), `\uFEFF${JSON.stringify(inputActions, null, 4)}`);
  return root;
}
const run = (...args) => {
  const result = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8' });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
};

// 같은 값이 들어 있는 원본(파일 또는 실제 레지스트리)에서 읽은 출력 확인
function checkValues(source) {
  // 키 없이: 전체 목록 (저장소 폴더를 주면 바로 아래 Unity 프로젝트를 찾음). 하위 키(Sub)의 값은 안 섞임
  let r = run(path.join(dir, 'Repo'), ...source);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /Software\\Unity\\UnityEditor\\AgentHubPrefsTest\d+\\Game Test/);
  assert.match(r.out, /값 7개/);
  assert.doesNotMatch(r.out, /Ghost/);
  assert.match(r.out, /Volume\s+실수\s+0\.8\n/);
  assert.match(r.out, /Count\s+정수\s+-1\n/);
  assert.match(r.out, /Plain\s+문자열\s+REG_SZ "quoted" value\n/);
  assert.match(r.out, /Data\s+문자열\s+\{"a":1,"b":\[true,"x"\]\}\s+\(JSON 22자\)/);
  assert.match(r.out, /Long\s+문자열\s+x{100}…\n/);

  // KeyMapping.Keys: 액션 이름·장치/칸·현재 키·기본 키
  r = run(path.join(dir, 'Repo'), 'KeyMapping.Keys', ...source);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /== KeyMapping\.Keys \(문자열, \d+자, 값 이름 KeyMapping\.Keys_h3414793460\)/);
  assert.match(r.out, /바꾼 키 칸 4개/);
  assert.match(r.out, /Saga\/Attack\s+Keyboard\/Main\s+<Keyboard>\/a\s+← 기본 <Mouse>\/leftButton\n/);
  assert.match(r.out, /Saga\/Skill\s+Keyboard\/Main\s+<Keyboard>\/alt\+<Keyboard>\/2\s+← 기본 <Keyboard>\/ctrl\+<Keyboard>\/1\n/);
  assert.match(r.out, /Player\/Move\s+Keyboard\/Sub\s+\(빈 칸\)\s+← 기본: 칸 없음\n/);
  assert.match(r.out, new RegExp(`\\? ${UNKNOWN}\\s+Gamepad/Main\\s+<Gamepad>/buttonSouth\\s*(\\n|$)`));

  // JSON 정리·한글·패턴·긴 값(여러 줄 hex)·없는 키
  r = run(path.join(dir, 'Repo'), 'Data', 'Name', 'Vol*', 'Long', 'missing', 'name', ...source);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /== Data \(문자열, 22자[^\n]*\n\{\n {2}"a": 1,\n {2}"b": \[\n {4}true,/);
  assert.match(r.out, /== Name \(문자열, 5자[^\n]*\n한글 이름\n/);
  assert.match(r.out, /== Volume \(실수, 값 이름 Volume_h\d+\)\n0\.8\n/);
  assert.match(r.out, /== Long \(문자열, 2000자[^\n]*\nx{2000}\n/);
  assert.match(r.out, /== missing: 없음\n/);
  assert.match(r.out, /== name: 없음 \(비슷한 키: Name\)/);

  // --company·--product: 프로젝트 없이 (액션 이름은 --actions 로), --player 는 빌드 경로
  r = run('--company', COMPANY, '--product', PRODUCT, 'KeyMapping.Keys', ...source);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /액션 이름을 보려면/);
  assert.match(r.out, new RegExp(`\\? ${ATTACK}\\s+Keyboard/Main\\s+<Keyboard>/a`));
  r = run('--company', COMPANY, '--product', PRODUCT, 'KeyMapping.Keys', '--actions', path.join(dir, 'Repo', 'Game', 'Assets', 'Resources', 'KeyMapping.inputactions'), ...source);
  assert.match(r.out, /Saga\/Attack\s+Keyboard\/Main/);
  r = run('--company', COMPANY, '--product', PRODUCT, '--player', 'Mode', 'Volume', ...source);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /Software\\AgentHubPrefsTest\d+\\Game Test/);
  assert.match(r.out, /== Mode \(정수[^\n]*\n7\n/);
  assert.match(r.out, /== Volume: 없음/);

  // 프로젝트 찾기: 여러 개면 위 폴더와 같은 이름 우선
  r = run(path.join(dir, 'Twin'), 'Count', ...source);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /== Count \(정수[^\n]*\n-1\n/);
}

let failed = false;
const regFile = path.join(dir, 'fixture.reg');
try {
  fs.writeFileSync(regFile, Buffer.from(`\uFEFF${reg}`, 'utf16le'));
  makeProject(path.join('Repo', 'Game'));
  makeProject(path.join('Twin', 'Twin'));
  makeProject(path.join('Twin', 'Twin_clone_0'), 'Other');
  makeProject(path.join('Multi', 'A'));
  makeProject(path.join('Multi', 'B'));

  // ── 1부: .reg 파일 ──
  checkValues(['--reg-file', regFile]);
  let r = run('--company', COMPANY, '--product', 'Nope', '--reg-file', regFile);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /레지스트리 키 없음: 파일에 \[[^\]]*\\Nope\] 구역 없음 \(있는 구역: [^\n]*AgentHubPrefsTest\d+\\Game Test/);
  // 입력 오류
  r = run(path.join(dir, 'Multi'), '--reg-file', regFile);
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /Unity 프로젝트가 여러 개/);
  assert.equal(run(path.join(dir, 'nowhere')).status, 2);
  assert.equal(run(dir).status, 2);
  assert.equal(run().status, 2);
  assert.equal(run(path.join(dir, 'Repo'), '--bad').status, 2);
  assert.equal(run('--company', COMPANY).status, 2);
  assert.equal(run(path.join(dir, 'Repo'), '--reg-file', path.join(dir, 'none.reg')).status, 2);
  console.log('1부 통과: .reg 파일 해석·KeyMapping 표·프로젝트 찾기·입력 오류');

  // ── 2부: 실제 레지스트리 ──
  let imported = process.platform === 'win32';
  let skipReason = 'Windows 아님';
  if (imported) {
    try {
      execFileSync('reg', ['import', regFile], { stdio: 'pipe', windowsHide: true });
    } catch (error) {
      imported = false;
      skipReason = `reg import 실패(레지스트리 쓰기 권한 없음 등): ${String(error.stderr || error.message).trim()}`;
    }
  }
  if (imported) {
    checkValues([]);
    r = run('--company', COMPANY, '--product', 'Nope');
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /레지스트리 키 없음/);
    assert.match(r.out, /같은 위치\([^)]*\)의 키: Game Test/);
    console.log('2부 통과: 실제 레지스트리(reg export) 읽기');
  } else {
    console.log(`2부 건너뜀: ${skipReason}`);
  }
  console.log('unity-prefs-read 테스트 통과');
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  if (process.platform === 'win32') {
    for (const key of [`HKCU\\Software\\Unity\\UnityEditor\\${COMPANY}`, `HKCU\\Software\\${COMPANY}`]) {
      spawnSync('reg', ['delete', key, '/f'], { stdio: 'ignore', windowsHide: true });
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
