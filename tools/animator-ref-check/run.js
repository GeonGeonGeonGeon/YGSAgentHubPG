#!/usr/bin/env node
// Unity Animator Controller(.controller 텍스트 YAML)의 상태·전이 참조 무결성 검사
// 사용: node tools/animator-ref-check/run.js <컨트롤러|폴더> [...]
//   폴더는 하위 .controller 전체 (Library·Temp·Logs·obj 폴더 제외)
//   레이어 m_StateMachine 에서 m_ChildStateMachines 를 따라 도달하는 상태머신·상태를 "그래프"로 보고 검사
//   (동기 레이어 m_SyncedLayerIndex ≥ 0 은 원본 레이어 상태머신을 쓰므로 자기 m_StateMachine 은 값과 관계없이 검사하지 않음)
//   문제(종료 1): 중복 fileID, 빠지거나 0 이거나 종류가 다른 상태·상태머신·전이 참조
//                 (상태·AnyState 전이는 AnimatorStateTransition, Entry·하위 상태머신 전이는 AnimatorTransition), 두 상태머신에 동시에 속한 상태,
//                 m_StateMachineTransitions 출발이 그 상태머신의 하위 상태머신이 아님(그 전이는 고아 경고),
//                 그래프에 없는 상태·상태머신으로 가는 전이, 도착이 없는 전이(m_IsExit 0),
//                 m_DefaultState 가 그 상태머신(하위 상태머신 포함)의 상태가 아님, 그 밖의 파일 안에 없는 로컬 fileID 참조(비헤이비어·블렌드 트리 등)
//   경고(종료 코드 영향 없음): 그래프 어디에서도 쓰지 않는 고아 전이·상태·상태머신, 상태가 있는데 m_DefaultState 없음, 텍스트 YAML 아님(건너뜀)
//   출력 줄의 "줄 N" 은 그 참조가 적힌 파일 줄 (CRLF 파일도 같은 줄 번호)
// 종료 코드: 0 문제 없음(경고만 있어도 0), 1 문제 있음, 2 입력 오류
import fs from 'node:fs';
import path from 'node:path';

const USAGE = '사용: node tools/animator-ref-check/run.js <컨트롤러(.controller)|폴더> [...]';
const SKIP_DIRS = new Set(['Library', 'Temp', 'Logs', 'obj', '.git']);
const CLS = { controller: 91, transition: 1101, state: 1102, stateMachine: 1107, entryTransition: 1109 };
const TRANSITION_CLASSES = new Set([CLS.transition, CLS.entryTransition]);
const TYPE_NAME = { [CLS.transition]: 'AnimatorStateTransition', [CLS.state]: 'AnimatorState', [CLS.stateMachine]: 'AnimatorStateMachine', [CLS.entryTransition]: 'AnimatorTransition' };

function fail(message) {
  console.error(`입력 오류: ${message}`);
  console.error(USAGE);
  process.exit(2);
}

const inputs = [];
for (const arg of process.argv.slice(2)) {
  if (arg.startsWith('--')) fail(`알 수 없는 옵션 ${arg}`);
  inputs.push(arg);
}
if (!inputs.length) fail('컨트롤러(.controller) 또는 폴더 경로가 필요합니다');

const files = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) walk(full); } else if (entry.name.endsWith('.controller')) files.push(full);
  }
};
for (const input of inputs) {
  if (!fs.existsSync(input)) fail(`경로 없음 ${input}`);
  if (fs.statSync(input).isDirectory()) walk(input);
  else if (input.endsWith('.controller')) files.push(input);
  else fail(`.controller 파일이 아님 ${input}`);
}
if (!files.length) fail(`.controller 파일이 없습니다: ${inputs.join(', ')}`);

// Assets·ProjectSettings 가 있는 Unity 프로젝트 폴더 기준 상대 경로로 보여줌
function shownPath(file) {
  let dir = path.dirname(path.resolve(file));
  for (;;) {
    if (fs.existsSync(path.join(dir, 'Assets')) && fs.existsSync(path.join(dir, 'ProjectSettings'))) return path.relative(dir, path.resolve(file)).replace(/\\/g, '/');
    const up = path.dirname(dir);
    if (up === dir) return file.replace(/\\/g, '/');
    dir = up;
  }
}

// 문서(--- !u!클래스 &id) 단위로 나눔. 줄 번호는 1부터
function parse(text) {
  const objs = new Map();
  const duplicates = [];
  let cur = null;
  text.replace(/\r\n?/g, '\n').split('\n').forEach((raw, i) => {
    const head = raw.match(/^--- !u!(\d+) &(-?\d+)/);
    if (head) {
      cur = { cls: Number(head[1]), id: head[2], line: i + 1, type: '', name: '', lines: [] };
      if (objs.has(cur.id)) duplicates.push(cur); else objs.set(cur.id, cur);
      return;
    }
    if (!cur) return;
    if (!cur.type && /^\S/.test(raw)) { cur.type = raw.replace(/:\s*$/, ''); return; }
    cur.lines.push({ text: raw, line: i + 1 });
    const name = raw.match(/^ {2}m_Name: ?(.*)$/);
    if (name) cur.name = name[1].trim();
  });
  return { objs, duplicates };
}

// 최상위 필드(들여쓰기 2칸) "key: {fileID: N}" 한 줄
function fieldRef(obj, key) {
  const re = new RegExp(`^ {2}${key}: \\{fileID: (-?\\d+)\\}`);
  for (const l of obj.lines) { const m = l.text.match(re); if (m) return { id: m[1], line: l.line }; }
  return null;
}

// 최상위 필드 "key:" 아래 목록 줄 (Unity 는 목록 항목을 key 와 같은 들여쓰기의 "- " 로 씀)
function fieldBlock(obj, key) {
  const start = obj.lines.findIndex((l) => l.text === `  ${key}:`);
  if (start < 0) return [];
  const out = [];
  for (const l of obj.lines.slice(start + 1)) {
    if (!/^ {2}- |^ {3,}/.test(l.text)) break;
    out.push(l);
  }
  return out;
}

// 목록 안 참조: inner 가 있으면 "inner: {fileID: N}", 없으면 "- {fileID: N}"
function listRefs(obj, key, inner) {
  const re = inner ? new RegExp(`${inner}: \\{fileID: (-?\\d+)\\}`) : /^\s*- \{fileID: (-?\d+)\}/;
  return fieldBlock(obj, key).map((l) => { const m = l.text.match(re); return m && { id: m[1], line: l.line }; }).filter(Boolean);
}

const label = (o) => {
  const kind = { [CLS.state]: '상태', [CLS.stateMachine]: '상태머신', [CLS.transition]: '전이', [CLS.entryTransition]: '전이', [CLS.controller]: '컨트롤러' }[o.cls] || o.type || `!u!${o.cls}`;
  return o.name ? `${kind} "${o.name}"` : `${kind} &${o.id}`;
};

function check(text) {
  const { objs, duplicates } = parse(text);
  const problems = [];
  const warnings = [];
  const handledLines = new Set(); // 전용 검사가 이미 본 참조 줄 (일반 끊긴 참조 검사에서 뺌)
  for (const d of duplicates) problems.push(`[중복 fileID] 줄 ${d.line} &${d.id} 가 줄 ${objs.get(d.id).line} 와 겹침`);

  // 참조 대상 확인: 0·없음·종류 다름이면 문제 메시지를 남기고 null
  const resolve = (ref, classes, what, from) => {
    handledLines.add(ref.line);
    if (ref.id === '0') { problems.push(`[끊긴 ${what}] 줄 ${ref.line} ${from} 의 ${what} 참조가 비어 있음 {fileID: 0}`); return null; }
    const o = objs.get(ref.id);
    if (!o) { problems.push(`[끊긴 ${what}] 줄 ${ref.line} ${from} → &${ref.id} 파일에 없음`); return null; }
    if (!classes.has(o.cls)) { problems.push(`[끊긴 ${what}] 줄 ${ref.line} ${from} → &${ref.id} 는 ${o.type || `!u!${o.cls}`}(줄 ${o.line}), ${[...classes].map((c) => TYPE_NAME[c]).join('·')} 이어야 함`); return null; }
    return o;
  };

  const controller = [...objs.values()].find((o) => o.cls === CLS.controller);
  if (!controller) return { problems, warnings: ['AnimatorController(!u!91) 문서가 없음, 검사 건너뜀'], stats: null };

  // 1) 레이어 → 상태머신 → 자식 상태·상태머신
  const machines = new Map(); // id → 상위 설명
  const parentOf = new Map(); // 상태머신 id → 상위 상태머신 (레이어 루트는 없음)
  const stateOwner = new Map(); // 상태 id → 소속 상태머신
  const syncedMachines = new Set(); // 동기 레이어가 적어 둔(쓰지 않는) 상태머신 id
  const visit = (ref, from, parent) => {
    const sm = resolve(ref, new Set([CLS.stateMachine]), '상태머신', from);
    if (!sm) return;
    if (machines.has(sm.id)) { problems.push(`[중복 소속] 줄 ${ref.line} ${label(sm)} 를 ${from} 와 ${machines.get(sm.id)} 가 함께 참조`); return; }
    machines.set(sm.id, from);
    if (parent) parentOf.set(sm.id, parent);
    for (const r of listRefs(sm, 'm_ChildStates', 'm_State')) {
      const st = resolve(r, new Set([CLS.state]), '상태', label(sm));
      if (!st) continue;
      if (stateOwner.has(st.id)) problems.push(`[중복 소속] 줄 ${r.line} ${label(st)} 가 ${label(stateOwner.get(st.id))} 와 ${label(sm)} 에 모두 있음`);
      else stateOwner.set(st.id, sm);
    }
    for (const r of listRefs(sm, 'm_ChildStateMachines', 'm_StateMachine')) visit(r, label(sm), sm);
  };
  for (const block of fieldBlock(controller, 'm_AnimatorLayers').reduce((acc, l) => {
    if (/^ {2}- /.test(l.text)) acc.push([]);
    if (acc.length) acc.at(-1).push(l);
    return acc;
  }, [])) {
    const name = (block.map((l) => l.text.match(/m_Name: ?(.*)$/)).find(Boolean) || [])[1]?.trim() || '(이름 없음)';
    const synced = Number((block.map((l) => l.text.match(/m_SyncedLayerIndex: (-?\d+)/)).find(Boolean) || [])[1] ?? -1) >= 0;
    for (const l of block) {
      const m = l.text.match(/m_StateMachine: \{fileID: (-?\d+)\}/);
      // 동기 레이어는 값과 관계없이 원본 레이어 상태머신을 씀 → 자기 m_StateMachine 은 검사 안 하고 고아 경고에서도 뺌
      if (m && synced) { handledLines.add(l.line); syncedMachines.add(m[1]); } else if (m) visit({ id: m[1], line: l.line }, `레이어 "${name}"`);
    }
  }

  // 레이어 기본 상태는 하위 상태머신 안 상태여도 됨 (Set as Layer Default State)
  const isUnder = (owner, sm) => {
    for (let cur = owner; cur; cur = parentOf.get(cur.id)) if (cur === sm) return true;
    return false;
  };

  // 2) 전이: 상태 m_Transitions·AnyState 는 AnimatorStateTransition(1101), Entry·하위 상태머신 전이는 AnimatorTransition(1109)
  const usedTransitions = new Set();
  const destText = (id) => { const o = objs.get(id); return o ? `${label(o)}(줄 ${o.line})` : `&${id}`; };
  const checkTransition = (ref, from, cls) => {
    if (TRANSITION_CLASSES.has(objs.get(ref.id)?.cls)) usedTransitions.add(ref.id); // 종류가 틀려도 참조는 됨 (고아로 중복 보고 안 함)
    const tr = resolve(ref, new Set([cls]), '전이', from);
    if (!tr) return;
    const dst = fieldRef(tr, 'm_DstState');
    const dstSm = fieldRef(tr, 'm_DstStateMachine');
    const isExit = tr.lines.some((l) => l.text === '  m_IsExit: 1');
    const where = `줄 ${tr.line} 전이 &${tr.id} (${from} 에서)`;
    for (const r of [dst, dstSm]) if (r) handledLines.add(r.line);
    if (dst && dst.id !== '0') {
      const o = objs.get(dst.id);
      if (!o) problems.push(`[전이 도착] ${where} → 상태 &${dst.id} 파일에 없음`);
      else if (o.cls !== CLS.state) problems.push(`[전이 도착] ${where} → m_DstState &${dst.id} 는 ${o.type}(줄 ${o.line})`);
      else if (!stateOwner.has(dst.id)) problems.push(`[전이 도착] ${where} → ${destText(dst.id)} 는 어느 상태머신에도 없음`);
    }
    if (dstSm && dstSm.id !== '0') {
      const o = objs.get(dstSm.id);
      if (!o) problems.push(`[전이 도착] ${where} → 상태머신 &${dstSm.id} 파일에 없음`);
      else if (o.cls !== CLS.stateMachine) problems.push(`[전이 도착] ${where} → m_DstStateMachine &${dstSm.id} 는 ${o.type}(줄 ${o.line})`);
      else if (!machines.has(dstSm.id)) problems.push(`[전이 도착] ${where} → ${destText(dstSm.id)} 는 레이어에서 닿지 않음`);
    }
    if ((!dst || dst.id === '0') && (!dstSm || dstSm.id === '0') && !isExit) problems.push(`[전이 도착] ${where} 도착 상태·상태머신이 없고 m_IsExit 도 0`);
  };
  for (const stateId of stateOwner.keys()) {
    const st = objs.get(stateId);
    for (const r of listRefs(st, 'm_Transitions')) checkTransition(r, label(st), CLS.transition);
  }
  for (const smId of machines.keys()) {
    const sm = objs.get(smId);
    for (const r of listRefs(sm, 'm_AnyStateTransitions')) checkTransition(r, `${label(sm)} AnyState`, CLS.transition);
    for (const r of listRefs(sm, 'm_EntryTransitions')) checkTransition(r, `${label(sm)} Entry`, CLS.entryTransition);
    // m_StateMachineTransitions: "- first: {fileID: 하위 상태머신}" + "second:" 아래 "- {fileID: 전이}"
    // 출발이 이 상태머신의 바로 아래 상태머신이 아니면 그래프에 안 그려지므로 그 전이는 쓰지 않은 것(고아)으로 둠
    let source = null;
    for (const l of fieldBlock(sm, 'm_StateMachineTransitions')) {
      const first = l.text.match(/first: \{fileID: (-?\d+)\}/);
      if (first) {
        source = resolve({ id: first[1], line: l.line }, new Set([CLS.stateMachine]), '상태머신', `${label(sm)} m_StateMachineTransitions`);
        if (source && parentOf.get(source.id) !== sm) {
          problems.push(`[끊긴 상태머신] 줄 ${l.line} ${label(sm)} m_StateMachineTransitions 출발 ${label(source)} 가 이 상태머신의 하위 상태머신이 아님`);
          source = null;
        }
        continue;
      }
      const item = l.text.match(/^\s+- \{fileID: (-?\d+)\}/);
      if (item && source) checkTransition({ id: item[1], line: l.line }, `${label(sm)} 의 ${label(source)} 출구`, CLS.entryTransition);
    }
    // 3) 기본 상태
    const def = fieldRef(sm, 'm_DefaultState');
    if (def) handledLines.add(def.line);
    const children = listRefs(sm, 'm_ChildStates', 'm_State');
    if (def && def.id !== '0') {
      const o = objs.get(def.id);
      if (!o) problems.push(`[기본 상태] 줄 ${def.line} ${label(sm)} m_DefaultState &${def.id} 파일에 없음`);
      else if (o.cls !== CLS.state) problems.push(`[기본 상태] 줄 ${def.line} ${label(sm)} m_DefaultState &${def.id} 는 ${o.type}(줄 ${o.line})`);
      else if (!isUnder(stateOwner.get(def.id), sm)) problems.push(`[기본 상태] 줄 ${def.line} ${label(sm)} m_DefaultState ${destText(def.id)} 가 이 상태머신이나 그 하위 상태머신의 상태가 아님${stateOwner.has(def.id) ? ` (${label(stateOwner.get(def.id))} 소속)` : ' (어느 상태머신에도 없음)'}`);
    } else if (children.length) warnings.push(`[기본 상태] 줄 ${def ? def.line : sm.line} ${label(sm)} 상태 ${children.length}개가 있는데 m_DefaultState 없음`);
  }

  // 4) 고아: 그래프에서 쓰지 않는 전이·상태·상태머신 (안의 끊긴 참조도 함께 알림)
  const orphans = new Set();
  for (const o of objs.values()) {
    if (TRANSITION_CLASSES.has(o.cls) && !usedTransitions.has(o.id)) {
      orphans.add(o.id);
      const conds = o.lines.map((l) => l.text.match(/m_ConditionEvent: ?(.*)$/)).filter(Boolean).map((m) => m[1].trim()).filter(Boolean);
      const dst = fieldRef(o, 'm_DstState');
      const dstSm = fieldRef(o, 'm_DstStateMachine');
      const to = dst && dst.id !== '0' ? (objs.has(dst.id) ? `→ ${destText(dst.id)}` : `→ 상태 &${dst.id} 파일에 없음`)
        : dstSm && dstSm.id !== '0' ? (objs.has(dstSm.id) ? `→ ${destText(dstSm.id)}` : `→ 상태머신 &${dstSm.id} 파일에 없음`)
          : o.lines.some((l) => l.text === '  m_IsExit: 1') ? '→ Exit' : '→ 도착 없음';
      warnings.push(`[고아 전이] 줄 ${o.line} &${o.id}${conds.length ? ` (조건 ${conds.join(', ')})` : ''} ${to}, 어느 상태·상태머신도 쓰지 않음`);
    } else if (o.cls === CLS.state && !stateOwner.has(o.id)) {
      orphans.add(o.id);
      warnings.push(`[고아 상태] 줄 ${o.line} ${label(o)} 어느 상태머신에도 없음`);
    } else if (o.cls === CLS.stateMachine && !machines.has(o.id) && !syncedMachines.has(o.id)) {
      orphans.add(o.id);
      warnings.push(`[고아 상태머신] 줄 ${o.line} ${label(o)} 레이어에서 닿지 않음`);
    }
  }

  // 5) 그 밖의 파일 안에 없는 로컬 참조 (guid 없는 {fileID: N}) — 비헤이비어·블렌드 트리 모션 등
  for (const o of objs.values()) {
    if (orphans.has(o.id)) continue;
    for (const l of o.lines) {
      if (handledLines.has(l.line)) continue;
      for (const m of l.text.matchAll(/(?:(\w+): )?\{fileID: (-?\d+)\}/g)) {
        if (m[2] === '0' || objs.has(m[2])) continue;
        problems.push(`[끊긴 참조] 줄 ${l.line} ${label(o)} ${m[1] || '목록 항목'} → &${m[2]} 파일에 없음`);
      }
    }
  }

  const count = (cls) => [...objs.values()].filter((o) => cls.includes(o.cls)).length;
  return { problems, warnings, stats: { machines: count([CLS.stateMachine]), states: count([CLS.state]), transitions: count([...TRANSITION_CLASSES]) } };
}

let totalProblems = 0;
let totalWarnings = 0;
let problemFiles = 0;
let warnFiles = 0;
for (const file of files) {
  const shown = shownPath(file);
  const text = fs.readFileSync(file, 'utf8');
  const result = text.startsWith('%YAML')
    ? check(text)
    : { problems: [], warnings: ['텍스트 YAML 아님(바이너리 직렬화), 검사 건너뜀'], stats: null };
  const { problems, warnings, stats } = result;
  totalProblems += problems.length;
  totalWarnings += warnings.length;
  if (problems.length) problemFiles++;
  if (warnings.length) warnFiles++;
  if (!problems.length && !warnings.length && files.length > 1) continue; // 여러 파일이면 문제·경고 있는 컨트롤러만 출력
  console.log(`== ${shown}${stats ? ` (상태머신 ${stats.machines}, 상태 ${stats.states}, 전이 ${stats.transitions})` : ''}`);
  for (const p of problems) console.log(p);
  for (const w of warnings) console.log(`경고 ${w}`);
  console.log(problems.length || warnings.length ? `문제 ${problems.length}, 경고 ${warnings.length}` : '문제 없음');
}
if (files.length > 1) console.log(`\n합계: 컨트롤러 ${files.length}, 문제 ${totalProblems}(컨트롤러 ${problemFiles}개), 경고 ${totalWarnings}(컨트롤러 ${warnFiles}개)`);
process.exit(totalProblems ? 1 : 0);
