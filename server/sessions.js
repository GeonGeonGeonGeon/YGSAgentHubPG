import fs from 'node:fs';
import { readStageReport, stripStageReport } from '../shared/workflow.js';
import { isAwaitingAnswer } from '../shared/questions.js';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { OPEN_TAG, appendChecklistLog, appendRejects, checklistPrompt, describeChanges, fallbackItems, readChecklistReport, readChecklistReview, splitOpenReport } from './checklist.js';
// 이벤트 사이에 걸친 보고 태그를 이어 붙일 최대 길이
const CARRY_MAX_CHARS = 20000;
import { listEdits } from './changes.js';
import { RUNS_DIR, runAlive } from './detached-run.js';
import { reportLimitGuide } from './task-checks.js';
import { turnSnapshotDir } from './snapshots.js';

export const SESSIONS_DIR = fileURLToPath(new URL('../data/sessions', import.meta.url));
const SAVE_DELAY_MS = 500;
// 변경이 계속 와서 저장이 미뤄져도 첫 요청 뒤 이 시간 안에는 저장함
const MAX_SAVE_WAIT_MS = 5000;
// 파일 저장·삭제는 loadSessions 를 부른 프로세스(서버)만 함. 테스트가 만든 세션이 실제 data/sessions 에 남지 않게 함
let persistEnabled = false;

const sessionsById = new Map();
const pendingSaveTimers = new Map();
// 세션 id → 아직 저장되지 않은 첫 저장 요청 시각
const pendingSaveSince = new Map();
const runningProcesses = new Map();
// 모든 실행에 공통으로 넘길 어댑터 옵션 (예: 첨부파일 폴더 읽기 허용)
let defaultRunOptions = {};

export function setDefaultRunOptions(options) {
  defaultRunOptions = options;
}

// 작업 메모(server/notes.js) 연결: noteSink(session, 태그 원문 배열) 는 작업 AI 가 보고한 <agenthub-note> 를 받고,
// turnContext(session) 는 이번 턴 요청 끝에 붙일 공용 메모(형제 작업·같은 분야)를 돌려줌. 둘 다 일반 작업의 작업·수정 턴만
let noteSink = null;
let turnContext = null;
export function setNoteHooks({ sink, context }) {
  noteSink = sink;
  turnContext = context;
}

// 셸·에디터 변경 감지(index.js, server/shell-changes.js) 연결: turnScan(session, startedAt) 이 턴 시작 때 불려 { finish() } 를 돌려주면
// 턴이 끝날 때(완료 처리 전) finish 가 돌려준 기록(없으면 null)을 그 턴이 아직 현재일 때만 남김. 일반 작업의 작업·수정 턴만 (검증 턴·다시 붙은 턴 제외)
let turnScan = null;
export function setTurnScanHook(hook) {
  turnScan = hook;
}

// 분야별 체크리스트 점검 항목(설정 categories[].checklistHints) 연결: checklistHints(session) → 문자열. 체크리스트 전문 안내에만 붙임
let checklistHints = null;
export function setChecklistHintsHook(hook) {
  checklistHints = hook;
}

// 툴 후보 (server/tools-registry.js) 연결: toolCandidateSink(session, 태그 원문 배열) 이 작업 AI 의 <agenthub-tool-candidate> 를 받음. 일반 작업의 작업·수정 턴만
let toolCandidateSink = null;
export function setToolCandidateHook(hook) {
  toolCandidateSink = hook;
}

// 체크리스트 변경 이력 한 줄 기록 (kind: report·reject·user·review·fallback). 화면의 '변경 이력'
export function logChecklist(session, kind, lines, at = new Date().toISOString()) {
  if (!lines.length) return;
  session.checklistLog = appendChecklistLog(session.checklistLog, { at, kind, round: session.checklistRound ?? 0, lines });
}

export function loadSessions() {
  persistEnabled = true;
  fs.mkdirSync(SESSIONS_DIR, { recursive: true });
  for (const fileName of fs.readdirSync(SESSIONS_DIR)) {
    if (!fileName.endsWith('.json')) continue;
    let session;
    try {
      session = JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, fileName), 'utf8'));
      // {}·null 처럼 JSON 은 맞지만 세션이 아닌 파일도 아래 events 접근에서 시작을 막으므로 같이 격리
      if (typeof session?.id !== 'string' || !Array.isArray(session.events)) throw new Error('세션 형식이 아님 (id·events 없음)');
    } catch (error) {
      // 깨진 파일 하나 때문에 서버가 시작되지 않게 corrupt/ 로 옮기고 나머지는 계속 읽음
      quarantineCorrupt(fileName, error);
      continue;
    }
    // 지원이 끝난 team·member 기록은 메모리에 올리지 않음 (파일은 그대로 둠)
    if (session.kind === 'team' || session.kind === 'member') continue;
    // 분리 실행 중이던 턴(session.detachedTurn)은 중계가 살아 있으면 running 그대로 두고 index.js 가 다시 붙음 (reattachTurn)
    if (session.detachedTurn && !(session.status === 'running' && runAlive(session.detachedTurn.dir))) delete session.detachedTurn;
    // 서버 재시작 시 끊긴 실행은 중단 처리. 작업(single)은 index.js 가 자동으로 이어서 실행할 수 있게 표시 (resumeInterruptedTasks)
    if (session.status === 'running' && !session.detachedTurn) {
      session.status = 'stopped';
      if (session.kind === 'single') session.resumeAfterRestart = true;
    }
    // 작업 공간 준비 중에 서버가 꺼진 작업은 시작 불가로 처리
    if (session.status === 'preparing') session.status = 'failed';
    // 허브 AI 간 주고받기 상태·도구 승인 요청은 서버 메모리에만 있어 재시작하면 끊김
    delete session.relay;
    delete session.pendingPermissions;
    // 순번 도입 이전 기록은 위치로 순번을 채움
    session.events.forEach((event, index) => {
      if (event.seq == null) event.seq = index;
    });
    sessionsById.set(session.id, session);
    // 완료 처리(closed) 도입 이전 기록: 이미 완료된 작업은 과거 기록으로 한 번만 정리
    if (session.closed === undefined && session.kind === 'single') {
      session.closed = session.status === 'completed';
      scheduleSave(session);
    }
    // 누적 비용을 턴마다 그대로 더하던 이전 기록은 증가분 기준으로 다시 계산
    if (session.costVersion !== COST_VERSION) {
      recalculateCost(session);
      scheduleSave(session);
    }
  }
}

// 옮기기마저 실패하면 파일은 그 자리에 두고 경고만 남김 (서버 시작은 계속)
function quarantineCorrupt(fileName, error) {
  const corruptDir = path.join(SESSIONS_DIR, 'corrupt');
  try {
    fs.mkdirSync(corruptDir, { recursive: true });
    let target = path.join(corruptDir, fileName);
    if (fs.existsSync(target)) target = path.join(corruptDir, `${path.basename(fileName, '.json')}-${Date.now()}.json`);
    fs.renameSync(path.join(SESSIONS_DIR, fileName), target);
    console.warn(`[세션 손상] ${fileName} 을 읽지 못해 ${path.relative(SESSIONS_DIR, target)} 로 옮김: ${error.message}`);
  } catch (moveError) {
    console.warn(`[세션 손상] ${fileName} 을 읽지 못해 건너뜀 (corrupt/ 로 옮기지 못함: ${moveError.message}): ${error.message}`);
  }
}

// Claude CLI 의 total_cost_usd 는 이어하기(--resume) 대화 전체의 누적값이라 직전 보고값과의 차이만 더함
// 값이 줄었으면 새 대화의 값으로 보고 그대로 더함. 반환값은 이번 턴 비용
const COST_VERSION = 2;

function addReportedCost(session, reportedCostUsd) {
  const previous = session.lastReportedCostUsd ?? 0;
  const turnCostUsd = reportedCostUsd >= previous ? reportedCostUsd - previous : reportedCostUsd;
  session.lastReportedCostUsd = reportedCostUsd;
  session.totalCostUsd += turnCostUsd;
  return turnCostUsd;
}

// CLI 버전에 따라 예전에는 비용이 응답별 값이었을 수 있고, 응답별 값도 맥락이 커지면 계속 오를 수 있어
// 기록만으로 누적값인지 확정할 수 없음. 그래서 저장된 합계는 바꾸지 않고, 한 번도 줄지 않은 기록만 보정 후보로 표시
// 사용자가 화면에서 '비용 보정' 을 눌러야 recalculateCumulativeCost 로 다시 계산
function recalculateCost(session) {
  const results = session.events.filter((event) => event.kind === 'result');
  const reported = results.map((event) => event.costUsd).filter(Boolean);
  session.turnCount = results.length;
  for (const event of results) if (event.contextTokens) session.contextTokens = event.contextTokens;
  // 이후 턴은 지금 CLI 방식(누적)으로 계산되도록 마지막 보고값을 기억
  session.lastReportedCostUsd = reported.at(-1) ?? 0;
  if (reported.length >= 2 && reported.every((cost, index) => index === 0 || cost >= reported[index - 1])) {
    session.costRecalcCandidate = true;
  }
  session.costVersion = COST_VERSION;
}

// 보고값을 모두 이어하기 누적값으로 보고 합계를 다시 계산
export function recalculateCumulativeCost(session) {
  session.totalCostUsd = 0;
  session.lastReportedCostUsd = 0;
  for (const event of session.events) {
    if (event.kind !== 'result' || !event.costUsd) continue;
    if (event.freshRun) {
      event.turnCostUsd = event.costUsd;
      session.totalCostUsd += event.costUsd;
    } else event.turnCostUsd = addReportedCost(session, event.costUsd);
  }
  delete session.costRecalcCandidate;
}

// baseline: 예전 git 변경 추적이 남긴 값. 지금은 쓰지 않지만 옛 기록에 남아 있어 화면에 보내지 않음
// runOptions·checklistSent·notesSeen·guide 는 서버 안에서만 쓰는 큰 값이라 목록·WS 요약에서 뺌 (목록 응답의 약 45%)
export function summarize(session) {
  const { events, baseline, runOptions, checklistSent, notesSeen, guide, ...summary } = session;
  // 화면은 갱신 내용을 기존 상태에 덮어 합치므로, 주고받기가 끝나 지운 relay 는 null 로 보내야 표시가 사라짐
  // launch(대기 중 실행할 요청)도 시작하며 지우므로 null 로 보냄
  // parentId 는 하위 작업으로 만든 세션에만 있음 (생성 후 바뀌지 않아 null 로 지울 일 없음. 자식 목록은 이 값으로 역산, subtasks.js)
  // changeStat: 목록 변경량 막대용 (일반 작업만, 없으면 null)
  // checklistMissed 는 보고가 오면 지우므로 항상 값을 보냄 (덮어 합치는 화면에 지난 값이 남지 않게)
  // awaitingAnswer: 작업 AI 가 질문(물음표)으로 끝나 사용자 답을 기다림 → 화면 '승인 대기' (shared/workflow.js waitKindOf)
  return { ...summary, relay: session.relay ?? null, launch: session.launch ?? null, changeStat: changeStatOf(session), checklistMissed: Boolean(session.checklistMissed), awaitingAnswer: isAwaitingAnswer(session) };
}

// 작업 기록 기준 변경량 { files, added, removed, partial }. 변경 파일 탭(listEdits)과 같은 집계
// partial: 줄 수가 없는 파일(Codex file_change)이 있어 줄 수가 일부만 셈. 기록 배열·길이가 같으면 지난 계산을 재사용
const changeStatCache = new WeakMap();
function changeStatOf(session) {
  if (session.kind !== 'single' || !Array.isArray(session.events)) return null;
  const cached = changeStatCache.get(session.events);
  if (cached && cached.length === session.events.length) return cached.stat;
  const { files } = listEdits([{ label: session.provider, events: session.events }], session.cwd);
  const stat = files.length ? {
    files: files.length,
    added: files.reduce((sum, file) => sum + (file.added ?? 0), 0),
    removed: files.reduce((sum, file) => sum + (file.removed ?? 0), 0),
    partial: files.some((file) => file.added === null),
  } : null;
  changeStatCache.set(session.events, { length: session.events.length, stat });
  return stat;
}

export function listSessions() {
  return [...sessionsById.values()].map(summarize).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

// 이벤트를 포함한 전체 세션 (허브 자기 진단 등 서버 안 집계용, 수정 금지)
export const allSessions = () => [...sessionsById.values()];

// 최근 days 일(서버 로컬 자정 기준, 오늘 포함) 날짜별 실제 지출. 세션을 만든 날이 아니라 결과 이벤트 시각(at)의 날에 그 턴 비용(turnCostUsd)을 셈
// AI 구분: 작업 턴은 그 작업의 AI, 검증 턴(source, reviewCostUsd 와 같은 기준)은 source 의 AI 몫
export function dailySpend(days) {
  const dateKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));
  const byDate = new Map();
  for (let day = new Date(start); byDate.size < days; day.setDate(day.getDate() + 1)) byDate.set(dateKey(day), { date: dateKey(day), claude: 0, codex: 0, hubTurns: 0 });
  for (const session of sessionsById.values()) {
    if (session.kind !== 'single' && session.kind !== 'hub') continue;
    for (const event of session.events) {
      if (event.kind !== 'result') continue;
      const day = byDate.get(dateKey(new Date(event.at)));
      if (!day) continue;
      if (session.kind === 'hub') day.hubTurns += 1;
      if (!event.turnCostUsd) continue;
      // 검증 턴은 검증 AI 몫 (source 'Codex 검증'·'Claude 검증'·'… 페어 리뷰')
      const provider = event.source ? (event.source.startsWith('Codex') ? 'codex' : 'claude') : session.provider;
      if (provider === 'claude') day.claude += event.turnCostUsd;
      else day.codex += event.turnCostUsd;
    }
  }
  return [...byDate.values()];
}

export function getSession(sessionId) {
  return sessionsById.get(sessionId);
}

// kind: single(단독 실행) | hub(AgentHubSetting 대화) | overview(이전 종합 질의 기록)
// runOptions: 어댑터에 넘길 access·appendSystemPrompt. 후속 지시에도 같은 권한 유지
// status: 바로 실행하면 running, 스케줄러 대기열에 넣으면 queued
export function createSession({ kind = 'single', provider, cwd, title, runOptions = {}, status = 'running' }) {
  const now = new Date().toISOString();
  const session = {
    id: randomUUID(),
    kind,
    title,
    provider,
    cwd,
    runOptions,
    status,
    // closed: 사용자가 결과를 확인하고 완료 처리함 → 목록의 '과거 기록'. 다시 실행하면 풀림
    closed: false,
    providerSessionId: null,
    totalCostUsd: 0,
    costVersion: COST_VERSION,
    // turnCount: 끝난 응답 수, contextTokens: 마지막 응답 시점의 대화 맥락 크기 (Claude 는 응답 스트림, Codex 는 rollout 의 마지막 호출 기록)
    turnCount: 0,
    createdAt: now,
    updatedAt: now,
    events: [],
  };
  sessionsById.set(session.id, session);
  scheduleSave(session);
  return session;
}

export function appendEvent(session, event, onChange) {
  // seq: 세션 안에서 증가하는 순번. 화면이 조회 응답과 실시간 이벤트를 합칠 때 중복·누락 판단에 사용
  // 이벤트는 추가만 되고 지워지지 않으므로 배열 위치가 곧 순번
  const storedEvent = { at: new Date().toISOString(), seq: session.events.length, ...event };
  if (event.providerSessionId) session.providerSessionId = event.providerSessionId;
  if (event.kind === 'result') {
    session.turnCount = (session.turnCount ?? 0) + 1;
    // 일회성(fresh) 실행의 보고값은 그 한 턴의 비용이라 그대로 더하고, 원래 대화의 누적 기준값은 건드리지 않음
    if (event.costUsd && event.freshRun) {
      storedEvent.turnCostUsd = event.costUsd;
      session.totalCostUsd += event.costUsd;
    } else if (event.costUsd) storedEvent.turnCostUsd = addReportedCost(session, event.costUsd);
    if (event.estimatedCostUsd != null) {
      if (!session.hasEstimatedCost && session.events.some((prior) => prior.kind === 'result' && prior.tokenUsage && prior.estimatedCostUsd == null)) session.hasUnpricedUsage = true;
      storedEvent.turnCostUsd = event.estimatedCostUsd;
      session.totalCostUsd = (session.totalCostUsd ?? 0) + event.estimatedCostUsd;
      session.hasEstimatedCost = true;
    } else if ((session.provider === 'codex' || event.source?.startsWith('Codex')) && event.tokenUsage) {
      session.hasUnpricedUsage = true;
    }
    if (event.contextTokens) session.contextTokens = event.contextTokens;
    // 검증 AI(Codex 검증) 비용만 따로 합산 (통계의 '검증 효과' 표)
    if (event.source && storedEvent.turnCostUsd) session.reviewCostUsd = (session.reviewCostUsd ?? 0) + storedEvent.turnCostUsd;
    if (event.tokenUsage) {
      session.totalTokens = (session.totalTokens ?? 0) + event.tokenUsage.inputTokens + event.tokenUsage.outputTokens;
      // 마지막 응답 한 턴의 입력 합계(턴 안 모든 호출)·캐시 입력. 맥락 크기가 아니라 contextTokens 가 없는 예전 Codex 기록의 대체 표시용
      if (!event.freshRun) {
        session.lastInputTokens = event.tokenUsage.inputTokens;
        session.lastCachedInputTokens = event.tokenUsage.cachedInputTokens;
      }
    }
  }
  session.events.push(storedEvent);
  session.updatedAt = storedEvent.at;
  scheduleSave(session);
  onChange({ type: 'event', sessionId: session.id, event: storedEvent });
}

// 상태 등 요약 필드 변경 후 저장·브로드캐스트
// touch=false 는 제목·고정·보관처럼 목록 순서를 바꾸지 않아야 하는 변경용
export function publish(session, onChange, { touch = true } = {}) {
  if (touch) session.updatedAt = new Date().toISOString();
  scheduleSave(session);
  onChange({ type: 'session', session: summarize(session) });
}

// 세션 삭제. 삭제한 id 목록 반환
// 작업 AI 가 보고에 붙인 하위 작업 제안 태그. 로그에서는 지우고 원문은 subtaskDrafts 에 둠 (검증 루프가 끝난 뒤 index.js 가 한 번 파싱)
const SUBTASKS_TAG = /<agenthub-subtasks>([\s\S]*?)<\/agenthub-subtasks>/g;
// 세션 id → 이번 작업 턴들(작업·수정)에서 마지막으로 받은 태그 원문. 메모리에만 둠
const subtaskDrafts = new Map();

export function extractSubtaskBlocks(text) {
  const blocks = [];
  const cleanText = text.replace(SUBTASKS_TAG, (block, body) => {
    blocks.push(body.trim());
    return '';
  }).trim();
  return { text: cleanText, blocks };
}

export function takeSubtaskDraft(sessionId) {
  const draft = subtaskDrafts.get(sessionId) ?? null;
  subtaskDrafts.delete(sessionId);
  return draft;
}

// 예전 교훈 제안 태그 <agenthub-lessons>…</agenthub-lessons>. 기능은 없앴고 AI 가 습관처럼 붙이면 로그에서만 지움
const LESSONS_TAG = /<agenthub-lessons>([\s\S]*?)<\/agenthub-lessons>/g;

export function extractLessonBlocks(text) {
  const blocks = [];
  const cleanText = text.replace(LESSONS_TAG, (block, body) => {
    blocks.push(body.trim());
    return '';
  }).trim();
  return { text: cleanText, blocks };
}

// 작업 메모 태그: <agenthub-note>["사실 한 줄"]</agenthub-note> (형식 검사는 server/notes.js)
const NOTES_TAG = /<agenthub-note>([\s\S]*?)<\/agenthub-note>/g;
export function extractNoteBlocks(text) {
  const blocks = [];
  const cleanText = text.replace(NOTES_TAG, (block, body) => {
    blocks.push(body.trim());
    return '';
  }).trim();
  return { text: cleanText, blocks };
}

// 툴 후보 태그: <agenthub-tool-candidate>{"task","evidence","io"}</agenthub-tool-candidate> (형식 검사는 server/tools-registry.js)
const TOOL_CANDIDATE_TAG = /<agenthub-tool-candidate>([\s\S]*?)<\/agenthub-tool-candidate>/g;
export function extractToolCandidateBlocks(text) {
  const blocks = [];
  const cleanText = text.replace(TOOL_CANDIDATE_TAG, (block, body) => {
    blocks.push(body.trim());
    return '';
  }).trim();
  return { text: cleanText, blocks };
}


export function deleteSession(sessionId) {
  const targets = sessionsById.has(sessionId) ? [sessionId] : [];
  for (const id of targets) {
    clearTimeout(pendingSaveTimers.get(id));
    pendingSaveTimers.delete(id);
    pendingSaveSince.delete(id);
    subtaskDrafts.delete(id);
    sessionsById.delete(id);
    if (persistEnabled) fs.rmSync(path.join(SESSIONS_DIR, `${id}.json`), { force: true });
  }
  return targets;
}

// 어댑터 실행 후 이벤트 기록·상태 전이 담당. onChange 는 WebSocket 브로드캐스트용
// 종료 시 { status, resultText } 로 resolve. displayText 는 로그에 남길 사용자 입력(프롬프트에 붙인 맥락 제외)
// eventExtra: 사용자 입력 이벤트에 덧붙일 필드 (허브 AI 끼리 주고받은 메시지 표시용 relay 등)
// fresh: 이어하기 없이 맥락 0 인 일회성 대화로 실행 (허브 자동 검토용). 원래 대화 id·맥락 크기·누적 비용 기준값은
// 처음부터 덮어쓰지 않아, 도중에 서버가 꺼져도 원래 대화가 그대로 이어짐
// runOptions: 이번 실행에만 덮어쓸 어댑터 옵션
// review: 작업 AI 와 다른 AI(Codex)가 이 작업의 결과를 검증하는 턴. 맥락 없는 일회성(fresh)으로 실행하고, 세션의 실행 옵션·체크리스트를
// 쓰지 않으며, 기록은 source 표시로 구분됨 (결과 요약·변경 파일 계산에서 제외)
// holdOpen: 정상 종료해도 완료로 바꾸지 않고 running 을 유지 (검증·수정 턴이 이어질 때 완료 알림·대기열 시작이 끼어들지 않게. settleTurn 으로 마무리)
// keepChecklist: 검증 지적을 반영하는 수정 턴이 기존 체크리스트를 지우지 않게
export function runTurn(session, adapter, prompt, onChange, displayText = prompt, eventExtra = {}, { fresh = false, runOptions = {}, review = false, holdOpen = false, keepChecklist = false } = {}) {
  const checklistTarget = session;
  // 한 줄 질문 빠른 경로(options.quick): 체크리스트·작업 보고 형식·제안 태그 안내 없이 질문만 보냄
  const quick = Boolean(session.options?.quick);
  const tracksChecklist = session.kind === 'single' && !review && !quick;
  const isFresh = fresh || review;
  // 새 지시·다시 시도도 체크리스트를 지우지 않고 이어 씀. 새 지시는 요청 번호(checklistRound)를 올려 새 항목을 요청별로 묶음
  const newRequest = tracksChecklist && !keepChecklist;
  if (newRequest) {
    session.checklistRound = (session.checklistRound ?? 0) + 1;
    // 새 지시의 첫 턴: 이전 실행(중단 등)에서 남은 제안 원문은 버림. 수정 턴(keepChecklist)은 이어서 모음
    subtaskDrafts.delete(session.id);
  }
  // 턴 세대: 이전 턴 프로세스가 늦게 보낸 보고가 이번 턴 목록을 덮어쓰지 않게 핸들러가 시작 때 값을 붙잡아 비교
  if (tracksChecklist) session.checklistTurn = (session.checklistTurn ?? 0) + 1;
  // 완료 처리·보관한 작업에 다시 지시하면 과거 기록에서 꺼냄
  if (session.closed || session.archived) {
    session.closed = false;
    session.archived = false;
  }
  // 보류한 작업도 다시 실행하면 보류가 풀림 (화면 합치기용으로 지우지 않고 null)
  if (session.held) session.held = null;
  session.status = 'running';
  if (session.kind === 'single') session.workflowStage = review ? 'verification' : keepChecklist ? 'implementation' : 'analysis';
  // 턴 단위 저장점: 파일 원본 보관 폴더를 이 턴(사용자 지시 이벤트 순번) 폴더로 나눔 (snapshots.js)
  const turnSeq = session.events.length;
  const snapshot = runOptions.snapshot ?? (review ? null : session.runOptions?.snapshot);
  appendEvent(session, { kind: 'user', text: displayText, ...eventExtra }, onChange);
  // 작업 비용 한도(options.budgetUsd): 이미 다 썼으면 실행하지 않고, 남은 금액은 Claude 실행 상한으로 넘김
  // 빠른 답(quick)도 비용 한도는 지킴 (체크리스트만 안 씀)
  const budgetOwner = session.kind === 'single' && !review ? checklistTarget : null;
  const remainingUsd = budgetRemaining(budgetOwner);
  if (remainingUsd !== null && remainingUsd <= 0) {
    session.status = 'failed';
    markBudgetHit(budgetOwner, true);
    appendEvent(session, { kind: 'error', text: `비용 한도($${budgetOwner.options.budgetUsd})에 도달해 실행하지 않았습니다.` }, onChange);
    publish(session, onChange);
    return Promise.resolve({ status: session.status, resultText: '' });
  }
  publish(session, onChange);

  // 체크리스트 지시문 전문은 대화마다 처음 한 번만. 이어하는 대화면 짧은 안내와 바뀐 항목만 붙임
  const briefed = Boolean(session.providerSessionId && session.checklistBriefed);
  const checklistText = tracksChecklist && checklistPrompt(checklistTarget.checklist ?? [], {
    briefed,
    sent: session.checklistSent,
    missed: Boolean(session.checklistMissed),
    newRequest,
    hints: briefed ? '' : checklistHints?.(session) ?? '',
  }).text;
  // 체크리스트 안내문 누적 글자 수 (토큰 비용 실측용, 통계 화면)
  if (checklistText) session.checklistPromptChars = (session.checklistPromptChars ?? 0) + checklistText.length;
  // 형제 작업·같은 분야 작업이 남긴 메모 중 이 대화가 아직 못 본 것 (보낸 것으로 기록은 notes.js 가 함)
  // 본 것으로 기록(commit)은 실행이 정상으로 끝났을 때만 (시작 못 하거나 실패하면 다음 턴에 다시 보냄)
  const noteTurn = tracksChecklist ? turnContext?.(session, { briefed }) ?? null : null;
  const noteContext = noteTurn?.text ?? '';
  // 분리 실행(설정 detachedRuns, index.js 가 runOptions.detached=true): 서버가 재시작해도 끊기지 않게 중계 밑에서 실행하고,
  // 실행 폴더·넘겨받은 출력 위치를 session.detachedTurn 에 남겨 새 서버가 이어 붙게 함 (reattachTurn). 지원하는 어댑터(Claude)만
  const detachedDir = runOptions.detached === true && typeof adapter.reattach === 'function' ? path.join(RUNS_DIR, `${session.id}-${Date.now()}`) : null;
  const context = { tracksChecklist, isFresh, review, holdOpen, noteTurn, checklistTurn: session.checklistTurn };
  const scan = !review && session.kind === 'single' ? turnScan?.(session, new Date().toISOString()) ?? null : null;
  return new Promise((resolve) => {
    const handlers = turnHandlers(session, adapter, onChange, context, resolve);
    const { onEvent } = handlers;
    // 감지 기록을 완료 처리 전에 남겨 화면이 실행 중에 다시 받아 가고, 이어지는 Codex 검증도 그 파일을 봄
    // 기다리는 사이 중단 뒤 새 턴이 시작됐으면(실행 목록의 프로세스가 이 턴 것이 아니면) 감지 기록도 종료 처리도 하지 않고 끝냄
    // (새 턴 지시 뒤에 이 턴 기록이 붙거나 새 턴의 실행 기록을 지우지 않게)
    const onExit = scan
      ? (exitCode) => Promise.resolve().then(() => scan.finish()).catch(() => null).then((event) => {
        if (runningProcesses.get(session.id) !== child) return resolve({ status: 'stopped', resultText: '' });
        if (event) appendEvent(session, event, onChange);
        handlers.onExit(exitCode);
      })
      : handlers.onExit;
    if (detachedDir) {
      session.detachedTurn = { dir: detachedDir, provider: adapter.id, live: !isFresh, offset: 0, tracksChecklist, isFresh, review, holdOpen, checklistTurn: session.checklistTurn, startedAt: new Date().toISOString() };
    }
    const child = adapter.run({
      prompt: [prompt, checklistText, tracksChecklist && (briefed ? WORK_REPORT_REMINDER : WORK_REPORT_GUIDE), tracksChecklist && session.reportLimit && reportLimitGuide(session.reportLimit), tracksChecklist && !briefed && !session.parentId && subtaskGuide(session.options?.autoSubtasks), tracksChecklist && !briefed && NOTE_GUIDE, tracksChecklist && noteContext].filter(Boolean).join('\n\n'),
      cwd: session.cwd,
      resumeId: isFresh ? null : session.providerSessionId,
      ...defaultRunOptions,
      // 검증 AI 는 작업 AI(Claude)용 실행 옵션(모델·에이전트·MCP 설정 등)을 물려받지 않음
      ...(review ? {} : session.runOptions),
      ...runOptions,
      ...(snapshot?.dir && { snapshot: { ...snapshot, dir: turnSnapshotDir(snapshot.dir, turnSeq) } }),
      ...(remainingUsd !== null && { maxBudgetUsd: Number(remainingUsd.toFixed(2)) || 0.01 }),
      // 이어지는 대화의 턴만 실행 중 추가 메시지를 받음 (일회성 검토·검증 턴 제외). 지원하는 어댑터만 사용 (injectMessage)
      liveInput: !isFresh,
      detached: detachedDir ? { dir: detachedDir, onOffset: detachedOffsetSink(session, detachedDir) } : undefined,
      onEvent,
      onExit,
    });
    runningProcesses.set(session.id, child);
  });
}

// 넘겨받은 출력 위치를 세션 기록에 남김 (저장은 기록 추가와 함께 일어나고, 재시작 직전 flushSaves 로 확정)
const detachedOffsetSink = (session, dir) => (offset) => {
  if (session.detachedTurn?.dir === dir) session.detachedTurn.offset = offset;
};

// 서버 재시작 뒤 분리 실행 중이던 턴에 다시 붙음 (index.js 시작 때). runTurn 과 같은 기록·종료 처리를 하고 같은 모양으로 resolve
// 메모 확인 처리(noteTurn)는 이전 서버 메모리에 있어 다시 붙은 턴에서는 하지 않음 (다음 턴에 메모를 다시 보낼 수 있음)
export function reattachTurn(session, adapter, onChange) {
  const info = session.detachedTurn;
  if (!info || typeof adapter?.reattach !== 'function') return null;
  return new Promise((resolve) => {
    const { onEvent, onExit } = turnHandlers(session, adapter, onChange, { ...info, noteTurn: null }, resolve);
    const child = adapter.reattach({ dir: info.dir, offset: info.offset ?? 0, live: info.live, onOffset: detachedOffsetSink(session, info.dir), onEvent, onExit });
    runningProcesses.set(session.id, child);
  });
}

// 한 턴의 어댑터 onEvent·onExit (runTurn·reattachTurn 공통). context: { tracksChecklist, isFresh, review, holdOpen, noteTurn }
// 다시 붙은 턴은 재시작 전에 받은 결과(resultText·sawErrorResult)를 detachedTurn 에서 이어받음 (그 뒤 새 결과 없이 끝나도 보고가 비지 않게)
function turnHandlers(session, adapter, onChange, { tracksChecklist, isFresh, review, holdOpen, noteTurn, checklistTurn, resultText: previousResult = '', sawErrorResult: previousError = false }, resolve) {
  const checklistTarget = session;
  // 빠른 답(quick)도 비용 한도는 지킴 (체크리스트만 안 씀)
  const budgetOwner = session.kind === 'single' && !review ? checklistTarget : null;
  let sawErrorResult = Boolean(previousError);
  let resultText = previousResult ?? '';
  // 이 턴이 아직 체크리스트의 현재 턴인지 (새 턴이 시작됐으면 이 턴의 늦은 보고는 반영하지 않음)
  const isCurrentTurn = () => checklistTurn === undefined || session.checklistTurn === checklistTurn;
  // 이벤트 경계에 걸쳐 아직 닫히지 않은 보고 태그 (이 턴 전용)
  let carry = '';
  // 이 턴에 보고 태그를 한 번이라도 보냈는지 (보고 없이 끝난 턴 표시용)
  let reported = false;
  const rejectReports = (rejects, at = new Date().toISOString()) => {
    session.checklistRejects = appendRejects(session.checklistRejects, rejects.map((reject) => ({ ...reject, round: session.checklistRound ?? 0 })), at);
    logChecklist(session, 'reject', rejects.map((reject) => `${reject.id ? `[${reject.id}] ` : ''}${reject.reason}`).slice(0, 12), at);
  };
  return {
      onEvent: (event) => {
        // 사용량은 세션 로그가 아니라 전역 상태라 기록하지 않고 전달만
        if (event.kind === 'usage') return onChange({ type: 'usage', provider: adapter.id, usage: event.usage });
        if (tracksChecklist && isCurrentTurn() && session.status === 'running' && checklistTarget.status === 'running'
          && ['text', 'result'].includes(event.kind) && typeof event.text === 'string') {
          let text = event.text;
          // 닫히지 않은 보고 태그는 다음 text 이벤트와 이어 붙여 읽음. 결과 이벤트는 답 전문이라 이어 붙이지 않고 버림
          if (event.kind === 'text') {
            const split = splitOpenReport(carry + text);
            ({ carry, text } = split);
            if (carry.length > CARRY_MAX_CHARS) {
              rejectReports([{ reason: `닫히지 않은 보고 태그가 ${CARRY_MAX_CHARS}자를 넘어 버림` }]);
              carry = '';
            }
          } else if (carry) {
            rejectReports([{ reason: '닫히지 않은 보고 태그 (</agenthub-checklist> 없이 답이 끝남)' }]);
            carry = '';
          }
          if (text.includes(OPEN_TAG)) reported = true;
          const reportedStage = readStageReport(text);
          if (reportedStage) { checklistTarget.workflowStage = reportedStage; publish(checklistTarget, onChange); }
          const previousItems = checklistTarget.checklist ?? [];
          const now = new Date().toISOString();
          const report = readChecklistReport(text, previousItems, session.provider, { now, round: session.checklistRound });
          // 이 보고로 새로 완료·시작·막힌 상위 항목 (로그 한 줄·미니맵 표시, SessionView.jsx logMark), 바뀐 항목 id (항목 → 로그 이동)
          const moved = { done: [], started: [], blocked: [] };
          let checklistIds = [];
          if (report.changed) {
            for (const item of report.items) {
              const old = previousItems.find((candidate) => candidate.id === item.id);
              if (old && JSON.stringify(old) === JSON.stringify(item)) continue;
              checklistIds.push(item.id);
              if (old?.status === item.status) continue;
              if (item.status === 'done') moved.done.push(item.label);
              else if (item.status === 'in_progress') moved.started.push(item.label);
              else if (item.status === 'blocked') moved.blocked.push(item.label);
            }
            checklistTarget.checklist = report.items;
            delete checklistTarget.checklistMissed;
            logChecklist(checklistTarget, 'report', describeChanges(previousItems, report.items), now);
          }
          if (report.rejects.length) rejectReports(report.rejects, now);
          if (report.changed || report.rejects.length) publish(checklistTarget, onChange);
          const checklistDone = moved.done;
          const proposals = extractSubtaskBlocks(report.text);
          if (proposals.blocks.length) subtaskDrafts.set(session.id, proposals.blocks.at(-1));
          const lessons = extractLessonBlocks(proposals.text);
          // 작업 메모는 턴이 끝나길 기다리지 않고 바로 저장해 동시에 도는 형제 작업의 다음 턴에 전달
          const notes = extractNoteBlocks(lessons.text);
          if (notes.blocks.length) noteSink?.(session, notes.blocks);
          // 툴 후보: 텍스트·결과 이벤트에 같은 태그가 두 번 올 수 있어 저장 쪽이 같은 후보를 거름
          const candidates = extractToolCandidateBlocks(notes.text);
          if (candidates.blocks.length) toolCandidateSink?.(session, candidates.blocks);
          event = { ...event, text: stripStageReport(candidates.text), ...(checklistDone.length && { checklistDone }), ...(checklistIds.length && { checklistIds }) };
          // 보고 태그만 있던 답변은 남기지 않되, 항목을 시작·완료·막힘으로 바꾼 보고면 로그에 한 줄로 남김
          if (event.kind === 'text' && !event.text) {
            const parts = [moved.done.length && `완료: ${moved.done.join(', ')}`, moved.started.length && `시작: ${moved.started.join(', ')}`, moved.blocked.length && `막힘: ${moved.blocked.join(', ')}`].filter(Boolean);
            if (!parts.length) return;
            event = { ...event, kind: 'stage', text: `☑ 체크리스트 ${parts.join(' · ')}` };
          }
        }
        // Codex 검증 답의 항목별 판정 (<agenthub-checklist-review>): 결과 이벤트에서 한 번만 반영하고 태그는 모든 이벤트에서 지움
        if (review && session.kind === 'single' && ['text', 'result'].includes(event.kind) && typeof event.text === 'string' && event.text.includes('<agenthub-checklist-review>')) {
          const verdict = readChecklistReview(event.text, event.kind === 'result' ? session.checklist ?? [] : [], { by: adapter.id });
          event = { ...event, text: verdict.text };
          if (event.kind === 'result' && verdict.changed) {
            const flat = (item) => [item, ...(item.steps ?? [])];
            const before = new Map((session.checklist ?? []).flatMap(flat).map((item) => [item.id, JSON.stringify(item.verified)]));
            const judged = verdict.items.flatMap(flat).filter((item) => item.verified && before.get(item.id) !== JSON.stringify(item.verified));
            session.checklist = verdict.items;
            logChecklist(session, 'review', [`${adapter.label ?? adapter.id} 판정: 통과 ${judged.filter((item) => item.verified.state === 'passed').length} · 지적 ${judged.filter((item) => item.verified.state === 'failed').length}`]);
            publish(session, onChange);
          }
        }
        if (isFresh) {
          const { providerSessionId, contextTokens, ...rest } = event;
          event = event.kind === 'result' ? { ...rest, freshRun: true } : rest;
        }
        if (review) event = { ...event, source: `${adapter.label} 검증` };
        if (event.kind === 'result') {
          sawErrorResult ||= event.isError;
          resultText = event.text;
          // 분리 실행: 재시작 뒤 다시 붙은 턴이 이어받도록 기록 (offset 과 함께 저장됨)
          if (session.detachedTurn) Object.assign(session.detachedTurn, { resultText, sawErrorResult: Boolean(sawErrorResult) });
        }
        appendEvent(session, event, onChange);
        const leftUsd = event.kind === 'result' ? budgetRemaining(budgetOwner) : null;
        if (leftUsd !== null && leftUsd <= 0) {
          // 이번 응답은 이미 끝났으므로 다음 지시부터 막힘
          markBudgetHit(budgetOwner, false);
          appendEvent(budgetOwner, { kind: 'error', text: `비용 한도($${budgetOwner.options.budgetUsd})에 도달했습니다. 추가 지시는 실행되지 않습니다.` }, onChange);
        }
      },
      onExit: (exitCode) => {
        if (!runningProcesses.has(session.id)) return;
        runningProcesses.delete(session.id);
        delete session.detachedTurn;
        if (exitCode === 0 && !sawErrorResult) noteTurn?.commit();
        const checklistCurrent = tracksChecklist && isCurrentTurn();
        if (checklistCurrent && carry) rejectReports([{ reason: '닫히지 않은 보고 태그 (턴이 끝날 때까지 </agenthub-checklist> 없음)' }]);
        carry = '';
        // 이번 턴이 끝난 시점의 목록을 이 대화가 아는 상태로 기록 (자기 보고는 다음 턴에 다시 보내지 않음)
        if (checklistCurrent && session.providerSessionId) {
          session.checklistBriefed = true;
          session.checklistSent = Object.fromEntries((checklistTarget.checklist ?? []).map((item) => [item.id, JSON.stringify(item)]));
        }
        // 보고 없이 끝난 작업 턴: 결과 보고에 변경 사항이 있으면 다음 턴에 먼저 보고하라고 안내하고,
        // 목록이 비어 있으면 그 변경 사항 줄로 항목을 추정해 채움 (source 'report', 완료·검증으로 세지 않음. 위 sent 에 없어 다음 턴에 에이전트에게 전달됨)
        if (checklistCurrent && exitCode === 0 && !sawErrorResult) {
          if (reported) delete session.checklistMissed;
          else {
            const guessed = fallbackItems(resultText, { round: session.checklistRound });
            if (guessed.length) session.checklistMissed = true;
            if (guessed.length && !(session.checklist ?? []).length) {
              session.checklist = guessed;
              logChecklist(session, 'fallback', [`보고가 없어 결과 보고의 변경 사항에서 ${guessed.length}개 항목을 추정 (확인 필요)`]);
            }
          }
        }
        // 검증이 실패해도 작업 자체는 끝난 것이라 작업 상태를 실패로 바꾸지 않음 (호출한 쪽이 reviewFailed 로 알림)
        const ok = exitCode === 0 && !sawErrorResult;
        const reviewFailed = review && !ok;
        if (session.status === 'running' && !(holdOpen && (ok || review))) {
          session.status = ok || review ? 'completed' : 'failed';
        }
        if (session.status === 'running') {
          // 이어질 턴이 있어 running 을 유지. 기록 저장만 하고 완료 알림은 내지 않음
          scheduleSave(session);
          resolve({ status: 'completed', held: true, resultText, ...(reviewFailed && { reviewFailed }) });
          return;
        }
        publish(session, onChange);
        resolve({ status: session.status, resultText, ...(reviewFailed && { reviewFailed }) });
      },
  };
}

// 실행 중인 턴에 사용자 메시지를 바로 전달 (대기열 대신). 어댑터가 지원하고(child.inject) 입력이 아직 열려 있을 때만 true
// 기록은 injected 표시를 붙인 user 이벤트. 턴 경계(변경 파일·검토 요청·다시 보내기)를 찾을 때는 제외됨
// extra: 기록에 더할 표시 (허브가 넣은 메시지는 relay 표시로 사용자 지시와 구분)
export function injectMessage(sessionId, text, onChange, extra = {}) {
  const session = sessionsById.get(sessionId);
  const child = runningProcesses.get(sessionId);
  if (session?.status !== 'running' || typeof child?.inject !== 'function' || !child.inject(text)) return false;
  appendEvent(session, { kind: 'user', text, injected: true, ...extra }, onChange);
  return true;
}

// holdOpen 으로 이어 실행하던 턴들이 끝났을 때 running 을 완료로 바꾸고 알림. 중단·실패로 이미 바뀌었으면 건드리지 않음
export function settleTurn(session, onChange) {
  if (session.status !== 'running') return;
  session.status = 'completed';
  publish(session, onChange);
}

const WORK_REPORT_GUIDE = '단계가 바뀔 때 별도 줄에 WORK_STAGE: 값을 보고하세요 (analysis 분석, planning 수정 방향 결정, implementation 파일 수정, verification 테스트·확인·최종 보고 작성). 필요 없는 단계는 건너뛰어도 됩니다. 완료는 사용자가 확정합니다. 최종 보고는 첫 줄에 결론 한 문장을 쓰고, 이어서 ## 변경 사항, ## 검증 결과, ## 남은 문제 소제목으로 정리하세요. 소제목마다 핵심만 5줄 이내 목록으로 쓰고, 긴 로그·코드·이미 말한 내용 반복은 넣지 마세요. 소제목은 굵은 글씨나 목록 머리가 아니라 꼭 ## 줄로 쓰고, 파일은 `경로:줄` 처럼 백틱으로 감싸세요(결과 화면에서 눌러 변경 내용을 엽니다). 남은 문제는 바로 이어서 할 수 있는 일을 항목마다 "- " 한 줄로 쓰고, 없으면 "없음" 한 줄로 쓰세요. 작업 중 사용자의 답이 있어야 진행할 수 있어 멈출 때는 최종 보고 형식 대신 질문을 쓰고 마지막 줄을 물음표로 끝내세요. 그 응답은 결과물 검증 없이 사용자에게 넘어가고, 고친 내용은 답을 받은 뒤의 보고와 함께 검증됩니다. 작업을 마친 보고는 물음표로 끝내지 마세요.';
// 하위 작업 제안 태그 사용법 (하위 작업이 아닌 일반 작업의 첫 턴에만. 형식은 subtasks.js storeSubtaskProposals 가 검사)
// autoSubtasks(options.autoSubtasks): 제안이 승인 없이 바로 대기열 자식이 되는 작업
const subtaskGuide = (autoSubtasks) => `이 작업을 나눠 따로 실행하는 편이 확실히 낫다면 최종 보고 끝에 <agenthub-subtasks>[{"key":"영문-키","title":"짧은 제목","prompt":"하위 작업 요청 전문","dependsOnKey":"먼저 끝나야 할 key(선택)","paths":["고칠 하위 폴더나 파일(선택)"],"readOnly":true}]</agenthub-subtasks> 로 하위 작업을 제안할 수 있습니다. ${autoSubtasks ? '이 작업은 자동 승인이 켜져 있어 제안하면 바로 만들어지고' : '사용자가 승인해야 만들어지고'} 같은 작업 폴더에서 실행됩니다. 파일을 고치는 하위 작업은 분석으로 확인한 수정 대상을 "paths" 에 작업 폴더 기준 상대 경로로, 가능한 한 깊은 하위 폴더나 파일 단위로 좁혀 적으세요. paths 가 겹치지 않는 하위 작업끼리는 동시에 실행되고, 겹치거나 paths 가 없는 작업은 제안 순서대로 하나씩 실행됩니다. 하위 작업은 자기 paths 밖을 고칠 수 없으니 함께 고쳐야 하는 파일은 같은 하위 작업에 넣으세요. 파일을 전혀 고치지 않는 조사·분석·검토 하위 작업은 paths 대신 "readOnly":true 를 붙이면 수정 도구 없이 다른 작업과 동시에 실행됩니다. 사용자가 하위 작업으로 나눠 진행하라고 요청했다면 직접 구현하지 말고 계획을 세운 뒤 각 단계를 하위 작업으로 제안하세요. 그 밖에 필요 없으면 쓰지 마세요.`;
// 작업 메모 (일반 작업 첫 턴에만, 저장·전달은 server/notes.js). 형제 하위 작업과 같은 프로젝트·분야의 다음 작업이 받음
const NOTE_GUIDE = '작업 중 같은 묶음의 다른 하위 작업이나 같은 분야의 다음 작업이 다시 조사하지 않아도 되게 할, 코드로 확인한 사실(핵심 파일·클래스 위치, 데이터 흐름, 함정)을 알게 되면 그 시점의 답변에 <agenthub-note>["한 줄 사실 (파일 경로 포함)"]</agenthub-note> 로 남기세요 (한 번에 최대 5개, 각 200자). 추측·이번 작업에만 해당하는 내용·이미 받은 메모는 쓰지 마세요. 받은 메모가 코드와 다르면 코드를 믿고 고친 사실을 메모로 남기세요.';
const WORK_REPORT_REMINDER ='(앞서 안내한 WORK_STAGE 단계 보고와 결론 한 줄 + ## 변경 사항·## 검증 결과·## 남은 문제(각 5줄 이내) 최종 보고 형식을 계속 따르세요.)';

// 비용 한도에 걸렸다는 표시. 화면이 '상한 올리고 계속' 을 묻고 POST /api/sessions/:id/budget 이 지움
// refused: 시작 전에 막혀 이번 지시를 실행하지 않음 (이어하기 대신 그 지시를 다시 보냄)
function markBudgetHit(owner, refused) {
  owner.budgetHit = { limitUsd: owner.options.budgetUsd, spentUsd: Number((owner.totalCostUsd ?? 0).toFixed(4)), refused, at: new Date().toISOString() };
}

// 작업의 비용 한도에서 남은 금액. 한도가 없으면 null
function budgetRemaining(owner) {
  const budget = owner?.options?.budgetUsd;
  if (!budget) return null;
  return budget - (owner.totalCostUsd ?? 0);
}

export function stopSession(sessionId, onChange) {
  const session = sessionsById.get(sessionId);
  // 이미 시작했던 작업의 대기 지시(launch.followUp)를 취소하면 지시만 버리고 대기 전 상태로 되돌림
  if (session?.status === 'queued' && session.launch?.followUp) {
    session.status = session.launch.previousStatus ?? 'stopped';
    delete session.launch;
    appendEvent(session, { kind: 'stage', text: '사용자: 대기 중인 지시 취소' }, onChange);
    publish(session, onChange);
    return true;
  }
  // 아직 시작 전인 대기 작업은 실행 없이 중단 처리
  if (session?.status === 'queued' || session?.status === 'blocked') {
    session.status = 'stopped';
    appendEvent(session, { kind: 'stage', text: '사용자: 대기 중 취소' }, onChange);
    publish(session, onChange);
    return true;
  }
  if (session?.status !== 'running') return false;
  session.status = 'stopped';
  runningProcesses.get(session.id)?.kill();
  publish(session, onChange);
  return true;
}

function scheduleSave(session) {
  // 삭제 후 늦게 도착한 변경(제목 요약 등)이 파일을 되살리지 않도록 무시
  if (!persistEnabled || !sessionsById.has(session.id)) return;
  clearTimeout(pendingSaveTimers.get(session.id));
  const now = Date.now();
  if (!pendingSaveSince.has(session.id)) pendingSaveSince.set(session.id, now);
  const delay = Math.max(0, Math.min(SAVE_DELAY_MS, pendingSaveSince.get(session.id) + MAX_SAVE_WAIT_MS - now));
  pendingSaveTimers.set(session.id, setTimeout(() => {
    pendingSaveTimers.delete(session.id);
    pendingSaveSince.delete(session.id);
    writeSessionFile(session);
  }, delay));
}

// 임시 파일에 다 쓴 뒤 rename 으로 바꿔 끼움 (쓰는 도중 꺼져도 원래 파일은 온전함)
// 실패하면 기록만 남김 (다음 변경 때 다시 저장). 타이머 안에서 던지면 서버가 꺼지므로 던지지 않음
function writeSessionFile(session) {
  const filePath = path.join(SESSIONS_DIR, `${session.id}.json`);
  const tempPath = `${filePath}.tmp`;
  try {
    fs.writeFileSync(tempPath, JSON.stringify(session, null, 2));
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    console.error(`[세션 저장 실패] ${session.id}: ${error.message}`);
    try { fs.rmSync(tempPath, { force: true }); } catch { /* 지우지 못한 임시 파일은 다음 저장 때 덮어씀 */ }
  }
}

// 서버 종료 직전에 미뤄 둔 저장을 바로 기록
export function flushSaves() {
  for (const [sessionId, timer] of pendingSaveTimers) {
    clearTimeout(timer);
    const session = sessionsById.get(sessionId);
    if (session) writeSessionFile(session);
  }
  pendingSaveTimers.clear();
  pendingSaveSince.clear();
}
