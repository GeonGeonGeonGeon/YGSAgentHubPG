// 작업 Claude 의 도구 사용 승인 요청 (permission-mcp.js 가 올리고 화면이 허용·거부). 서버 메모리에만 둠 (재시작하면 MCP 쪽이 거부로 끝냄)
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isDangerTool } from '../shared/danger-commands.js';

// 서버 시작마다 새로 만드는 비밀값. MCP 서버만 알고 있어 다른 곳에서 요청을 꾸며 올리지 못하게 함
export const PERMISSION_TOKEN = randomBytes(16).toString('hex');
export const PERMISSION_MCP_NAME = 'agenthub_permission';
export const PERMISSION_TOOL = `mcp__${PERMISSION_MCP_NAME}__approve`;
export const PERMISSION_MCP_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'permission-mcp.js');
// 대기 요청 하나를 붙잡아 두는 시간 (MCP 쪽이 다시 기다림), 사용자가 이만큼 답하지 않으면 거부
const WAIT_MS = 60_000;
// CLI 의 stdio MCP 무응답 제한(기본 30분)보다 짧게 둬서, 끊기기 전에 거부로 끝냄
export const REQUEST_TTL_MS = 25 * 60_000;
const INPUT_PREVIEW_CHARS = 2000;

const requests = new Map();

// 화면에 보일 한 줄 요약 (Bash 는 명령, 파일 도구는 경로)
function describe(toolName, input) {
  if (typeof input?.command === 'string') return input.command;
  for (const key of ['file_path', 'notebook_path', 'path', 'url', 'pattern']) if (typeof input?.[key] === 'string') return input[key];
  return '';
}

export const publicView = (request) => ({
  id: request.id,
  toolName: request.toolName,
  summary: describe(request.toolName, request.input).slice(0, 500),
  input: JSON.stringify(request.input, null, 1).slice(0, INPUT_PREVIEW_CHARS),
  createdAt: request.createdAt,
  // 위험 명령은 매번 확인 ('이 작업에서 계속 허용' 을 받지 않음, server/index.js)
  noAlways: isDangerTool(request.toolName),
});

export function createRequest({ sessionId, toolName, input }) {
  const request = { id: randomUUID(), sessionId, toolName, input: input ?? {}, createdAt: new Date().toISOString(), decision: null, message: '', waiters: new Set() };
  requests.set(request.id, request);
  return request;
}

export const getRequest = (id) => requests.get(id) ?? null;
export const pendingFor = (sessionId) => [...requests.values()].filter((request) => request.sessionId === sessionId && !request.decision);

// decision: 'allow' | 'deny'. 결정된 요청은 기다리던 MCP 에 알린 뒤 잠시 뒤 지움
export function decide(id, decision, message = '') {
  const request = requests.get(id);
  if (!request || request.decision) return null;
  request.decision = decision;
  request.message = message;
  for (const wake of request.waiters) wake();
  request.waiters.clear();
  setTimeout(() => requests.delete(id), 2 * WAIT_MS).unref?.();
  return request;
}

// 결정이 나면 바로, 아니면 WAIT_MS 뒤 { decision: null } (MCP 가 다시 기다림). 오래된 요청은 거부로 끝냄
export function waitDecision(id) {
  const request = requests.get(id);
  if (!request) return Promise.resolve({ decision: 'deny', message: '승인 요청이 없어졌습니다 (서버 재시작 등)' });
  if (!request.decision && Date.now() - Date.parse(request.createdAt) > REQUEST_TTL_MS) {
    decide(id, 'deny', `${REQUEST_TTL_MS / 60_000}분 동안 응답이 없어 거부했습니다`);
  }
  if (request.decision) return Promise.resolve({ decision: request.decision, message: request.message });
  return new Promise((resolve) => {
    const wake = () => {
      clearTimeout(timer);
      resolve({ decision: request.decision, message: request.message });
    };
    const timer = setTimeout(() => {
      request.waiters.delete(wake);
      resolve({ decision: null });
    }, WAIT_MS);
    request.waiters.add(wake);
  });
}

// 작업이 멈추면 남은 요청을 모두 거부
export function denyAllFor(sessionId, message) {
  return pendingFor(sessionId).map((request) => decide(request.id, 'deny', message)).filter(Boolean);
}
