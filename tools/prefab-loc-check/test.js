// prefab-loc-check 테스트: node tools/prefab-loc-check/test.js (종료 코드 0 이면 통과)
// 임시 폴더에 가짜 Unity 프로젝트(스크립트 .meta, 3단 중첩 프리팹, 로컬라이징 CSV)를 만들어 출력 줄과 종료 코드를 확인
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefab-loc-check-test-'));
const proj = path.join(dir, 'Proj');
const tmp = path.join(dir, 'tmp'); // guid 색인 캐시를 테스트 폴더에 둠
const at = (rel) => path.join(proj, rel);
const write = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
const meta = (rel, guid) => write(`${rel}.meta`, `fileFormatVersion: 2\nguid: ${guid}\n`);
fs.mkdirSync(at('ProjectSettings'), { recursive: true });
fs.mkdirSync(tmp);

const MASK = (1n << 63n) - 1n;
const nested = (inst, src) => ((BigInt(inst) ^ BigInt(src)) & MASK).toString();
const G = { tmpExt: 'a'.repeat(32), childView: 'b'.repeat(32), outerView: 'c'.repeat(32), tmp: 'd'.repeat(32), child: '1'.repeat(32), outer: '2'.repeat(32), grand: '3'.repeat(32), clean: '4'.repeat(32) };

// ---- YAML 조각 ----
const HEAD = '%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n';
const go = (id, name, comps) => `--- !u!1 &${id}\nGameObject:\n  m_ObjectHideFlags: 0\n  m_Component:\n${comps.map((c) => `  - component: {fileID: ${c}}`).join('\n')}\n  m_Layer: 5\n  m_Name: ${name}\n  m_IsActive: 1\n`;
const rt = (id, goId, father, children = []) => `--- !u!224 &${id}\nRectTransform:\n  m_GameObject: {fileID: ${goId}}\n  m_Children:${children.length ? `\n${children.map((c) => `  - {fileID: ${c}}`).join('\n')}` : ' []'}\n  m_Father: {fileID: ${father}}\n`;
const mb = (id, goId, guid, fields = '') => `--- !u!114 &${id}\nMonoBehaviour:\n  m_GameObject: {fileID: ${goId}}\n  m_Enabled: 1\n  m_Script: {fileID: 11500000, guid: ${guid}, type: 3}\n  m_Name: \n${fields}`;
// textLine 은 "  m_text: ..." 줄(여러 줄 가능), key 가 null 이면 m_StringKey 필드 없음(일반 TMP)
const text = (id, goId, textLine, key = '', guid = G.tmpExt) => mb(id, goId, guid, `  m_text: ${textLine}\n  m_isRightToLeft: 0\n  m_fontSize: 24\n${key === null ? '' : `  m_FontSizeType: 0\n  m_StringKey: ${key}\n  m_FontTableIndex: 0\n`}`);
const stripped = (cls, type, id, srcId, guid, inst) => `--- !u!${cls} &${id} stripped\n${type}:\n  m_CorrespondingSourceObject: {fileID: ${srcId}, guid: ${guid},\n    type: 3}\n  m_PrefabInstance: {fileID: ${inst}}\n  m_PrefabAsset: {fileID: 0}\n`;
const mod = (target, guid, prop, value) => `    - target: {fileID: ${target}, guid: ${guid},\n        type: 3}\n      propertyPath: ${prop}\n      value: ${value}\n      objectReference: {fileID: 0}\n`;
const instance = (id, parent, guid, mods) => `--- !u!1001 &${id}\nPrefabInstance:\n  m_ObjectHideFlags: 0\n  serializedVersion: 2\n  m_Modification:\n    serializedVersion: 3\n    m_TransformParent: {fileID: ${parent}}\n    m_Modifications:\n${mods.join('')}    m_RemovedComponents: []\n    m_AddedGameObjects: []\n  m_SourcePrefab: {fileID: 100100000, guid: ${guid}, type: 3}\n`;

// ---- 스크립트 meta ----
for (const [name, guid] of [['TextMeshProExtensions', G.tmpExt], ['ChildView', G.childView], ['OuterView', G.outerView]]) {
  write(`Assets/Scripts/${name}.cs`, '');
  meta(`Assets/Scripts/${name}.cs`, guid);
}

// Child.prefab: 루트 ChildRoot(ChildView._label → Label 텍스트), Label 텍스트는 키 없이 "이름"
write('Assets/UI/Child.prefab', HEAD
  + go(100, 'ChildRoot', [200, 300]) + rt(200, 100, 0, [201]) + mb(300, 100, G.childView, '  _label: {fileID: 301}\n')
  + go(101, 'Label', [201, 301]) + rt(201, 101, 200) + text(301, 101, '"\\uC774\\uB984"'));
meta('Assets/UI/Child.prefab', G.child);

// Outer.prefab: 직접 텍스트 6개 + Child 인스턴스 2개(이름 바꿔 글자 덮어쓰기 / 표에 없는 키 덮어쓰기)
write('Assets/UI/Outer.prefab', HEAD
  + go(1, 'Outer', [2, 3]) + rt(2, 1, 0, [4, 21, 23, 25, 27, 29, 31])
  + mb(3, 1, G.outerView, '  m_Texts:\n  - {fileID: 11}\n  - {fileID: 12}\n  _childLabel: {fileID: 70}\n  _panel: {fileID: 4}\n')
  + go(10, 'Panel', [4]) + rt(4, 10, 2, [60, 61])
  + go(20, 'Title', [21, 11]) + rt(21, 20, 2) + text(11, 20, '"\\uC218\\uC9D1\n    \\uD488"')
  + go(22, 'Keyed', [23, 12]) + rt(23, 22, 2) + text(12, 22, '"\\uC218\\uC9D1"', 'Collect_001')
  + go(24, 'Missing', [25, 13]) + rt(25, 24, 2) + text(13, 24, 'Missing text', 'Collect_999')
  + go(26, 'Number', [27, 14]) + rt(27, 26, 2) + text(14, 26, '999,999')
  + go(28, 'Sprite', [29, 15]) + rt(29, 28, 2) + text(15, 28, '<sprite=3> 12')
  + go(30, 'Plain', [31, 16]) + rt(31, 30, 2) + text(16, 30, "'It''s'", null, G.tmp)
  + instance(40, 4, G.child, [mod(100, G.child, 'm_Name', 'Renamed'), mod(301, G.child, 'm_text', '"\\uC0C8 \\uAE00"')])
  + stripped(224, 'RectTransform', 60, 200, G.child, 40)
  + stripped(114, 'MonoBehaviour', 70, 301, G.child, 40)
  + instance(41, 4, G.child, [mod(301, G.child, 'm_StringKey', 'Collect_888')])
  + stripped(224, 'RectTransform', 61, 200, G.child, 41));
meta('Assets/UI/Outer.prefab', G.outer);

// Grand.prefab: Outer 안의 중첩 Label(2단 아래)을 다시 덮어씀
write('Assets/UI/Deep/Grand.prefab', HEAD
  + go(1, 'Grand', [2]) + rt(2, 1, 0, [600])
  + instance(500, 2, G.outer, [mod(nested(40, 301), G.outer, 'm_text', 'Deep')])
  + stripped(224, 'RectTransform', 600, 2, G.outer, 500));
meta('Assets/UI/Deep/Grand.prefab', G.grand);

// Clean.prefab: 표에 있는 키만
write('Assets/Clean/Clean.prefab', HEAD + go(1, 'Clean', [2, 3]) + rt(2, 1, 0) + text(3, 1, 'x', 'Collect_002'));
meta('Assets/Clean/Clean.prefab', G.clean);

// 표: BOM, 따옴표 안 줄바꿈·쉼표·"" 이스케이프
write('Assets/DataTable/CSV/LocalizingTextTable.csv', '﻿﻿StringKey,Text\r\n"Collect_002","여러\r\n줄"\r\n"Collect_001","수집, ""품"""\r\n"Text","x"\r\n');

const run = (...args) => {
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8', env: { ...process.env, TMP: tmp, TEMP: tmp, TMPDIR: tmp } });
  return { code: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.split(/\r?\n/).map((l) => l.trim()) };
};
const has = (r, line) => assert.ok(r.lines.includes(line), `줄 없음: ${line}\n--- 출력 ---\n${r.out}${r.err}`);

try {
  // 1. Outer: 직접 텍스트 + 중첩 덮어쓰기
  let r = run(at('Assets/UI/Outer.prefab'));
  assert.equal(r.code, 1, r.out + r.err);
  has(r, '== Assets/UI/Outer.prefab — 텍스트 8 · 키 없는 글자 3 · 표에 없는 키 2');
  has(r, '키 없는 글자  Outer/Title  "수집 품"  참조 OuterView.m_Texts');
  has(r, '표에 없는 키  Outer/Missing  Collect_999  "Missing text"  참조 없음');
  has(r, '키 없는 글자  Outer/Plain  "It\'s"  참조 없음  (m_StringKey 필드 없음: TMP)');
  has(r, '키 없는 글자  Outer/Panel/Renamed/Label  "새 글"  참조 ChildView._label, OuterView._childLabel  (중첩 Child.prefab 덮어쓰기)');
  has(r, '표에 없는 키  Outer/Panel/ChildRoot/Label  Collect_888  "이름"  참조 ChildView._label  (중첩 Child.prefab 덮어쓰기)');
  has(r, '중첩 프리팹(원본 값은 따로 검사): Child.prefab');
  has(r, '합계: 프리팹 1 · 키 없는 글자 3 (그중 참조됨 2) · 표에 없는 키 2');
  assert.ok(!/Keyed|Number|Sprite/.test(r.out), `걸러야 할 텍스트가 나옴\n${r.out}`);

  // 2. Grand: 2단 아래 중첩 텍스트 덮어쓰기 (경로·참조가 안쪽 단계까지 이어짐)
  r = run(at('Assets/UI/Deep/Grand.prefab'));
  assert.equal(r.code, 1, r.out + r.err);
  has(r, '키 없는 글자  Grand/Outer/Panel/Renamed/Label  "Deep"  참조 ChildView._label, OuterView._childLabel  (중첩 Outer.prefab 덮어쓰기)');
  has(r, '합계: 프리팹 1 · 키 없는 글자 1 (그중 참조됨 1) · 표에 없는 키 0');

  // 3. 폴더 입력: UI 아래 프리팹 3개 (Child 단독은 원본 "이름" 보고)
  r = run(at('Assets/UI'));
  assert.equal(r.code, 1, r.out + r.err);
  has(r, '키 없는 글자  ChildRoot/Label  "이름"  참조 ChildView._label');
  has(r, '합계: 프리팹 3 · 키 없는 글자 5 (그중 참조됨 4) · 표에 없는 키 2');

  // 4. 문제 없는 프리팹 → 0 (여러 줄 CSV 다음 행의 키도 읽힘)
  r = run(at('Assets/Clean/Clean.prefab'));
  assert.equal(r.code, 0, r.out + r.err);
  has(r, '== Assets/Clean/Clean.prefab — 텍스트 1 · 키 없는 글자 0 · 표에 없는 키 0');

  // 5. --table 로 다른 표 지정 → Collect_002 가 없어 표에 없는 키
  write('Other.csv', 'StringKey,Text\n"Collect_001","a"\n');
  r = run(at('Assets/Clean/Clean.prefab'), '--table', at('Other.csv'));
  assert.equal(r.code, 1, r.out + r.err);
  has(r, '표에 없는 키  Clean  Collect_002  "x"  참조 없음');

  // 6. 입력 오류 → 2
  assert.equal(run().code, 2);
  assert.equal(run(at('Assets/Nope.prefab')).code, 2);
  assert.equal(run(at('Assets/Clean/Clean.prefab'), '--table', at('Nope.csv')).code, 2);
  assert.equal(run(at('Assets/Clean/Clean.prefab'), '--bad').code, 2);
  console.log('prefab-loc-check 테스트 통과');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
