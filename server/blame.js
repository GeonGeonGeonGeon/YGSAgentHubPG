// 작업 기준 blame: 파일의 지금 줄마다 "그 줄을 마지막으로 바꾼 허브 작업과 요청" 을 추정 (git 없이 작업 기록으로)
// 모든 작업·허브 대화의 수정 도구 기록(changes.js editsOfEvent)에서 이 파일을 고친 조각을 모아 최신 것부터 지금 파일에서 찾고,
// 찾은 줄 중 아직 주인이 없는 줄을 그 작업에 돌림. 셸·사람·Codex(코드 없는 기록)로 바꾼 줄은 주인 없음으로 남음 (추정치)
import fs from 'node:fs';
import path from 'node:path';
import { editsOfEvent, successfulToolEvents } from './changes.js';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
// 짧은 조각("}" 등)은 여러 곳에 맞아 엉뚱한 줄을 가리킬 수 있어, 한 곳에서만 찾힐 때만 씀
const AMBIGUOUS_CHARS = 40;
// 전체 쓰기(Write)가 지금 파일과 다를 때 줄 단위로 맞추는 최대 크기 (줄 수 곱)
const LCS_MAX_CELLS = 4_000_000;
const REQUEST_MAX_CHARS = 600;

const keyOf = (filePath) => path.resolve(filePath).replace(/\\/g, '/').toLowerCase();
const splitLines = (text) => text.replace(/\r\n/g, '\n').split('\n');

// 기록의 경로 → 지금 원본 폴더 기준 절대 경로 후보. 병합한 독립 작업 공간의 수정은 원래 저장소 경로로도 봄, 폐기한 것은 뺌
// worktree: 이 작업이 일한 독립 작업 공간 (부모 작업 공간에서 일한 하위 작업은 부모 것, subtasks.js workspaceWorktreeOf)
function editKeys(session, editPath, worktree) {
  const absolute = path.resolve(session.cwd ?? '', editPath);
  if (!worktree?.path) return [keyOf(absolute)];
  const relative = path.relative(worktree.path, absolute);
  const inside = relative && !relative.startsWith('..') && !path.isAbsolute(relative);
  if (!inside) return [keyOf(absolute)];
  if (worktree.state === 'discarded') return [];
  return worktree.state === 'merged' && worktree.root ? [keyOf(absolute), keyOf(path.join(worktree.root, relative))] : [keyOf(absolute)];
}

// 수정 직전의 사용자 요청 (작업이면 지시, 허브 대화면 사용자 메시지. 자동 전달된 피드백이면 그 앞 지시)
function requestBefore(events, index) {
  let relayed = null;
  for (let i = index; i >= 0; i -= 1) {
    const event = events[i];
    if (event.kind !== 'user') continue;
    if (!event.relay && !event.injected) return { text: event.text ?? '', seq: event.seq ?? i, relayed };
    relayed ??= { review: 'Codex 검증 반영', check: '자동 확인 반영', step: '단계 실행', pair: 'Codex 페어 리뷰 반영' }[event.relayKind] ?? '상대 AI 요청';
  }
  return { text: '', seq: null, relayed };
}

// 이 파일을 고친 기록 [{ session, at, seq, tool, before, after, request }] (시각 오름차순)
export function editsForFile(allSessions, filePath, { worktreeOf = (session) => session.worktree } = {}) {
  const target = keyOf(filePath);
  const found = [];
  for (const session of allSessions) {
    const events = session.events ?? [];
    const worktree = worktreeOf(session);
    const successful = new Set(successfulToolEvents(events));
    events.forEach((event, index) => {
      if (event.kind !== 'tool' || !successful.has(event)) return;
      for (const edit of editsOfEvent(event)) {
        if (edit.after === undefined || !editKeys(session, edit.path, worktree).includes(target)) continue;
        found.push({ session, at: event.at ?? '', seq: event.seq ?? index, tool: event.text.slice(0, event.text.indexOf(' ')), before: edit.before ?? '', after: edit.after, request: requestBefore(events, index) });
      }
    });
  }
  return found.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

// 글자 위치 → 줄 번호(0부터)
function lineIndexAt(starts, offset) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= offset) low = mid; else high = mid - 1;
  }
  return low;
}

// 전체 쓰기 내용과 지금 파일의 같은 줄 (LCS). 지금 파일 줄 번호 목록
function commonLines(current, written) {
  const n = current.length;
  const m = written.length;
  if (n * m > LCS_MAX_CELLS) return [];
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i][j] = current[i] === written[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const matched = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    if (current[i] === written[j]) { matched.push(i); i += 1; j += 1; } else if (table[i + 1][j] >= table[i][j + 1]) i += 1; else j += 1;
  }
  return matched;
}

// 조각 하나가 지금 파일에서 차지하는 줄 번호 목록 (못 찾으면 [])
function linesOfEdit(edit, content, starts, lines) {
  const after = edit.after.replace(/\r\n/g, '\n');
  if (!after.trim()) return [];
  if (edit.tool === 'Write' && after.replace(/\n$/, '') !== content.replace(/\n$/, '')) return commonLines(lines, splitLines(after));
  const first = content.indexOf(after);
  if (first < 0) return [];
  if (after.trim().length < AMBIGUOUS_CHARS && content.indexOf(after, first + 1) >= 0) return [];
  const from = lineIndexAt(starts, first);
  const to = lineIndexAt(starts, first + Math.max(0, after.length - 1));
  return Array.from({ length: to - from + 1 }, (_, offset) => from + offset);
}

// { path, lines: [글], lineOwners: [owners 번호 또는 -1], owners: [...], edits } 또는 { error, status }
export function blameFile(allSessions, filePath, options) {
  const edits = editsForFile(allSessions, filePath, options);
  if (!edits.length) return { status: 404, error: '이 파일을 고친 허브 작업 기록이 없습니다' };
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return { status: 404, error: '파일이 없습니다 (지워졌거나 옮겨짐)' };
  }
  if (!stat.isFile()) return { status: 400, error: '파일이 아닙니다' };
  if (stat.size > MAX_FILE_BYTES) return { status: 413, error: `파일이 너무 큽니다 (${Math.round(stat.size / 1024)}KB, 최대 2MB)` };
  const content = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
  if (content.includes('\u0000')) return { status: 415, error: '텍스트 파일이 아닙니다' };
  const lines = splitLines(content);
  const starts = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const lineOwners = new Array(lines.length).fill(-1);
  const owners = [];
  const ownerIndex = new Map();
  // 최신 수정부터: 나중 수정이 덮은 줄은 나중 작업의 것
  for (const edit of [...edits].reverse()) {
    const hit = linesOfEdit(edit, content, starts, lines).filter((line) => lineOwners[line] === -1);
    if (!hit.length) continue;
    const key = `${edit.session.id}:${edit.request.seq}`;
    if (!ownerIndex.has(key)) {
      ownerIndex.set(key, owners.length);
      owners.push({
        sessionId: edit.session.id,
        kind: edit.session.kind,
        hubTask: Boolean(edit.session.hubTask),
        title: edit.session.title ?? '',
        provider: edit.session.provider,
        at: edit.at,
        tool: edit.tool,
        request: edit.request.text.length > REQUEST_MAX_CHARS ? `${edit.request.text.slice(0, REQUEST_MAX_CHARS)}…` : edit.request.text,
        requestSeq: edit.request.seq,
        relayed: edit.request.relayed,
        lines: 0,
      });
    }
    const index = ownerIndex.get(key);
    for (const line of hit) lineOwners[line] = index;
    owners[index].lines += hit.length;
  }
  return { path: filePath, lines, lineOwners, owners, edits: edits.length, unowned: lineOwners.filter((owner) => owner === -1).length };
}
