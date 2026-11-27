// unity-prefs-read: Unity PlayerPrefs(Windows 레지스트리) 값을 키 이름으로 찾아 해독해 출력
// 저장 위치: 에디터 HKCU\Software\Unity\UnityEditor\<companyName>\<productName>, 빌드(--player) HKCU\Software\<companyName>\<productName>
// 값 이름: <키>_h<해시> (해시 = djb2 xor, uint32). 문자열 REG_BINARY(UTF-8 + 끝 NUL), 정수 REG_DWORD, 실수 REG_DWORD 칸에 8바이트 double
// reg query 는 8바이트 DWORD(실수)를 잘못 보여 주고 이름이 콘솔 코드페이지로 깨질 수 있어 reg export(UTF-16) 결과를 읽음
// KeyMapping.Keys(Shinzi KeyMapping 패키지, 바꾼 키 칸만 JSON 배열)는 inputactions 로 액션 이름·기본 키를 붙여 표로 보여 줌
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const USAGE = [
  '사용: node tools/unity-prefs-read/run.js <Unity 프로젝트 경로> [키 이름|패턴*]... [--player] [--actions <inputactions 파일>] [--reg-file <내보낸 .reg 파일>]',
  '   또는: node tools/unity-prefs-read/run.js --company <회사> --product <제품> [키...] [--player] [--actions <파일>] [--reg-file <파일>]',
  '키를 안 주면 전체 키 목록(종류·값 앞부분)을 보여 줌',
].join('\n');
const PREVIEW_CHARS = 100;
// KeyMappingEnum.cs (YulGangS Assets/Shinzi/Package/KeyMapping/Runtime)
const DEVICES = { 0: 'None', 1: 'Keyboard', 2: 'Gamepad' };
const SLOTS = { 0: 'None', 1: 'Main', 2: 'Sub' };
// KeyMappingDefine.ACTIONS_RESOURCE_PATH = "KeyMapping" (Resources)
const ACTIONS_RELATIVE = path.join('Assets', 'Resources', 'KeyMapping.inputactions');

function fail(message) {
  console.error(`입력 오류: ${message}`);
  console.error(USAGE);
  process.exit(2);
}

// ── 인자 ──
const positional = [];
let company = '';
let product = '';
let player = false;
let actionsFile = '';
let regFile = '';
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  const value = () => {
    const v = argv[++i];
    if (v === undefined) fail(`${arg} 뒤에 값이 필요합니다`);
    return v;
  };
  if (arg === '--player') player = true;
  else if (arg === '--company') company = value();
  else if (arg === '--product') product = value();
  else if (arg === '--actions') actionsFile = value();
  else if (arg === '--reg-file') regFile = value();
  else if (arg.startsWith('--')) fail(`모르는 옵션 ${arg}`);
  else positional.push(arg);
}
if (!regFile && process.platform !== 'win32') fail('Windows 레지스트리를 읽는 툴이라 Windows 에서만 실행됩니다');
if (Boolean(company) !== Boolean(product)) fail('--company 와 --product 는 함께 줘야 합니다');

// ── Unity 프로젝트 → companyName·productName ──
const hasSettings = (dir) => fs.existsSync(path.join(dir, 'ProjectSettings', 'ProjectSettings.asset'));
function findProject(input) {
  const dir = path.resolve(input);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) fail(`폴더가 없습니다: ${input}`);
  if (hasSettings(dir)) return dir;
  // 저장소 폴더(예 Documents/YulGangS)를 주면 바로 아래 Unity 프로젝트를 찾음. 여러 개면 위 폴더와 이름이 같은 것
  const subs = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name)).filter(hasSettings);
  if (subs.length === 1) return subs[0];
  const same = subs.find((sub) => path.basename(sub).toLowerCase() === path.basename(dir).toLowerCase());
  if (same) return same;
  if (subs.length) fail(`바로 아래 Unity 프로젝트가 여러 개입니다. 하나를 지정하세요: ${subs.join(', ')}`);
  fail(`ProjectSettings/ProjectSettings.asset 이 없습니다 (Unity 프로젝트 폴더나 그 바로 위 폴더를 주세요): ${dir}`);
}
function readIdentity(project) {
  const text = fs.readFileSync(path.join(project, 'ProjectSettings', 'ProjectSettings.asset'), 'utf8');
  const field = (name) => {
    const raw = text.match(new RegExp(`^\\s*${name}:[ \\t]*(.*)$`, 'm'))?.[1].trim() ?? '';
    return raw.replace(/^'(.*)'$/, (_, inner) => inner.replace(/''/g, "'")).replace(/^"(.*)"$/, '$1');
  };
  const identity = { company: field('companyName'), product: field('productName') };
  if (!identity.company || !identity.product) fail(`ProjectSettings.asset 에서 companyName·productName 을 찾지 못했습니다: ${project}`);
  return identity;
}

let project = '';
let keys = positional;
if (!company) {
  if (!positional.length) fail('Unity 프로젝트 경로나 --company·--product 가 필요합니다');
  project = findProject(positional[0]);
  keys = positional.slice(1);
  ({ company, product } = readIdentity(project));
}
const regPath = player ? `HKEY_CURRENT_USER\\Software\\${company}\\${product}` : `HKEY_CURRENT_USER\\Software\\Unity\\UnityEditor\\${company}\\${product}`;
const shortPath = (p) => p.replace(/^HKEY_CURRENT_USER/i, 'HKCU');

// ── 레지스트리 읽기 (reg export → .reg 해석) ──
function exportKey(key) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'unity-prefs-'));
  const file = path.join(tmp, 'prefs.reg');
  try {
    execFileSync('reg', ['export', key, file, '/y'], { stdio: 'pipe', windowsHide: true });
    return { text: fs.readFileSync(file).toString('utf16le').replace(/^\uFEFF/, '') };
  } catch (error) {
    return { error: String(error.stderr || error.message).trim() };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
// --reg-file: reg export·regedit 로 내보낸 .reg 파일을 레지스트리 대신 읽음 (다른 PC·계정의 값, 레지스트리 접근이 막힌 환경)
function readRegFile(file, key) {
  const resolved = path.resolve(file);
  if (!fs.existsSync(resolved)) fail(`.reg 파일이 없습니다: ${file}`);
  const buffer = fs.readFileSync(resolved);
  const text = (buffer[0] === 0xff && buffer[1] === 0xfe ? buffer.toString('utf16le') : buffer.toString('utf8')).replace(/^\uFEFF/, '');
  const sections = [...text.matchAll(/^\[(.*)\]\s*$/gm)].map((match) => match[1]);
  if (sections.some((section) => section.toLowerCase() === key.toLowerCase())) return { text };
  return { error: `파일에 [${key}] 구역 없음${sections.length ? ` (있는 구역: ${sections.slice(0, 10).map(shortPath).join(', ')})` : ''}` };
}
const unescapeReg = (text) => text.replace(/\\(.)/g, '$1');
function decodeData(raw) {
  if (raw.startsWith('"')) return { kind: 'text', value: unescapeReg(raw.slice(1, -1)) };
  const dword = raw.match(/^dword:([0-9a-f]{8})$/i);
  if (dword) return { kind: 'int', value: parseInt(dword[1], 16) | 0 };
  const hex = raw.match(/^hex(?:\(([0-9a-f]+)\))?:(.*)$/i);
  if (!hex) return { kind: 'raw', value: raw };
  const type = hex[1] ? parseInt(hex[1], 16) : 3;
  const bytes = Buffer.from(hex[2].replace(/[^0-9a-f]/gi, ''), 'hex');
  if (type === 4 && bytes.length === 8) return { kind: 'float', value: bytes.readDoubleLE(0) };
  if (type === 4 && bytes.length === 4) return { kind: 'int', value: bytes.readInt32LE(0) };
  if (type === 3) return { kind: 'text', value: bytes.toString('utf8').replace(/\0+$/, '') };
  if (type === 11 && bytes.length === 8) return { kind: 'int', value: bytes.readBigInt64LE(0).toString() };
  return { kind: 'raw', value: `hex(${type}):${bytes.toString('hex')}` };
}
function parseRegExport(text, key) {
  const values = [];
  let inKey = false;
  let pending = '';
  for (const raw of text.split(/\r?\n/)) {
    pending = pending ? pending + raw.trim() : raw;
    // 긴 hex 값은 줄 끝 \ 로 이어짐
    if (/^"(?:[^"\\]|\\.)*"=hex(\([0-9a-f]+\))?:/i.test(pending) && pending.endsWith('\\')) {
      pending = pending.slice(0, -1);
      continue;
    }
    const line = pending;
    pending = '';
    const section = line.match(/^\[(.*)\]$/);
    if (section) {
      inKey = section[1].toLowerCase() === key.toLowerCase();
      continue;
    }
    const entry = inKey && line.match(/^"((?:[^"\\]|\\.)*)"=(.*)$/);
    if (entry) values.push({ regName: unescapeReg(entry[1]), ...decodeData(entry[2]) });
  }
  return values;
}

// Unity PlayerPrefs 값 이름 접미사 _h<hash>
function prefsHash(name) {
  let hash = 5381;
  for (const byte of Buffer.from(name, 'utf8')) hash = (Math.imul(hash, 33) ^ byte) >>> 0;
  return hash;
}
function keyOf(regName) {
  const match = regName.match(/^(.*)_h(\d+)$/);
  return match && prefsHash(match[1]) === Number(match[2]) ? match[1] : regName;
}

// ── 값 표시 ──
// 실수는 float 를 double 로 넓혀 저장하므로 float 로 같은 값이 되는 가장 짧은 자릿수로
function formatFloat(value) {
  const single = Math.fround(value);
  if (single !== value) return String(value);
  for (let digits = 1; digits <= 9; digits += 1) {
    const text = Number(value.toPrecision(digits));
    if (Math.fround(text) === single) return String(text);
  }
  return String(value);
}
const KIND_LABEL = { text: '문자열', int: '정수', float: '실수', raw: '기타' };
function parseJson(text) {
  if (!/^\s*[[{]/.test(text)) return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
}
const clip = (text, max) => (text.length > max ? `${text.slice(0, max)}…` : text);
function preview(entry) {
  if (entry.kind === 'float') return formatFloat(entry.value);
  if (entry.kind !== 'text') return String(entry.value);
  const single = entry.value.replace(/\r?\n/g, '\\n').replace(/[\x00-\x1f]/g, ' ');
  return `${clip(single, PREVIEW_CHARS)}${parseJson(entry.value) !== undefined ? `  (JSON ${entry.value.length}자)` : ''}`;
}

// KeyMapping: inputactions 의 액션 id → { label: 맵/액션, bindings }
function loadActions() {
  const file = actionsFile ? path.resolve(actionsFile) : project ? path.join(project, ACTIONS_RELATIVE) : '';
  if (!file) return { note: '액션 이름을 보려면 Unity 프로젝트 경로나 --actions <inputactions 파일> 을 주세요' };
  if (!fs.existsSync(file)) return { note: `inputactions 파일 없음: ${file}` };
  try {
    const asset = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    const byId = new Map();
    for (const map of asset.maps ?? []) {
      for (const action of map.actions ?? []) {
        byId.set(action.id, { label: `${map.name}/${action.name}`, bindings: (map.bindings ?? []).filter((binding) => binding.action === action.name) });
      }
    }
    return { byId, file };
  } catch (error) {
    return { note: `inputactions 읽기 실패: ${error.message}` };
  }
}
// KeyMappingSettings.TryGetBindingIndexByOrder + GetBindingPaths: 장치 그룹의 order 번째 바인딩(조합키는 부품까지 하나)의 경로. 칸이 없으면 null
function defaultPaths(bindings, group, order) {
  let count = 0;
  for (let index = 0; index < bindings.length; index += 1) {
    const binding = bindings[index];
    if (binding.isPartOfComposite) continue;
    const groupBinding = binding.isComposite && index + 1 < bindings.length ? bindings[index + 1] : binding;
    if (!(groupBinding.groups ?? '').split(';').some((g) => g.trim().toLowerCase() === group.toLowerCase())) continue;
    if (count++ !== order) continue;
    if (!binding.isComposite) return binding.path ? [binding.path] : [];
    const paths = [];
    let keyPath = '';
    for (let part = index + 1; part < bindings.length && bindings[part].isPartOfComposite; part += 1) {
      if ((bindings[part].name ?? '').toLowerCase() === 'binding') keyPath = bindings[part].path;
      else paths.push(bindings[part].path);
    }
    return [...paths, keyPath];
  }
  return null;
}
const isKeyMapping = (data) => Array.isArray(data) && data.length > 0 && data.every((item) => item && typeof item === 'object' && 'ActionID' in item);
const pathsText = (paths) => (paths?.length && paths.some(Boolean) ? paths.join('+') : '(빈 칸)');
function keyMappingTable(items) {
  const actions = loadActions();
  const rows = items.map((item) => {
    const action = actions.byId?.get(item.ActionID);
    const device = DEVICES[item.Device] ?? String(item.Device);
    const slot = SLOTS[item.Slot] ?? String(item.Slot);
    const fallback = action ? defaultPaths(action.bindings, device, Number(item.Slot) - 1) : undefined;
    return {
      action: action?.label ?? `? ${item.ActionID}`,
      at: `${device}/${slot}`,
      now: pathsText(item.Paths),
      base: fallback === undefined ? '' : fallback === null ? '  ← 기본: 칸 없음' : `  ← 기본 ${pathsText(fallback)}`,
    };
  });
  const width = (field) => Math.max(...rows.map((row) => row[field].length));
  const lines = [`바꾼 키 칸 ${items.length}개 (액션  장치/칸  현재 키  ← 기본 키)${actions.file ? `, 액션: ${actions.file}` : ''}`];
  if (actions.note) lines.push(actions.note);
  for (const row of rows) lines.push(`  ${row.action.padEnd(width('action'))}  ${row.at.padEnd(width('at'))}  ${row.now.padEnd(width('now'))}${row.base}`);
  return lines.join('\n');
}
function detail(entry) {
  if (entry.kind === 'float') return formatFloat(entry.value);
  if (entry.kind !== 'text') return String(entry.value);
  const data = parseJson(entry.value);
  if (data === undefined) return entry.value;
  return isKeyMapping(data) ? keyMappingTable(data) : JSON.stringify(data, null, 2);
}

// ── 실행 ──
console.log(`레지스트리: ${shortPath(regPath)}${project ? ` (프로젝트 ${project})` : ''}${regFile ? `, 파일 ${path.resolve(regFile)}` : `, 사용자 ${os.userInfo().username}`}`);
const exported = regFile ? readRegFile(regFile, regPath) : exportKey(regPath);
if (exported.error && regFile) {
  console.log(`레지스트리 키 없음: ${exported.error}`);
  process.exit(0);
}
if (exported.error) {
  console.log(`레지스트리 키 없음 (PlayerPrefs 가 저장된 적 없거나 회사·제품 이름이 다름, 다른 사용자 계정·샌드박스로 실행하면 HKCU 가 달라 안 보임): ${exported.error}`);
  const parent = regPath.slice(0, regPath.lastIndexOf('\\'));
  try {
    const out = execFileSync('reg', ['query', parent], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    const siblings = out.split(/\r?\n/).filter((line) => /^HKEY_/i.test(line) && line.length > parent.length).map((line) => line.slice(parent.length + 1));
    if (siblings.length) console.log(`같은 위치(${shortPath(parent)})의 키: ${siblings.join(', ')}`);
  } catch {
    // 위 키도 없음
  }
  process.exit(0);
}
const entries = parseRegExport(exported.text, regPath).map((entry) => ({ ...entry, key: keyOf(entry.regName) })).sort((a, b) => a.key.localeCompare(b.key));

if (!keys.length) {
  console.log(`값 ${entries.length}개`);
  const width = Math.min(40, Math.max(0, ...entries.map((entry) => entry.key.length)));
  for (const entry of entries) console.log(`${entry.key.padEnd(width)}  ${KIND_LABEL[entry.kind]}  ${preview(entry)}`);
  process.exit(0);
}

const globRegex = (pattern) => new RegExp(`^${pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
for (const wanted of keys) {
  const matcher = wanted.includes('*') ? globRegex(wanted) : null;
  const found = entries.filter((entry) => (matcher ? matcher.test(entry.key) : entry.key === wanted));
  if (!found.length) {
    const lower = wanted.replace(/\*/g, '').toLowerCase();
    const similar = entries.filter((entry) => entry.key.toLowerCase().includes(lower)).slice(0, 10).map((entry) => entry.key);
    console.log(`\n== ${wanted}: 없음${similar.length ? ` (비슷한 키: ${similar.join(', ')})` : ''}`);
    continue;
  }
  for (const entry of found) {
    const size = entry.kind === 'text' ? `, ${entry.value.length}자` : '';
    console.log(`\n== ${entry.key} (${KIND_LABEL[entry.kind]}${size}, 값 이름 ${entry.regName})`);
    console.log(detail(entry));
  }
}
