// 실시간 코드그래프 지도 (세션 화면 `코드 지도` 탭, GET /api/sessions/:id/code-map)
// 작업 기록의 도구 호출에서 AI 가 읽은 범위(Read)·고친 조각(Edit·Write 등)을 모아 코드그래프 심볼에 대응시키고,
// 고친 심볼의 호출자(영향 범위)를 코드그래프에 물어 노드·선 자료로 돌려줌. 그리기는 web/src/CodeMapView.jsx
// 심볼 범위는 코드그래프 심볼 지도의 시작 줄만으로 추정 (다음 심볼 시작 전까지). 색인이 없는 폴더는 error
import fs from 'node:fs';
import path from 'node:path';
import { editsOfEvent, successfulToolEvents } from './changes.js';
import { callCodegraphTool, codegraphRootOf } from './codegraph-client.js';

const FILES_MAX = 25;
const READ_SYMBOLS_PER_FILE_MAX = 12;
const CALLER_LOOKUPS_MAX = 15;
const CALLERS_PER_SYMBOL = 8;
const CACHE_MS = 30_000;
const cache = new Map();

async function cached(key, load) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await load();
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return value;
}

// codegraph_node symbolsOnly 글 → [{ name, kind, line }] (줄 순)
export function parseSymbolMap(text) {
  const symbols = [];
  for (const line of String(text ?? '').split('\n')) {
    const match = line.match(/^-\s+`([^`]+)`\s+\(([^)]+)\).*—\s*:(\d+)\s*$/);
    if (match) symbols.push({ name: match[1], kind: match[2], line: Number(match[3]) });
  }
  return symbols.sort((a, b) => a.line - b.line);
}

// codegraph_callers 글 → [{ name, kind, file, line }]
export function parseCallers(text) {
  const callers = [];
  for (const line of String(text ?? '').split('\n')) {
    const match = line.match(/^-\s+(.+?)\s+\(([^)]+)\)\s+-\s+(.+?):(\d+)\s*$/);
    if (match) callers.push({ name: match[1], kind: match[2], file: match[3].replace(/\\/g, '/'), line: Number(match[4]) });
  }
  return callers;
}

// 심볼마다 [시작, 끝] 줄 (끝 = 다음 심볼 시작 - 1, 마지막은 무한)
const withRanges = (symbols) => symbols.map((symbol, index) => ({ ...symbol, end: (symbols[index + 1]?.line ?? Infinity) - 1 }));
const overlaps = (symbol, start, end) => symbol.line <= end && symbol.end >= start;

function toolOf(event) {
  const space = event.text.indexOf(' ');
  if (space === -1) return { name: event.text, input: null };
  try {
    return { name: event.text.slice(0, space), input: JSON.parse(event.text.slice(space + 1)) };
  } catch {
    return { name: event.text.slice(0, space), input: null };
  }
}

// 작업 기록 → 파일별 { reads: [{start,end}|null], edits: [{after}|null], lastAt, edited }
export function touchedFiles(events, cwd, root) {
  const files = new Map();
  const relative = (filePath) => {
    const rel = path.relative(root, path.resolve(cwd, filePath));
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.replace(/\\/g, '/') : null;
  };
  const entry = (rel) => {
    if (!files.has(rel)) files.set(rel, { file: rel, reads: [], edits: [], lastAt: null, edited: false });
    return files.get(rel);
  };
  for (const event of successfulToolEvents(events)) {
    const edits = editsOfEvent(event);
    for (const edit of edits) {
      const rel = relative(edit.path);
      if (!rel) continue;
      const file = entry(rel);
      file.edited = true;
      file.lastAt = event.at;
      file.edits.push(edit.status === 'W' || edit.after === undefined ? null : { after: edit.after });
    }
    if (edits.length) continue;
    const tool = toolOf(event);
    if (tool.name !== 'Read' || !tool.input?.file_path) continue;
    const rel = relative(tool.input.file_path);
    if (!rel) continue;
    const file = entry(rel);
    file.lastAt = event.at;
    const offset = Number(tool.input.offset);
    const limit = Number(tool.input.limit);
    file.reads.push(offset > 0 || limit > 0 ? { start: offset > 0 ? offset : 1, end: (offset > 0 ? offset : 1) + (limit > 0 ? limit : 2000) - 1 } : null);
  }
  return [...files.values()];
}

// 고친 조각(after)이 지금 파일에서 차지하는 줄 범위 (못 찾으면 null)
function lineRangeOf(content, after) {
  if (!after?.trim()) return null;
  const index = content.indexOf(after);
  if (index === -1) return null;
  const start = content.slice(0, index).split('\n').length;
  return { start, end: start + after.split('\n').length - 1 };
}

// events: 볼 기록 (기본 세션 전체, 이번 지시만 보려면 그 구간을 넘김)
export async function buildCodeMap(session, { events = session.events } = {}) {
  const root = codegraphRootOf(session.cwd);
  if (!root) return { error: '이 작업 폴더에는 코드그래프 색인(.codegraph)이 없습니다' };
  const all = touchedFiles(events, session.cwd, root)
    .sort((a, b) => Number(b.edited) - Number(a.edited) || String(b.lastAt).localeCompare(String(a.lastAt)));
  const files = all.slice(0, FILES_MAX);
  const nodes = new Map();
  const edges = [];
  const rank = { edited: 3, read: 2, caller: 1, file: 0 };
  const addNode = (node) => {
    const id = `${node.file}#${node.name}@${node.line}`;
    const existing = nodes.get(id);
    if (!existing) nodes.set(id, { id, ...node });
    else {
      if (rank[node.state] > rank[existing.state]) existing.state = node.state;
      if (node.lastAt && String(node.lastAt) > String(existing.lastAt ?? '')) existing.lastAt = node.lastAt;
    }
    return id;
  };
  const editedSymbols = [];
  for (const file of files) {
    let symbols = [];
    try {
      const mtime = fs.statSync(path.join(root, file.file)).mtimeMs;
      symbols = withRanges(await cached(`symbols:${root}:${file.file}:${mtime}`, async () => parseSymbolMap(await callCodegraphTool(root, 'codegraph_node', { file: file.file, symbolsOnly: true }))));
    } catch {
      symbols = [];
    }
    let content = null;
    const picked = new Map();
    if (file.edited) {
      for (const edit of file.edits) {
        if (!edit) {
          // 전체 쓰기·코드 없는 수정(Codex): 파일 전체를 고친 것으로 봄
          for (const symbol of symbols) picked.set(symbol, 'edited');
          continue;
        }
        content ??= (() => { try { return fs.readFileSync(path.join(root, file.file), 'utf8'); } catch { return ''; } })();
        const range = lineRangeOf(content, edit.after);
        if (!range) continue;
        for (const symbol of symbols) if (overlaps(symbol, range.start, range.end)) picked.set(symbol, 'edited');
      }
    }
    const readSymbols = [];
    for (const read of file.reads) {
      if (!read) continue;
      for (const symbol of symbols) if (!picked.has(symbol) && overlaps(symbol, read.start, read.end)) readSymbols.push(symbol);
    }
    for (const symbol of [...new Set(readSymbols)].slice(0, READ_SYMBOLS_PER_FILE_MAX)) picked.set(symbol, 'read');
    if (!picked.size) {
      // 심볼을 짚지 못한 파일(전체 읽기·색인 밖 파일 등)은 파일 노드 하나로
      addNode({ file: file.file, name: path.basename(file.file), kind: 'file', line: 0, state: file.edited ? 'edited' : 'file', lastAt: file.lastAt });
      continue;
    }
    for (const [symbol, state] of picked) {
      const id = addNode({ file: file.file, name: symbol.name, kind: symbol.kind, line: symbol.line, state, lastAt: file.lastAt });
      if (state === 'edited') editedSymbols.push({ id, file: file.file, name: symbol.name });
    }
  }
  // 고친 심볼의 호출자 = 영향 범위
  for (const symbol of editedSymbols.slice(0, CALLER_LOOKUPS_MAX)) {
    let callers = [];
    try {
      callers = parseCallers(await cached(`callers:${root}:${symbol.file}:${symbol.name}`, () => callCodegraphTool(root, 'codegraph_callers', { symbol: symbol.name, file: symbol.file, limit: CALLERS_PER_SYMBOL })));
    } catch {
      callers = [];
    }
    for (const caller of callers) {
      if (caller.kind === 'file') continue;
      const callerId = addNode({ file: caller.file, name: caller.name, kind: caller.kind, line: caller.line, state: 'caller' });
      if (callerId !== symbol.id) edges.push({ from: callerId, to: symbol.id });
    }
  }
  return {
    root,
    nodes: [...nodes.values()],
    edges,
    truncated: { files: Math.max(0, all.length - files.length), callerLookups: Math.max(0, editedSymbols.length - CALLER_LOOKUPS_MAX) },
    generatedAt: new Date().toISOString(),
  };
}
