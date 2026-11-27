#!/usr/bin/env node
// Unity 프리팹·씬(텍스트 YAML)의 GameObject 계층·활성 상태·fileID·컴포넌트(스크립트 이름 포함) 덤프
// 사용: node tools/prefab-dump/run.js <프리팹|씬 경로> [경로...] [--expand] [--sub 이름|fileID]... [--mods] [--all]
//   --expand  중첩 프리팹 내용을 펼침 (원본 프리팹을 읽고 이름·활성·컴포넌트 켜짐 수정, 추가·제거된 오브젝트·컴포넌트 반영)
//   --sub     GameObject 이름·fileID 또는 붙은 컴포넌트(스크립트) 이름·fileID 가 정확히 같은 오브젝트의 하위 트리만 출력 (여러 번 가능)
//   --mods    중첩 프리팹 인스턴스의 수정 목록(대상.propertyPath = value) 출력
//   --all     Transform·RectTransform·CanvasRenderer 도 출력
// 스크립트·원본 프리팹 이름은 경로 위쪽의 Unity 프로젝트(Assets·ProjectSettings 가 있는 폴더)에서 Assets·Packages·
// Library/PackageCache 의 .cs/.prefab/.dll .meta guid 로 찾음. 색인은 임시 폴더에 캐시하고 못 찾는 guid 가 있을 때만 다시 훑음
// 표시 fileID 는 덤프한 파일 기준. 펼친 중첩 오브젝트는 Unity 규칙 (인스턴스 ^ 원본) & 0x7FFFFFFFFFFFFFFF 로 계산
// 종료 코드: 0 완료, 1 --sub 일치 없음, 2 입력 오류
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const USAGE = '사용: node tools/prefab-dump/run.js <프리팹|씬 경로> [경로...] [--expand] [--sub 이름|fileID]... [--mods] [--all]';
const MASK = (1n << 63n) - 1n;
const HIDDEN = new Set(['Transform', 'RectTransform', 'CanvasRenderer']);
const META_EXTS = ['.cs.meta', '.prefab.meta', '.dll.meta'];

function fail(message) {
  console.error(`입력 오류: ${message}`);
  console.error(USAGE);
  process.exit(2);
}

const files = [];
const subs = [];
let expand = false;
let showMods = false;
let showAll = false;
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === '--expand') expand = true;
  else if (arg === '--mods') showMods = true;
  else if (arg === '--all') showAll = true;
  else if (arg === '--sub') {
    if (!argv[i + 1]) fail('--sub 뒤에 GameObject·컴포넌트 이름이나 fileID 가 필요합니다');
    subs.push(argv[++i]);
  } else if (arg.startsWith('--')) fail(`알 수 없는 옵션 ${arg}`);
  else files.push(arg);
}
if (!files.length) fail('프리팹(.prefab) 또는 씬(.unity) 경로가 필요합니다');

// ---- YAML 파싱 ----
const nestedId = (instanceId, sourceId) => ((BigInt(instanceId) ^ BigInt(sourceId)) & MASK).toString();
const ref = (body, key, indent = '  ') => (body.match(new RegExp(`^${indent}${key}: \\{fileID: (-?\\d+)`, 'm')) || [])[1];
const field = (body, key) => (body.match(new RegExp(`^  ${key}: ?(.*)$`, 'm')) || [])[1];
// 목록 필드의 fileID 들 (긴 항목이 다음 줄로 넘어간 경우 포함)
function listIds(body, key, indent = '  ') {
  const m = body.match(new RegExp(`^${indent}${key}:\\n((?:${indent}(?:- |  ).*\\n)*)`, 'm'));
  return m ? [...m[1].matchAll(/\{fileID: (-?\d+)/g)].map((x) => x[1]) : [];
}
function unquote(value = '') {
  const v = value.trim();
  if (v.length > 1 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  if (v.length > 1 && v.startsWith('"') && v.endsWith('"')) {
    try { return JSON.parse(v); } catch { return v.slice(1, -1); }
  }
  return v;
}

function parseInstance(body) {
  const mods = [];
  const re = /^ {4}- target: \{fileID: (-?\d+)[^}]*\}\n {6}propertyPath: (.*)\n {6}value: ?(.*)\n[\s\S]*?^ {6}objectReference: \{fileID: (-?\d+)(?:, guid: (\w+))?/gm;
  for (const m of body.matchAll(re)) mods.push({ target: m[1], prop: m[2].trim(), value: m[3].trim(), refId: m[4], refGuid: m[5] });
  const modMap = new Map(mods.map((mod) => [`${mod.target}|${mod.prop}`, mod.value]));
  return {
    parent: ref(body, 'm_TransformParent', '    '),
    sourceGuid: (body.match(/^ {2}m_SourcePrefab: \{fileID: -?\d+, guid: (\w+)/m) || [])[1],
    mods,
    modMap,
    removedComps: new Set(listIds(body, 'm_RemovedComponents', '    ')),
    removedGos: new Set(listIds(body, 'm_RemovedGameObjects', '    ')),
  };
}

const push = (map, key, value) => (map.get(key) || map.set(key, []).get(key)).push(value);
const models = new Map();
function loadModel(file) {
  const key = path.resolve(file);
  if (models.has(key)) return models.get(key);
  const text = fs.readFileSync(key, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  if (!text.startsWith('%YAML')) throw new Error('Unity 텍스트 YAML 이 아닙니다 (Force Text 로 저장된 프리팹·씬만 읽음)');
  const model = {
    file: key, gos: new Map(), trs: new Map(), comps: new Map(), insts: new Map(),
    strippedTr: new Map(), strippedGo: new Map(), addedUnder: new Map(), addedComps: new Map(), roots: [],
  };
  const order = [];
  let sceneRoots = null;
  for (const doc of text.split(/^--- /m).slice(1)) {
    const head = doc.match(/^!u!\d+ &(-?\d+)( stripped)?[^\n]*\n(\w+):/);
    if (!head) continue;
    const [, id, stripped, type] = head;
    if (stripped) {
      const rec = { inst: ref(doc, 'm_PrefabInstance'), source: ref(doc, 'm_CorrespondingSourceObject') };
      if (type === 'GameObject') model.strippedGo.set(id, rec);
      else if (type.endsWith('Transform')) model.strippedTr.set(id, rec);
    } else if (type === 'GameObject') {
      model.gos.set(id, {
        name: unquote(field(doc, 'm_Name')),
        active: field(doc, 'm_IsActive') !== '0',
        comps: [...doc.matchAll(/^ {2}- (?:component|\d+): \{fileID: (-?\d+)\}/gm)].map((m) => m[1]),
      });
    } else if (type === 'PrefabInstance') {
      model.insts.set(id, parseInstance(doc));
      order.push({ inst: id });
    } else if (type === 'SceneRoots') {
      sceneRoots = listIds(doc, 'm_Roots');
    } else {
      const go = ref(doc, 'm_GameObject');
      if (go === undefined) continue;
      const script = type === 'MonoBehaviour' ? doc.match(/^ {2}m_Script: \{fileID: (-?\d+)(?:, guid: (\w+))?/m) : null;
      model.comps.set(id, { type, go, enabled: field(doc, 'm_Enabled') !== '0', script: script && { fileId: script[1], guid: script[2] } });
      if (type.endsWith('Transform')) {
        model.trs.set(id, { go, father: ref(doc, 'm_Father'), children: listIds(doc, 'm_Children') });
        order.push({ tr: id });
      }
    }
  }
  // 중첩 프리팹 인스턴스에 추가된 오브젝트(부모가 stripped Transform)·컴포넌트(대상이 stripped GameObject)
  for (const [id, tr] of model.trs) if (model.strippedTr.has(tr.father)) push(model.addedUnder, tr.father, id);
  for (const [id, comp] of model.comps) if (model.strippedGo.has(comp.go)) push(model.addedComps, comp.go, id);
  model.roots = sceneRoots
    ? sceneRoots.map((id) => (model.trs.has(id) ? { tr: id } : model.strippedTr.has(id) ? { inst: model.strippedTr.get(id).inst } : null)).filter(Boolean)
    : order.filter((r) => (r.tr ? model.trs.get(r.tr).father === '0' && model.gos.has(model.trs.get(r.tr).go) : model.insts.get(r.inst).parent === '0'));
  models.set(key, model);
  return model;
}

// ---- guid → 에셋 경로 ----
function findProjectRoot(file) {
  let dir = path.dirname(path.resolve(file));
  for (;;) {
    if (fs.existsSync(path.join(dir, 'Assets')) && fs.existsSync(path.join(dir, 'ProjectSettings'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

const indexes = new Map();
function guidIndex(root) {
  if (indexes.has(root)) return indexes.get(root);
  const hash = crypto.createHash('sha1').update(root.toLowerCase()).digest('hex').slice(0, 16);
  const idx = { root, cacheFile: path.join(os.tmpdir(), 'agenthub-prefab-dump', `${hash}.json`), map: {}, scanned: false };
  try { idx.map = JSON.parse(fs.readFileSync(idx.cacheFile, 'utf8')); } catch { /* 캐시 없음 */ }
  indexes.set(root, idx);
  return idx;
}
function scanGuids(idx) {
  const map = {};
  const buf = Buffer.alloc(200);
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name.endsWith('~')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (META_EXTS.some((ext) => entry.name.endsWith(ext))) {
        try {
          const fd = fs.openSync(full, 'r');
          const n = fs.readSync(fd, buf, 0, buf.length, 0);
          fs.closeSync(fd);
          const guid = buf.toString('utf8', 0, n).match(/guid: ([0-9a-f]{32})/);
          if (guid) map[guid[1]] = path.relative(idx.root, full.slice(0, -5)).replace(/\\/g, '/');
        } catch { /* 읽기 실패한 meta 는 건너뜀 */ }
      }
    }
  };
  for (const sub of ['Assets', 'Packages', path.join('Library', 'PackageCache')]) walk(path.join(idx.root, sub));
  idx.map = map;
  idx.scanned = true;
  try {
    fs.mkdirSync(path.dirname(idx.cacheFile), { recursive: true });
    fs.writeFileSync(idx.cacheFile, JSON.stringify(map));
  } catch { /* 캐시 저장 실패는 무시 */ }
}
function assetPath(root, guid, rescan = true) {
  if (!root || !guid) return null;
  const idx = guidIndex(root);
  let rel = idx.map[guid];
  if (rescan && (!rel || !fs.existsSync(path.join(root, rel))) && !idx.scanned) {
    scanGuids(idx);
    rel = idx.map[guid];
  }
  return rel || null;
}

// ---- 출력 ----
// frames: 바깥 파일부터 펼쳐 들어온 인스턴스 [{ model, inst, rec }]. ids[k] = 그 오브젝트의 frames[k].model 기준 fileID
function chainIds(id, frames) {
  const ids = new Array(frames.length + 1);
  ids[frames.length] = id;
  for (let k = frames.length - 1; k >= 0; k -= 1) ids[k] = nestedId(frames[k].inst, ids[k + 1]);
  return ids;
}
function override(ids, frames, prop) {
  for (let k = 0; k < frames.length; k += 1) {
    const value = frames[k].rec.modMap.get(`${ids[k + 1]}|${prop}`);
    if (value !== undefined) return value;
  }
  return undefined;
}
const isRemoved = (ids, frames, key) => frames.some((frame, k) => frame.rec[key].has(ids[k + 1]));

function dump(file) {
  const root = findProjectRoot(file);
  const top = loadModel(file);
  const out = [];
  const visiting = new Set([top.file]);

  const scriptName = (script) => {
    if (!script || !script.guid) return 'Missing(스크립트 없음)';
    if (!root) return `guid:${script.guid}`;
    const rel = assetPath(root, script.guid);
    if (!rel) return `Missing(${script.guid})`;
    const base = path.posix.basename(rel);
    return rel.endsWith('.cs') ? base.slice(0, -3) : `${base}:${script.fileId}`;
  };
  const loadSource = (guid) => {
    const rel = assetPath(root, guid);
    if (!rel || !rel.endsWith('.prefab')) return null;
    try { return { rel, model: loadModel(path.join(root, rel)) }; } catch { return null; }
  };
  const objName = (model, id) => {
    if (model.gos.has(id)) return model.gos.get(id).name;
    const comp = model.comps.get(id);
    if (comp) return `${model.gos.get(comp.go)?.name ?? '?'}(${comp.type === 'MonoBehaviour' ? scriptName(comp.script) : comp.type})`;
    return `&${id}`;
  };

  function compLabel(model, cid, frames) {
    const comp = model.comps.get(cid);
    if (!comp) return `?&${cid}`;
    const ids = chainIds(cid, frames);
    if (!showAll && HIDDEN.has(comp.type)) return null;
    let label = comp.type === 'MonoBehaviour' ? `${scriptName(comp.script)}#${ids[0]}` : comp.type;
    if ((override(ids, frames, 'm_Enabled') ?? (comp.enabled ? '1' : '0')) === '0') label += '(off)';
    return label;
  }

  // 컴포넌트 표시 이름과 --sub 로 찾을 fileID (숨긴 Transform·CanvasRenderer 포함, 제거된 것 제외)
  function compEntries(list) {
    const comps = [];
    const compIds = [];
    for (const [model, cid, frames, prefix] of list) {
      const ids = chainIds(cid, frames);
      if (isRemoved(ids, frames, 'removedComps')) continue;
      compIds.push(ids[0]);
      const label = compLabel(model, cid, frames);
      if (label) comps.push(`${prefix}${label}`);
    }
    return { comps, compIds };
  }

  function renderTr(model, trId, frames, depth, opts = {}) {
    const tr = model.trs.get(trId);
    const go = tr && model.gos.get(tr.go);
    if (!go) return;
    const goIds = chainIds(tr.go, frames);
    if (isRemoved(goIds, frames, 'removedGos')) return;
    const trIds = chainIds(trId, frames);
    const nameMod = override(goIds, frames, 'm_Name');
    const list = go.comps.map((cid) => [model, cid, frames, '']);
    frames.forEach((frame, k) => {
      for (const cid of frame.model.addedComps.get(goIds[k]) || []) list.push([frame.model, cid, frames.slice(0, k), '+']);
    });
    const { comps, compIds } = compEntries(list);
    out.push({
      depth, comps, compIds, tag: opts.tag, mods: opts.mods, added: opts.added, id: goIds[0],
      name: nameMod !== undefined ? unquote(nameMod) : go.name,
      active: (override(goIds, frames, 'm_IsActive') ?? (go.active ? '1' : '0')) !== '0',
    });
    if (opts.shallow) return;
    for (const child of tr.children) {
      if (model.trs.has(child)) renderTr(model, child, frames, depth + 1);
      else if (model.strippedTr.has(child)) renderInst(model, model.strippedTr.get(child).inst, frames, depth + 1);
    }
    frames.forEach((frame, k) => {
      for (const added of frame.model.addedUnder.get(trIds[k]) || []) renderTr(frame.model, added, frames.slice(0, k), depth + 1, { added: true });
    });
  }

  const renderRoot = (model, r, frames, depth, opts) => (r.tr ? renderTr(model, r.tr, frames, depth, opts) : renderInst(model, r.inst, frames, depth, opts));

  function renderInst(model, instId, frames, depth, opts = {}) {
    const rec = model.insts.get(instId);
    if (!rec) return;
    const src = loadSource(rec.sourceGuid);
    const shownId = chainIds(instId, frames)[0];
    const tag = `[프리팹 ${src ? src.rel : `없음 guid ${rec.sourceGuid}`} · 인스턴스 &${shownId} · 수정 ${rec.mods.length}]${opts.tag ? ` ${opts.tag}` : ''}`;
    const mods = showMods ? rec.mods.map((mod) => modText(src, mod)) : undefined;
    if (!src) {
      out.push({ depth, name: '?', id: shownId, active: true, comps: [], tag, mods, added: opts.added });
      renderAddedOf(model, instId, frames, depth + 1, null);
      return;
    }
    const deep = expand && !visiting.has(src.model.file);
    if (deep) visiting.add(src.model.file);
    const nf = [...frames, { model, inst: instId, rec }];
    src.model.roots.forEach((r, i) => renderRoot(src.model, r, nf, depth, { tag: i ? undefined : tag, mods: i ? undefined : mods, added: opts.added, shallow: !deep }));
    if (deep) visiting.delete(src.model.file);
    else renderAddedOf(model, instId, frames, depth + 1, src);
  }

  // 펼치지 않은 인스턴스: 그 인스턴스에 추가된 오브젝트·(루트 밖) 컴포넌트를 원본 위치와 함께 나열
  function renderAddedOf(model, instId, frames, depth, src) {
    const srcRootTr = src?.model.roots[0]?.tr;
    const where = (sourceId) => (src ? objName(src.model, src.model.trs.get(sourceId)?.go ?? sourceId) : `&${sourceId}`);
    for (const [strippedId, list] of model.addedUnder) {
      const rec = model.strippedTr.get(strippedId);
      if (rec.inst !== instId) continue;
      const tag = rec.source === srcRootTr ? undefined : `(원본 ${where(rec.source)} 아래)`;
      for (const added of list) renderTr(model, added, frames, depth, { added: true, tag });
    }
    const srcRootGo = srcRootTr && src.model.trs.get(srcRootTr).go;
    for (const [strippedId, list] of model.addedComps) {
      const rec = model.strippedGo.get(strippedId);
      if (rec.inst !== instId || rec.source === srcRootGo) continue;
      const { comps, compIds } = compEntries(list.map((cid) => [model, cid, frames, '+']));
      if (comps.length) out.push({ depth, name: `(원본 ${where(rec.source)})`, id: chainIds(strippedId, frames)[0], active: true, comps, compIds, added: true });
    }
  }

  function modText(src, mod) {
    const target = src ? objName(src.model, mod.target) : `&${mod.target}`;
    const value = mod.refId !== '0' || mod.refGuid
      ? `{fileID: ${mod.refId}${mod.refGuid ? `, ${assetPath(root, mod.refGuid, false) || `guid ${mod.refGuid}`}` : ''}}`
      : mod.value;
    return `${target}.${mod.prop} = ${value}`;
  }

  for (const r of top.roots) renderRoot(top, r, [], 0, {});
  return { root, out, rel: root ? path.relative(root, top.file).replace(/\\/g, '/') : file };
}

const lineText = (e, base) => `${'  '.repeat(e.depth - base)}${e.added ? '+ ' : ''}${e.name}${e.active ? '' : ' (off)'} &${e.id}${e.tag ? ` ${e.tag}` : ''}${e.comps.length ? ` : ${e.comps.join(', ')}` : ''}`;
function printRange(out, from, to, base) {
  for (let i = from; i < to; i += 1) {
    console.log(lineText(out[i], base));
    for (const mod of out[i].mods || []) console.log(`${'  '.repeat(out[i].depth - base + 1)}· ${mod}`);
  }
}
// 컴포넌트 표시 "+이름#fileID(off)" 에서 이름
const compName = (label) => label.match(/^\+?(.+?)(?:#-?\d+)?(?:\(off\))?$/)[1];
const matchesSub = (e) => subs.some((sub) => sub === e.name || sub === e.id || e.compIds?.includes(sub) || e.comps.some((label) => compName(label) === sub));
const subtreeEnd = (out, i) => {
  let j = i + 1;
  while (j < out.length && out[j].depth > out[i].depth) j += 1;
  return j;
};

console.log('표시: 이름 (off)=꺼짐 &fileID [중첩 프리팹 원본·인스턴스·수정 수] : 컴포넌트(off=꺼짐), 스크립트#fileID, +=중첩 프리팹에 추가됨');
let code = 0;
let subHit = false;
for (const file of files) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    console.error(`입력 오류: 파일 없음 ${file}`);
    code = 2;
    continue;
  }
  let result;
  try {
    result = dump(file);
  } catch (error) {
    console.error(`입력 오류: ${file}: ${error.message}`);
    code = 2;
    continue;
  }
  const { root, out, rel } = result;
  console.log(`\n# ${rel} (오브젝트 ${out.length}개${root ? '' : ', Unity 프로젝트 폴더를 못 찾아 스크립트는 guid 로 표시'})`);
  if (!subs.length) {
    printRange(out, 0, out.length, 0);
    continue;
  }
  for (let i = 0; i < out.length; i += 1) {
    if (!matchesSub(out[i])) continue;
    subHit = true;
    const names = [out[i].name];
    for (let j = i - 1, depth = out[i].depth; j >= 0 && depth > 0; j -= 1) {
      if (out[j].depth < depth) { names.unshift(out[j].name); depth = out[j].depth; }
    }
    console.log(`## ${names.join('/')}`);
    const end = subtreeEnd(out, i);
    printRange(out, i, end, out[i].depth);
    i = end - 1;
  }
}
if (code === 0 && subs.length && !subHit) {
  console.error(`--sub ${subs.join(', ')}: 일치하는 GameObject 없음${expand ? '' : ' (중첩 프리팹 안쪽은 --expand 를 붙여 찾음)'}`);
  code = 1;
}
process.exit(code);
