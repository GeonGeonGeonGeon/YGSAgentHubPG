#!/usr/bin/env node
// Unity 프리팹·씬(텍스트 YAML)의 참조 무결성 검사
// 사용: node tools/prefab-ref-check/run.js <프리팹|씬|폴더> [...] [--tree] [--no-guid] [--rescan]
//   폴더는 하위 .prefab·.unity 전체
//   문제(종료 1): 중복 fileID, 파일 안에 없는 fileID 참조, 프로젝트에 없는 guid(Missing Script 포함),
//                 원본 프리팹에 없는 stripped 대상, Transform 부모·자식/GameObject·컴포넌트 상호 참조 불일치
//   경고(종료 코드 영향 없음): 원본 프리팹에 없는 수정(m_Modifications) 대상 = 안 쓰는 오버라이드
//   --tree     검사 전에 tools/prefab-dump 로 계층·fileID·컴포넌트 트리 출력
//   --no-guid  guid 검사(.meta 색인)와 원본 프리팹 대조를 건너뜀
//   --rescan   guid 색인을 새로 만듦 (색인은 10분 지난 캐시일 때만 못 찾은 guid 때문에 다시 훑음 → 방금 만든 에셋이 없는 guid 로 나오면 사용)
// guid 색인은 경로 위쪽 Unity 프로젝트(Assets·ProjectSettings 있는 폴더)의 Assets·Packages·Library/PackageCache
// 모든 .meta 로 만들고 임시 폴더에 캐시. 캐시가 10분 넘었고 못 찾는 guid 가 있으면 한 번 다시 훑음
// 종료 코드: 0 문제 없음, 1 문제 있음, 2 입력 오류
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = '사용: node tools/prefab-ref-check/run.js <프리팹|씬|폴더> [...] [--tree] [--no-guid] [--rescan]';
const MASK = (1n << 63n) - 1n;
const DUMP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'prefab-dump', 'run.js');

function fail(message) {
  console.error(`입력 오류: ${message}`);
  console.error(USAGE);
  process.exit(2);
}

const inputs = [];
let tree = false;
let checkGuid = true;
let rescan = false;
const RESCAN_AGE_MS = 10 * 60 * 1000;
for (const arg of process.argv.slice(2)) {
  if (arg === '--tree') tree = true;
  else if (arg === '--no-guid') checkGuid = false;
  else if (arg === '--rescan') rescan = true;
  else if (arg.startsWith('--')) fail(`알 수 없는 옵션 ${arg}`);
  else inputs.push(arg);
}
if (!inputs.length) fail('프리팹(.prefab)·씬(.unity) 또는 폴더 경로가 필요합니다');

const files = [];
const walkPrefabs = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkPrefabs(full);
    else if (/\.(prefab|unity)$/.test(entry.name)) files.push(full);
  }
};
for (const input of inputs) {
  if (!fs.existsSync(input)) fail(`경로가 없습니다: ${input}`);
  if (fs.statSync(input).isDirectory()) walkPrefabs(input);
  else files.push(path.resolve(input));
}
if (!files.length) fail('폴더 안에 .prefab·.unity 가 없습니다');

// ---- YAML 문서 파싱 ----
const nestedId = (instanceId, sourceId) => ((BigInt(instanceId) ^ BigInt(sourceId)) & MASK).toString();
const isBuiltinGuid = (guid) => guid.startsWith('0000000000000000');
const REF = /\{fileID: (-?\d+)(?:, guid: ([0-9a-f]{32}))?/g;

const parsed = new Map();
function parseFile(file) {
  const key = path.resolve(file);
  if (parsed.has(key)) return parsed.get(key);
  const text = fs.readFileSync(key, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  if (!text.startsWith('%YAML')) throw new Error('Unity 텍스트 YAML 이 아닙니다 (Force Text 로 저장된 프리팹·씬만 읽음)');
  const lines = text.split('\n');
  const docs = [];
  let doc = null;
  lines.forEach((line, i) => {
    const head = line.match(/^--- !u!(\d+) &(-?\d+)( stripped)?/);
    if (head) {
      doc = { cls: head[1], id: head[2], stripped: !!head[3], line: i + 1, type: '', body: [] };
      docs.push(doc);
    } else if (doc) {
      if (!doc.type && /^\w+:$/.test(line)) doc.type = line.slice(0, -1);
      else doc.body.push({ text: line, no: i + 1 });
    }
  });
  const result = { file: key, docs, byId: new Map() };
  for (const d of docs) {
    if (!result.byId.has(d.id)) result.byId.set(d.id, []);
    result.byId.get(d.id).push(d);
    const text = d.body.map((l) => l.text).join('\n');
    const one = (k, indent = '  ') => (text.match(new RegExp(`^${indent}${k}: \\{fileID: (-?\\d+)(?:, guid: (\\w+))?`, 'm')) || []).slice(1);
    d.name = (text.match(/^ {2}m_Name: ?(.*)$/m) || [])[1]?.trim();
    d.go = one('m_GameObject')[0];
    d.father = one('m_Father')[0];
    d.children = listIds(text, 'm_Children');
    d.comps = [...text.matchAll(/^ {2}- (?:component|\d+): \{fileID: (-?\d+)\}/gm)].map((m) => m[1]);
    d.source = one('m_CorrespondingSourceObject');
    d.sourcePrefab = one('m_SourcePrefab')[1];
  }
  parsed.set(key, result);
  return result;
}
function listIds(text, key, indent = '  ') {
  const m = text.match(new RegExp(`^${indent}${key}:\\n((?:${indent}(?:- |  ).*\\n?)*)`, 'm'));
  return m ? [...m[1].matchAll(/\{fileID: (-?\d+)/g)].map((x) => x[1]) : [];
}

// 문서 안 참조 줄마다 필드 경로(들여쓰기로 계산)를 붙여 돌려줌
function refsOf(doc) {
  const out = [];
  const stack = [];
  let propertyPath = '';
  for (const { text, no } of doc.body) {
    const m = text.match(/^(\s*)(- )?([A-Za-z_][\w.\[\] ]*?):(?: |$)/);
    const lead = text.match(/^(\s*)(- )?/);
    const indent = lead[1].length + (lead[2] ? 2 : 0);
    if (m) {
      while (stack.length && stack.at(-1).indent >= indent) stack.pop();
      stack.push({ indent, key: m[3] });
      if (m[3] === 'propertyPath') propertyPath = text.slice(text.indexOf(':') + 1).trim();
    }
    for (const r of text.matchAll(REF)) {
      if (r[1] === '0') continue;
      let field = stack.map((s) => s.key).join('.');
      if (field.endsWith('.objectReference') && propertyPath) field += `(${propertyPath})`;
      out.push({ no, fileId: r[1], guid: r[2], field });
    }
  }
  return out;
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
  const idx = { root, cacheFile: path.join(os.tmpdir(), 'agenthub-prefab-ref-check', `${hash}.json`), map: null, scanned: false };
  try {
    if (!rescan) idx.map = JSON.parse(fs.readFileSync(idx.cacheFile, 'utf8'));
    idx.fresh = Date.now() - fs.statSync(idx.cacheFile).mtimeMs < RESCAN_AGE_MS;
  } catch { /* 캐시 없음 */ }
  indexes.set(root, idx);
  if (!idx.map) scanGuids(idx);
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
      else if (entry.name.endsWith('.meta')) {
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
function assetPath(root, guid) {
  const idx = guidIndex(root);
  let rel = idx.map[guid];
  if ((!rel || !fs.existsSync(path.join(root, rel))) && !idx.scanned && !idx.fresh) {
    scanGuids(idx);
    rel = idx.map[guid];
  }
  return rel && fs.existsSync(path.join(root, rel)) ? rel : null;
}

// 프리팹에서 주소로 쓸 수 있는 fileID 전체 (자기 문서 + 중첩 인스턴스 원본의 fileID 를 인스턴스 id 와 XOR)
// complete=false: 중첩 원본이 모델(.fbx 등)·없는 에셋이라 목록이 불완전 → 없다고 단정하지 않음
const addressCache = new Map();
function addressable(root, file, seen = new Set()) {
  if (addressCache.has(file)) return addressCache.get(file);
  const ids = new Set();
  if (seen.has(file)) return { ids, complete: false };
  seen.add(file);
  let complete = true;
  const model = parseFile(file);
  for (const d of model.docs) if (!d.stripped) ids.add(d.id);
  for (const d of model.docs) {
    if (d.type !== 'PrefabInstance' || !d.sourcePrefab) continue;
    const rel = assetPath(root, d.sourcePrefab);
    if (!rel || !rel.endsWith('.prefab')) { complete = false; continue; }
    const inner = addressable(root, path.join(root, rel), seen);
    if (!inner.complete) complete = false;
    for (const id of inner.ids) ids.add(nestedId(d.id, id));
  }
  const result = { ids, complete };
  addressCache.set(file, result);
  return result;
}

// ---- 검사 ----
function check(file) {
  const model = parseFile(file);
  const root = checkGuid ? findProjectRoot(file) : null;
  const problems = [];
  const warnings = [];
  const goName = (id) => {
    const d = model.byId.get(id)?.[0];
    if (!d) return null;
    if (d.type === 'GameObject') return d.stripped ? `중첩 GO &${id}` : `'${d.name ?? ''}'`;
    return null;
  };
  const owner = (d) => {
    let label = `${d.type || `!u!${d.cls}`} &${d.id}${d.stripped ? ' stripped' : ''}`;
    const name = d.type === 'GameObject' ? goName(d.id) : d.go ? goName(d.go) : null;
    if (name && d.type !== 'GameObject') label += ` (GO ${name})`;
    else if (name) label += ` ${name}`;
    return label;
  };

  for (const [id, list] of model.byId) {
    if (list.length > 1) problems.push(`[중복 fileID] &${id} 줄 ${list.map((d) => d.line).join(', ')} (${list.map((d) => d.type).join('·')})`);
  }

  const missingGuids = new Map();
  const sourceMissing = new Map(); // 원본 파일 → { file, ids: Map }
  const sourceIds = (guid) => {
    const rel = assetPath(root, guid);
    if (!rel || !rel.endsWith('.prefab')) return null;
    return { rel, ...addressable(root, path.join(root, rel)) };
  };
  for (const d of model.docs) {
    for (const r of refsOf(d)) {
      if (!r.guid) {
        if (!model.byId.has(r.fileId)) problems.push(`[끊긴 참조] 줄 ${r.no} ${owner(d)} ${r.field} → fileID ${r.fileId} 없음`);
        continue;
      }
      if (!root || isBuiltinGuid(r.guid)) continue;
      const rel = assetPath(root, r.guid);
      if (!rel) {
        const kind = r.field === 'm_Script' ? 'Missing Script' : r.field;
        if (!missingGuids.has(r.guid)) missingGuids.set(r.guid, []);
        missingGuids.get(r.guid).push(`줄 ${r.no} ${owner(d)} ${kind}`);
        continue;
      }
      const isSourceRef = /m_CorrespondingSourceObject$|\.target$|m_Removed\w+$/.test(r.field);
      if (!isSourceRef || !rel.endsWith('.prefab')) continue;
      const src = sourceIds(r.guid);
      if (!src || !src.complete || src.ids.has(r.fileId)) continue;
      if (r.field.endsWith('m_CorrespondingSourceObject')) problems.push(`[원본에 없음] 줄 ${r.no} ${owner(d)} → ${src.rel} fileID ${r.fileId}`);
      else {
        const k = `${d.id}|${r.fileId}`;
        const entry = sourceMissing.get(k) || { d, rel: src.rel, fileId: r.fileId, lines: [] };
        entry.lines.push(r.no);
        sourceMissing.set(k, entry);
      }
    }
    if (d.type === 'MonoBehaviour' && !d.stripped && /^ {2}m_Script: \{fileID: 0\}/m.test(d.body.map((l) => l.text).join('\n'))) {
      problems.push(`[Missing Script] 줄 ${d.line} ${owner(d)} m_Script 가 비어 있음`);
    }
  }
  for (const [guid, where] of missingGuids) problems.push(`[없는 guid] ${guid} (${where.length}곳) ${where.slice(0, 5).join(' / ')}${where.length > 5 ? ' …' : ''}`);
  for (const e of sourceMissing.values()) {
    warnings.push(`[안 쓰는 수정] 줄 ${e.lines[0]} ${owner(e.d)} → ${e.rel} fileID ${e.fileId} 없음 (${e.lines.length}건)`);
  }

  // 계층·컴포넌트 상호 참조
  const first = (id) => model.byId.get(id)?.[0];
  for (const d of model.docs) {
    if (d.stripped) continue;
    if (d.type.endsWith('Transform')) {
      for (const c of d.children) {
        const child = first(c);
        if (child && !child.stripped && child.father !== d.id) problems.push(`[계층 불일치] 줄 ${d.line} ${owner(d)} m_Children 의 &${c} 는 m_Father 가 &${child.father}`);
      }
      const father = d.father && d.father !== '0' ? first(d.father) : null;
      if (father && !father.stripped && !father.children.includes(d.id)) problems.push(`[계층 불일치] 줄 ${d.line} ${owner(d)} m_Father &${d.father} 의 m_Children 에 없음`);
    }
    if (d.type === 'GameObject') {
      for (const c of d.comps) {
        const comp = first(c);
        if (comp && !comp.stripped && comp.go !== d.id) problems.push(`[컴포넌트 불일치] 줄 ${d.line} ${owner(d)} m_Component 의 &${c} 는 m_GameObject 가 &${comp.go}`);
      }
    } else if (d.go && d.go !== '0') {
      const g = first(d.go);
      if (g && g.type === 'GameObject' && !g.stripped && !g.comps.includes(d.id)) problems.push(`[컴포넌트 불일치] 줄 ${d.line} ${owner(d)} 가 GO &${d.go} 의 m_Component 에 없음`);
    }
  }
  return { model, problems, warnings };
}

let total = 0;
for (const file of files) {
  const shown = (() => {
    const root = findProjectRoot(file);
    return root ? path.relative(root, file).replace(/\\/g, '/') : file;
  })();
  if (tree) {
    const r = spawnSync(process.execPath, [DUMP, file], { encoding: 'utf8' });
    process.stdout.write(r.stdout || '');
    if (r.status !== 0) process.stdout.write(`(트리 출력 실패: ${(r.stderr || '').trim()})\n`);
  }
  let result;
  try { result = check(file); } catch (err) {
    console.error(`입력 오류: ${shown}: ${err.message}`);
    process.exit(2);
  }
  const { model, problems, warnings } = result;
  const nested = model.docs.filter((d) => d.type === 'PrefabInstance').length;
  console.log(`== ${shown} (문서 ${model.docs.length}, 중첩 인스턴스 ${nested})`);
  for (const p of problems) console.log(p);
  for (const w of warnings) console.log(`경고 ${w}`);
  console.log(problems.length || warnings.length ? `문제 ${problems.length}, 경고 ${warnings.length}` : '문제 없음');
  total += problems.length;
}
if (files.length > 1) console.log(`\n합계: 파일 ${files.length}, 문제 ${total}`);
process.exit(total ? 1 : 0);
