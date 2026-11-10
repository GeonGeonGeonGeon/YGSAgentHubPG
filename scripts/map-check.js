// 시스템 지도(docs/maps/*.md) 변경 점검 도구. 이 폴더는 git 저장소가 아니라 git diff 대신 파일 해시로 비교한다
// 지도는 .claude/ 가 아니라 docs/maps/ 에 둔다 (.claude/ 는 Claude 비대화 실행에서 쓰기가 막혀 허브 대화가 지도를 고칠 수 없음)
// 사용: node scripts/map-check.js [지도이름...]          → 지도별로 마지막 확인 이후 바뀐·추가·삭제된 파일 출력
//       node scripts/map-check.js --stamp [지도이름...]  → 현재 해시를 기록하고 머리말 verified 를 오늘 날짜로 갱신
// 지도이름을 비우면 전체. 해시 기록은 docs/maps/.state.json
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const mapsDir = path.join(rootDir, 'docs', 'maps');
const statePath = path.join(mapsDir, '.state.json');
const SKIP_DIRS = new Set(['node_modules', 'data', 'dist', 'workspaces', '.codegraph', '.git']);

const readFrontmatter = (text) => {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return {};
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx > 0) fields[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return fields;
};

const listFiles = (rel) => {
  const abs = path.join(rootDir, rel);
  if (!fs.existsSync(abs)) return [];
  if (fs.statSync(abs).isFile()) return [rel.replace(/\\/g, '/')];
  const out = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
    out.push(...listFiles(path.join(rel, entry.name)));
  }
  return out;
};

// 줄바꿈(CRLF/LF) 차이는 변경으로 보지 않음
const hashFile = (rel) => crypto.createHash('sha1')
  .update(fs.readFileSync(path.join(rootDir, rel), 'utf8').replace(/\r\n/g, '\n'))
  .digest('hex').slice(0, 12);

const loadMaps = (names) => {
  const all = fs.readdirSync(mapsDir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
  const unknown = names.filter((n) => !all.includes(n));
  if (unknown.length) {
    console.error(`없는 지도: ${unknown.join(', ')} (있는 지도: ${all.join(', ')})`);
    process.exit(2);
  }
  return (names.length ? names : all).map((name) => {
    const file = path.join(mapsDir, `${name}.md`);
    const text = fs.readFileSync(file, 'utf8');
    const paths = (readFrontmatter(text).paths || '').split(',').map((p) => p.trim()).filter(Boolean);
    const files = [...new Set(paths.flatMap(listFiles))].sort();
    return { name, file, text, paths, files };
  });
};

const args = process.argv.slice(2);
const stamp = args.includes('--stamp');
const names = args.filter((a) => !a.startsWith('--'));
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : {};
const maps = loadMaps(names);

if (stamp) {
  const today = new Date().toISOString().slice(0, 10);
  for (const map of maps) {
    state[map.name] = Object.fromEntries(map.files.map((f) => [f, hashFile(f)]));
    fs.writeFileSync(map.file, map.text.replace(/^(---[\s\S]*?\nverified:)[^\r\n]*/, `$1 ${today}`));
    console.log(`${map.name}: ${map.files.length}개 파일 기록, verified ${today}`);
  }
  fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
} else {
  let anyChanged = false;
  for (const map of maps) {
    const recorded = state[map.name];
    if (!recorded) {
      console.log(`${map.name}: 기록 없음 — 코드로 확인 후 --stamp ${map.name}`);
      anyChanged = true;
      continue;
    }
    const changed = map.files.filter((f) => f in recorded && recorded[f] !== hashFile(f));
    const added = map.files.filter((f) => !(f in recorded));
    const removed = Object.keys(recorded).filter((f) => !map.files.includes(f));
    const missingPaths = map.paths.filter((p) => !fs.existsSync(path.join(rootDir, p)));
    if (!changed.length && !added.length && !removed.length && !missingPaths.length) {
      console.log(`${map.name}: 변경 없음`);
      continue;
    }
    anyChanged = true;
    console.log(`${map.name}:`);
    for (const f of changed) console.log(`  M ${f}`);
    for (const f of added) console.log(`  A ${f}`);
    for (const f of removed) console.log(`  D ${f}`);
    for (const p of missingPaths) console.log(`  ! paths 에 없는 경로: ${p}`);
  }
  process.exitCode = anyChanged ? 1 : 0;
}
