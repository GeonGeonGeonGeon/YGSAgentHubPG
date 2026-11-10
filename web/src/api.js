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

// force=false 면 진행 중인 작업이 있을 때 409 와 목록(error.data.running)을 돌려받음
export const restartServer = (force) => request('POST', '/api/system/restart', { force });

export const fetchHealth = () => request('GET', '/api/health');
export const fetchUpdates = () => request('GET', '/api/updates');
export const fetchProviders = () => request('GET', '/api/providers');
export const fetchSettings = () => request('GET', '/api/settings');
export const saveSettings = (settings) => request('PUT', '/api/settings', settings);
export const fetchHubSessions = () => request('GET', '/api/hub');
export const startHubSession = (provider, prompt) => request('POST', `/api/hub/${provider}`, { prompt });
export const resetHubSession = (provider) => request('POST', `/api/hub/${provider}/reset`, {});
// 허브 대화를 새로 시작(Claude·Codex 함께)한 뒤 그 AI 의 새 대화로 첫 메시지를 보냄
export async function sendInNewHubConversation(provider, text) {
  await resetHubSession(provider);
  // 초기화 뒤 실패하면 이미 보관된 이전 대화가 아니라 새 대화(recoverSessionId)로 지시를 옮길 수 있게 알림
  let newId = null;
  try {
    newId = (await fetchHubSessions())[provider]?.id;
    if (!newId) throw new Error('새 허브 대화를 찾지 못했습니다');
    return await sendMessage(newId, text);
  } catch (error) {
    error.resetDone = true;
    error.recoverSessionId = newId;
    throw error;
  }
}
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
// 체크리스트 직접 편집. ops: [{ op: add|edit|status|move|remove, id?, parentId?, label?, acceptance?, status?, reason?, delta? }]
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
export const worktreeAction = (sessionId, action) => request('POST', `/api/sessions/${sessionId}/worktree`, { action });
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
export const fetchChanges = (sessionId) => request('GET', `/api/sessions/${sessionId}/changes`);
// parts: { 경로: [{ id, lines }] } 인 파일은 고른 줄만 커밋
export const commitChanges = (sessionId, files, message, parts) => request('POST', `/api/sessions/${sessionId}/commit`, { files, message, parts });
// 줄 고르기: 변경 파일 하나의 git diff 조각 { path, hunks: [{ id, head, lines: [{ sign, text, old, new, mine }] }] }
export const fetchHunks = (sessionId, filePath) => request('GET', `/api/sessions/${sessionId}/hunks?path=${encodeURIComponent(filePath)}`);
// 같은 프로젝트·분야의 다른 작업 (작업 패널 '같은 분야' 탭)
export const fetchSimilar = (sessionId) => request('GET', `/api/sessions/${sessionId}/similar`);
export const fetchUnityStatus = () => request('GET', '/api/unity/status');
export const startUnityBatch = () => request('POST', '/api/unity/batch/start', {});
export const stopUnityBatch = () => request('POST', '/api/unity/batch/stop', {});
// 미리보기 한 장 (화면이 없으면 204 라 img 의 onerror). t 로 매번 새로 받음
export const unityBatchFrameUrl = (t) => `/api/unity/batch/frame?t=${t}`;
// Unity 회귀 테스트 모음. 실행은 컴파일·리로드 두 번이라 수십 초~분 걸림 → { result, test }
export const fetchUnityTests = () => request('GET', '/api/unity/tests');
export const runUnityTest = (id) => request('POST', `/api/unity/tests/${id}/run`, {});
export const deleteUnityTest = (id) => request('DELETE', `/api/unity/tests/${id}`);
// 도구 사용 승인 요청 처리. decision: allow | always | deny
export const decidePermission = (sessionId, requestId, decision, message) => request('POST', `/api/sessions/${sessionId}/permissions/${requestId}`, { decision, message });
// 계획 먼저 작업의 계획 승인 → 구현 시작
export const approvePlan = (sessionId) => request('POST', `/api/sessions/${sessionId}/plan/approve`, {});
// 작업 기준 blame: 변경 파일(표시 경로)의 줄마다 마지막으로 바꾼 허브 작업·요청
export const fetchBlame = (sessionId, filePath) => request('GET', `/api/sessions/${sessionId}/blame?path=${encodeURIComponent(filePath)}`);
// 모델 견적: { scope, samples, models, recommended }
export const fetchEstimates = ({ project, category, purpose }) => request('GET', `/api/estimates?${new URLSearchParams({ project: project ?? '', category: category ?? '', purpose: purpose ?? '' })}`);
// 실행 전 되묻기: { prompt, cwd, category, purpose, completionCriteria } → { questions, error? }
export const clarify = (input) => request('POST', '/api/clarify', input);
// 실행 전 요청 쪼개기 미리보기: { tasks: [{ key, title, prompt, dependsOnKey }] } (실패해도 200 { tasks: [], error })
export const previewSplit = (input) => request('POST', '/api/split-preview', input);
// 작업 메모: 이 작업의 { family, category } 메모, 메모 지우기
export const fetchNotes = (sessionId) => request('GET', `/api/sessions/${sessionId}/notes`);
export const deleteNote = (noteId) => request('DELETE', `/api/notes/${noteId}`);
// 허브 자기 진단 보고서·개선안 받기 작업 만들기
export const fetchDiagnostics = (days) => request('GET', `/api/diagnostics?days=${days}`);
export const analyzeDiagnostics = (days) => request('POST', '/api/diagnostics/analyze', { days });
// 고아 작업 공간 청소: { snapshots: [{ sessionId, sizeBytes }], worktrees: [{ path, branch, registered, changedFiles, uniqueCommits, sizeBytes }] }
export const fetchOrphans = () => request('GET', '/api/orphans');
export const cleanOrphans = (snapshots, worktrees) => request('POST', '/api/orphans/clean', { snapshots, worktrees });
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
export const fetchScheduleState = () => request('GET', '/api/schedules/state');
// 레시피 실행: { cwd, goal, mode, options } → { sessions } (단계마다 작업, 앞 단계가 선행 작업)
export const runRecipe = (recipeId, body) => request('POST', `/api/recipes/${encodeURIComponent(recipeId)}/run`, body);
// 자리 비움 모드: 확인 안 한 대신 정한 결정 [{ sessionId, title, status, decisions }] · 확인 처리(decisionId 생략하면 그 작업 전부)
export const fetchAwayDecisions = () => request('GET', '/api/away/decisions');
export const ackAwayDecision = (sessionId, decisionId) => request('POST', `/api/away/decisions/${sessionId}/ack`, { decisionId });
// 실시간 코드그래프 지도: { nodes, edges, truncated } (scope: all | turn)
export const fetchCodeMap = (sessionId, scope) => request('GET', `/api/sessions/${sessionId}/code-map?scope=${scope}`);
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
