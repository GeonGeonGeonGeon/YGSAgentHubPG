#!/usr/bin/env node
// prefab-localize-check 테스트: 임시 Unity 프로젝트(프리팹·.meta·표 CSV)를 만들어 출력·종료 코드 확인
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prefab-localize-check-test-'));
const project = path.join(tmp, 'Proj');
const G = { slotUI: 'a'.repeat(32), text: 'b'.repeat(32), popupUI: 'c'.repeat(32), slot: 'd'.repeat(32) };
const write = (rel, text) => {
  const full = path.join(project, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
};
const meta = (rel, guid) => write(`${rel}.meta`, `fileFormatVersion: 2\nguid: ${guid}\n`);
const HEAD = '%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n';
const go = (id, name, comps) => `--- !u!1 &${id}\nGameObject:\n  m_ObjectHideFlags: 0\n  m_Component:\n${comps.map((c) => `  - component: {fileID: ${c}}\n`).join('')}  m_Name: ${name}\n  m_IsActive: 1\n`;
const rt = (id, goId, father) => `--- !u!224 &${id}\nRectTransform:\n  m_GameObject: {fileID: ${goId}}\n  m_Children: []\n  m_Father: {fileID: ${father}}\n`;
const mb = (id, goId, guid, body) => `--- !u!114 &${id}\nMonoBehaviour:\n  m_GameObject: {fileID: ${goId}}\n  m_Enabled: 1\n  m_Script: {fileID: 11500000, guid: ${guid}, type: 3}\n${body}`;
const textObj = (base, father, name, body) => go(base, name, [base + 1, base + 3]) + rt(base + 1, base, father) + mb(base + 3, base, G.text, body);

try {
  fs.mkdirSync(path.join(project, 'ProjectSettings'), { recursive: true });
  meta('Assets/Scripts/SlotUI.cs', G.slotUI);
  meta('Assets/Scripts/TextEx.cs', G.text);
  meta('Assets/Scripts/PopupUI.cs', G.popupUI);
  meta('Assets/UI/Slot.prefab', G.slot);
  write('Assets/DataTable/CSV/LocalizingTextTable.csv',
    '﻿﻿StringKey,Text\n"Popup_Title","제목"\n"Mode_Name_001","평화\n""Ghost_Key"" 두 줄"\n"Mode_Name_005","동행, ""인용"""\n');
  write('Assets/DataTable/CSV/LocalizingTextTableEN.csv', '﻿﻿StringKey,Text\r\n"Mode_Name_001","Peace"\r\n"Mode_Name_005","Empty"\r\n"Ghost_Key","x"\r\n');
  write('Assets/DataTable/CSV/CDNLocalizing.csv', 'StringKey,Text\n"Ghost_Key","cdn"\n');

  // 원본 슬롯: 루트 Slot(SlotUI.nameText → 202) / NameText(키 Mode_Name_001)
  write('Assets/UI/Slot.prefab', HEAD
    + go(100, 'Slot', [101, 102]) + rt(101, 100, 0) + mb(102, 100, G.slotUI, '  nameText: {fileID: 202}\n')
    + go(200, 'NameText', [201, 202]) + rt(201, 200, 101)
    + mb(202, 200, G.text, '  m_text: "\\uD3C9\\uD654"\n  m_StringKey: Mode_Name_001\n'));

  // 팝업: 직접 텍스트 6개 + 중첩 Slot 인스턴스(이름·텍스트·키 오버라이드) + 그 텍스트를 가리키는 stripped 컴포넌트
  write('Assets/UI/Popup.prefab', HEAD
    + go(1, 'Popup', [2, 3]) + rt(2, 1, 0)
    + mb(3, 1, G.popupUI, '  titleText: {fileID: 13}\n  slotName: {fileID: 40}\n  list:\n  - {fileID: 23}\n  - {fileID: 0}\n')
    + textObj(10, 2, 'Title', '  m_text: "\\uC81C\\uBAA9"\n  m_StringKey: Popup_Title\n')
    + textObj(20, 2, 'Desc', '  m_text: "\\uC124\\uBA85\n    \\uBB38\\uAD6C"\n  m_isRightToLeft: 0\n')
    + textObj(30, 2, 'Notice', "  m_text: '안내 문구입니다'\n  m_StringKey: \n")
    + textObj(50, 2, 'Num', '  m_text: 99\n  m_StringKey: \n')
    + textObj(60, 2, 'Legacy', '  m_Text: \n')
    + textObj(80, 2, 'Ghost', '  m_text: "\\uC720\\uB839"\n  m_StringKey: Ghost_Key\n')
    + `--- !u!1001 &70\nPrefabInstance:\n  m_ObjectHideFlags: 0\n  serializedVersion: 2\n  m_Modification:\n    serializedVersion: 3\n    m_TransformParent: {fileID: 2}\n    m_Modifications:\n`
    + `    - target: {fileID: 100, guid: ${G.slot},\n        type: 3}\n      propertyPath: m_Name\n      value: Slot_A\n      objectReference: {fileID: 0}\n`
    + `    - target: {fileID: 202, guid: ${G.slot},\n        type: 3}\n      propertyPath: m_text\n      value: "\\uB3D9\\uD589"\n      objectReference: {fileID: 0}\n`
    + `    - target: {fileID: 202, guid: ${G.slot},\n        type: 3}\n      propertyPath: m_StringKey\n      value: Mode_Name_005\n      objectReference: {fileID: 0}\n`
    + `    m_RemovedComponents: []\n  m_SourcePrefab: {fileID: 100100000, guid: ${G.slot}, type: 3}\n`
    + `--- !u!114 &40 stripped\nMonoBehaviour:\n  m_CorrespondingSourceObject: {fileID: 202, guid: ${G.slot}, type: 3}\n  m_PrefabInstance: {fileID: 70}\n  m_PrefabAsset: {fileID: 0}\n`);
  write('Assets/UI/Broken.prefab', 'not yaml\n');

  const popup = path.join(project, 'Assets/UI/Popup.prefab');
  const run = (...args) => {
    const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.split('\n') };
  };
  const has = (r, line) => assert.ok(r.lines.includes(line), `줄 없음: ${line}\n--- 출력 ---\n${r.out}${r.err}`);

  // 1. 기본 점검: 상태·경로·텍스트·키·참조·표시
  let r = run(popup);
  assert.equal(r.code, 0, r.err);
  has(r, '### Assets/UI/Popup.prefab (텍스트 7 · KEY_MISSING 2 · NOKEY_REF 1 · NOKEY 1 · NOKEY_ETC 1 · EMPTY 1 · KEY 1)');
  has(r, 'KEY_MISSING(EN) | Popup/Title | "제목" | Popup_Title | ref:PopupUI.titleText');
  has(r, 'NOKEY_REF | Popup/Desc | "설명 문구" | - | ref:PopupUI.list | 키필드없음');
  has(r, 'NOKEY | Popup/Notice | "안내 문구입니다" | -');
  has(r, 'NOKEY_ETC | Popup/Num | "99" | -');
  has(r, 'EMPTY | Popup/Legacy | "" | - | 키필드없음 UGUI Text');
  has(r, 'KEY_MISSING(KR) | Popup/Ghost | "유령" | Ghost_Key');
  has(r, 'KEY | Popup/Slot_A/NameText | "동행" | Mode_Name_005 | ref:PopupUI.slotName,SlotUI.nameText(원본) | 중첩:Assets/UI/Slot.prefab 오버라이드:text+key');
  has(r, '요약: 파일 1 · KEY 1 · KEY_MISSING 2 · NOKEY 1 · NOKEY_REF 1 · NOKEY_ETC 1 · EMPTY 1');
  assert.ok(!r.out.includes('### Assets/UI/Slot.prefab'), '--nested 없이 원본 프리팹을 점검함');

  // 2. --issues: KEY_MISSING·NOKEY·NOKEY_REF 줄만
  r = run(popup, '--issues');
  assert.equal(r.code, 0, r.err);
  const rows = r.lines.filter((l) => l.includes(' | '));
  assert.deepEqual(rows.map((l) => l.split(' | ')[0]), ['KEY_MISSING(EN)', 'NOKEY_REF', 'NOKEY', 'KEY_MISSING(KR)']);

  // 3. --nested: 원본 프리팹도 한 번 점검
  r = run(popup, '--nested');
  has(r, '### Assets/UI/Slot.prefab (텍스트 1 · KEY 1)');
  has(r, 'KEY | Slot/NameText | "평화" | Mode_Name_001 | ref:SlotUI.nameText');
  assert.equal(r.lines.filter((l) => l.startsWith('### Assets/UI/Slot.prefab')).length, 1);

  // 4. --table 지정: 그 표만 확인
  r = run(popup, '--table', path.join(project, 'Assets/DataTable/CSV/LocalizingTextTable.csv'));
  has(r, 'KEY | Popup/Title | "제목" | Popup_Title | ref:PopupUI.titleText');
  has(r, 'KEY_MISSING(KR) | Popup/Ghost | "유령" | Ghost_Key');

  // 5. 폴더 입력 + 읽을 수 없는 프리팹 → 종료 1, 나머지는 점검
  r = run(path.join(project, 'Assets/UI'));
  assert.equal(r.code, 1);
  assert.ok(r.out.includes('읽기 실패: Unity 텍스트 YAML 이 아닙니다'), r.out);
  has(r, 'KEY | Slot/NameText | "평화" | Mode_Name_001 | ref:SlotUI.nameText');
  assert.ok(r.out.includes('요약: 파일 2 (읽기 실패 1)'), r.out);

  // 6. 입력 오류 → 종료 2
  assert.equal(run().code, 2);
  assert.equal(run(path.join(project, 'nope.prefab')).code, 2);
  assert.equal(run(popup, '--bogus').code, 2);
  const noTable = path.join(tmp, 'NoTable');
  fs.mkdirSync(path.join(noTable, 'Assets'), { recursive: true });
  fs.mkdirSync(path.join(noTable, 'ProjectSettings'));
  fs.copyFileSync(popup, path.join(noTable, 'Assets/Popup.prefab'));
  r = run(path.join(noTable, 'Assets/Popup.prefab'));
  assert.equal(r.code, 2);
  assert.ok(r.err.includes('--table'), r.err);

  console.log('prefab-localize-check 테스트 통과');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
