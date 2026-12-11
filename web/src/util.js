import { useEffect, useRef, useState } from 'react';
import { scopesOverlap } from '../../shared/scope-paths.js';

export const STATUS_LABELS = {
  preparing: '준비 중',
  queued: '대기',
  blocked: '선행 실패',
  running: '진행 중',
  completed: '실행 종료',
  failed: '실패',
  stopped: '중단',
  waiting: '승인 대기',
};
export const PENDING_STATUSES = new Set(['preparing', 'queued', 'blocked']);

// 조회 응답·실시간 이벤트를 합칠 때 순번(seq)이 이미 있는 것보다 큰 이벤트만 덧붙임 (중복 제거)
// 순번 없는 이벤트(구버전 서버)는 그대로 덧붙임
export function appendEvents(events, incoming) {
  const lastSeq = events.at(-1)?.seq ?? -1;
  const fresh = incoming.filter((event) => event.seq == null || event.seq > lastSeq);
  return fresh.length ? [...events, ...fresh] : events;
}

// 조회 응답과 실시간 이벤트를 안전하게 합치는 상태 관리
// - 조회 중에 온 이벤트는 모아뒀다가 응답 뒤에 순번 기준으로 덧붙임 (누락 방지)
// - 조회가 겹치면 가장 마지막 요청의 응답만 반영 (오래된 응답이 최신을 덮어쓰지 않게)
export function createEventSync() {
  let requestId = 0;
  let loading = false;
  let pending = [];
  return {
    // 새 조회 시작. 반환값으로 응답이 최신 요청인지 확인
    begin() {
      requestId += 1;
      loading = true;
      pending = [];
      return requestId;
    },
    isLatest: (id) => id === requestId,
    // 응답 events 에 조회 중 쌓인 이벤트를 합쳐 반환하고 조회 종료
    finish(events) {
      loading = false;
      const merged = appendEvents(events, pending);
      pending = [];
      return merged;
    },
    // 실패 시 조회 종료하고 쌓인 이벤트 반환 (기존 목록에 덧붙이도록)
    fail() {
      loading = false;
      const buffered = pending;
      pending = [];
      return buffered;
    },
    // 실시간 이벤트: 조회 중이면 보관하고 true, 아니면 false (호출 측이 바로 덧붙임)
    buffer(event) {
      if (!loading) return false;
      pending.push(event);
      return true;
    },
  };
}

export const providerLabel = (providerId) => ({ claude: 'Claude', codex: 'Codex' }[providerId] ?? providerId ?? '');

// 작업이 속한 프로젝트. 독립 작업 공간에서 실행한 작업은 cwd 가 작업 공간 경로라 원래 경로(project)를 우선
export const projectOf = (session) => session.project ?? session.cwd;
// 프로젝트 순서: 설정에 등록한 순서(설정 화면 `프로젝트 순서` 에서 바꿈) 그대로, 등록 안 된 작업 폴더는 그 뒤에 이름순.
// 사이드바 프로젝트 줄과 Alt+N 새 작업 대상(허브 뺀 맨 위 프로젝트)이 이 순서를 따름
export const orderedProjects = (registered, sessions) => {
  const known = new Set(registered);
  return [...known, ...[...new Set(sessions.map(projectOf))].filter((project) => !known.has(project)).sort()];
};

export const childrenOf = (sessions, parentId) => sessions.filter((session) => session.parentId === parentId);
// 읽기 전용 하위 작업 (server/subtasks.js isReadOnlyTask 와 같은 조건)
export const isReadOnlyTask = (session) => Boolean(session.parentId && session.options?.readOnly);
// 같은 작업 공간 잠금을 잡지 않는 하위 작업: 읽기 전용이거나 계획 단계 (server/subtasks.js holdsNoWorkspace 와 같은 조건)
const holdsNoWorkspace = (session) => isReadOnlyTask(session) || Boolean(session.parentId && session.planPending && !session.launch?.approvePlan);
// 하위 작업 수정 범위 (server/subtasks.js scopeOf 와 같음). 빈 배열이면 작업 폴더 전체
export const scopeOf = (session) => (session.parentId && Array.isArray(session.options?.paths) ? session.options.paths : []);
// 하위 작업을 만들 수 있는지 (server/subtasks.js validateParent 와 같은 조건). 막히면 이유, 되면 ''
export function subtaskBlockReason(session, sessions) {
  if (session.kind !== 'single') return '일반 작업에만 하위 작업을 만들 수 있음';
  if (session.parentId) return '하위 작업에는 하위 작업을 만들 수 없음';
  if (session.status === 'preparing') return '작업을 준비하는 중';
  return '';
}
// 부모 설정을 채운 새 작업 폼 초안. 폴더·분야·목적·모델·서브에이전트는 서버가 부모에서 다시 물려받으므로 표시용
export const subtaskPrefill = (parent, prompt = '') => ({
  mode: 'single',
  cwd: projectOf(parent),
  prompt,
  category: parent.category,
  parentId: parent.id,
  options: { models: parent.options?.models ?? {}, noSubagents: Boolean(parent.options?.noSubagents), purpose: parent.purpose ?? 'general' },
});
// 대기 작업의 차례와 짧은 이유. 차례는 필터와 상관없이 전체 대기열(만든 순) 기준. 사이드바와 홈이 함께 씀
export function buildQueueInfo(sessions) {
  const queuedOrder = sessions.filter((session) => session.status === 'queued')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((session) => session.id);
  return (session) => {
    if (session.status !== 'queued') return null;
    // 이미 시작했던 작업의 대기 지시(launch.followUp)는 선행 조건을 보지 않음 (server/scheduler.js dependencyState)
    const dependency = session.dependsOn && !session.launch?.followUp ? sessions.find((candidate) => candidate.id === session.dependsOn) : null;
    // 계획만 세우고 승인을 기다리는 선행 작업(planPending)은 아직 끝나지 않음
    const dependencyDone = dependency && dependency.status === 'completed' && !dependency.planPending;
    // 읽기 전용·계획 단계 하위 작업은 같은 폴더 규칙에 걸리지도, 다른 작업을 막지도 않음. 같은 묶음에서 수정 범위가 안 겹치면 함께 실행 (server/scheduler.js)
    const family = (item) => item.parentId || item.id;
    const blocks = (candidate) => candidate.status === 'running' && !holdsNoWorkspace(candidate) && projectOf(candidate) === projectOf(session)
      && !(family(candidate) === family(session) && !scopesOverlap(scopeOf(candidate), scopeOf(session)));
    const sameProjectRunning = !holdsNoWorkspace(session) && sessions.some(blocks);
    const reason = dependency && !dependencyDone
      ? `선행 대기: ${dependency.title}`
      : sameProjectRunning ? '같은 프로젝트 진행 중' : '실행 한도 대기';
    return `${queuedOrder.indexOf(session.id) + 1}번째 · ${reason}`;
  };
}

// 토큰 수를 12.3k 형태로
export const formatTokens = (tokens) => (tokens >= 1000 ? `${(tokens / 1000).toFixed(tokens >= 100_000 ? 0 : 1)}k` : String(tokens));
// 작업 목적. 서버 server/yulgang.js 의 PURPOSES 와 같게 유지
export const PURPOSES = [
  { id: 'bug', label: '버그 수정', hint: '현상 정리 → 원인 코드 탐색 → 최소 수정안 → 수정 → 회귀 확인' },
  { id: 'feature', label: '신규 기능', hint: '연관 코드 지도 → 작업량 견적 → 구현 → 회귀 확인' },
  { id: 'sync', label: '동기화·정밀 수정', hint: '통신·동기화 흐름 추적 → 어긋난 지점 탐색 → 최소 수정안 → 수정 → 회귀 확인' },
  { id: 'investigate', label: '조사·파악', hint: '코드 구조·통신 흐름 조사 후 보고 (파일 수정 안 함)' },
  { id: 'general', label: '일반', hint: '정해진 진행 순서 없음 (코드 조사·회귀 확인 서브에이전트만 준비)' },
];
export const purposeLabel = (id) => PURPOSES.find((purpose) => purpose.id === id)?.label ?? '일반';
// 담당(분야) id → 이름. 예전 기록(담당 없음)은 기타, 지운 담당은 '삭제된 담당'
export const categoryLabel = (categories, id) => {
  const category = categories.find((candidate) => candidate.id === (id || 'other'));
  if (!category) return id ? '삭제된 담당' : '기타';
  return category.group && !category.label.startsWith(category.group) ? `${category.group} / ${category.label}` : category.label;
};
export const categoryOf = (session) => session.category ?? 'other';
// 담당 id → 상주 이름 `<담당> 담당` (예 `허브 / 기타 담당`)
export const residentName = (categories, id) => `${residentLabel(categoryLabel(categories, id))} 담당`;
// 상주 이름은 서버가 `<담당 이름> 담당` 으로 붙이므로(server/residents.js categoryToResident) 끝에 직접 친 '담당' 은 뗌
export const residentLabel = (label) => label.trim().replace(/\s*담당$/, '').trim();

export const EVENT_KIND_LABELS = {
  user: '지시',
  system: '시스템',
  text: '답변',
  tool: '도구 실행',
  tool_result: '도구 결과',
  result: '결과',
  error: '오류',
  stage: '진행',
};

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

// "방금", "3분 전" 형태. 일주일 넘으면 날짜
export function formatRelative(isoText, now = Date.now()) {
  const elapsedMs = now - new Date(isoText).getTime();
  if (elapsedMs < MINUTE_MS) return '방금';
  if (elapsedMs < HOUR_MS) return `${Math.floor(elapsedMs / MINUTE_MS)}분 전`;
  if (elapsedMs < DAY_MS) return `${Math.floor(elapsedMs / HOUR_MS)}시간 전`;
  if (elapsedMs < 7 * DAY_MS) return `${Math.floor(elapsedMs / DAY_MS)}일 전`;
  return new Date(isoText).toLocaleDateString();
}

// 좁은 목록용 짧은 상대 시각: "방금", "3분", "5시간", "2일", 일주일 넘으면 "10/21"
export function formatRelativeShort(isoText, now = Date.now()) {
  const elapsedMs = now - new Date(isoText).getTime();
  if (elapsedMs < MINUTE_MS) return '방금';
  if (elapsedMs < HOUR_MS) return `${Math.floor(elapsedMs / MINUTE_MS)}분`;
  if (elapsedMs < DAY_MS) return `${Math.floor(elapsedMs / HOUR_MS)}시간`;
  if (elapsedMs < 7 * DAY_MS) return `${Math.floor(elapsedMs / DAY_MS)}일`;
  const date = new Date(isoText);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

// 경과 시간 "1:05", "1:02:03"
export function formatDuration(milliseconds) {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

// 작업 전체 실행 시간: 지시(끼워 넣은 메시지 제외)부터 AI 의 마지막 기록까지를 지시마다 더한 값. 지시 사이에 기다린 시간은 뺌
// 실행 중이면 마지막 구간은 nowMs 까지. 구간 기준은 server/insights.js sessionSegments 와 같음
const RUN_EVENT_KINDS = new Set(['system', 'text', 'tool', 'tool_result', 'result', 'error']);
export function runTimeOf(events, nowMs = null) {
  let totalMs = 0;
  let turns = 0;
  let start = null;
  let end = null;
  for (const event of events ?? []) {
    if (event.kind === 'user' && !event.injected) {
      if (start !== null) totalMs += end - start;
      start = end = Date.parse(event.at);
      turns += 1;
    } else if (start !== null && RUN_EVENT_KINDS.has(event.kind)) {
      end = Date.parse(event.at);
    }
  }
  if (start !== null) totalMs += Math.max(end, nowMs ?? end) - start;
  return { totalMs, turns };
}

export const folderName = (folderPath) => folderPath?.split(/[\\/]/).filter(Boolean).at(-1) ?? '';
// 폴더 이름이 같은 다른 경로가 있으면 상위 폴더까지 붙여 구별 (예: work/app · old/app)
export function projectLabel(folderPath, allPaths) {
  const name = folderName(folderPath);
  const clash = allPaths.some((other) => other !== folderPath && folderName(other).toLowerCase() === name.toLowerCase());
  if (!clash) return name;
  const parts = folderPath.split(/[\\/]/).filter(Boolean);
  return parts.slice(-2).join('/');
}

// 주기적으로 다시 그리기 위한 현재 시각
export function useNow(intervalMs) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

// localStorage 에 보관되는 상태. 새로고침·화면 전환 후에도 유지
// key 가 바뀌면(다른 세션으로 전환) 그 key 의 값을 바로 읽어 이전 값이 섞이지 않게 함
// 다른 탭에서 같은 key 를 바꾸면 storage 이벤트로 따라감
export function useStoredState(key, initialValue) {
  const [state, setState] = useState(() => ({ key, value: readStored(key, initialValue) }));
  const value = state.key === key ? state.value : readStored(key, initialValue);
  useEffect(() => {
    const handleStorage = (event) => {
      if (event.key === key) setState({ key, value: readStored(key, initialValue) });
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [key]);
  const update = (nextValue) => setState((previous) => {
    const previousValue = previous.key === key ? previous.value : readStored(key, initialValue);
    const resolved = typeof nextValue === 'function' ? nextValue(previousValue) : nextValue;
    if (resolved === initialValue || resolved === '') localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(resolved));
    return { key, value: resolved };
  });
  return [value, update];
}

function readStored(key, initialValue) {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? initialValue : JSON.parse(stored);
  } catch {
    return initialValue;
  }
}

// 완료 시 자동 이동 (설정 `작업이 끝나면 자동 이동`, 이 브라우저의 localStorage `autoOpenResult`)
// off: 안 함 · result: 보고 있던 작업이 끝나면 로그 맨 아래(마지막 답)로 · follow: 다른 화면에 있어도 마지막으로 보던 작업으로 이동 후 같은 동작
export const AUTO_OPEN_RESULT_CHOICES = [
  ['off', '안 함 (기본)'],
  ['result', '보고 있던 작업 화면에서 마지막 답으로'],
  ['follow', '홈·통계 등 다른 화면에 있어도 마지막으로 보던 작업으로 이동'],
];
export const readAutoOpenResult = () => readStored('autoOpenResult', 'off');

// 결과 보기 요청: 작업 화면 로그는 맨 아래로, 홈 검토 데스크의 결과 요약 카드는 펼쳐서 화면에 보이게. 요청 직후 그려지는 화면도 확인하도록 잠시 보관
const RESULT_VIEW_WINDOW_MS = 10_000;
let resultViewRequest = null;
export function requestResultView(sessionId) {
  resultViewRequest = { sessionId, at: Date.now() };
  window.dispatchEvent(new CustomEvent('result-view', { detail: sessionId }));
}
export function useResultViewRequest(sessionId, onRequest) {
  const callbackRef = useRef(onRequest);
  callbackRef.current = onRequest;
  useEffect(() => {
    if (!sessionId) return undefined;
    if (resultViewRequest?.sessionId === sessionId && Date.now() - resultViewRequest.at < RESULT_VIEW_WINDOW_MS) callbackRef.current();
    const handler = (event) => { if (event.detail === sessionId) callbackRef.current(); };
    window.addEventListener('result-view', handler);
    return () => window.removeEventListener('result-view', handler);
  }, [sessionId]);
}

const ACTIVITY_TARGET_MAX_CHARS = 60;
const shorten = (text) => (text.length > ACTIVITY_TARGET_MAX_CHARS ? `${text.slice(0, ACTIVITY_TARGET_MAX_CHARS)}…` : text);

// 도구 기록 "Edit {...json}" · "shell npm test" 에서 사람이 읽을 대상만 추출
export function describeTool(text) {
  const spaceIndex = text.indexOf(' ');
  const name = spaceIndex === -1 ? text : text.slice(0, spaceIndex);
  const rest = spaceIndex === -1 ? '' : text.slice(spaceIndex + 1);
  let target = rest;
  try {
    const input = JSON.parse(rest);
    target = input.file_path ?? input.path ?? input.command ?? input.pattern ?? input.url ?? input.description ?? '';
  } catch {
    // codex 도구 기록은 JSON 이 아니라 그대로 사용
  }
  const fileName = typeof target === 'string' && /[\\/]/.test(target) && !target.includes(' ') ? target.split(/[\\/]/).at(-1) : target;
  return fileName ? `${name} · ${shorten(String(fileName))}` : name;
}

// ── 현재 하는 일 자막: 도구 기록 한 줄을 사람 말로 ("PlayerSkill.cs 읽는 중") ──
const captionFile = (value) => String(value ?? '').replace(/\\/g, '/').split('/').filter(Boolean).at(-1) ?? '';
const quoted = (value) => `'${shorten(String(value))}'`;
// 셸 명령은 흔한 종류(테스트·빌드·git·검색·읽기)만 알아보고 나머지는 명령 그대로
function commandCaption(command) {
  const text = String(command ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '명령 실행 중';
  if (/\b(npm (run )?test|node --test|vitest|jest|pytest|dotnet test|go test|cargo test)\b/i.test(text)) return '테스트 실행하는 중';
  if (/\b(npm run build|vite build|dotnet build|msbuild|tsc\b|cargo build|gradle)/i.test(text)) return '빌드하는 중';
  if (/\bgit (commit|push)\b/i.test(text)) return 'git 커밋·푸시하는 중';
  if (/\bgit (status|diff|log|show|blame)\b/i.test(text)) return 'git 변경 내역 보는 중';
  if (/\bcodegraph(\.cmd)? /i.test(text)) return '코드그래프로 코드 구조 찾는 중';
  if (/(^|[\s"'|;&(])(rg|grep|findstr|Select-String|sls)\s/i.test(text)) return '코드 검색하는 중';
  if (/(^|[\s"'|;&(])(cat|type|Get-Content|gc|head|tail|sed -n|nl)\s/i.test(text)) {
    const file = text.match(/[\w.\\/:-]+\.\w{1,8}\b/)?.[0];
    return file ? `${captionFile(file)} 읽는 중` : '파일 읽는 중';
  }
  if (/(^|[\s"'|;&(])(ls|dir|Get-ChildItem|gci|find|tree)(\s|$)/i.test(text)) return '폴더 둘러보는 중';
  const script = text.match(/\bnode\s+(?:--\S+\s+)*([\w.\\/-]+\.m?js)\b/)?.[1];
  if (script) return `${captionFile(script)} 실행하는 중`;
  return `명령 실행 중: ${shorten(text)}`;
}

export function toolCaption(text) {
  const source = String(text ?? '');
  const spaceIndex = source.indexOf(' ');
  const name = spaceIndex === -1 ? source : source.slice(0, spaceIndex);
  const rest = spaceIndex === -1 ? '' : source.slice(spaceIndex + 1);
  let input = null;
  try { input = JSON.parse(rest); } catch { input = null; }
  const file = captionFile(input?.file_path ?? input?.notebook_path ?? input?.path);
  switch (name) {
    case 'Read': return file ? `${file} 읽는 중` : '파일 읽는 중';
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': return file ? `${file} 고치는 중` : '파일 고치는 중';
    case 'Write': return file ? `${file} 작성하는 중` : '파일 작성하는 중';
    case 'Grep': return input?.pattern ? `${quoted(input.pattern)} 검색하는 중` : '코드 검색하는 중';
    case 'Glob': return input?.pattern ? `${quoted(input.pattern)} 파일 찾는 중` : '파일 찾는 중';
    case 'Bash': case 'PowerShell': return commandCaption(input?.command);
    case 'shell': return commandCaption(rest);
    case 'file_change': {
      const files = rest.split(', ').map((change) => captionFile(change.slice(change.indexOf(' ') + 1))).filter(Boolean);
      return files.length ? `${files.slice(0, 2).join(', ')}${files.length > 2 ? ` 외 ${files.length - 2}개` : ''} 고치는 중` : '파일 고치는 중';
    }
    case 'Task': case 'Agent':
      return `서브에이전트${input?.subagent_type ? `(${input.subagent_type})` : ''}에게 맡기는 중${input?.description ? `: ${shorten(String(input.description))}` : ''}`;
    case 'WebFetch': return '웹 페이지 읽는 중';
    case 'WebSearch': case 'web_search': return input?.query ? `${quoted(input.query)} 웹 검색하는 중` : '웹 검색하는 중';
    case 'TodoWrite': return '할 일 목록 정리하는 중';
    case 'shell_change': return '셸·에디터로 바뀐 파일 확인하는 중';
    default: break;
  }
  if (name.startsWith('mcp__codegraph__') || (name === 'mcp' && /^codegraph/.test(rest))) return '코드그래프로 코드 구조 찾는 중';
  if (name.startsWith('mcp__')) return `${name.split('__')[1]} 도구 쓰는 중`;
  return `${describeTool(source)} 실행 중`;
}

// 마지막 이벤트로 "지금 무엇을 하는 중인지" 설명
export function describeActivity(event) {
  if (!event) return '시작 준비 중';
  switch (event.kind) {
    case 'user': return '요청을 전달했고 AI 응답을 기다리는 중';
    case 'system': return 'AI 실행 시작, 작업 파악 중';
    case 'tool': return toolCaption(event.text);
    case 'tool_result': return event.isError ? '도구 오류 확인 후 다음 행동 판단 중' : '도구 결과 확인 후 다음 행동 판단 중';
    case 'text': return '답변 작성·다음 행동 판단 중';
    case 'stage': return event.text;
    case 'result': return '응답 마무리 중';
    case 'error': return `오류 발생: ${shorten(event.text)}`;
    default: return event.kind;
  }
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
