// 허브 자기 진단: 서버 오류 기록(콘솔 오류·경고, 숨겨 실행한 서버의 data/server.log 끝부분)과 최근 작업 기록을 모아
// 실패 유형·도구 실패·검증·자동 확인·느린 작업·토큰 사용·반복 읽기를 집계하고, AI 가 읽을 Markdown 보고서를 만듦
// 개선안은 이 보고서를 받은 허브 관리 작업이 하위 작업 제안(<agenthub-subtasks>)으로 올림 (index.js /api/diagnostics/analyze)
import fs from 'node:fs';
import { sessionSegments } from './insights.js';
import { tokenBreakdown, toolNameOf } from '../shared/token-breakdown.js';

const ERROR_BUFFER_MAX = 300;
const LOG_TAIL_BYTES = 128 * 1024;
const TOP = 8;
const errorBuffer = [];

// console.error·warn 을 그대로 출력하면서 최근 기록을 메모리에 남김 (서버 시작 때 한 번)
export function installErrorCapture() {
  for (const level of ['error', 'warn']) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      const text = args.map((arg) => (arg instanceof Error ? arg.stack ?? arg.message : typeof arg === 'string' ? arg : safeJson(arg))).join(' ');
      errorBuffer.push({ at: new Date().toISOString(), level, text: text.slice(0, 1000) });
      if (errorBuffer.length > ERROR_BUFFER_MAX) errorBuffer.shift();
      original(...args);
    };
  }
}
const safeJson = (value) => {
  try { return JSON.stringify(value); } catch { return String(value); }
};
export const capturedErrors = () => [...errorBuffer];

// 숫자·id·경로처럼 매번 다른 부분을 지워 같은 종류 오류끼리 묶음
export function errorSignature(text) {
  return String(text ?? '').split('\n').find((line) => line.trim())?.trim()
    .replace(/[A-Za-z]:\\[^\s'"]+|\/[\w./-]{6,}/g, '<경로>')
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '<id>')
    .replace(/\d+(\.\d+)?/g, 'N')
    .slice(0, 160) ?? '';
}

function countBy(items, keyOf) {
  const map = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!key) continue;
    const entry = map.get(key) ?? { key, count: 0, examples: [] };
    entry.count += 1;
    if (entry.examples.length < 3 && item.example) entry.examples.push(item.example);
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => b.count - a.count).slice(0, TOP);
}

export function readLogTail(file) {
  try {
    const { size } = fs.statSync(file);
    const handle = fs.openSync(file, 'r');
    const length = Math.min(size, LOG_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    fs.readSync(handle, buffer, 0, length, size - length);
    fs.closeSync(handle);
    // 파일 중간부터 읽었으면 첫 줄은 잘린 줄이라 버림 (파일 전체를 읽었으면 그대로)
    const lines = buffer.toString('utf8').split('\n');
    return length < size ? lines.slice(1) : lines;
  } catch {
    return [];
  }
}

const ms = (iso) => new Date(iso).getTime();

// sessions: 이벤트까지 있는 세션 목록. days: 최근 며칠(작업 생성 기준). logLines: 서버 로그 줄
export function buildDiagnostics(sessions, { days = 7, now = Date.now(), errors = capturedErrors(), logLines = [] } = {}) {
  const from = now - days * 24 * 3600 * 1000;
  const tasks = sessions.filter((session) => session.kind === 'single' && ms(session.createdAt) >= from);
  const hubs = sessions.filter((session) => session.kind === 'hub' && ms(session.updatedAt) >= from);
  const statusCounts = {};
  for (const task of tasks) statusCounts[task.status] = (statusCounts[task.status] ?? 0) + 1;

  const failedTasks = tasks.filter((task) => task.status === 'failed' || task.status === 'blocked');
  const failureReasons = countBy(failedTasks.map((task) => {
    const last = task.events.findLast((event) => event.kind === 'error' || (event.kind === 'result' && event.isError));
    return { key: errorSignature(last?.text) || '(오류 기록 없음)', example: task.title };
  }), (item) => item.key);

  const toolCalls = [];
  const toolFailures = [];
  const reads = new Map();
  for (const session of [...tasks, ...hubs]) {
    const byId = new Map();
    let lastTool = null;
    for (const event of session.events) {
      if (event.kind === 'tool') {
        lastTool = toolNameOf(event.text);
        if (event.toolUseId) byId.set(event.toolUseId, lastTool);
        toolCalls.push(lastTool);
      } else if (event.kind === 'tool_result' && event.isError) {
        const name = (event.toolUseId && byId.get(event.toolUseId)) || lastTool || '?';
        toolFailures.push({ name, key: `${name}: ${errorSignature(event.text)}`, example: session.title });
      }
    }
    for (const read of tokenBreakdown(session.events).repeatedReads) {
      reads.set(read.file, (reads.get(read.file) ?? 0) + read.count);
    }
  }
  const callsByTool = countBy(toolCalls.map((name) => ({ key: name })), (item) => item.key);

  const verdicts = {};
  for (const task of tasks) {
    const verdict = task.codexReview?.verdict;
    if (verdict) verdicts[verdict] = (verdicts[verdict] ?? 0) + 1;
  }
  const autoCheckFailures = countBy(tasks.flatMap((task) => (task.autoChecks ?? []).filter((check) => !check.ok && !check.skipped)
    .map((check) => ({ key: `${check.name}: ${errorSignature(check.summary)}`, example: task.title }))), (item) => item.key);
  const stageNotes = countBy(tasks.flatMap((task) => task.events.filter((event) => event.kind === 'stage'
    && /시간 한도|자동 재시도|범위 밖|형식이 틀려|버렸습니다|실패/.test(event.text ?? ''))
    .map((event) => ({ key: errorSignature(event.text), example: task.title }))), (item) => item.key);

  // 작업별 실행 시간·대기 시간·비용
  const runs = tasks.map((task) => {
    const segments = sessionSegments(task, new Date(now).toISOString());
    const runMs = segments.reduce((sum, segment) => sum + (ms(segment.end) - ms(segment.start)), 0);
    const firstStart = segments[0]?.start;
    return { id: task.id, title: task.title, purpose: task.purpose ?? 'general', runMs, waitMs: firstStart ? Math.max(0, ms(firstStart) - ms(task.createdAt)) : 0, cost: task.totalCostUsd ?? 0, turns: segments.length };
  });
  const average = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);
  const byPurpose = {};
  for (const run of runs) (byPurpose[run.purpose] ??= []).push(run);

  const serverErrors = countBy(errors.map((entry) => ({ key: `${entry.level}: ${errorSignature(entry.text)}`, example: entry.at })), (item) => item.key);
  const logErrors = countBy(logLines.filter((line) => /error|오류|실패|exception|EPERM|ENOENT|EADDRINUSE/i.test(line))
    .map((line) => ({ key: errorSignature(line) })), (item) => item.key);

  return {
    days,
    generatedAt: new Date(now).toISOString(),
    tasks: { total: tasks.length, statusCounts, hubConversations: hubs.length },
    failureReasons,
    toolFailures: countBy(toolFailures, (item) => item.key),
    toolFailureRate: { failures: toolFailures.length, calls: toolCalls.length },
    callsByTool,
    verdicts,
    autoCheckFailures,
    stageNotes,
    purposes: Object.entries(byPurpose).map(([purpose, list]) => ({ purpose, count: list.length, avgRunMs: average(list.map((run) => run.runMs)), avgWaitMs: average(list.map((run) => run.waitMs)), avgCost: average(list.map((run) => run.cost)) })),
    slowest: [...runs].sort((a, b) => b.runMs - a.runMs).slice(0, 5),
    costliest: [...runs].sort((a, b) => b.cost - a.cost).slice(0, 5),
    repeatedReads: [...reads.entries()].map(([file, count]) => ({ file, count })).sort((a, b) => b.count - a.count).slice(0, TOP),
    serverErrors,
    logErrors,
  };
}

const minutes = (value) => `${Math.round(value / 60000)}분`;
const listLines = (entries, format) => (entries.length ? entries.map(format).join('\n') : '- 없음');

// AI 에게 넘길 보고서
export function diagnosticsMarkdown(report) {
  const { tasks, toolFailureRate } = report;
  return [
    `# 허브 자기 진단 (최근 ${report.days}일, ${report.generatedAt.slice(0, 16)})`,
    `- 일반 작업 ${tasks.total}개 · 상태 ${Object.entries(tasks.statusCounts).map(([status, count]) => `${status} ${count}`).join(', ') || '없음'} · 허브 대화 ${tasks.hubConversations}개`,
    `- Codex 검증 판정: ${Object.entries(report.verdicts).map(([verdict, count]) => `${verdict} ${count}`).join(', ') || '없음'}`,
    `- 도구 실패 ${toolFailureRate.failures} / 호출 ${toolFailureRate.calls}`,
    '## 실패한 작업의 마지막 오류 (유형별)',
    listLines(report.failureReasons, (entry) => `- ${entry.count}회 · ${entry.key} (예: ${entry.examples.join(', ')})`),
    '## 실패한 도구 실행 (유형별)',
    listLines(report.toolFailures, (entry) => `- ${entry.count}회 · ${entry.key}`),
    '## 자동 확인 실패',
    listLines(report.autoCheckFailures, (entry) => `- ${entry.count}회 · ${entry.key}`),
    '## 진행 중 경고 (시간 한도·재시도·범위 밖·형식 오류 등)',
    listLines(report.stageNotes, (entry) => `- ${entry.count}회 · ${entry.key}`),
    '## 목적별 평균',
    listLines(report.purposes, (entry) => `- ${entry.purpose}: ${entry.count}개 · 실행 ${minutes(entry.avgRunMs)} · 대기 ${minutes(entry.avgWaitMs)} · $${entry.avgCost.toFixed(2)}`),
    '## 가장 오래 걸린 작업',
    listLines(report.slowest, (entry) => `- ${minutes(entry.runMs)} · ${entry.title} (지시 ${entry.turns}번, id ${entry.id.slice(0, 8)})`),
    '## 가장 비싼 작업',
    listLines(report.costliest, (entry) => `- $${entry.cost.toFixed(2)} · ${entry.title}`),
    '## 여러 번 다시 읽은 파일 (작업들 합계)',
    listLines(report.repeatedReads, (entry) => `- ${entry.count}번 · ${entry.file}`),
    '## 서버 오류·경고 (이번 서버 실행 중)',
    listLines(report.serverErrors, (entry) => `- ${entry.count}회 · ${entry.key}`),
    '## 서버 로그(data/server.log) 오류 줄',
    listLines(report.logErrors, (entry) => `- ${entry.count}회 · ${entry.key}`),
  ].join('\n');
}

// 개선안 받기 작업의 요청
export const DIAGNOSIS_PROMPT = `아래는 이 허브(AgentHubPG)의 최근 실행 기록을 허브가 스스로 집계한 진단 보고서입니다.
이 작업에서는 파일을 고치지 마세요. 보고서의 수치를 근거로 원인이 될 코드를 찾아 읽고(시스템 지도 docs/maps 와 코드그래프 활용), 허브를 더 빠르고 덜 실패하고 토큰을 덜 쓰게 만들 개선안을 정리하세요.
- 최종 보고에는 문제별로 근거 수치 → 원인(파일·함수) → 개선안 → 예상 효과를 적으세요. 근거가 약하거나 사용자 환경 문제(로그인·권한 등)면 개선안 대신 사용자 확인 사항으로 분리하세요.
- 실제로 고칠 가치가 있는 개선안은 하위 작업으로 제안하세요 (각 제안의 prompt 에 근거 수치·대상 파일·완료 조건을 넣고, 겹치지 않게 paths 를 좁혀서). 사용자가 승인한 것만 실행됩니다.
`;
