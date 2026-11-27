// prefab-dump 테스트: node tools/prefab-dump/test.js (종료 코드 0 이면 통과)
// 임시 폴더에 가짜 Unity 프로젝트(스크립트·dll .meta, 3단 중첩 프리팹, 씬)를 만들어 출력 줄을 확인
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefab-dump-test-'));
const proj = path.join(dir, 'Proj');
const tmp = path.join(dir, 'tmp'); // 실행 중 os.tmpdir() → guid 색인 캐시를 테스트 폴더에 둠
const at = (rel) => path.join(proj, rel);
const write = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
const meta = (rel, guid) => write(`${rel}.meta`, `fileFormatVersion: 2\nguid: ${guid}\nMonoImporter:\n`);
fs.mkdirSync(at('ProjectSettings'), { recursive: true });
fs.mkdirSync(tmp);

const MASK = (1n << 63n) - 1n;
const n = (inst, src) => ((BigInt(inst) ^ BigInt(src)) & MASK).toString();
const G = { view: 'a'.repeat(32), other: 'b'.repeat(32), dll: 'd'.repeat(32), child: 'c'.repeat(32), grand: '1'.repeat(32), missing: 'e'.repeat(32) };

// ---- YAML 조각 ----
const HEAD = '%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n';
const go = (id, name, comps, active = 1) => `--- !u!1 &${id}\nGameObject:\n  m_ObjectHideFlags: 0\n  serializedVersion: 6\n  m_Component:\n${comps.map((c) => `  - component: {fileID: ${c}}`).join('\n')}\n  m_Layer: 5\n  m_Name: ${name}\n  m_TagString: Untagged\n  m_IsActive: ${active}\n`;
const rt = (id, goId, father, children = []) => `--- !u!224 &${id}\nRectTransform:\n  m_ObjectHideFlags: 0\n  m_GameObject: {fileID: ${goId}}\n  m_LocalScale: {x: 1, y: 1, z: 1}\n  m_Children:${children.length ? `\n${children.map((c) => `  - {fileID: ${c}}`).join('\n')}` : ' []'}\n  m_Father: {fileID: ${father}}\n  m_SizeDelta: {x: 100, y: 100}\n`;
const mb = (id, goId, guid, { enabled = 1, fileId = 11500000 } = {}) => `--- !u!114 &${id}\nMonoBehaviour:\n  m_ObjectHideFlags: 0\n  m_GameObject: {fileID: ${goId}}\n  m_Enabled: ${enabled}\n  m_Script: {fileID: ${fileId}, guid: ${guid}, type: 3}\n  m_Name: \n  _target: {fileID: 0}\n`;
const cr = (id, goId) => `--- !u!222 &${id}\nCanvasRenderer:\n  m_ObjectHideFlags: 0\n  m_GameObject: {fileID: ${goId}}\n  m_CullTransparentMesh: 1\n`;
const mod = (target, guid, prop, value) => `    - target: {fileID: ${target}, guid: ${guid},\n        type: 3}\n      propertyPath: ${prop}\n      value: ${value}\n      objectReference: {fileID: 0}\n`;
const inst = (id, parent, guid, mods, removed = []) => `--- !u!1001 &${id}\nPrefabInstance:\n  m_ObjectHideFlags: 0\n  serializedVersion: 2\n  m_Modification:\n    serializedVersion: 3\n    m_TransformParent: {fileID: ${parent}}\n    m_Modifications:\n${mods.join('')}    m_RemovedComponents:${removed.length ? `\n${removed.map((r) => `    - {fileID: ${r}, guid: ${guid},\n        type: 3}`).join('\n')}` : ' []'}\n    m_RemovedGameObjects: []\n    m_AddedGameObjects: []\n    m_AddedComponents: []\n  m_SourcePrefab: {fileID: 100100000, guid: ${guid}, type: 3}\n`;
const stripped = (cls, type, id, source, guid, instId) => `--- !u!${cls} &${id} stripped\n${type}:\n  m_CorrespondingSourceObject: {fileID: ${source}, guid: ${guid},\n    type: 3}\n  m_PrefabInstance: {fileID: ${instId}}\n  m_PrefabAsset: {fileID: 0}\n`;

// ---- 가짜 프로젝트 ----
meta('Assets/Scripts/MyView.cs', G.view);
meta('Assets/Scripts/Other.cs', G.other);
meta('Assets/Plugins/Lib.dll', G.dll);
meta('Assets/Grand.prefab', G.grand);
meta('Assets/Child.prefab', G.child);
// Grand: Gem(Other)
write('Assets/Grand.prefab', HEAD + go(200, 'Gem', [201, 202]) + rt(201, 200, 0) + mb(202, 200, G.other));
// Child: ChildRoot(MyView) / Icon(Other) / Grand 인스턴스 7000(Gem 의 Other 끔), Label(off, Other)
write('Assets/Child.prefab', HEAD
  + go(100, 'ChildRoot', [101, 102]) + rt(101, 100, 0, [111, 121]) + mb(102, 100, G.view)
  + go(110, 'Icon', [111, 112]) + rt(111, 110, 101, [n(7000, 201)]) + mb(112, 110, G.other)
  + go(120, 'Label', [121, 122], 0) + rt(121, 120, 101) + mb(122, 120, G.other)
  + inst(7000, 111, G.grand, [mod(202, G.grand, 'm_Enabled', 0)])
  + stripped(224, 'RectTransform', n(7000, 201), 201, G.grand, 7000));
// Parent: Window(MyView, 스크립트 없음, dll) / Bg(off) / Child 인스턴스 9000 + 추가 GameObject Extra(Icon 아래)·추가 컴포넌트 Other(루트)
write('Assets/UI/Parent.prefab', HEAD
  + go(1, 'Window', [2, 4, 3, 5, 6]) + rt(2, 1, 0, [11, n(9000, 101)]) + mb(3, 1, G.view) + cr(4, 1)
  + mb(5, 1, G.missing) + mb(6, 1, G.dll, { fileId: 12345 })
  + go(10, 'Bg', [11], 0) + rt(11, 10, 2)
  + inst(9000, 2, G.child, [
    mod(100, G.child, 'm_Name', 'SlotA'), mod(100, G.child, 'm_IsActive', 0), mod(110, G.child, 'm_IsActive', 0),
    mod(102, G.child, 'm_Enabled', 0), mod(n(7000, 200), G.child, 'm_Name', "'Gem X'"), mod(101, G.child, 'm_SizeDelta.x', 90),
  ], [122])
  + stripped(224, 'RectTransform', n(9000, 101), 101, G.child, 9000)
  + stripped(224, 'RectTransform', n(9000, 111), 111, G.child, 9000)
  + stripped(1, 'GameObject', n(9000, 100), 100, G.child, 9000)
  + go(50, 'Extra', [51]) + rt(51, 50, n(9000, 111))
  + mb(60, n(9000, 100), G.other));
// 씬: SceneRoots 순서(A, B, Grand 인스턴스)가 파일 순서와 다름
write('Assets/Main.unity', `${HEAD}${go(300, 'B', [301])}${rt(301, 300, 0)}${go(310, 'A', [311])}${rt(311, 310, 0)}`
  + inst(8000, 0, G.grand, []) + stripped(224, 'RectTransform', n(8000, 201), 201, G.grand, 8000)
  + `--- !u!1660057539 &9223372036854775807\nSceneRoots:\n  m_ObjectHideFlags: 0\n  m_Roots:\n  - {fileID: 311}\n  - {fileID: 301}\n  - {fileID: ${n(8000, 201)}}\n`);
write('Assets/NotYaml.prefab', 'binary?');

function run(...args) {
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8', env: { ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp } });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, lines: r.stdout.split(/\r?\n/) };
}
const has = (r, line) => assert.ok(r.lines.includes(line), `줄 없음: ${line}\n--- 출력 ---\n${r.out}`);
const PARENT = at('Assets/UI/Parent.prefab');
const SLOT = `SlotA (off) &${n(9000, 100)} [프리팹 Assets/Child.prefab · 인스턴스 &9000 · 수정 6] : MyView#${n(9000, 102)}(off), +Other#60`;

const tests = {
  '기본: 계층·꺼짐·스크립트 이름·dll·없는 스크립트, 중첩 프리팹은 한 줄 + 추가 오브젝트 원본 위치'() {
    const r = run(PARENT);
    assert.equal(r.code, 0, r.out);
    has(r, '# Assets/UI/Parent.prefab (오브젝트 4개)');
    has(r, `Window &1 : MyView#3, Missing(${G.missing})#5, Lib.dll:12345#6`);
    has(r, '  Bg (off) &10');
    has(r, `  ${SLOT}`);
    has(r, '    + Extra &50 (원본 Icon 아래)');
    assert.doesNotMatch(r.out, /Icon \(off\) &/);
  },
  '--expand: 원본 펼침, 이름·활성·켜짐 수정, 2단 중첩 fileID·수정, 제거 컴포넌트, 추가 오브젝트 위치'() {
    const r = run(PARENT, '--expand');
    assert.equal(r.code, 0, r.out);
    has(r, `  ${SLOT}`);
    has(r, `    Icon (off) &${n(9000, 110)} : Other#${n(9000, 112)}`);
    has(r, `      Gem X &${n(9000, n(7000, 200))} [프리팹 Assets/Grand.prefab · 인스턴스 &${n(9000, 7000)} · 수정 1] : Other#${n(9000, n(7000, 202))}(off)`);
    has(r, '      + Extra &50');
    has(r, `    Label (off) &${n(9000, 120)}`);
    assert.ok(r.lines.indexOf('      + Extra &50') > r.lines.findIndex((l) => l.includes('Gem X')), 'Extra 는 Icon 의 원래 자식 뒤');
  },
  '--sub: GameObject 이름·fileID·컴포넌트 이름으로 하위 트리와 경로'() {
    let r = run(PARENT, '--expand', '--sub', 'Icon');
    assert.equal(r.code, 0, r.out);
    has(r, '## Window/SlotA/Icon');
    has(r, `Icon (off) &${n(9000, 110)} : Other#${n(9000, 112)}`);
    has(r, '  + Extra &50');
    assert.doesNotMatch(r.out, /Label|Bg/);
    r = run(PARENT, '--sub', '10');
    has(r, '## Window/Bg');
    has(r, 'Bg (off) &10');
    r = run(PARENT, '--sub', 'Lib.dll:12345');
    has(r, '## Window');
    // MonoBehaviour 가 아닌 컴포넌트 fileID (CanvasRenderer 4, 숨긴 RectTransform 2, 펼친 중첩 RectTransform)
    for (const [args, header] of [[['--all', '--sub', '4'], '## Window'], [['--sub', '2'], '## Window'], [['--expand', '--sub', n(9000, 121)], '## Window/SlotA/Label']]) {
      r = run(PARENT, ...args);
      assert.equal(r.code, 0, r.out);
      has(r, header);
    }
    // 제거된 컴포넌트(Label 의 Other 122)는 찾지 않음
    assert.equal(run(PARENT, '--expand', '--sub', n(9000, 122)).code, 1);
  },
  '--mods: 인스턴스 수정 목록 (대상 이름·컴포넌트 종류)'() {
    const r = run(PARENT, '--mods');
    assert.equal(r.code, 0, r.out);
    has(r, '    · ChildRoot.m_Name = SlotA');
    has(r, '    · Icon.m_IsActive = 0');
    has(r, '    · ChildRoot(MyView).m_Enabled = 0');
    has(r, '    · ChildRoot(RectTransform).m_SizeDelta.x = 90');
  },
  '--all: Transform·CanvasRenderer 표시'() {
    const r = run(PARENT, '--all');
    has(r, `Window &1 : RectTransform, CanvasRenderer, MyView#3, Missing(${G.missing})#5, Lib.dll:12345#6`);
  },
  '씬: SceneRoots 순서, 루트 프리팹 인스턴스'() {
    const r = run(at('Assets/Main.unity'));
    assert.equal(r.code, 0, r.out);
    const order = ['A &310', 'B &300', `Gem &${n(8000, 200)} [프리팹 Assets/Grand.prefab · 인스턴스 &8000 · 수정 0] : Other#${n(8000, 202)}`].map((l) => r.lines.indexOf(l));
    assert.ok(order.every((i, k) => i >= 0 && (k === 0 || i > order[k - 1])), r.out);
  },
  '스크립트 이름이 바뀌면 캐시를 다시 훑음'() {
    run(PARENT);
    fs.renameSync(at('Assets/Scripts/MyView.cs.meta'), at('Assets/Scripts/Renamed.cs.meta'));
    const r = run(PARENT);
    has(r, `Window &1 : Renamed#3, Missing(${G.missing})#5, Lib.dll:12345#6`);
  },
  '입력 오류·일치 없음 종료 코드'() {
    assert.equal(run().code, 2);
    assert.equal(run(PARENT, '--bad').code, 2);
    assert.equal(run(at('Assets/none.prefab')).code, 2);
    const notYaml = run(at('Assets/NotYaml.prefab'));
    assert.equal(notYaml.code, 2);
    assert.match(notYaml.out, /텍스트 YAML 이 아닙니다/);
    const none = run(PARENT, '--sub', 'Nothing');
    assert.equal(none.code, 1);
    assert.match(none.out, /일치하는 GameObject 없음/);
  },
};

let failed = 0;
for (const [name, test] of Object.entries(tests)) {
  try {
    test();
    console.log(`통과: ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`실패: ${name}\n${error.message}`);
  }
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `${failed}개 실패` : '모두 통과');
process.exit(failed ? 1 : 0);
