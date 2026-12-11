// prefab-ref-check 테스트: node tools/prefab-ref-check/test.js (종료 코드 0 이면 통과)
// 임시 폴더에 가짜 Unity 프로젝트(스크립트 .meta, 중첩 원본 프리팹, 정상·고장 프리팹)를 만들어 출력 줄과 종료 코드를 확인
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefab-ref-check-test-'));
const proj = path.join(dir, 'Proj');
const tmp = path.join(dir, 'tmp'); // 실행 중 os.tmpdir() → guid 색인 캐시를 테스트 폴더에 둠
const at = (rel) => path.join(proj, rel);
const write = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
const meta = (rel, guid) => {
  if (!fs.existsSync(at(rel))) write(rel, ''); // 원본 없는 .meta 는 Unity 에서도 없는 에셋
  write(`${rel}.meta`, `fileFormatVersion: 2\nguid: ${guid}\nMonoImporter:\n`);
};
fs.mkdirSync(at('ProjectSettings'), { recursive: true });
fs.mkdirSync(tmp);

const MASK = (1n << 63n) - 1n;
const n = (inst, src) => ((BigInt(inst) ^ BigInt(src)) & MASK).toString();
const G = { view: 'a'.repeat(32), child: 'c'.repeat(32), grand: '1'.repeat(32), sprite: '5'.repeat(32), missing: 'e'.repeat(32), later: '7'.repeat(32), model: '8'.repeat(32), variant: '9'.repeat(32) };

// ---- YAML 조각 ----
const HEAD = '%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n';
const go = (id, name, comps) => `--- !u!1 &${id}\nGameObject:\n  m_ObjectHideFlags: 0\n  serializedVersion: 6\n  m_Component:\n${comps.map((c) => `  - component: {fileID: ${c}}`).join('\n')}\n  m_Layer: 5\n  m_Name: ${name}\n  m_IsActive: 1\n`;
const rt = (id, goId, father, children = []) => `--- !u!224 &${id}\nRectTransform:\n  m_ObjectHideFlags: 0\n  m_GameObject: {fileID: ${goId}}\n  m_Children:${children.length ? `\n${children.map((c) => `  - {fileID: ${c}}`).join('\n')}` : ' []'}\n  m_Father: {fileID: ${father}}\n`;
const mb = (id, goId, guid, extra = '') => `--- !u!114 &${id}\nMonoBehaviour:\n  m_ObjectHideFlags: 0\n  m_GameObject: {fileID: ${goId}}\n  m_Enabled: 1\n  m_Script: {fileID: 11500000, guid: ${guid}, type: 3}\n  m_Name: \n${extra}`;
const mod = (target, guid, prop, value, objRef = '{fileID: 0}') => `    - target: {fileID: ${target}, guid: ${guid},\n        type: 3}\n      propertyPath: ${prop}\n      value: ${value}\n      objectReference: ${objRef}\n`;
const inst = (id, parent, guid, mods) => `--- !u!1001 &${id}\nPrefabInstance:\n  m_ObjectHideFlags: 0\n  serializedVersion: 2\n  m_Modification:\n    serializedVersion: 3\n    m_TransformParent: {fileID: ${parent}}\n    m_Modifications:\n${mods.join('')}    m_RemovedComponents: []\n    m_RemovedGameObjects: []\n    m_AddedGameObjects: []\n    m_AddedComponents: []\n  m_SourcePrefab: {fileID: 100100000, guid: ${guid}, type: 3}\n`;
const stripped = (cls, type, id, source, guid, instId) => `--- !u!${cls} &${id} stripped\n${type}:\n  m_CorrespondingSourceObject: {fileID: ${source}, guid: ${guid},\n    type: 3}\n  m_PrefabInstance: {fileID: ${instId}}\n  m_PrefabAsset: {fileID: 0}\n`;

// ---- 가짜 프로젝트 ----
meta('Assets/Scripts/MyView.cs', G.view);
write('Assets/Art/Icon.png', '');
meta('Assets/Art/Icon.png', G.sprite);
// Grand: Gem(RT 30, MyView 31)
write('Assets/Grand.prefab', HEAD + go(29, 'Gem', [30, 31]) + rt(30, 29, 0) + mb(31, 29, G.view));
meta('Assets/Grand.prefab', G.grand);
// Child: Slot(RT 20, MyView 21) + Grand 중첩(인스턴스 40, stripped RT 41)
write('Assets/Child.prefab', HEAD + go(19, 'Slot', [20, 21]) + rt(20, 19, 0, [41]) + mb(21, 19, G.view)
  + inst(40, 20, G.grand, [mod(29, G.grand, 'm_Name', 'Gem2')]) + stripped(224, 'RectTransform', 41, 30, G.grand, 40));
meta('Assets/Child.prefab', G.child);

// Good: Root(RT 2, MyView 3 → _target 은 stripped 중첩 컴포넌트, _icon 은 스프라이트) + Child 중첩(인스턴스 50)
// 수정 대상은 Child 자기 오브젝트(19)와 Child 안 Grand 오브젝트(n(40,29)) 모두 원본에 있음
const goodBody = go(1, 'Root', [2, 3]) + rt(2, 1, 0, [51])
  + mb(3, 1, G.view, `  _target: {fileID: 52}\n  _icon: {fileID: 21300000, guid: ${G.sprite}, type: 3}\n  _font: {fileID: 10102, guid: 0000000000000000e000000000000000, type: 0}\n`)
  + inst(50, 2, G.child, [mod(19, G.child, 'm_Name', 'Slot1'), mod(n(40, 29), G.child, 'm_IsActive', '0'), mod(21, G.child, '_target', '', '{fileID: 3}')])
  + stripped(224, 'RectTransform', 51, 20, G.child, 50) + stripped(114, 'MonoBehaviour', 52, 21, G.child, 50);
write('Assets/UI/Good.prefab', HEAD + goodBody);
// WarnOnly: 원본에 없는 수정 대상만 → 경고, 종료 0
write('Assets/UI/WarnOnly.prefab', HEAD + go(1, 'Root', [2]) + rt(2, 1, 0, [51])
  + inst(50, 2, G.child, [mod(777, G.child, 'm_Name', 'Old'), mod(777, G.child, 'm_IsActive', '1')]) + stripped(224, 'RectTransform', 51, 20, G.child, 50));
// Bad: 고장 모음
write('Assets/UI/Bad.prefab', HEAD
  + go(1, 'Root', [2, 3, 4]) + rt(2, 1, 0, [6, 51])
  + mb(3, 1, G.view, '  _target: {fileID: 999}\n  _list:\n  - {fileID: 2}\n  - {fileID: 888}\n')
  + mb(4, 1, G.missing)
  + go(5, 'Child', [6]) + rt(6, 5, 1) // 부모가 GameObject id(1)로 잘못 들어감 → RT 2 의 m_Children 과 불일치
  + mb(7, 5, G.view) // GO 5 의 m_Component 에 없음
  + mb(3, 1, G.view) // 중복 fileID
  + inst(50, 2, G.child, [mod(19, G.child, 'm_Name', 'Slot1')])
  + stripped(224, 'RectTransform', 51, 20, G.child, 50)
  + stripped(114, 'MonoBehaviour', 53, 12345, G.child, 50)); // 원본에 없는 stripped 대상
// 모델(.fbx) 변형 프리팹을 중첩: 원본 fileID 목록이 불완전하니 stripped 대상을 문제로 보지 않음
meta('Assets/Model.fbx', G.model);
write('Assets/Variant.prefab', HEAD + inst(60, 0, G.model, []));
meta('Assets/Variant.prefab', G.variant);
write('Assets/UI/UsesModel.prefab', HEAD + go(1, 'Root', [2]) + rt(2, 1, 0, [71]) + inst(70, 2, G.variant, []) + stripped(4, 'Transform', 71, 4242, G.variant, 70));
write('Assets/UI/Later.prefab', HEAD + go(1, 'Root', [2, 3]) + rt(2, 1, 0) + mb(3, 1, G.later));
write('Assets/UI/NotYaml.prefab', 'binary');

const run = (...args) => {
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8', env: { ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp } });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const has = (out, text) => assert.ok(out.includes(text), `출력에 "${text}" 없음:\n${out}`);

try {
  // 정상 프리팹: 내부 참조·stripped 대상·중첩 2단 수정 대상·guid·내장 guid 모두 통과
  let r = run(at('Assets/UI/Good.prefab'));
  assert.equal(r.code, 0, r.out + r.err);
  has(r.out, '== Assets/UI/Good.prefab (문서 6, 중첩 인스턴스 1)');
  has(r.out, '문제 없음');

  // 경고만 있는 프리팹: 종료 0, 같은 대상 수정 2건을 한 줄로
  r = run(at('Assets/UI/WarnOnly.prefab'));
  assert.equal(r.code, 0, r.out);
  has(r.out, '경고 [안 쓰는 수정] 줄 ');
  has(r.out, 'PrefabInstance &50 → Assets/Child.prefab fileID 777 없음 (2건)');
  has(r.out, '문제 0, 경고 1');

  // 고장 프리팹: 종류별 문제 줄과 종료 1
  r = run(at('Assets/UI/Bad.prefab'));
  assert.equal(r.code, 1, r.out + r.err);
  has(r.out, '[중복 fileID] &3 줄 ');
  has(r.out, 'MonoBehaviour &3 (GO \'Root\') _target → fileID 999 없음');
  has(r.out, 'MonoBehaviour &3 (GO \'Root\') _list → fileID 888 없음');
  assert.ok(!r.out.includes('fileID 2 없음'), r.out);
  has(r.out, `[없는 guid] ${G.missing} (1곳) 줄 `);
  has(r.out, 'MonoBehaviour &4 (GO \'Root\') Missing Script');
  has(r.out, 'MonoBehaviour &53 stripped → Assets/Child.prefab fileID 12345');
  has(r.out, 'RectTransform &2 (GO \'Root\') m_Children 의 &6 는 m_Father 가 &1');
  has(r.out, 'RectTransform &6 (GO \'Child\') m_Father &1 의 m_Children 에 없음');
  has(r.out, 'MonoBehaviour &7 (GO \'Child\') 가 GO &5 의 m_Component 에 없음');
  assert.ok(!r.out.includes('&51'), `정상 stripped 를 문제로 봄:\n${r.out}`);

  r = run(at('Assets/UI/UsesModel.prefab'));
  assert.equal(r.code, 0, r.out);

  // --no-guid: guid·원본 대조 생략, 파일 안 검사는 그대로
  r = run(at('Assets/UI/Bad.prefab'), '--no-guid');
  assert.equal(r.code, 1);
  assert.ok(!r.out.includes('없는 guid') && !r.out.includes('12345'), r.out);
  has(r.out, '_target → fileID 999 없음');

  // 캐시가 새것(10분 이내)이면 새로 생긴 guid 는 다시 훑지 않음 → --rescan 으로 찾음
  r = run(at('Assets/UI/Later.prefab'));
  assert.equal(r.code, 1);
  has(r.out, `[없는 guid] ${G.later}`);
  meta('Assets/Scripts/Later.cs', G.later);
  r = run(at('Assets/UI/Later.prefab'));
  assert.equal(r.code, 1, '새 캐시인데 다시 훑음');
  r = run(at('Assets/UI/Later.prefab'), '--rescan');
  assert.equal(r.code, 0, r.out);

  // --tree: prefab-dump 트리 뒤에 검사 결과
  r = run(at('Assets/UI/Good.prefab'), '--tree');
  assert.equal(r.code, 0, r.out + r.err);
  has(r.out, '# Assets/UI/Good.prefab');
  has(r.out, 'Root &1');
  assert.ok(r.out.indexOf('# Assets/UI/Good.prefab') < r.out.indexOf('== Assets/UI/Good.prefab'), r.out);

  // 폴더: 하위 .prefab 전체, 텍스트 YAML 아님 → 입력 오류 2
  fs.rmSync(at('Assets/UI/NotYaml.prefab'));
  r = run(at('Assets/UI'));
  assert.equal(r.code, 1);
  has(r.out, '합계: 파일 5, 문제 ');
  write('Assets/UI/NotYaml.prefab', 'binary');
  r = run(at('Assets/UI/NotYaml.prefab'));
  assert.equal(r.code, 2);
  has(r.err, 'Unity 텍스트 YAML 이 아닙니다');

  // 씬(.unity)만 든 폴더도 검사, 대상 없는 폴더는 입력 오류
  write('Scenes/Main.unity', HEAD + go(1, 'Root', [2]) + rt(2, 1, 0) + mb(3, 1, G.view, '  _target: {fileID: 404}\n'));
  write('Scenes/Main.unity.bak', 'x');
  r = run(at('Scenes'));
  assert.equal(r.code, 1, r.out + r.err);
  has(r.out, '== Scenes/Main.unity');
  has(r.out, '_target → fileID 404 없음');
  fs.mkdirSync(at('Empty'));
  assert.equal(run(at('Empty')).code, 2);

  // 입력 오류
  assert.equal(run().code, 2);
  assert.equal(run(at('Assets/None.prefab')).code, 2);
  assert.equal(run(at('Assets/UI/Good.prefab'), '--bogus').code, 2);
  console.log('prefab-ref-check 테스트 통과');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
