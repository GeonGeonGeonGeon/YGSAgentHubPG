// 턴 단위 저장점·작업 전으로 되돌리기: Claude 가 파일을 고치기 직전 PreToolUse 훅(scripts/snapshot-hook.js)이 그 내용을 보관
// 보관 폴더 data/snapshots/<작업 id>/<구간>/ — 구간은 작업 AI 의 턴 하나(t<그 턴 사용자 지시 seq 6자리>) 또는 되돌리기 한 번
// (r<되돌림 stage 이벤트 seq 6자리>, 되돌리기 직전 내용을 보관해 되돌리기도 다시 되돌릴 수 있음). 구간 안에서 같은 파일은 처음 한 번만
// 기록 하나 = <sha1>.json { path, existed, tool, at } + 내용이 있었으면 <sha1>.bak
// 시점 P(어떤 구간의 끝)의 파일 내용 = P 뒤 구간 중 가장 이른 구간의 그 파일 기록. 뒤에 기록이 없으면 지금 내용 그대로
// 턴 사이에 직접 고친 내용은 다음 턴 기록에 담김. 예전 기록(구간 폴더 없이 작업 폴더 바로 아래)은 가장 이른 구간으로 봄
// 한계: Claude 의 파일 도구(Edit·Write·MultiEdit·NotebookEdit)만 잡힘. 셸 명령(승인한 Bash 등)으로 바꾼 파일은 보관되지 않음
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SNAPSHOTS_DIR = fileURLToPath(new URL('../data/snapshots', import.meta.url));
export const SNAPSHOT_HOOK = fileURLToPath(new URL('../scripts/snapshot-hook.js', import.meta.url));
// 처음부터(작업 전) 되돌리는 지점 이름
export const START_POINT = 'start';

export const snapshotDirOf = (sessionId) => path.join(SNAPSHOTS_DIR, sessionId);
const segmentName = (prefix, seq) => `${prefix}${String(seq).padStart(6, '0')}`;
// 작업 AI 턴 하나의 보관 폴더 (seq: 그 턴 사용자 지시 이벤트 순번)
export const turnSnapshotDir = (baseDir, seq) => path.join(baseDir, segmentName('t', seq));

function readRecords(dir) {
  const records = [];
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return records;
  }
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const record = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      if (typeof record.path !== 'string') continue;
      records.push({ key: name.slice(0, -5), dir, path: record.path, existed: Boolean(record.existed), at: record.at });
    } catch {
      // 훅이 쓰는 중이거나 깨진 기록은 건너뜀
    }
  }
  return records.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

// 구간 목록 (오래된 순): { name, kind: legacy|turn|revert, seq, records }
function listSegments(sessionId) {
  const dir = snapshotDirOf(sessionId);
  if (!fs.existsSync(dir)) return [];
  const segments = [];
  const legacy = readRecords(dir);
  if (legacy.length) segments.push({ name: 'legacy', kind: 'legacy', seq: -1, records: legacy });
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const match = entry.isDirectory() && /^([tr])(\d+)$/.exec(entry.name);
    if (!match) continue;
    const records = readRecords(path.join(dir, entry.name));
    if (records.length) segments.push({ name: entry.name, kind: match[1] === 't' ? 'turn' : 'revert', seq: Number(match[2]), records });
  }
  return segments.sort((a, b) => a.seq - b.seq);
}

const relativeTo = (cwd, filePath) => {
  const relative = cwd ? path.relative(cwd, filePath) : '';
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative.replace(/\\/g, '/') : filePath;
};

// files: 이 작업이 고친 파일마다 작업 전 기록(가장 이른 구간) — 파일별 '작업 전으로'
// points: 저장점(구간, 오래된 순) { id, kind, seq, at, files: [상대 경로] }. 마지막 저장점의 끝은 지금 상태
// 예전 기록(legacy)도 '턴 구분 전 변경' 저장점 하나로 보여, 그 뒤 첫 되돌리기를 취소할 수 있게 함
export function snapshotState(sessionId, cwd) {
  const segments = listSegments(sessionId);
  const earliest = new Map();
  const lastRestored = new Map();
  for (const segment of segments) {
    for (const record of segment.records) {
      if (!earliest.has(record.key)) earliest.set(record.key, record);
      if (segment.kind === 'revert') lastRestored.set(record.key, record.at);
    }
  }
  const files = [...earliest.values()].map((record) => ({
    key: record.key,
    path: record.path,
    relativePath: relativeTo(cwd, record.path),
    existed: record.existed,
    at: record.at,
    restoredAt: lastRestored.get(record.key) ?? null,
  }));
  const points = segments.map((segment) => ({
    id: segment.name,
    kind: segment.kind,
    seq: segment.seq,
    at: segment.records[0].at,
    files: segment.records.map((record) => relativeTo(cwd, record.path)),
  }));
  return { files, points };
}

const sameContent = (filePath, backupPath) => {
  try {
    const current = fs.readFileSync(filePath);
    return current.equals(fs.readFileSync(backupPath));
  } catch {
    return false;
  }
};
const isFile = (filePath) => fs.existsSync(filePath) && fs.statSync(filePath).isFile();

// point: START_POINT(작업 전) 또는 저장점 id(그 구간이 끝난 상태로). keys: 되돌릴 파일 (생략하면 전부)
// seq: 이 되돌리기를 남길 stage 이벤트 순번. 바꾸기 직전 내용을 r<seq> 구간에 보관해 이것도 저장점이 됨
// 결과 { restored: [경로], removed: [경로], failed: [{path, error}] } 또는 저장점이 없으면 null
export function restoreTo(sessionId, { point = START_POINT, keys, seq }) {
  const segments = listSegments(sessionId);
  const index = point === START_POINT ? -1 : segments.findIndex((segment) => segment.name === point);
  if (point !== START_POINT && index < 0) return null;
  const wanted = Array.isArray(keys) ? new Set(keys) : null;
  const targets = new Map();
  for (const segment of segments.slice(index + 1)) {
    for (const record of segment.records) {
      if (wanted && !wanted.has(record.key)) continue;
      if (!targets.has(record.key)) targets.set(record.key, record);
    }
  }
  const result = { restored: [], removed: [], failed: [] };
  const revertDir = path.join(snapshotDirOf(sessionId), segmentName('r', seq));
  const at = new Date().toISOString();
  for (const record of targets.values()) {
    const backup = path.join(record.dir, `${record.key}.bak`);
    const exists = isFile(record.path);
    // 이미 그 상태면 건드리지 않음 (되돌림 구간에도 남기지 않음)
    if (record.existed ? exists && sameContent(record.path, backup) : !exists) continue;
    try {
      fs.mkdirSync(revertDir, { recursive: true });
      if (exists) fs.copyFileSync(record.path, path.join(revertDir, `${record.key}.bak`));
      fs.writeFileSync(path.join(revertDir, `${record.key}.json`), JSON.stringify({ path: record.path, existed: exists, tool: 'restore', at }));
      if (record.existed) {
        fs.mkdirSync(path.dirname(record.path), { recursive: true });
        fs.copyFileSync(backup, record.path);
        result.restored.push(record.path);
      } else {
        fs.rmSync(record.path, { force: true });
        result.removed.push(record.path);
      }
    } catch (error) {
      result.failed.push({ path: record.path, error: error.message });
    }
  }
  return result;
}

export function removeSnapshots(sessionId) {
  fs.rmSync(snapshotDirOf(sessionId), { recursive: true, force: true });
}
