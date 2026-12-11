const RECONNECT_DELAY_MS = 1000;

async function request(method, url, body) {
  const response = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || `${response.status} ${response.statusText}`), { status: response.status, data });
  return data;
}

// 탐색기에서 파일이 든 폴더를 열고 그 파일을 선택 (절대 경로)
export const revealPath = (path) => request('POST', '/api/reveal', { path });

// force=false 면 진행 중인 작업이 있을 때 409 와 목록(error.data.running)을 돌려받음
export const restartServer = (force) => request('POST', '/api/system/restart', { force });

export const fetchHealth = () => request('GET', '/api/health');
// 이 서버가 뜬 뒤 바뀐 서버 코드 { startedAt, files } (재시작해야 적용 배너)
export const fetchStaleServerCode = () => request('GET', '/api/system/stale');
export const fetchUpdates = () => request('GET', '/api/updates');
export const fetchProviders = () => request('GET', '/api/providers');
export const fetchSettings = () => request('GET', '/api/settings');
export const saveSettings = (settings) => request('PUT', '/api/settings', settings);
export const fetchUsage = () => request('GET', '/api/usage');
export const refreshClaudeUsage = () => request('POST', '/api/usage/claude/refresh');
export const fetchSessions = () => request('GET', '/api/sessions');
export const fetchSession = (sessionId) => request('GET', `/api/sessions/${sessionId}`);
export const createSession = (input) => request('POST', '/api/sessions', input);
export const updateSession = (sessionId, patch) => request('PATCH', `/api/sessions/${sessionId}`, patch);
export const deleteSession = (sessionId) => request('DELETE', `/api/sessions/${sessionId}`);
export const sendMessage = (sessionId, prompt) => request('POST', `/api/sessions/${sessionId}/messages`, { prompt });
// 실행 중인 턴에 바로 반영. 지원하지 않거나 응답이 끝나 가면 409
export const injectMessage = (sessionId, prompt) => request('POST', `/api/sessions/${sessionId}/inject`, { prompt });
export const stopSession = (sessionId) => request('POST', `/api/sessions/${sessionId}/stop`);
export const recalculateCost = (sessionId) => request('POST', `/api/sessions/${sessionId}/recalculate-cost`);
export const retrySession = (sessionId) => request('POST', `/api/sessions/${sessionId}/retry`);
// 실패 원클릭 진단 (haiku): 갱신된 요약의 failureDiagnosis { cause, action, suggestion }
export const diagnoseFailure = (sessionId) => request('POST', `/api/sessions/${sessionId}/diagnose-failure`);
// 비용 상한 바꾸기 (0 이면 없앰), resume 이면 이어서 실행
export const setBudget = (sessionId, budgetUsd, resume) => request('POST', `/api/sessions/${sessionId}/budget`, { budgetUsd, resume });
export const completeSession = (sessionId) => request('POST', `/api/sessions/${sessionId}/complete`);
// 체크리스트 직접 편집. ops: [{ op: add|edit|status|move|remove, id?, parentId?, label?, status?, reason?, delta? }]
export const editChecklist = (sessionId, ops) => request('POST', `/api/sessions/${sessionId}/checklist`, { ops });
export const reopenSession = (sessionId) => request('POST', `/api/sessions/${sessionId}/reopen`);
export const holdSession = (sessionId) => request('POST', `/api/sessions/${sessionId}/hold`);
export const unholdSession = (sessionId) => request('POST', `/api/sessions/${sessionId}/unhold`);
// 보류한 두 작업의 순서를 맞바꿈
export const swapHold = (sessionId, otherId) => request('POST', `/api/sessions/${sessionId}/hold`, { swapWith: otherId });
export const startNow = (sessionId) => request('POST', `/api/sessions/${sessionId}/start-now`);
// 작업 AI 가 제안한 하위 작업(session.subtaskProposals) 승인(대기열 자식 생성, { child, parent })·거절(부모 요약)
export const approveSubtask = (sessionId, key) => request('POST', `/api/sessions/${sessionId}/subtasks/${encodeURIComponent(key)}/approve`);
// 대기 제안을 선행 순서대로 모두 승인. 일부가 막혀도 성공 응답 { approved, failed: [{ key, title, error }], parent }
export const approveAllSubtasks = (sessionId) => request('POST', `/api/sessions/${sessionId}/subtasks/approve-all`);
export const rejectSubtask =(sessionId, key) => request('POST', `/api/sessions/${sessionId}/subtasks/${encodeURIComponent(key)}/reject`);
// 작업 AI 가 제안한 툴 후보(session.toolCandidates) 승인(툴 제작 허브 작업 생성, { build, session })·거절(작업 요약)
export const approveToolCandidate = (sessionId, id) => request('POST', `/api/sessions/${sessionId}/tool-candidates/${encodeURIComponent(id)}/approve`);
export const rejectToolCandidate = (sessionId, id) => request('POST', `/api/sessions/${sessionId}/tool-candidates/${encodeURIComponent(id)}/reject`);
// 작업 패널 툴 탭: { tools: 등록부(+categoryLabel), candidates: [{ sessionId, title, candidate }] (승인 대기·제작 중) }
export const fetchTools = () => request('GET', '/api/tools');
// 완료 처리할 때 만든 상주 기억 수정안(session.memoryProposal) 승인·거절. body: 고쳐서 승인이면 { memory } 또는 새 상주 { label, team, keywords }
export const approveMemoryProposal = (sessionId, body) => request('POST', `/api/sessions/${sessionId}/memory-proposal/approve`, body);
export const rejectMemoryProposal = (sessionId) => request('POST', `/api/sessions/${sessionId}/memory-proposal/reject`);
// 결정을 기다리는 기억 수정안 [{ sessionId, title, proposal }]
export const fetchMemoryProposals = () => request('GET', '/api/memory-proposals');
// 상주 기억 종합 점검: { memoryMax, residents: [{ id, name, team, memoryLength, addCount, reviewEvery, reviewing, review }] }
export const fetchMemoryReviews = () => request('GET', '/api/memory-reviews');
export const startMemoryReview = (residentId) => request('POST', `/api/residents/${encodeURIComponent(residentId)}/memory-review`);
// body: 고쳐서 승인이면 { memory }
export const approveMemoryReview = (residentId, body) => request('POST', `/api/residents/${encodeURIComponent(residentId)}/memory-review/approve`, body);
export const rejectMemoryReview = (residentId) => request('POST', `/api/residents/${encodeURIComponent(residentId)}/memory-review/reject`);
// 파일(Blob) 원본을 그대로 보냄. base64 로 바꾸지 않아 큰 파일도 메모리에 다 올리지 않음
export async function uploadFile(name, blob) {
  const response = await fetch(`/api/uploads?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: blob,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || `${response.status} ${response.statusText}`), { status: response.status, data });
  return data;
}
// 업로드 경로의 부모 폴더 이름(서버가 업로드마다 만든 UUID)으로 그 첨부를 서버에서 지움
export const deleteUpload = (filePath) => request('DELETE', `/api/uploads/${encodeURIComponent(filePath.split(/[\\/]/).at(-2))}`);
export const fetchChanges = (sessionId) => request('GET', `/api/sessions/${sessionId}/changes`);
// parts: { 경로: [{ id, lines }] } 인 파일은 고른 줄만 커밋
export const commitChanges = (sessionId, files, message, parts) => request('POST', `/api/sessions/${sessionId}/commit`, { files, message, parts });
// 줄 고르기: 변경 파일 하나의 git diff 조각 { path, hunks: [{ id, head, lines: [{ sign, text, old, new, mine }] }] }
export const fetchHunks = (sessionId, filePath) => request('GET', `/api/sessions/${sessionId}/hunks?path=${encodeURIComponent(filePath)}`);
// 도구 사용 승인 요청 처리. decision: allow | always | deny
export const decidePermission = (sessionId, requestId, decision, message) => request('POST', `/api/sessions/${sessionId}/permissions/${requestId}`, { decision, message });
// 계획 먼저 작업의 계획 승인 → 구현 시작
export const approvePlan = (sessionId) => request('POST', `/api/sessions/${sessionId}/plan/approve`, {});
// 작업 기준 blame: 변경 파일(표시 경로)의 줄마다 마지막으로 바꾼 허브 작업·요청
export const fetchBlame = (sessionId, filePath) => request('GET', `/api/sessions/${sessionId}/blame?path=${encodeURIComponent(filePath)}`);
// 모델 견적: { scope, samples, models, recommended }
// 실행 전 되묻기: { prompt, cwd, category, purpose } → { questions, error? }
export const clarify = (input) => request('POST', '/api/clarify', input);
// 실행 전 요청 쪼개기 미리보기: { tasks: [{ key, title, prompt, dependsOnKey }] } (실패해도 200 { tasks: [], error })
export const previewSplit = (input) => request('POST', '/api/split-preview', input);
// 허브 자기 진단 보고서·개선안 받기 작업 만들기
export const fetchDiagnostics = (days) => request('GET', `/api/diagnostics?days=${days}`);
export const analyzeDiagnostics = (days) => request('POST', '/api/diagnostics/analyze', { days });
// 작업 신호(코드그래프 활용도·반복 지적·지도 빈틈)와 제안 작업 만들기 (kind: lint | map)
export const fetchWorkSignals = (days) => request('GET', `/api/work-signals?days=${days}`);
// 날짜별 실제 지출 [{ date: 'YYYY-MM-DD', claude, codex, hubTurns }] (오래된 날부터, 오늘이 마지막)
export const fetchDailySpend = (days) => request('GET', `/api/daily-spend?days=${days}`);
export const createWorkSignalTask = (kind, key, days) => request('POST', '/api/work-signals/task', { kind, key, days });
// 턴 단위 저장점·작업 전으로 되돌리기: { files, points } · 복원(point 생략하면 작업 전, keys 생략하면 전부)
export const fetchSnapshots = (sessionId) => request('GET', `/api/sessions/${sessionId}/snapshots`);
export const restoreSnapshots = (sessionId, { keys, point } = {}) => request('POST', `/api/sessions/${sessionId}/snapshots/restore`, { keys, point });
// 프로젝트 지침 교훈 제안 처리. action: accept | dismiss
export const testNotify = (notify) => request('POST', '/api/notify/test', { notify });
// 허브 자율 개선 루프: 상태 · 한 바퀴 시작(루프 켬) · 멈춤
export const fetchImproveLoop = () => request('GET', '/api/improve-loop');
export const startImproveLoop = (days) => request('POST', '/api/improve-loop/start', { days });
export const stopImproveLoop = () => request('POST', '/api/improve-loop/stop', {});
// 화면 전체가 WebSocket 하나를 공유. 끊기면 자동 재연결
const messageListeners = new Set();
const connectionListeners = new Set();
let socket = null;
let connected = false;
let everConnected = false;

function connect() {
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  socket.onopen = () => {
    const reconnected = everConnected;
    everConnected = true;
    connected = true;
    for (const listener of connectionListeners) listener({ connected, reconnected });
  };
  socket.onmessage = (message) => {
    const payload = JSON.parse(message.data);
    for (const listener of messageListeners) listener(payload);
  };
  socket.onclose = () => {
    if (connected) {
      connected = false;
      for (const listener of connectionListeners) listener({ connected, reconnected: false });
    }
    setTimeout(connect, RECONNECT_DELAY_MS);
  };
}

export function subscribe(onMessage) {
  if (!socket) connect();
  messageListeners.add(onMessage);
  return () => messageListeners.delete(onMessage);
}

// reconnected=true 는 끊겼다 다시 연결된 경우. 끊긴 동안 놓친 이벤트를 다시 조회하는 신호
export function subscribeConnection(onChange) {
  if (!socket) connect();
  connectionListeners.add(onChange);
  return () => connectionListeners.delete(onChange);
}

export const isConnected = () => connected;
