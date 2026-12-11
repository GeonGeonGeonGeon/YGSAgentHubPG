#!/usr/bin/env node
// Unity 프리팹 텍스트(m_text 를 가진 컴포넌트: TextMeshProExtensions·TMP)의 로컬라이징 키 적용 검사
// 사용: node tools/prefab-loc-check/run.js <프리팹|폴더> [...] [--table <LocalizingTextTable.csv>]
//   - 키 없는 글자: m_StringKey 가 비었는데 m_text 에 영문·한글이 있는 텍스트 (리치 텍스트 태그 제외, 숫자·기호만이면 넘김)
//   - 표에 없는 키: m_StringKey 가 표의 StringKey 열에 없음
//   - 참조: 같은 프리팹(중첩 원본 포함) 안의 다른 스크립트 필드가 그 텍스트 컴포넌트를 가리키면 "스크립트.필드" 표시 (코드가 글자를 바꿀 가능성)
// 중첩 프리팹 인스턴스는 이 파일이 덮어쓴 m_text·m_StringKey 만 검사 (원본 값은 원본 프리팹을 따로 넣어 검사, LocalizingKeyCheck.cs 와 같은 기준)
// 표 기본값: 프로젝트(Assets·ProjectSettings 가 있는 상위 폴더)/Assets/DataTable/CSV/LocalizingTextTable.csv
// 스크립트·중첩 원본 이름은 프로젝트의 .cs/.prefab .meta guid 로 찾음 (임시 폴더 캐시, 못 찾는 guid 가 있을 때만 다시 훑음)
// 종료 코드: 0 문제 없음, 1 키 없는 글자나 표에 없는 키 있음, 2 입력 오류
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const USAGE = '사용: node tools/prefab-loc-check/run.js <프리팹|폴더> [...] [--table <LocalizingTextTable.csv>]';
const MASK = (1n << 63n) - 1n;
const LETTER = /[A-Za-z가-힣]/;
const TAG = /<[^>]*>/g;
const TEXT_PROPS = new Set(['m_text', 'm_StringKey']);

function fail(message) {
  console.error(message);
  console.error(USAGE);
  process.exit(2);
}

// ---- 인자 ----
const inputs = [];
let tableArg = null;
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--table') {
    tableArg = argv[++i];
    if (!tableArg) fail('--table 뒤에 csv 경로가 필요합니다.');
  } else if (argv[i].startsWith('--')) fail(`모르는 옵션: ${argv[i]}`);
  else inputs.push(argv[i]);
}
if (!inputs.length) fail('프리팹 경로가 필요합니다.');

const prefabs = [];
const walkPrefabs = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkPrefabs(full);
    else if (entry.name.endsWith('.prefab')) prefabs.push(full);
  }
};
for (const input of inputs) {
  const full = path.resolve(input);
  if (!fs.existsSync(full)) fail(`경로 없음: ${input}`);
  if (fs.statSync(full).isDirectory()) walkPrefabs(full);
  else prefabs.push(full);
}
if (!prefabs.length) fail('폴더 안에 .prefab 이 없습니다.');

// ---- YAML 스칼라 ----
const indentOf = (line) => line.length - line.trimStart().length;
// 여러 줄 스칼라 접기: 줄바꿈 하나는 공백, 빈 줄 k 개는 줄바꿈 k 개, 큰따옴표에서 줄 끝 \ 는 그냥 이어 붙임
function fold(parts, quoted) {
  let out = '';
  let empties = 0;
  let joinTight = false;
  parts.forEach((raw, i) => {
    let line = i === 0 ? raw.trimEnd() : raw.trim();
    if (i > 0 && line === '' && i < parts.length - 1) { empties++; return; }
    if (i > 0) out += joinTight ? '' : empties ? '\n'.repeat(empties) : ' ';
    empties = 0;
    joinTight = false;
    if (quoted === '"') {
      const slashes = line.match(/\\*$/)[0].length;
      if (slashes % 2 === 1) { line = line.slice(0, -1); joinTight = true; }
    }
    out += line;
  });
  return out;
}
const ESC = { n: '\n', t: '\t', r: '\r', '0': '\0', '"': '"', '\\': '\\', '/': '/', ' ': ' ', _: ' ', N: '\u0085', L: ' ', P: ' ', a: '\x07', b: '\b', e: '\x1b', f: '\f', v: '\v' };
const unescape = (s) => s.replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|.)/g, (m, c) =>
  c.length > 1 ? String.fromCodePoint(parseInt(c.slice(1), 16)) : (ESC[c] ?? c));

// lines[i] 가 "key: 값" 일 때 값을 읽음 (따옴표 여러 줄, 들여쓴 이어짐 줄 포함)
function readScalar(lines, i) {
  const line = lines[i];
  const rest = line.slice(line.indexOf(':') + 1).replace(/^ /, '');
  const q = rest[0];
  if (q === '"' || q === "'") {
    const parts = [];
    let text = rest.slice(1);
    for (let j = i; ; j++) {
      if (j > i) text = lines[j] ?? '';
      let end = -1;
      for (let k = 0; k < text.length; k++) {
        if (q === '"' && text[k] === '\\') { k++; continue; }
        if (text[k] === q) {
          if (q === "'" && text[k + 1] === "'") { k++; continue; }
          end = k;
          break;
        }
      }
      if (end >= 0 || j >= lines.length - 1) {
        parts.push(end >= 0 ? text.slice(0, end) : text);
        const joined = fold(parts, q);
        return q === '"' ? unescape(joined) : joined.replace(/''/g, "'");
      }
      parts.push(text);
    }
  }
  const parts = [rest];
  const base = indentOf(line);
  for (let j = i + 1; j < lines.length && lines[j].trim() && indentOf(lines[j]) > base; j++) parts.push(lines[j]);
  return fold(parts, '').trim();
}
const fieldLine = (lines, key, indent = '  ') => lines.findIndex((l) => l.startsWith(`${indent}${key}:`));
const fieldValue = (lines, key) => { const i = fieldLine(lines, key); return i < 0 ? null : readScalar(lines, i); };
const refOf = (body, key) => (body.match(new RegExp(`^  ${key}: \\{fileID: (-?\\d+)`, 'm')) || [])[1];
const sourceOf = (body, key) => body.match(new RegExp(`${key}: \\{fileID: (-?\\d+),\\s*guid: ([0-9a-f]{32})`));

// ---- 프로젝트·guid 색인 ----
function findProjectRoot(file) {
  let dir = path.dirname(file);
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
  const idx = { root, cacheFile: path.join(os.tmpdir(), 'agenthub-prefab-loc-check', `${hash}.json`), map: {}, scanned: false };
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
      else if (entry.name.endsWith('.cs.meta') || entry.name.endsWith('.prefab.meta')) {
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
  if (!root || !guid) return null;
  const idx = guidIndex(root);
  let rel = idx.map[guid];
  if ((!rel || !fs.existsSync(path.join(root, rel))) && !idx.scanned) {
    scanGuids(idx);
    rel = idx.map[guid];
  }
  return rel ? path.join(root, rel) : null;
}

// ---- 프리팹 모델 ----
const models = new Map();
function loadModel(file) {
  if (models.has(file)) return models.get(file);
  const model = { file, root: findProjectRoot(file), docs: new Map(), instances: [], trOf: new Map() };
  models.set(file, model);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { model.missing = true; return model; }
  for (const chunk of text.split(/^--- /m).slice(1)) {
    const head = chunk.match(/^!u!(\d+) &(-?\d+)( stripped)?/);
    if (!head) continue;
    const lines = chunk.split(/\r?\n/);
    const body = lines.slice(1).join('\n');
    const doc = { cls: Number(head[1]), id: head[2], stripped: !!head[3], lines, body };
    model.docs.set(doc.id, doc);
    if (doc.stripped) {
      const src = sourceOf(body, 'm_CorrespondingSourceObject');
      doc.source = src && { id: src[1], guid: src[2] };
      doc.instance = refOf(body, 'm_PrefabInstance');
      continue;
    }
    doc.go = refOf(body, 'm_GameObject');
    if (doc.cls === 1) doc.name = fieldValue(lines, 'm_Name') ?? '';
    if (doc.cls === 4 || doc.cls === 224) { doc.father = refOf(body, 'm_Father'); model.trOf.set(doc.go, doc); }
    if (doc.cls === 114) {
      doc.script = (body.match(/^  m_Script: \{fileID: -?\d+, guid: ([0-9a-f]{32})/m) || [])[1];
      const ti = fieldLine(lines, 'm_text');
      if (ti >= 0) {
        doc.isText = true;
        doc.text = readScalar(lines, ti);
        doc.key = fieldValue(lines, 'm_StringKey');
      }
    }
    if (doc.cls === 1001) {
      const src = sourceOf(body, 'm_SourcePrefab');
      const inst = { id: doc.id, guid: src && src[2], parent: (body.match(/^    m_TransformParent: \{fileID: (-?\d+)/m) || [])[1] || '0', mods: [] };
      for (const part of body.split(/^    - target: /m).slice(1)) {
        const target = part.match(/^\{fileID: (-?\d+),\s*guid: ([0-9a-f]{32})/);
        const plines = part.split(/\r?\n/);
        const pi = fieldLine(plines, 'propertyPath', '      ');
        const vi = fieldLine(plines, 'value', '      ');
        if (!target || pi < 0) continue;
        inst.mods.push({ target: target[1], guid: target[2], prop: readScalar(plines, pi), value: vi < 0 ? '' : readScalar(plines, vi) });
      }
      model.instances.push(inst);
    }
  }
  return model;
}
const sourceModel = (model, inst) => {
  const file = assetPath(model.root, inst.guid);
  return file ? loadModel(file) : null;
};
const nestedId = (instanceId, id) => ((BigInt(instanceId) ^ BigInt(id)) & MASK).toString();

// model 안 오브젝트 id 를 찾아 { model, doc, chain(바깥→안 인스턴스 [{model, inst, id}]) } 로 돌려줌. 중첩 원본까지 내려감
function locate(model, id, depth = 0) {
  if (depth > 12) return null;
  const doc = model.docs.get(id);
  if (doc && !doc.stripped) return { model, doc, chain: [] };
  const tries = [];
  if (doc?.stripped && doc.source) {
    const inst = model.instances.find((p) => p.id === doc.instance);
    if (inst) tries.push([inst, doc.source.id]);
  }
  for (const inst of model.instances) tries.push([inst, nestedId(inst.id, id)]);
  for (const [inst, inner] of tries) {
    const src = sourceModel(model, inst);
    if (!src || src.missing) continue;
    const found = locate(src, inner, depth + 1);
    if (found) return { ...found, chain: [{ model, inst, id: inner }, ...found.chain] };
  }
  return null;
}

// 인스턴스 안 원본 id 에 대응하는 이 파일의 stripped 문서 id (있으면 참조 검사에 씀)
const strippedFor = (model, inst, inner) =>
  [...model.docs.values()].find((d) => d.stripped && d.instance === inst.id && d.source?.id === inner)?.id;

// GameObject 계층 경로 (model 기준, 중첩 인스턴스 이름 덮어쓰기 반영)
function goPath(model, goId, depth = 0) {
  if (depth > 64) return '?';
  const doc = model.docs.get(goId);
  if (!doc) return '?';
  if (doc.stripped) return objectPath(model, goId, depth + 1);
  const tr = model.trOf.get(goId);
  const father = tr?.father;
  const parent = father && father !== '0' ? objectPath(model, father, depth + 1) : '';
  return parent ? `${parent}/${doc.name}` : doc.name;
}
// 아무 오브젝트(GameObject·Transform·컴포넌트)의 GameObject 경로
function objectPath(model, id, depth = 0) {
  if (depth > 64) return '?';
  const doc = model.docs.get(id);
  if (doc && !doc.stripped) return doc.cls === 1 ? goPath(model, id, depth + 1) : goPath(model, doc.go, depth + 1);
  const found = locate(model, id);
  if (!found || !found.chain.length) return '?';
  const { inst, id: inner } = found.chain[0];
  return instancePath(model, inst, inner, depth + 1);
}
// 인스턴스 inst 의 원본 오브젝트 inner 경로 = 인스턴스 부모 경로 + 원본 안 경로 (원본 루트 이름 덮어쓰기 반영)
function instancePath(model, inst, inner, depth = 0) {
  const src = sourceModel(model, inst);
  if (!src || src.missing) return '?';
  const segs = objectPath(src, inner, depth + 1).split('/');
  const rootGo = [...src.trOf.values()].find((t) => t.father === '0')?.go;
  const rename = rootGo && inst.mods.find((m) => m.prop === 'm_Name' && m.target === rootGo);
  if (rename) segs[0] = rename.value;
  const parent = inst.parent !== '0' ? objectPath(model, inst.parent, depth + 1) : '';
  return parent ? `${parent}/${segs.join('/')}` : segs.join('/');
}

// model 안에서 컴포넌트 id 를 가리키는 다른 MonoBehaviour 필드 목록 ("스크립트.필드")
function refsTo(model, id) {
  if (!id) return [];
  const pat = new RegExp(`\\{fileID: ${id}[,}]`);
  const out = [];
  for (const doc of model.docs.values()) {
    if (doc.cls !== 114 || doc.stripped || doc.id === id || !pat.test(doc.body)) continue;
    const lines = doc.lines;
    for (let i = 1; i < lines.length; i++) {
      if (!pat.test(lines[i])) continue;
      let key = (lines[i].match(/^\s*-?\s*(\w+):\s*\{fileID/) || [])[1];
      for (let j = i - 1; !key && j > 0; j--) {
        if (indentOf(lines[j]) < indentOf(lines[i]) || (indentOf(lines[j]) === indentOf(lines[i]) && !lines[j].trim().startsWith('-'))) {
          key = (lines[j].match(/^\s*-?\s*(\w+):/) || [])[1];
        }
      }
      const script = assetPath(model.root, doc.script);
      out.push(`${script ? path.basename(script, '.cs') : `guid:${(doc.script || '?').slice(0, 8)}`}.${key || '?'}`);
    }
  }
  return out;
}

// 중첩 인스턴스 대상의 실제 값: 가장 안쪽 원본 값에 바깥쪽 덮어쓰기를 차례로 반영하고, 각 단계의 참조를 모음
function nestedText(model, inst, inner) {
  const src = sourceModel(model, inst);
  const found = src && !src.missing && locate(src, inner);
  if (!found || !found.doc.isText) return null;
  const val = { text: found.doc.text, key: found.doc.key, hasKeyField: found.doc.key !== null, refs: refsTo(found.model, found.doc.id) };
  const levels = [{ model, inst, id: inner }, ...found.chain];
  for (let k = levels.length - 1; k >= 0; k--) {
    const { model: m, inst: p, id } = levels[k];
    for (const mod of p.mods) {
      if (mod.target !== id || mod.guid !== p.guid) continue;
      if (mod.prop === 'm_text') val.text = mod.value;
      if (mod.prop === 'm_StringKey') { val.key = mod.value; val.hasKeyField = true; }
    }
    val.refs.push(...refsTo(m, strippedFor(m, p, id)));
  }
  return val;
}

// ---- 표 ----
function loadTableKeys(file) {
  let text = fs.readFileSync(file, 'utf8');
  while (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const keys = new Set();
  let field = '';
  let row = [];
  let quoted = false;
  let line = 0;
  const endRow = () => { row.push(field); if (line++ > 0 && row[0]) keys.add(row[0]); row = []; field = ''; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') quoted = false; else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; } else if (c === '\n') endRow();
    else if (c !== '\r') field += c;
  }
  if (field || row.length) endRow();
  return keys;
}

// ---- 검사 ----
const show = (s) => {
  const one = s.replace(/\r?\n/g, '⏎');
  return `"${one.length > 60 ? `${one.slice(0, 60)}…` : one}"`;
};
const hasLetters = (s) => LETTER.test((s || '').replace(TAG, ''));
const tables = new Map();
let literalTotal = 0;
let literalRefTotal = 0;
let missingTotal = 0;
let tableError = false;

for (const file of prefabs) {
  const model = loadModel(file);
  const rel = model.root ? path.relative(model.root, file).replace(/\\/g, '/') : file;
  const tableFile = tableArg ? path.resolve(tableArg) : model.root && path.join(model.root, 'Assets', 'DataTable', 'CSV', 'LocalizingTextTable.csv');
  if (!tableFile || !fs.existsSync(tableFile)) {
    console.error(`표를 찾지 못함: ${tableFile || '(Unity 프로젝트 밖)'} — --table 로 지정하세요. (${rel})`);
    tableError = true;
    continue;
  }
  if (!tables.has(tableFile)) tables.set(tableFile, loadTableKeys(tableFile));
  const keys = tables.get(tableFile);

  const items = [];
  const check = (where, val, keySetHere, textSetHere, nested) => {
    const ref = val.refs.length ? `참조 ${[...new Set(val.refs)].join(', ')}` : '참조 없음';
    if (val.key) {
      if (keySetHere && !keys.has(val.key)) items.push(`표에 없는 키  ${where}  ${val.key}  ${show(val.text || '')}  ${ref}${nested}`);
      return;
    }
    if (!textSetHere || !hasLetters(val.text)) return;
    items.push(`키 없는 글자  ${where}  ${show(val.text)}  ${ref}${val.hasKeyField ? '' : '  (m_StringKey 필드 없음: TMP)'}${nested}`);
    literalTotal++;
    if (val.refs.length) literalRefTotal++;
  };

  let count = 0;
  for (const doc of model.docs.values()) {
    if (!doc.isText) continue;
    count++;
    check(objectPath(model, doc.id), { text: doc.text, key: doc.key, hasKeyField: doc.key !== null, refs: refsTo(model, doc.id) }, true, true, '');
  }
  const nestedNames = new Set();
  for (const inst of model.instances) {
    const srcFile = assetPath(model.root, inst.guid);
    if (srcFile) nestedNames.add(path.basename(srcFile));
    const targets = new Map();
    for (const mod of inst.mods) {
      if (!TEXT_PROPS.has(mod.prop) || mod.guid !== inst.guid) continue;
      const t = targets.get(mod.target) || targets.set(mod.target, new Set()).get(mod.target);
      t.add(mod.prop);
    }
    for (const [target, props] of targets) {
      const val = nestedText(model, inst, target);
      if (!val) continue;
      count++;
      const keySet = props.has('m_StringKey');
      check(instancePath(model, inst, target), val, keySet, props.has('m_text') || keySet, `  (중첩 ${srcFile ? path.basename(srcFile) : inst.guid} 덮어쓰기)`);
    }
  }
  const bad = items.filter((s) => s.startsWith('표에 없는 키')).length;
  missingTotal += bad;
  console.log(`== ${rel} — 텍스트 ${count} · 키 없는 글자 ${items.length - bad} · 표에 없는 키 ${bad}`);
  for (const line of items) console.log(`  ${line}`);
  if (nestedNames.size) console.log(`  중첩 프리팹(원본 값은 따로 검사): ${[...nestedNames].join(', ')}`);
}

console.log(`합계: 프리팹 ${prefabs.length} · 키 없는 글자 ${literalTotal} (그중 참조됨 ${literalRefTotal}) · 표에 없는 키 ${missingTotal}`);
process.exit(tableError ? 2 : literalTotal + missingTotal ? 1 : 0);
