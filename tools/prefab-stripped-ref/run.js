#!/usr/bin/env node
// Unity 중첩 프리팹 인스턴스의 오브젝트를 부모 프리팹에서 참조하는 stripped 항목 추가 + 프리팹 fileID 무결성 검사
// 사용:
//   node tools/prefab-stripped-ref/run.js add <부모 프리팹> --instance <PrefabInstance fileID> [--instance ...] --source <원본 fileID> [--script <guid>] [--dry-run]
//   node tools/prefab-stripped-ref/run.js check <프리팹|씬|폴더> [...]
// add: 인스턴스의 m_SourcePrefab guid 로 원본 프리팹을 찾아(Assets 의 .prefab.meta, 임시 폴더 캐시) 원본 블록의 클래스·타입·m_Script 를 읽고
//      fileID = (인스턴스 ^ 원본) & 0x7FFFFFFFFFFFFFFF 로 stripped 블록을 그 PrefabInstance(와 딸린 stripped) 뒤에 넣음. 줄바꿈(CRLF/LF) 유지
//      이미 같은 fileID 가 있으면 건너뜀. --script 는 원본 m_Script 와 다르면 오류. --dry-run 은 쓰지 않고 블록만 출력
// check: 파일마다 중복 fileID, 없는 로컬 참조({fileID: N} 인데 파일에 N 이 없음), stripped fileID XOR 불일치,
//        stripped 원본 guid 가 인스턴스 m_SourcePrefab 과 다름, 원본 프리팹(그 안의 중첩 원본까지 XOR 로 따라감)에 원본 fileID 가 없음(원본을 찾은 경우만)
// 종료 코드: 0 완료(check 는 문제가 있어도 0, 마지막 줄 요약), 2 입력 오류(경로·fileID·원본 없음, --script 불일치)
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const USAGE = [
  '사용: node tools/prefab-stripped-ref/run.js add <부모 프리팹> --instance <fileID> [--instance ...] --source <원본 fileID> [--script <guid>] [--dry-run]',
  '      node tools/prefab-stripped-ref/run.js check <프리팹|씬|폴더> [...]',
].join('\n');
const MASK = (1n << 63n) - 1n;
const strippedId = (inst, src) => ((BigInt(inst) ^ BigInt(src)) & MASK).toString();

function fail(message) {
  console.error(message);
  console.error(USAGE);
  process.exit(2);
}

// ---- YAML 블록 ----
function parse(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^--- !u!(\d+) &(-?\d+)( stripped)?/);
    if (!m) continue;
    if (blocks.length) blocks[blocks.length - 1].end = i;
    blocks.push({ cls: m[1], id: m[2], stripped: !!m[3], start: i, end: lines.length, type: (lines[i + 1] || '').replace(/:\s*$/, '') });
  }
  for (const b of blocks) {
    b.body = lines.slice(b.start + 1, b.end).join('\n');
    const src = b.body.match(/m_CorrespondingSourceObject: \{fileID: (-?\d+),\s*guid: ([0-9a-f]{32})/);
    if (src) { b.srcId = src[1]; b.srcGuid = src[2]; }
    b.inst = (b.body.match(/^ {2}m_PrefabInstance: \{fileID: (-?\d+)\}/m) || [])[1];
    b.script = (b.body.match(/^ {2}m_Script: \{fileID: -?\d+, guid: ([0-9a-f]{32})/m) || [])[1];
    b.sourcePrefab = (b.body.match(/^ {2}m_SourcePrefab: \{fileID: -?\d+, guid: ([0-9a-f]{32})/m) || [])[1];
    if (b.cls === '1001') b.name = (b.body.match(/propertyPath: m_Name\n\s+value: (.*)/) || [])[1];
  }
  return { eol, lines, blocks, byId: new Map(blocks.map((b) => [b.id, b])) };
}

function readYaml(file) {
  try { return parse(fs.readFileSync(file, 'utf8')); } catch (e) { fail(`읽기 실패: ${file} (${e.code || e.message})`); }
}

// ---- 프로젝트·guid 색인 (.prefab.meta, 임시 폴더 캐시) ----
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
      else if (entry.name.endsWith('.prefab.meta')) {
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
  for (const sub of ['Assets', 'Packages']) walk(path.join(idx.root, sub));
  idx.map = map;
  idx.scanned = true;
  try {
    fs.mkdirSync(path.dirname(idx.cacheFile), { recursive: true });
    fs.writeFileSync(idx.cacheFile, JSON.stringify(map));
  } catch { /* 캐시 저장 실패는 무시 */ }
}
function prefabPath(root, guid) {
  if (!root || !guid) return null;
  let idx = indexes.get(root);
  if (!idx) {
    const hash = crypto.createHash('sha1').update(root.toLowerCase()).digest('hex').slice(0, 16);
    idx = { root, cacheFile: path.join(os.tmpdir(), 'agenthub-prefab-stripped-ref', `${hash}.json`), map: {}, scanned: false };
    try { idx.map = JSON.parse(fs.readFileSync(idx.cacheFile, 'utf8')); } catch { /* 캐시 없음 */ }
    indexes.set(root, idx);
  }
  let rel = idx.map[guid];
  if ((!rel || !fs.existsSync(path.join(root, rel))) && !idx.scanned) {
    scanGuids(idx);
    rel = idx.map[guid];
  }
  return rel ? path.join(root, rel) : null;
}
const sources = new Map();
// 원본 파일에서 fileID 블록 찾기. 원본 안의 중첩 인스턴스 오브젝트는 파일에 안 적히므로 (id ^ 인스턴스) 로 그 원본을 따라감
function resolveSource(root, file, id, depth = 0) {
  const yaml = sourceYaml(file);
  if (!yaml) return null;
  const block = yaml.byId.get(id);
  if (block) return { block, file };
  if (depth >= 8) return null;
  for (const inst of yaml.blocks.filter((b) => b.cls === '1001')) {
    const inner = prefabPath(root, inst.sourcePrefab);
    const found = inner && resolveSource(root, inner, strippedId(inst.id, id), depth + 1);
    if (found) return found;
  }
  return null;
}
function sourceYaml(file) {
  if (!sources.has(file)) {
    try { sources.set(file, parse(fs.readFileSync(file, 'utf8'))); } catch { sources.set(file, null); }
  }
  return sources.get(file);
}

// ---- add ----
function strippedBlock(cls, type, id, srcId, guid, inst, script) {
  const lines = [
    `--- !u!${cls} &${id} stripped`,
    `${type}:`,
    `  m_CorrespondingSourceObject: {fileID: ${srcId}, guid: ${guid},`,
    '    type: 3}',
    `  m_PrefabInstance: {fileID: ${inst}}`,
    '  m_PrefabAsset: {fileID: 0}',
  ];
  if (cls === '114') {
    lines.push('  m_GameObject: {fileID: 0}', '  m_Enabled: 1', '  m_EditorHideFlags: 0',
      `  m_Script: {fileID: 11500000, guid: ${script}, type: 3}`, '  m_Name: ', '  m_EditorClassIdentifier: ');
  }
  return lines;
}

function add(args) {
  let file = null;
  let source = null;
  let script = null;
  let dryRun = false;
  const instances = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--instance') instances.push(args[++i]);
    else if (a === '--source') source = args[++i];
    else if (a === '--script') script = args[++i];
    else if (a === '--dry-run') dryRun = true;
    else if (a.startsWith('--')) fail(`모르는 옵션: ${a}`);
    else if (!file) file = a;
    else fail(`부모 프리팹은 하나만: ${a}`);
  }
  if (!file) fail('부모 프리팹 경로가 없습니다');
  if (!instances.length) fail('--instance 가 없습니다');
  if (!/^-?\d+$/.test(source || '')) fail(`--source 는 원본 fileID 숫자: ${source}`);
  for (const inst of instances) if (!/^-?\d+$/.test(inst || '')) fail(`--instance 는 PrefabInstance fileID 숫자: ${inst}`);
  if (script && !/^[0-9a-f]{32}$/.test(script)) fail(`--script 는 32자리 guid: ${script}`);
  if (!fs.existsSync(file)) fail(`파일 없음: ${file}`);

  const root = findProjectRoot(file);
  let yaml = readYaml(file);
  const listInstances = () => yaml.blocks.filter((b) => b.cls === '1001').map((b) => {
    const src = prefabPath(root, b.sourcePrefab);
    return `  ${b.id} ${b.name || '(이름 그대로)'} ← ${src ? path.basename(src) : b.sourcePrefab}`;
  }).join('\n') || '  (PrefabInstance 없음)';

  const planned = [];
  for (const inst of instances) {
    const block = yaml.byId.get(inst);
    if (!block || block.cls !== '1001') fail(`${path.basename(file)} 에 PrefabInstance &${inst} 가 없습니다. 있는 인스턴스:\n${listInstances()}`);
    const srcFile = prefabPath(root, block.sourcePrefab);
    if (!srcFile) fail(`인스턴스 &${inst} 의 원본 프리팹(guid ${block.sourcePrefab})을 프로젝트에서 찾지 못했습니다`);
    const found = resolveSource(root, srcFile, source);
    if (!found) fail(`원본 ${path.basename(srcFile)}(중첩 원본 포함)에 fileID ${source} 가 없습니다`);
    const srcBlock = found.block;
    if (srcBlock.cls === '1001') fail(`원본 fileID ${source} 는 PrefabInstance 라 참조할 수 없습니다`);
    if (srcBlock.cls === '114' && !srcBlock.script) fail(`원본 MonoBehaviour ${source} 에 m_Script guid 가 없습니다`);
    if (script && srcBlock.script !== script) fail(`--script ${script} 가 원본 m_Script ${srcBlock.script || '(없음)'} 와 다릅니다`);
    planned.push({ inst, block, srcFile, srcBlock, nested: found.file !== srcFile ? ` (= ${path.basename(found.file)} ${srcBlock.id})` : '', id: strippedId(inst, source) });
  }

  let added = 0;
  for (const p of planned) {
    const label = `${p.srcBlock.type}(!u!${p.srcBlock.cls}) 원본 ${path.basename(p.srcFile)} ${source}${p.nested}${p.srcBlock.script ? ` 스크립트 ${p.srcBlock.script}` : ''}`;
    const existing = yaml.byId.get(p.id);
    if (existing) {
      const same = existing.stripped && existing.inst === p.inst && existing.srcId === source;
      console.log(`${same ? '이미 있음' : '충돌(다른 블록이 같은 fileID 사용)'}: &${p.id} ← 인스턴스 ${p.inst} ${label}`);
      if (!same) process.exit(2);
      continue;
    }
    const blockLines = strippedBlock(p.srcBlock.cls, p.srcBlock.type, p.id, source, p.block.sourcePrefab, p.inst, p.srcBlock.script);
    // 인스턴스 블록 뒤에 이어진 같은 인스턴스의 stripped 들 다음에 넣음
    const instBlock = yaml.byId.get(p.inst);
    let at = yaml.blocks.indexOf(instBlock);
    while (yaml.blocks[at + 1] && yaml.blocks[at + 1].stripped && yaml.blocks[at + 1].inst === p.inst) at++;
    const insertLine = yaml.blocks[at].end;
    let tail = yaml.lines.slice(insertLine);
    // 파일 끝 블록 뒤라면 마지막 빈 줄(끝 줄바꿈) 앞에 넣음
    let lines = yaml.lines.slice(0, insertLine);
    if (insertLine === yaml.lines.length && lines[lines.length - 1] === '') { lines.pop(); tail = ['']; }
    lines = lines.concat(blockLines, tail);
    console.log(`${dryRun ? '추가 예정' : '추가'}: &${p.id} stripped ← 인스턴스 ${p.inst}(${p.block.name || '이름 그대로'}) ${label}`);
    if (dryRun) console.log(blockLines.map((l) => `  | ${l}`).join('\n'));
    yaml = parse(lines.join(yaml.eol));
    added++;
  }
  if (added && !dryRun) fs.writeFileSync(file, yaml.lines.join(yaml.eol));
  const issues = checkYaml(yaml, root);
  console.log(`${dryRun ? '미리보기' : '완료'}: ${added}개 ${dryRun ? '추가 예정' : '추가'}, 참조는 {fileID: <위 &번호>} · 추가 후 검사 문제 ${issues.length}건`);
  for (const line of issues) console.log(`  ${line}`);
}

// ---- check ----
function checkYaml(yaml, root) {
  const issues = [];
  const seen = new Map();
  for (const b of yaml.blocks) {
    if (seen.has(b.id)) issues.push(`중복 fileID &${b.id}: ${seen.get(b.id) + 1}줄·${b.start + 1}줄`);
    else seen.set(b.id, b.start);
  }
  for (const b of yaml.blocks) {
    for (let i = b.start + 1; i < b.end; i++) {
      for (const m of yaml.lines[i].matchAll(/\{fileID: (-?\d+)\}/g)) {
        if (m[1] !== '0' && !yaml.byId.has(m[1])) issues.push(`없는 참조 ${i + 1}줄: ${yaml.lines[i].trim()} (&${b.id} ${b.type})`);
      }
    }
    if (!b.stripped) continue;
    if (!b.inst || !b.srcId) { issues.push(`stripped &${b.id} 에 m_PrefabInstance·m_CorrespondingSourceObject 없음 (${b.start + 1}줄)`); continue; }
    const want = strippedId(b.inst, b.srcId);
    if (want !== b.id) issues.push(`XOR 불일치 &${b.id} (${b.start + 1}줄): 인스턴스 ${b.inst} ^ 원본 ${b.srcId} = ${want}`);
    const inst = yaml.byId.get(b.inst);
    if (!inst || inst.cls !== '1001') continue; // 없는 인스턴스는 없는 참조로 이미 보고
    if (inst.sourcePrefab !== b.srcGuid) { issues.push(`원본 guid 불일치 &${b.id} (${b.start + 1}줄): ${b.srcGuid} ≠ 인스턴스 m_SourcePrefab ${inst.sourcePrefab}`); continue; }
    const srcFile = prefabPath(root, b.srcGuid);
    if (srcFile && sourceYaml(srcFile) && !resolveSource(root, srcFile, b.srcId)) issues.push(`원본에 없음 &${b.id} (${b.start + 1}줄): ${path.basename(srcFile)}(중첩 원본 포함)에 fileID ${b.srcId} 없음`);
  }
  return issues;
}

function collect(input, out) {
  let stat;
  try { stat = fs.statSync(input); } catch { fail(`경로 없음: ${input}`); }
  if (!stat.isDirectory()) { out.push(input); return; }
  for (const entry of fs.readdirSync(input, { withFileTypes: true })) {
    const full = path.join(input, entry.name);
    if (entry.isDirectory()) collect(full, out);
    else if (entry.name.endsWith('.prefab')) out.push(full);
  }
}

function check(args) {
  if (!args.length) fail('검사할 경로가 없습니다');
  const files = [];
  for (const a of args) {
    if (a.startsWith('--')) fail(`모르는 옵션: ${a}`);
    collect(a, files);
  }
  let total = 0;
  let bad = 0;
  for (const file of files) {
    const yaml = readYaml(file);
    const issues = checkYaml(yaml, findProjectRoot(file));
    const stripped = yaml.blocks.filter((b) => b.stripped).length;
    if (!issues.length) { console.log(`정상 ${file} (블록 ${yaml.blocks.length}, stripped ${stripped})`); continue; }
    bad++;
    total += issues.length;
    console.log(`문제 ${issues.length}건 ${file} (블록 ${yaml.blocks.length}, stripped ${stripped})`);
    for (const line of issues) console.log(`  ${line}`);
  }
  console.log(`요약: 파일 ${files.length}개 중 문제 있는 파일 ${bad}개, 문제 ${total}건`);
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'add') add(rest);
else if (cmd === 'check') check(rest);
else fail(cmd ? `모르는 명령: ${cmd}` : '명령(add|check)이 없습니다');
