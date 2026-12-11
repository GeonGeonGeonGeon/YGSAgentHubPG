// prefab-stripped-ref 테스트: node tools/prefab-stripped-ref/test.js (종료 코드 0 이면 통과)
// 임시 폴더에 가짜 Unity 프로젝트(Inner ⊂ Child ⊂ Parent 중첩 프리팹, CRLF)를 만들어 add·check 출력과 파일 내용을 확인
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefab-stripped-ref-test-'));
const proj = path.join(dir, 'Proj');
const tmp = path.join(dir, 'tmp'); // guid 색인 캐시를 테스트 폴더에 둠
const at = (rel) => path.join(proj, rel);
const write = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
fs.mkdirSync(at('ProjectSettings'), { recursive: true });
fs.mkdirSync(tmp);

const MASK = (1n << 63n) - 1n;
const xor = (a, b) => ((BigInt(a) ^ BigInt(b)) & MASK).toString();
const G = { view: 'a'.repeat(32), label: 'b'.repeat(32), inner: '1'.repeat(32), child: '2'.repeat(32), parent: '3'.repeat(32) };

// ---- YAML 조각 ----
const HEAD = '%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n';
const go = (id, name, comps) => `--- !u!1 &${id}\nGameObject:\n  m_Component:\n${comps.map((c) => `  - component: {fileID: ${c}}`).join('\n')}\n  m_Name: ${name}\n`;
const rt = (id, goId, father) => `--- !u!224 &${id}\nRectTransform:\n  m_GameObject: {fileID: ${goId}}\n  m_Father: {fileID: ${father}}\n`;
const mb = (id, goId, guid, fields = '') => `--- !u!114 &${id}\nMonoBehaviour:\n  m_GameObject: {fileID: ${goId}}\n  m_Enabled: 1\n  m_Script: {fileID: 11500000, guid: ${guid}, type: 3}\n  m_Name: \n${fields}`;
const stripped = (cls, type, id, srcId, guid, inst) => `--- !u!${cls} &${id} stripped\n${type}:\n  m_CorrespondingSourceObject: {fileID: ${srcId}, guid: ${guid},\n    type: 3}\n  m_PrefabInstance: {fileID: ${inst}}\n  m_PrefabAsset: {fileID: 0}\n`;
const instance = (id, parent, guid, name) => `--- !u!1001 &${id}\nPrefabInstance:\n  m_Modification:\n    m_TransformParent: {fileID: ${parent}}\n    m_Modifications:\n    - target: {fileID: 100, guid: ${guid},\n        type: 3}\n      propertyPath: m_Name\n      value: ${name}\n      objectReference: {fileID: 0}\n    m_RemovedComponents: []\n  m_SourcePrefab: {fileID: 100100000, guid: ${guid}, type: 3}\n`;
const crlf = (text) => text.replace(/\n/g, '\r\n');

// Inner.prefab: Label(GameObject 500) + 라벨 스크립트 501
write('Assets/UI/Inner.prefab', HEAD + go(500, 'Label', [502, 501]) + rt(502, 500, 0) + mb(501, 500, G.label));
write('Assets/UI/Inner.prefab.meta', `fileFormatVersion: 2\nguid: ${G.inner}\n`);
// Child.prefab: 루트 100(RectTransform 200, ChildView 300) + Inner 인스턴스 600
write('Assets/UI/Child.prefab', HEAD + go(100, 'ChildRoot', [200, 300]) + rt(200, 100, 0) + mb(300, 100, G.view)
  + instance(600, 200, G.inner, 'Inner') + stripped(224, 'RectTransform', xor(600, 502), 502, G.inner, 600));
write('Assets/UI/Child.prefab.meta', `fileFormatVersion: 2\nguid: ${G.child}\n`);
// Parent.prefab(CRLF): 루트 1 + Child 인스턴스 40·41, 40 의 RectTransform stripped 는 이미 있음
const PARENT = 'Assets/UI/Parent.prefab';
const parentText = crlf(HEAD + go(1, 'Parent', [2, 3]) + rt(2, 1, 0) + mb(3, 1, G.view, '  _item: {fileID: 0}\n')
  + instance(40, 2, G.child, 'Item_1') + stripped(224, 'RectTransform', xor(40, 200), 200, G.child, 40)
  + instance(41, 2, G.child, 'Item_2') + go(50, 'Tail', [51]) + rt(51, 50, 2));
write(PARENT, parentText);
write(`${PARENT}.meta`, `fileFormatVersion: 2\nguid: ${G.parent}\n`);

const run = (...args) => {
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8', env: { ...process.env, TMP: tmp, TEMP: tmp, TMPDIR: tmp } });
  return { code: r.status, out: r.stdout + r.stderr };
};
const read = () => fs.readFileSync(at(PARENT), 'utf8');
const headers = (text) => text.split(/\r?\n/).filter((l) => l.startsWith('--- ')).map((l) => l.slice(4));

try {
  // 1) 미리보기는 파일을 쓰지 않음
  let r = run('add', at(PARENT), '--instance', '40', '--instance', '41', '--source', '300', '--dry-run');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, new RegExp(`추가 예정: &${xor(40, 300)} stripped`));
  assert.equal(read(), parentText);

  // 2) 두 인스턴스에 ChildView 스크립트 stripped 추가 (같은 인스턴스 stripped 뒤, CRLF 유지, m_Script 는 원본 값)
  r = run('add', at(PARENT), '--instance', '40', '--instance', '41', '--source', '300', '--script', G.view);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /완료: 2개 추가.*검사 문제 0건/);
  let text = read();
  assert.ok(!/[^\r]\n/.test(text), 'CRLF 유지');
  const order = headers(text);
  const idx = (h) => order.indexOf(h);
  assert.equal(idx(`!u!114 &${xor(40, 300)} stripped`), idx(`!u!224 &${xor(40, 200)} stripped`) + 1);
  assert.equal(idx(`!u!114 &${xor(41, 300)} stripped`), idx('!u!1001 &41') + 1);
  assert.equal(idx('!u!1 &50'), idx(`!u!114 &${xor(41, 300)} stripped`) + 1);
  assert.ok(text.includes(crlf(`--- !u!114 &${xor(41, 300)} stripped\nMonoBehaviour:\n  m_CorrespondingSourceObject: {fileID: 300, guid: ${G.child},\n    type: 3}\n  m_PrefabInstance: {fileID: 41}\n  m_PrefabAsset: {fileID: 0}\n  m_GameObject: {fileID: 0}\n  m_Enabled: 1\n  m_EditorHideFlags: 0\n  m_Script: {fileID: 11500000, guid: ${G.view}, type: 3}\n  m_Name: \n  m_EditorClassIdentifier: \n--- !u!1 &50\n`)));

  // 3) 다시 실행하면 이미 있음, 파일 그대로
  r = run('add', at(PARENT), '--instance', '41', '--source', '300');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /이미 있음: &/);
  assert.equal(read(), text);

  // 4) 원본 안의 중첩 인스턴스(Inner) 오브젝트: Child 기준 fileID = 600 ^ 501 → 원본 블록 MonoBehaviour(라벨 스크립트)
  const nestedSrc = xor(600, 501);
  r = run('add', at(PARENT), '--instance', '41', '--source', nestedSrc);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, new RegExp(`추가: &${xor(41, nestedSrc)} stripped .*MonoBehaviour\\(!u!114\\) 원본 Child\\.prefab ${nestedSrc} \\(= Inner\\.prefab 501\\) 스크립트 ${G.label}`));
  text = read();

  // 5) 입력 오류: 스크립트 불일치·없는 인스턴스(목록 출력)·원본에 없는 fileID·인자 누락 → 2, 파일 그대로
  r = run('add', at(PARENT), '--instance', '40', '--source', '200', '--script', G.label);
  assert.equal(r.code, 2, r.out);
  r = run('add', at(PARENT), '--instance', '99', '--source', '300');
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /있는 인스턴스:\s+40 Item_1 ← Child\.prefab\s+41 Item_2 ← Child\.prefab/);
  r = run('add', at(PARENT), '--instance', '40', '--source', '777');
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /fileID 777 가 없습니다/);
  r = run('add', at(PARENT), '--source', '300');
  assert.equal(r.code, 2, r.out);
  assert.equal(read(), text);

  // 6) check: 추가 결과·원본 프리팹은 정상, 고장 난 프리팹은 문제 종류마다 보고하고 종료 0
  write('Assets/UI/Broken/Broken.prefab', HEAD + go(1, 'Broken', [2, 3]) + rt(2, 1, 0) + mb(3, 1, G.view, '  _a: {fileID: 9999}\n  _b: {fileID: 0}\n')
    + go(3, 'Dup', [])
    + instance(40, 2, G.child, 'Item')
    + stripped(114, 'MonoBehaviour', 12345, 300, G.child, 40)
    + stripped(114, 'MonoBehaviour', xor(40, 888), 888, G.child, 40)
    + stripped(224, 'RectTransform', xor(40, 200), 200, G.inner, 40));
  r = run('check', at('Assets/UI'));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /정상 .*Parent\.prefab \(블록 \d+, stripped 4\)/);
  assert.match(r.out, /정상 .*Child\.prefab/);
  assert.match(r.out, /문제 5건 .*Broken\.prefab/);
  assert.match(r.out, /중복 fileID &3: \d+줄·\d+줄/);
  assert.match(r.out, /없는 참조 \d+줄: _a: \{fileID: 9999\}/);
  assert.match(r.out, new RegExp(`XOR 불일치 &12345 .*= ${xor(40, 300)}`));
  assert.match(r.out, /원본에 없음 &\d+ .*Child\.prefab\(중첩 원본 포함\)에 fileID 888 없음/);
  assert.match(r.out, new RegExp(`원본 guid 불일치 &${xor(40, 200)} .*${G.inner} ≠ 인스턴스 m_SourcePrefab ${G.child}`));
  assert.match(r.out, /요약: 파일 4개 중 문제 있는 파일 1개, 문제 5건/);

  r = run('check', at('Assets/UI/없음.prefab'));
  assert.equal(r.code, 2, r.out);
  r = run('nope');
  assert.equal(r.code, 2, r.out);
  console.log('prefab-stripped-ref 테스트 통과');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
