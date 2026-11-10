import path from 'node:path';

// 이 작업에서 AI 가 고친 파일. git 없이 작업 기록의 파일 수정 도구 기록으로 모음
// (Claude: Edit·MultiEdit·Write·NotebookEdit 입력 전체가 남음, Codex: file_change 는 경로·종류만 남음)
// 셸 명령·Unity 에디터로 바꾼 파일은 도구 기록이 없어, 턴 전후 git 상태 비교로 찾은 shell_change 기록으로만 잡힘 (shell-changes.js)

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const CODEX_STATUS = { add: 'A', update: 'M', delete: 'D' };
const MAX_EDIT_CHARS = 100_000;

const countLines = (text) => (text ? text.split('\n').length : 0);
const clip = (text) => (typeof text === 'string' && text.length > MAX_EDIT_CHARS ? `${text.slice(0, MAX_EDIT_CHARS)}\n...(이하 생략)` : text);

// 도구 기록 하나 → [{ path, status, before, after }]. before·after 가 없으면(Codex) 코드 없음
export function editsOfEvent(event) {
  if (event.kind !== 'tool' || typeof event.text !== 'string') return [];
  const spaceIndex = event.text.indexOf(' ');
  if (spaceIndex === -1) return [];
  const toolName = event.text.slice(0, spaceIndex);
  const rest = event.text.slice(spaceIndex + 1);
  if (EDIT_TOOLS.has(toolName)) {
    let input;
    try {
      input = JSON.parse(rest);
    } catch {
      return [];
    }
    const filePath = input.file_path ?? input.notebook_path;
    if (!filePath) return [];
    if (toolName === 'Write') return [{ path: filePath, status: 'W', before: '', after: input.content ?? '' }];
    if (toolName === 'NotebookEdit') return [{ path: filePath, status: 'M', before: '', after: input.new_source ?? '' }];
    const pieces = toolName === 'MultiEdit' ? input.edits ?? [] : [input];
    return pieces.map((piece) => ({ path: filePath, status: 'M', before: piece.old_string ?? '', after: piece.new_string ?? '' }));
  }
  if (toolName === 'shell_change') {
    // 셸·에디터 변경 감지 기록 (shell-changes.js): "shell_change {"files":[{"path","status"}]}". 코드 없음
    try {
      return (JSON.parse(rest).files ?? [])
        .filter((file) => typeof file?.path === 'string' && file.path)
        .map((file) => ({ path: file.path, status: ['A', 'M', 'D'].includes(file.status) ? file.status : 'M' }));
    } catch {
      return [];
    }
  }
  if (toolName === 'file_change') {
    // "file_change update a.js, add b.js" 형식
    return rest.split(', ').map((change) => {
      const kindEnd = change.indexOf(' ');
      return { path: change.slice(kindEnd + 1).trim(), status: CODEX_STATUS[change.slice(0, kindEnd)] ?? 'M' };
    }).filter((edit) => edit.path);
  }
  return [];
}

// 실패하지 않은 도구 기록만. 결과(tool_result)가 오류면 제외
// 도구 id 가 있으면 id 로 짝짓고, id 가 없는 옛 기록은 결과가 호출 순서대로 온다고 보고 차례로 짝지음
// 결과가 없는 기록(Codex file_change, 실행 중인 호출)은 성공으로 봄
export function successfulToolEvents(allEvents) {
  // 작업을 검증한 다른 AI(source 표시, 예: Codex 검증)의 기록은 작업의 변경으로 세지 않음
  const events = (allEvents ?? []).filter((event) => !event.source);
  const failed = new Set();
  const byId = new Map();
  const waiting = [];
  for (const event of events) {
    if (event.kind === 'tool') {
      if (event.toolUseId) byId.set(event.toolUseId, event);
      else waiting.push(event);
    } else if (event.kind === 'tool_result') {
      const call = event.toolUseId ? byId.get(event.toolUseId) : waiting.shift();
      if (call && event.isError) failed.add(call);
    }
  }
  return events.filter((event) => event.kind === 'tool' && !failed.has(event));
}

// 실행 폴더 안이면 상대 경로, 밖이면 절대 경로 (구분자는 /)
function displayPath(filePath, cwd) {
  const absolute = path.resolve(cwd, filePath);
  const relative = path.relative(cwd, absolute);
  const shown = relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : absolute;
  return shown.replace(/\\/g, '/');
}

// sources: [{ label, events }]. 반환: { files: [{ path, status, added, removed, edits: [{ label, tool, at, before, after }] }] }
// status: A 추가 · W 작성(전체 쓰기) · M 수정 · D 삭제. 줄 수는 기록된 수정 조각 기준이며 코드가 없는 기록(Codex)은 null
// 여러 출처의 기록은 시각순으로 합친 뒤 집계 (같은 시각이면 출처·기록 순서 유지)
export function listEdits(sources, cwd) {
  const calls = sources
    .flatMap(({ label, events }) => successfulToolEvents(events).map((event) => ({ label, event })))
    .sort((a, b) => String(a.event.at ?? '').localeCompare(String(b.event.at ?? '')));
  const byKey = new Map();
  for (const { label, event } of calls) {
    for (const edit of editsOfEvent(event)) {
      const shownPath = displayPath(edit.path, cwd);
      const key = shownPath.toLowerCase();
      let file = byKey.get(key);
      if (!file) {
        file = { path: shownPath, status: edit.status, added: 0, removed: 0, edits: [] };
        byKey.set(key, file);
      } else if (edit.status === 'D' || file.status === 'D') {
        // 삭제 뒤 다시 만들었으면 마지막 종류로
        file.status = edit.status;
      }
      const hasCode = edit.after !== undefined;
      if (hasCode && file.added !== null) {
        file.added += countLines(edit.after);
        file.removed += countLines(edit.before);
      } else if (!hasCode && edit.status !== 'D') {
        file.added = null;
        file.removed = null;
      }
      file.edits.push({ label, tool: event.text.slice(0, event.text.indexOf(' ')), at: event.at, before: clip(edit.before), after: clip(edit.after) });
    }
  }
  return { files: [...byKey.values()] };
}

// ── 검토 포인트: 변경 파일마다 검토 때 눈여겨볼 표시를 붙임 ──
// unplanned: 체크리스트 어느 항목·세부 작업의 files 에도 없는 파일 (계획 밖 수정)
// protected: 프로젝트 설정의 수정 금지 경로에 해당 (지시문으로만 막으므로 사후 확인)
// afterCheck: 마지막 테스트·빌드 명령 실행 뒤에 다시 고친 파일 (그 확인이 지금 코드를 보증하지 않음)

const normalize = (filePath) => filePath.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '').toLowerCase();
const CHECK_COMMAND = /\b(test|tests|vitest|jest|mocha|pytest|unittest|build|lint|eslint|tsc|typecheck|check|cargo|go test|gradle|mvn|dotnet)\b/i;
// Codex 는 파일 읽기·검색도 셸로 하므로 검색어에 test 등이 들어가도 확인으로 보지 않음
const READ_COMMAND = /^\s*(?:(?:powershell|pwsh)(?:\.exe)?\s+(?:-\S+\s+)*(?:"|')?)?\s*(rg|grep|cat|sed|head|tail|ls|dir|find|type|echo|Get-Content|Get-ChildItem|Select-String|git\s+(?:diff|log|show|status))\b/i;

// 작업 폴더 기준으로 절대 경로로 바꿔 비교. 같은 파일이거나 계획 경로가 그 파일의 상위 폴더면 같은 대상
const resolvedKey = (filePath, cwd) => path.resolve(cwd, filePath.trim()).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
function samePlace(filePath, plannedPath, cwd) {
  if (!plannedPath.trim()) return false;
  const file = resolvedKey(filePath, cwd);
  const planned = resolvedKey(plannedPath, cwd);
  return file === planned || file.startsWith(`${planned}/`);
}

// 셸 명령을 ; && || | 줄바꿈으로 나눈 구간
const commandSegments = (command) => command.split(/&&|\|\||[;|\n]/).map((segment) => segment.trim()).filter(Boolean);

// 수정 금지 패턴: `*`·`**` 를 쓸 수 있고, 와일드카드가 없으면 그 파일 또는 그 폴더 아래 전체
function protectedMatcher(pattern) {
  const normalized = normalize(pattern);
  if (!normalized) return null;
  if (!normalized.includes('*')) return (file) => file === normalized || file.startsWith(`${normalized}/`) || (!normalized.includes('/') && file.split('/').includes(normalized));
  // `**/` 는 하위 폴더 0개 이상, 남은 `**` 는 아무 문자열, `*` 는 폴더 구분자를 넘지 않음
  const glob = (text) => text.split('*').map((piece) => piece.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*');
  const source = normalized.split('**/').map((part) => part.split('**').map(glob).join('.*')).join('(?:.*/)?');
  const regex = new RegExp(normalized.includes('/') ? `^${source}$` : `(^|/)${source}$`);
  return (file) => regex.test(file);
}

function plannedFiles(checklist) {
  return (checklist ?? []).flatMap((item) => [...(item.files ?? []), ...(item.steps ?? []).flatMap((step) => step.files ?? [])]);
}

// 테스트·빌드로 보이는 마지막 명령 (Claude Bash, Codex shell). 실패한 실행도 확인 시도로 봄
function lastCheckCommand(sources, testCommand) {
  let last = null;
  for (const { label, events } of sources) {
    for (const event of events ?? []) {
      if (event.kind !== 'tool' || typeof event.text !== 'string') continue;
      let command = null;
      if (event.text.startsWith('shell ')) command = event.text.slice(6);
      else if (event.text.startsWith('Bash ')) {
        try { command = JSON.parse(event.text.slice(5)).command ?? null; } catch { command = null; }
      }
      if (!command) continue;
      const isCheck = (testCommand && command.includes(testCommand))
        || commandSegments(command).some((segment) => CHECK_COMMAND.test(segment) && !READ_COMMAND.test(segment));
      if (isCheck && (!last || String(event.at ?? '') >= String(last.at ?? ''))) last = { label, at: event.at, command: command.slice(0, 200) };
    }
  }
  return last;
}

// files 에 flags 를 붙이고 { files, review } 반환
export function addReviewPoints(files, { sources, checklist, protectedPaths, testCommand, cwd }) {
  const planned = plannedFiles(checklist);
  const matchers = String(protectedPaths ?? '').split('\n').map(protectedMatcher).filter(Boolean);
  const lastCheck = lastCheckCommand(sources, testCommand?.trim());
  const flagged = files.map((file) => {
    const flags = [];
    const normalized = normalize(file.path);
    if (matchers.some((matches) => matches(normalized))) flags.push('protected');
    if (planned.length && !planned.some((plannedPath) => samePlace(file.path, plannedPath, cwd))) flags.push('unplanned');
    const lastEditAt = file.edits.at(-1)?.at;
    if (lastCheck && lastEditAt && String(lastEditAt) > String(lastCheck.at ?? '')) flags.push('afterCheck');
    return { ...file, flags };
  });
  return { files: flagged, review: { hasChecklist: planned.length > 0, hasProtected: matchers.length > 0, lastCheck } };
}
