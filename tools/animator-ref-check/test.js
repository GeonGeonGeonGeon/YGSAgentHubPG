// animator-ref-check 테스트: node tools/animator-ref-check/test.js (종료 코드 0 이면 통과)
// 임시 폴더에 가짜 Unity 프로젝트(정상 CRLF·고장·바이너리·Library 안 컨트롤러)를 만들어 출력 줄과 종료 코드를 확인
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'animator-ref-check-test-'));
const proj = path.join(dir, 'Proj');
const at = (rel) => path.join(proj, rel);
const write = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
fs.mkdirSync(at('ProjectSettings'), { recursive: true });

// ---- YAML 조각 (Unity 2022 형식) ----
const HEAD = '%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n';
const list = (key, items) => (items.length ? `  ${key}:\n${items.join('')}` : `  ${key}: []\n`);
const refs = (ids) => ids.map((id) => `  - {fileID: ${id}}\n`);
const controller = (layers) => `--- !u!91 &9100000\nAnimatorController:\n  m_ObjectHideFlags: 0\n  m_Name: Test\n  serializedVersion: 5\n  m_AnimatorParameters: []\n  m_AnimatorLayers:\n${layers.map(([name, sm, synced = -1]) => `  - serializedVersion: 5\n    m_Name: ${name}\n    m_StateMachine: {fileID: ${sm}}\n    m_Mask: {fileID: 0}\n    m_Motions: []\n    m_Behaviours: []\n    m_SyncedLayerIndex: ${synced}\n    m_Controller: {fileID: 9100000}\n`).join('')}`;
const sm = (id, name, { states = [], machines = [], any = [], entry = [], smTrans = null, behaviours = [], def = 0 } = {}) => `--- !u!1107 &${id}\nAnimatorStateMachine:\n  serializedVersion: 6\n  m_ObjectHideFlags: 1\n  m_Name: ${name}\n`
  + list('m_ChildStates', states.map((s) => `  - serializedVersion: 1\n    m_State: {fileID: ${s}}\n    m_Position: {x: 0, y: 0, z: 0}\n`))
  + list('m_ChildStateMachines', machines.map((s) => `  - serializedVersion: 1\n    m_StateMachine: {fileID: ${s}}\n    m_Position: {x: 0, y: 0, z: 0}\n`))
  + list('m_AnyStateTransitions', refs(any)) + list('m_EntryTransitions', refs(entry))
  + (smTrans ? `  m_StateMachineTransitions:\n  - first: {fileID: ${smTrans[0]}}\n    second:\n${smTrans[1].map((t) => `    - {fileID: ${t}}\n`).join('')}` : '  m_StateMachineTransitions: {}\n')
  + list('m_StateMachineBehaviours', refs(behaviours))
  + `  m_AnyStatePosition: {x: 50, y: 20, z: 0}\n  m_DefaultState: {fileID: ${def}}\n`;
const state = (id, name, transitions = [], motion = '{fileID: 0}') => `--- !u!1102 &${id}\nAnimatorState:\n  serializedVersion: 6\n  m_ObjectHideFlags: 1\n  m_Name: ${name}\n  m_Speed: 1\n${list('m_Transitions', refs(transitions))}  m_StateMachineBehaviours: []\n  m_Motion: ${motion}\n  m_Tag: \n`;
const trans = (id, { dst = 0, dstSm = 0, exit = 0, cond = '', cls = 1101 } = {}) => `--- !u!${cls} &${id}\n${cls === 1101 ? 'AnimatorStateTransition' : 'AnimatorTransition'}:\n  m_ObjectHideFlags: 1\n  m_Name: \n`
  + (cond ? `  m_Conditions:\n  - m_ConditionMode: 1\n    m_ConditionEvent: ${cond}\n    m_EventTreshold: 0\n` : '  m_Conditions: []\n')
  + `  m_DstStateMachine: {fileID: ${dstSm}}\n  m_DstState: {fileID: ${dst}}\n  m_Solo: 0\n  m_Mute: 0\n  m_IsExit: ${exit}\n  serializedVersion: 3\n`;
const behaviour = (id) => `--- !u!114 &${id}\nMonoBehaviour:\n  m_ObjectHideFlags: 1\n  m_GameObject: {fileID: 0}\n  m_Script: {fileID: 11500000, guid: ${'d'.repeat(32)}, type: 3}\n  m_Name: \n`;
const blendTree = (id, childMotion) => `--- !u!206 &${id}\nBlendTree:\n  m_ObjectHideFlags: 1\n  m_Name: Blend\n  m_Childs:\n  - serializedVersion: 2\n    m_Motion: ${childMotion}\n    m_Threshold: 0\n`;

// Good: Base(Idle·Run + Sub(Jump)) — 레이어 기본 상태는 Sub 안 Jump(정상), 모든 종류의 전이·비헤이비어·블렌드 트리 사용,
// 동기 레이어 3개(상태머신 0·원본과 같은 100·자기 빈 상태머신 500, 모두 정상). CRLF 로 저장
const good = HEAD + controller([['Base Layer', 100], ['Synced', 0, 0], ['Synced Same', 100, 0], ['Synced Own', 500, 0]])
  + sm(100, 'Base Layer', { states: [1, 2], machines: [200], any: [11], entry: [12], smTrans: [200, [13]], behaviours: [300], def: 3 })
  + sm(200, 'Sub', { states: [3], entry: [14], def: 3 }) + sm(500, 'Synced Own')
  + state(1, 'Idle', [10]) + state(2, 'Run', [15], '{fileID: 400}') + state(3, 'Jump', [16])
  + trans(10, { dst: 2 }) + trans(11, { dst: 1 }) + trans(12, { dst: 1, cls: 1109 }) + trans(13, { dst: 1, cls: 1109 })
  + trans(14, { dst: 3, cls: 1109 }) + trans(15, { dstSm: 200 }) + trans(16, { exit: 1 })
  + behaviour(300) + blendTree(400, `{fileID: 7400000, guid: ${'a'.repeat(32)}, type: 3}`);
write('Assets/Anim/Good.controller', good.replace(/\n/g, '\r\n'));

// Bad: 고장 모음 (Walk 의 전이 24 는 종류가 AnimatorTransition, 하위 상태머신 전이 25 의 출발 3000 은 닿지 않는 상태머신)
const bad = HEAD + controller([['Base Layer', 100], ['Broken Layer', 0]])
  + sm(100, 'Base Layer', { states: [1, 2, 999, 0], machines: [200, 888], any: [20], smTrans: [3000, [25]], behaviours: [301], def: 4 })
  + sm(200, 'Sub', { states: [2] })
  + state(1, 'Idle', [21, 22, 23, 998]) + state(2, 'Walk', [24]) + state(4, 'Lost') + state(5, 'Attack')
  + trans(20, { dst: 777 }) + trans(21, { dst: 5 }) + trans(22, {}) + trans(23, { dstSm: 666 })
  + trans(30, { dst: 555, cond: 'IsBreak' }) + trans(24, { dst: 1, cls: 1109 }) + trans(25, { dst: 1, cls: 1109 })
  + sm(3000, 'Lost SM')
  + blendTree(1, '{fileID: 0}');
write('Assets/Anim/Bad.controller', bad);
write('Assets/Anim/Binary.controller', 'UnityFS\0binary');
write('Assets/Library/Ignored.controller', HEAD + controller([['Base Layer', 0]]));
write('Assets/Anim/NotController.txt', '');

const run = (...args) => {
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const lines = (out) => out.split('\n').map((l) => l.trimEnd()).filter(Boolean);

try {
  // 정상(CRLF): 줄 번호가 LF 기준과 같고 문제·경고 없음
  const ok = run(at('Assets/Anim/Good.controller'));
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.deepEqual(lines(ok.out), ['== Assets/Anim/Good.controller (상태머신 3, 상태 3, 전이 7)', '문제 없음']);

  // 고장
  const lineOf = (text, needle, from = 0) => text.split('\n').findIndex((l, i) => i >= from && l.startsWith(needle)) + 1;
  const ln = (needle, after) => lineOf(bad, needle, after ? lineOf(bad, after) : 0);
  const b = run(at('Assets/Anim/Bad.controller'));
  assert.equal(b.code, 1, b.out + b.err);
  const expected = [
    '== Assets/Anim/Bad.controller (상태머신 3, 상태 4, 전이 7)',
    `[중복 fileID] 줄 ${ln('--- !u!206 &1')} &1 가 줄 ${ln('--- !u!1102 &1')} 와 겹침`,
    `[끊긴 상태] 줄 ${ln('    m_State: {fileID: 999}')} 상태머신 "Base Layer" → &999 파일에 없음`,
    `[끊긴 상태] 줄 ${ln('    m_State: {fileID: 0}')} 상태머신 "Base Layer" 의 상태 참조가 비어 있음 {fileID: 0}`,
    `[중복 소속] 줄 ${ln('    m_State: {fileID: 2}', '--- !u!1107 &200')} 상태 "Walk" 가 상태머신 "Base Layer" 와 상태머신 "Sub" 에 모두 있음`,
    `[끊긴 상태머신] 줄 ${ln('    m_StateMachine: {fileID: 888}')} 상태머신 "Base Layer" → &888 파일에 없음`,
    `[끊긴 상태머신] 줄 ${ln('    m_StateMachine: {fileID: 0}')} 레이어 "Broken Layer" 의 상태머신 참조가 비어 있음 {fileID: 0}`,
    `[전이 도착] 줄 ${ln('--- !u!1101 &21')} 전이 &21 (상태 "Idle" 에서) → 상태 "Attack"(줄 ${ln('--- !u!1102 &5')}) 는 어느 상태머신에도 없음`,
    `[전이 도착] 줄 ${ln('--- !u!1101 &22')} 전이 &22 (상태 "Idle" 에서) 도착 상태·상태머신이 없고 m_IsExit 도 0`,
    `[전이 도착] 줄 ${ln('--- !u!1101 &23')} 전이 &23 (상태 "Idle" 에서) → 상태머신 &666 파일에 없음`,
    `[끊긴 전이] 줄 ${ln('  - {fileID: 998}')} 상태 "Idle" → &998 파일에 없음`,
    `[전이 도착] 줄 ${ln('--- !u!1101 &20')} 전이 &20 (상태머신 "Base Layer" AnyState 에서) → 상태 &777 파일에 없음`,
    `[기본 상태] 줄 ${ln('  m_DefaultState: {fileID: 4}')} 상태머신 "Base Layer" m_DefaultState 상태 "Lost"(줄 ${ln('--- !u!1102 &4')}) 가 이 상태머신이나 그 하위 상태머신의 상태가 아님 (어느 상태머신에도 없음)`,
    `[끊긴 참조] 줄 ${ln('  - {fileID: 301}')} 상태머신 "Base Layer" 목록 항목 → &301 파일에 없음`,
    `[끊긴 전이] 줄 ${ln('  - {fileID: 24}')} 상태 "Walk" → &24 는 AnimatorTransition(줄 ${ln('--- !u!1109 &24')}), AnimatorStateTransition 이어야 함`,
    `[끊긴 상태머신] 줄 ${ln('  - first: {fileID: 3000}')} 상태머신 "Base Layer" m_StateMachineTransitions 출발 상태머신 "Lost SM" 가 이 상태머신의 하위 상태머신이 아님`,
    `경고 [고아 상태머신] 줄 ${ln('--- !u!1107 &3000')} 상태머신 "Lost SM" 레이어에서 닿지 않음`,
    `경고 [고아 전이] 줄 ${ln('--- !u!1109 &25')} &25 → 상태 "Idle"(줄 ${ln('--- !u!1102 &1')}), 어느 상태·상태머신도 쓰지 않음`,
    `경고 [고아 전이] 줄 ${ln('--- !u!1101 &30')} &30 (조건 IsBreak) → 상태 &555 파일에 없음, 어느 상태·상태머신도 쓰지 않음`,
    `경고 [고아 상태] 줄 ${ln('--- !u!1102 &4')} 상태 "Lost" 어느 상태머신에도 없음`,
    `경고 [고아 상태] 줄 ${ln('--- !u!1102 &5')} 상태 "Attack" 어느 상태머신에도 없음`,
    `경고 [기본 상태] 줄 ${ln('  m_DefaultState: {fileID: 0}', '--- !u!1107 &200')} 상태머신 "Sub" 상태 1개가 있는데 m_DefaultState 없음`,
    '문제 15, 경고 6',
  ];
  assert.deepEqual(lines(b.out).sort(), expected.sort());

  // 폴더: Library 안은 제외, 문제 없는 Good 은 출력 안 함, 바이너리는 경고, 합계
  const all = run(at('Assets'));
  assert.equal(all.code, 1, all.out + all.err);
  assert.ok(!all.out.includes('Good.controller') && !all.out.includes('Ignored.controller'), all.out);
  assert.ok(all.out.includes('== Assets/Anim/Binary.controller\n경고 텍스트 YAML 아님(바이너리 직렬화), 검사 건너뜀\n문제 0, 경고 1'), all.out);
  assert.ok(all.out.trimEnd().endsWith('합계: 컨트롤러 3, 문제 15(컨트롤러 1개), 경고 7(컨트롤러 2개)'), all.out);

  // 정상 + 바이너리만: 경고만 있으면 종료 0
  assert.equal(run(at('Assets/Anim/Good.controller'), at('Assets/Anim/Binary.controller')).code, 0);

  // 입력 오류
  for (const args of [[], [at('Assets/Nope')], [at('Assets/Anim/NotController.txt')], ['--x', at('Assets')]]) {
    const r = run(...args);
    assert.equal(r.code, 2, `${args.join(' ')}: ${r.out}${r.err}`);
    assert.match(r.err, /^입력 오류: /);
  }
  console.log('animator-ref-check 테스트 통과');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
