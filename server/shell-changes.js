import fs from 'node:fs';
import path from 'node:path';
import { git } from './worktree.js';

// 셸·에디터로 바뀐 파일 감지: 파일 도구(Edit·Write 등) 기록이 없는 변경(perl·cp·리다이렉트, Unity 에디터의 프리팹 저장 등)을
// 턴 시작·끝의 git 상태(변경·새 파일마다 크기·수정 시각)를 비교해 찾음. 결과는 작업 기록에 shell_change 도구 기록으로 남김 (changes.js)
// 한계: git 저장소만, 같은 저장소에서 동시에 도는 다른 작업·사람의 변경도 섞일 수 있음 (파일 도구 기록이 있는 파일은 index.js 가 뺌)

const MAX_DIRTY_FILES = 20_000;
const FINISH_TIMEOUT_MS = 20_000;
export const MAX_DETECTED_FILES = 200;
export const SHELL_CHANGE_TOOL = 'shell_change';

const toSlash = (value) => value.replace(/\\/g, '/');

function signature(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() ? `${stat.size}:${stat.mtimeMs}` : 'other';
  } catch {
    return 'missing';
  }
}

// 저장소의 변경·새 파일 { root, files: Map<소문자 상대 경로, { path(절대), code, sig }> }. 저장소가 아니거나 너무 많으면 null
// --no-optional-locks: 작업 AI 가 동시에 쓰는 git 명령이 index.lock 에 막히지 않게
export async function scanDirty(repoDir) {
  let root;
  try {
    root = toSlash((await git(repoDir, ['rev-parse', '--show-toplevel'])).trim());
  } catch {
    return null;
  }
  const output = await git(root, ['--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=all']);
  const files = new Map();
  const entries = output.split('\0');
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (entry.length < 4) continue;
    const code = entry.slice(0, 2);
    const rel = entry.slice(3);
    if (code[0] === 'R' || code[0] === 'C') index++; // 이름 바꾸기는 원래 경로가 다음 항목으로 따라옴
    if (files.size >= MAX_DIRTY_FILES) return null;
    const absolute = toSlash(path.join(root, rel));
    files.set(rel.toLowerCase(), { path: absolute, code, sig: signature(absolute) });
  }
  return { root, files };
}

// 두 상태 사이에 바뀐 파일 [{ path(절대), status: A|M|D }]
export function changedBetween(before, after) {
  const changed = [];
  for (const [key, now] of after.files) {
    const was = before.files.get(key);
    if (was && was.sig === now.sig && was.code === now.code) continue;
    const status = now.sig === 'missing' ? 'D' : !was && now.code === '??' ? 'A' : 'M';
    changed.push({ path: now.path, status });
  }
  // 변경 상태였다가 깨끗해진 파일 (원래대로 되돌렸거나 커밋함)
  for (const [key, was] of before.files) {
    if (!after.files.has(key)) changed.push({ path: was.path, status: signature(was.path) === 'missing' ? 'D' : 'M' });
  }
  return changed;
}

// 경로 비교 키 (절대 경로, /, 소문자)
export const pathKey = (filePath, cwd = '') => toSlash(path.resolve(cwd, filePath)).toLowerCase();

// known: 파일 도구 기록으로 이미 잡힌 파일의 pathKey 집합. 그 파일과, 목록·기록에 있는 파일의 Unity .meta 는 뺌
// 반환 { files, omitted } (최대 MAX_DETECTED_FILES 개)
export function filterDetected(found, known) {
  const foundKeys = new Set(found.map((file) => pathKey(file.path)));
  const kept = found.filter((file) => {
    const key = pathKey(file.path);
    if (known.has(key)) return false;
    if (key.endsWith('.meta')) {
      const asset = key.slice(0, -5);
      if (foundKeys.has(asset) || known.has(asset)) return false;
    }
    return true;
  }).sort((a, b) => a.path.localeCompare(b.path));
  return { files: kept.slice(0, MAX_DETECTED_FILES), omitted: Math.max(0, kept.length - MAX_DETECTED_FILES) };
}

// 턴 하나: 만들 때 시작 상태를 찍고, finish() 가 끝 상태와 비교해 바뀐 파일을 돌려줌 (여러 번 불러도 한 번만 계산, 실패·시간 초과면 [])
export function trackTurn(repoDir, { timeoutMs = FINISH_TIMEOUT_MS } = {}) {
  const before = scanDirty(repoDir).catch(() => null);
  let finished = null;
  const compare = async () => {
    const start = await before;
    if (!start) return [];
    const end = await scanDirty(repoDir);
    return end && end.root === start.root ? changedBetween(start, end) : [];
  };
  return {
    finish: () => {
      finished ??= new Promise((resolve) => {
        const timer = setTimeout(() => resolve([]), timeoutMs);
        compare().catch(() => []).then((files) => {
          clearTimeout(timer);
          resolve(files);
        });
      });
      return finished;
    },
  };
}
