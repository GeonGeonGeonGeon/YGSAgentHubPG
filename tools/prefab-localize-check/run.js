#!/usr/bin/env node
// Unity 프리팹·씬의 텍스트 컴포넌트(TMP m_text·UGUI m_Text)마다 계층 경로·텍스트·m_StringKey·로컬라이징 표 존재 여부·
// 그 컴포넌트를 참조하는 스크립트 필드를 한 줄씩 출력. 중첩 프리팹 인스턴스의 m_text·m_StringKey 오버라이드도 같은 형식으로 출력
// 사용: node tools/prefab-localize-check/run.js <프리팹|씬|폴더> [...] [--table <csv>]... [--nested] [--issues]
//   폴더      하위 .prefab 전체 (재귀)
//   --table   키를 확인할 표 CSV (여러 번 가능). 없으면 Unity 프로젝트의 Assets/DataTable/CSV/LocalizingTextTable*.csv 전체
//   --nested  중첩 인스턴스의 원본 프리팹도 따로 점검 (한 번씩)
//   --issues  KEY_MISSING·NOKEY·NOKEY_REF 줄만 출력
// 상태: KEY 표 전체에 있음 · KEY_MISSING(언어) 그 표에 키 없음 · NOKEY 키 없이 한글 텍스트, 참조 스크립트 없음 ·
//       NOKEY_REF 키 없이 한글 텍스트, 스크립트가 참조(실행 중 덮어쓰는 자리 표시용인지 코드 확인) · NOKEY_ETC 키 없음, 한글 없음(숫자·기호·영문, 참조 있으면 ref 표시) · EMPTY 빈 텍스트
// 종료 코드: 0 점검 완료(문제가 있어도 0, 마지막 줄 요약 참고), 1 읽을 수 없는 파일 있음, 2 입력 오류
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const USAGE = '사용: node tools/prefab-localize-check/run.js <프리팹|씬|폴더> [...] [--table <csv>]... [--nested] [--issues]';
const ISSUES = new Set(['KEY_MISSING', 'NOKEY', 'NOKEY_REF']);
const SKIP_REF = /^(m_GameObject|m_Script|m_CorrespondingSourceObject|m_PrefabInstance|m_PrefabAsset|m_Father|m_Children|m_Component)$/;

function fail(message) {
  console.error(`입력 오류: ${message}`);
  console.error(USAGE);
  process.exit(2);
}

const inputs = [];
const tableArgs = [];
let nested = false;
let issuesOnly = false;
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === '--nested') nested = true;
  else if (arg === '--issues') issuesOnly = true;
  else if (arg === '--table') {
    if (!argv[i + 1]) fail('--table 뒤에 CSV 경로가 필요합니다');
    tableArgs.push(argv[++i]);
  } else if (arg.startsWith('--')) fail(`알 수 없는 옵션 ${arg}`);
  else inputs.push(arg);
}
if (!inputs.length) fail('프리팹(.prefab)·씬(.unity) 또는 폴더 경로가 필요합니다');

const files = [];
const walkPrefabs = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkPrefabs(full);
    else if (entry.name.endsWith('.prefab')) files.push(full);
  }
};
for (const input of inputs) {
  if (!fs.existsSync(input)) fail(`경로가 없습니다: ${input}`);
  if (fs.statSync(input).isDirectory()) walkPrefabs(input);
  else files.push(input);
}
if (!files.length) fail('폴더 안에 .prefab 이 없습니다');

// ---- Unity 프로젝트·guid 색인 ----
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
function assetPath(root, guid) {
  if (!root || !guid) return null;
  let idx = indexes.get(root);
  if (!idx) {
    const hash = crypto.createHash('sha1').update(root.toLowerCase()).digest('hex').slice(0, 16);
    idx = { cacheFile: path.join(os.tmpdir(), 'agenthub-prefab-localize-check', `${hash}.json`), map: {}, scanned: false };
    try { idx.map = JSON.parse(fs.readFileSync(idx.cacheFile, 'utf8')); } catch { /* 캐시 없음 */ }
    indexes.set(root, idx);
  }
  let rel = idx.map[guid];
  if ((!rel || !fs.existsSync(path.join(root, rel))) && !idx.scanned) {
    const map = {};
    const buf = Buffer.alloc(200);
    const walk = (dir) => {
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name.endsWith('~')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.cs.meta') || entry.name.endsWith('.prefab.meta') || entry.name.endsWith('.dll.meta')) {
          try {
            const fd = fs.openSync(full, 'r');
            const n = fs.readSync(fd, buf, 0, buf.length, 0);
            fs.closeSync(fd);
            const m = buf.toString('utf8', 0, n).match(/guid: ([0-9a-f]{32})/);
            if (m) map[m[1]] = path.relative(root, full.slice(0, -5)).replace(/\\/g, '/');
          } catch { /* 읽기 실패한 meta 는 건너뜀 */ }
        }
      }
    };
    for (const sub of ['Assets', 'Packages', path.join('Library', 'PackageCache')]) walk(path.join(root, sub));
    idx.map = map;
    idx.scanned = true;
    try {
      fs.mkdirSync(path.dirname(idx.cacheFile), { recursive: true });
      fs.writeFileSync(idx.cacheFile, JSON.stringify(map));
    } catch { /* 캐시 저장 실패는 무시 */ }
    rel = map[guid];
  }
  return rel || null;
}

// ---- 로컬라이징 표 ----
function csvFirstColumn(text) {
  const keys = new Set();
  let i = 0;
  let first = true;
  const n = text.length;
  while (i < n) {
    let value = '';
    if (text[i] === '"') {
      i += 1;
      for (;;) {
        const q = text.indexOf('"', i);
        if (q < 0) { value += text.slice(i); i = n; break; }
        value += text.slice(i, q);
        if (text[q + 1] === '"') { value += '"'; i = q + 2; } else { i = q + 1; break; }
      }
    } else {
      const m = /[,\r\n]/.exec(text.slice(i, i + 4096));
      const end = m ? i + m.index : n;
      value = text.slice(i, end);
      i = end;
    }
    if (!first && value) keys.add(value);
    first = false;
    // 나머지 열은 건너뜀 (따옴표 안의 줄바꿈 포함)
    let inQuote = false;
    while (i < n) {
      const c = text[i];
      if (inQuote) {
        if (c === '"') { if (text[i + 1] === '"') i += 1; else inQuote = false; }
      } else if (c === '"') inQuote = true;
      else if (c === '\n') { i += 1; break; }
      i += 1;
    }
  }
  return keys;
}
const tableCache = new Map();
function loadTables(root) {
  const cacheKey = tableArgs.length ? '' : root;
  if (tableCache.has(cacheKey)) return tableCache.get(cacheKey);
  let list = tableArgs;
  if (!list.length) {
    const dir = root && path.join(root, 'Assets', 'DataTable', 'CSV');
    if (!dir || !fs.existsSync(dir)) fail('로컬라이징 표를 찾지 못했습니다. --table <csv> 로 지정하세요');
    list = fs.readdirSync(dir).filter((name) => /^LocalizingTextTable\w*\.csv$/.test(name)).sort().map((name) => path.join(dir, name));
    if (!list.length) fail(`${dir} 에 LocalizingTextTable*.csv 가 없습니다. --table <csv> 로 지정하세요`);
  }
  const tables = list.map((file) => {
    if (!fs.existsSync(file)) fail(`표가 없습니다: ${file}`);
    const base = path.basename(file, '.csv');
    const lang = base.startsWith('LocalizingTextTable') ? base.slice('LocalizingTextTable'.length) || 'KR' : base;
    return { lang, keys: csvFirstColumn(fs.readFileSync(file, 'utf8').replace(/^﻿+/, '')) };
  });
  tableCache.set(cacheKey, tables);
  return tables;
}

// ---- YAML ----
const ref = (body, key, indent = '  ') => (body.match(new RegExp(`^${indent}${key}: \\{fileID: (-?\\d+)`, 'm')) || [])[1];
function unquote(value = '') {
  const v = value.trim();
  if (v.length > 1 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  if (v.length > 1 && v.startsWith('"') && v.endsWith('"')) {
    try { return JSON.parse(v); } catch { return v.slice(1, -1); }
  }
  return v;
}
// 2칸 들여쓴 스칼라 필드 (다음 줄로 이어진 긴 값 포함). 필드가 없으면 undefined
function scalar(body, key) {
  const m = body.match(new RegExp(`^  ${key}:(?: (.*))?\\n((?: {4,}.*\\n)*)`, 'm'));
  if (!m) return undefined;
  return unquote([m[1] || '', ...m[2].split('\n').map((l) => l.trim())].filter(Boolean).join(' '));
}
// 컴포넌트 본문에서 다른 오브젝트를 가리키는 필드 → [{ field, id }]
function refFields(body) {
  const out = [];
  const stack = [];
  for (const line of body.split('\n').slice(2)) {
    const m = line.match(/^(\s*)(- )?(?:(\w+):)?\s*(.*)$/);
    if (!m) continue;
    const indent = m[1].length + (m[2] ? 2 : 0);
    if (m[3]) {
      while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
      stack.push({ indent, key: m[3] });
    }
    const id = (m[4].match(/^\{fileID: (-?\d+)/) || [])[1];
    if (!id || id === '0') continue;
    const keys = stack.filter((s) => s.indent <= indent).map((s) => s.key);
    if (!keys.length || SKIP_REF.test(keys[0])) continue;
    out.push({ field: keys.join('.'), id });
  }
  return out;
}
function parseMods(body) {
  const mods = [];
  const re = /^ {4}- target: \{fileID: (-?\d+)[^}]*\}\n {6}propertyPath: (.*)\n {6}value:(?: (.*))?\n((?: {8,}.*\n)*) {6}objectReference: \{fileID: (-?\d+)/gm;
  for (const m of body.matchAll(re)) {
    const value = [m[3] || '', ...m[4].split('\n').map((l) => l.trim())].filter(Boolean).join(' ');
    mods.push({ target: m[1], prop: m[2].trim(), value: unquote(value), refId: m[5] });
  }
  return mods;
}

const models = new Map();
function loadModel(file) {
  const key = path.resolve(file);
  if (models.has(key)) return models.get(key);
  const text = fs.readFileSync(key, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  if (!text.startsWith('%YAML')) throw new Error('Unity 텍스트 YAML 이 아닙니다 (Force Text 로 저장된 프리팹·씬만 읽음)');
  const model = {
    file: key, root: findProjectRoot(key), gos: new Map(), trs: new Map(), trOfGo: new Map(), comps: new Map(),
    insts: new Map(), strippedGo: new Map(), strippedTr: new Map(), strippedComp: new Map(), refs: new Map(),
  };
  for (const doc of text.split(/^--- /m).slice(1)) {
    const head = doc.match(/^!u!\d+ &(-?\d+)( stripped)?[^\n]*\n(\w+):/);
    if (!head) continue;
    const [, id, stripped, type] = head;
    if (stripped) {
      const rec = { inst: ref(doc, 'm_PrefabInstance'), source: ref(doc, 'm_CorrespondingSourceObject') };
      if (type === 'GameObject') model.strippedGo.set(id, rec);
      else if (type.endsWith('Transform')) model.strippedTr.set(id, rec);
      else model.strippedComp.set(id, rec);
    } else if (type === 'GameObject') {
      model.gos.set(id, { name: scalar(doc, 'm_Name') ?? '' });
    } else if (type === 'PrefabInstance') {
      model.insts.set(id, {
        parent: ref(doc, 'm_TransformParent', '    '),
        guid: (doc.match(/^ {2}m_SourcePrefab: \{fileID: -?\d+, guid: (\w+)/m) || [])[1],
        mods: parseMods(doc),
      });
    } else {
      const go = ref(doc, 'm_GameObject');
      if (go === undefined) continue;
      const script = type === 'MonoBehaviour' ? (doc.match(/^ {2}m_Script: \{fileID: -?\d+, guid: (\w+)/m) || [])[1] : null;
      const comp = { type, go, script };
      if (type.endsWith('Transform')) {
        model.trs.set(id, { go, father: ref(doc, 'm_Father') });
        model.trOfGo.set(go, id);
      } else if (type === 'MonoBehaviour') {
        const textKey = /^ {2}m_text:/m.test(doc) ? 'm_text' : /^ {2}m_Text:/m.test(doc) ? 'm_Text' : null;
        if (textKey) comp.text = { value: scalar(doc, textKey) ?? '', key: scalar(doc, 'm_StringKey'), field: textKey };
        for (const r of refFields(doc)) {
          if (r.id !== id) (model.refs.get(r.id) || model.refs.set(r.id, []).get(r.id)).push({ comp: id, field: r.field });
        }
      }
      model.comps.set(id, comp);
    }
  }
  return model;
}
function sourceModel(model, guid) {
  const rel = assetPath(model.root, guid);
  if (!rel || !rel.endsWith('.prefab')) return null;
  try { return loadModel(path.join(model.root, rel)); } catch { return null; }
}
function scriptName(model, compId) {
  const comp = model.comps.get(compId);
  if (!comp) {
    const s = model.strippedComp.get(compId);
    const inst = s && model.insts.get(s.inst);
    const src = inst && sourceModel(model, inst.guid);
    return src && src.comps.has(s.source) ? scriptName(src, s.source) : `?${compId}`;
  }
  if (comp.type !== 'MonoBehaviour') return comp.type;
  const rel = assetPath(model.root, comp.script);
  return rel ? path.posix.basename(rel).replace(/\.cs$/, '') : `guid:${comp.script}`;
}

// ---- 계층 경로 ----
function rootGoOf(model) {
  for (const [, tr] of model.trs) if ((!tr.father || tr.father === '0') && model.gos.has(tr.go)) return tr.go;
  return null;
}
function goPath(model, goId, depth = 0) {
  const go = model.gos.get(goId);
  if (go) {
    const tr = model.trs.get(model.trOfGo.get(goId));
    const up = tr ? fatherPath(model, tr.father, depth) : '';
    return up ? `${up}/${go.name}` : go.name;
  }
  const s = model.strippedGo.get(goId);
  return s ? instPath(model, s.inst, s.source, "go", depth) : `?${goId}`;
}
function fatherPath(model, trId, depth) {
  if (!trId || trId === '0') return '';
  const tr = model.trs.get(trId);
  if (tr) return goPath(model, tr.go, depth);
  const s = model.strippedTr.get(trId);
  return s ? instPath(model, s.inst, s.source, "tr", depth) : `?${trId}`;
}
// 중첩 인스턴스 안 오브젝트: 인스턴스 부모 경로 + 원본 프리팹 안 경로 (원본 루트 이름은 인스턴스의 m_Name 오버라이드로)
function instPath(model, instId, sourceId, kind, depth) {
  const inst = model.insts.get(instId);
  if (!inst) return `?${instId}`;
  const base = fatherPath(model, inst.parent, depth);
  const src = depth < 8 ? sourceModel(model, inst.guid) : null;
  let sub = null;
  if (src) {
    if (kind === 'go') sub = src.gos.has(sourceId) || src.strippedGo.has(sourceId) ? goPath(src, sourceId, depth + 1) : null;
    else if (kind === 'tr') sub = src.trs.has(sourceId) || src.strippedTr.has(sourceId) ? fatherPath(src, sourceId, depth + 1) : null;
    else if (src.comps.has(sourceId)) sub = goPath(src, src.comps.get(sourceId).go, depth + 1);
    const rootGo = rootGoOf(src);
    const rename = inst.mods.find((mod) => mod.prop === 'm_Name' && mod.target === rootGo);
    if (sub && rename) sub = [rename.value, ...sub.split('/').slice(1)].join('/');
  }
  if (!sub) {
    const rename = inst.mods.find((mod) => mod.prop === 'm_Name');
    const rel = assetPath(model.root, inst.guid);
    sub = `${rename ? rename.value : rel ? path.posix.basename(rel, '.prefab') : `<${instId}>`}/?${sourceId}`;
  }
  return base ? `${base}/${sub}` : sub;
}

// ---- 점검 ----
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
function classify(text, key, refs, tables) {
  if (key) {
    const missing = tables.filter((t) => !t.keys.has(key)).map((t) => t.lang);
    return missing.length ? `KEY_MISSING(${missing.join(',')})` : 'KEY';
  }
  if (!text.trim()) return 'EMPTY';
  if (!HANGUL.test(text)) return 'NOKEY_ETC';
  return refs.length ? 'NOKEY_REF' : 'NOKEY';
}
const short = (text) => JSON.stringify(text.replace(/\s+/g, ' ').slice(0, 60));
const refLabel = (model, refs) => refs.map((r) => `${scriptName(model, r.comp)}.${r.field}`);

const totals = {};
let unreadable = 0;
const queue = files.map((file) => path.resolve(file));
const done = new Set();
while (queue.length) {
  const file = queue.shift();
  if (done.has(file.toLowerCase())) continue;
  done.add(file.toLowerCase());
  let model;
  try { model = loadModel(file); } catch (error) {
    console.log(`### ${file}\n읽기 실패: ${error.message}`);
    unreadable += 1;
    continue;
  }
  const tables = loadTables(model.root);
  const rows = [];
  // 이 파일의 텍스트 컴포넌트
  for (const [id, comp] of model.comps) {
    if (!comp.text) continue;
    const refs = refLabel(model, model.refs.get(id) || []);
    const { value, key } = comp.text;
    const flags = [];
    if (key === undefined) flags.push('키필드없음');
    if (comp.text.field === 'm_Text') flags.push('UGUI Text');
    rows.push({ status: classify(value, key, refs, tables), path: goPath(model, comp.go), text: value, key, refs, flags });
  }
  // 중첩 인스턴스의 m_text·m_StringKey 오버라이드
  for (const [instId, inst] of model.insts) {
    const targets = new Map();
    for (const mod of inst.mods) {
      if (mod.prop === 'm_text' || mod.prop === 'm_Text' || mod.prop === 'm_StringKey') {
        (targets.get(mod.target) || targets.set(mod.target, {}).get(mod.target))[mod.prop === 'm_StringKey' ? 'key' : 'text'] = mod.value;
      }
    }
    if (!targets.size) continue;
    const src = sourceModel(model, inst.guid);
    const srcRel = assetPath(model.root, inst.guid) || `guid:${inst.guid}`;
    for (const [target, ovr] of targets) {
      const srcText = src?.comps.get(target)?.text;
      const value = ovr.text ?? srcText?.value ?? '';
      const key = ovr.key ?? srcText?.key;
      const strippedIds = [...model.strippedComp].filter(([, s]) => s.inst === instId && s.source === target).map(([sid]) => sid);
      const refs = [
        ...strippedIds.flatMap((sid) => refLabel(model, model.refs.get(sid) || [])),
        ...(src ? refLabel(src, src.refs.get(target) || []).map((r) => `${r}(원본)`) : []),
      ];
      const flags = [`중첩:${srcRel}`, `오버라이드:${Object.keys(ovr).join('+')}`];
      if (src && !srcText) flags.push('원본에서 텍스트 컴포넌트 못 찾음');
      rows.push({ status: classify(value, key, refs, tables), path: instPath(model, instId, target, 'comp', 0), text: value, key, refs, flags });
    }
  }
  if (nested) {
    for (const [, inst] of model.insts) {
      const rel = assetPath(model.root, inst.guid);
      if (rel && rel.endsWith('.prefab')) queue.push(path.join(model.root, rel));
    }
  }
  const counts = {};
  for (const row of rows) {
    const base = row.status.replace(/\(.*$/, '');
    counts[base] = (counts[base] || 0) + 1;
    totals[base] = (totals[base] || 0) + 1;
  }
  const label = model.root ? path.relative(model.root, file).replace(/\\/g, '/') : file;
  console.log(`### ${label} (텍스트 ${rows.length}${Object.entries(counts).map(([k, v]) => ` · ${k} ${v}`).join('')})`);
  for (const row of rows) {
    if (issuesOnly && !ISSUES.has(row.status.replace(/\(.*$/, ''))) continue;
    const cols = [row.status, row.path, short(row.text), row.key || '-'];
    if (row.refs.length) cols.push(`ref:${row.refs.join(',')}`);
    if (row.flags.length) cols.push(row.flags.join(' '));
    console.log(cols.join(' | '));
  }
}
const order = ['KEY', 'KEY_MISSING', 'NOKEY', 'NOKEY_REF', 'NOKEY_ETC', 'EMPTY'];
console.log(`요약: 파일 ${done.size - unreadable}${unreadable ? ` (읽기 실패 ${unreadable})` : ''} · ${order.map((k) => `${k} ${totals[k] || 0}`).join(' · ')}`);
process.exit(unreadable ? 1 : 0);
