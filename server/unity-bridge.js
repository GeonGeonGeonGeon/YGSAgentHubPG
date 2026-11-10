import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// YulGangS 의 Assets/Editor/McpBridge 호출. MCP 서버가 아니라 POST http://127.0.0.1:<포트>/exec 하나에
// {"action": "...", ...매개변수} 를 보내는 HTTP 브리지. 에디터가 켜질 때 임시 폴더에 포트·토큰 파일을 씀
// 조회 + refresh(에셋 새로 고침 예약, 즉석 실행용). 플레이 시작·정지·메뉴 실행·코드 실행은 브리지가 지원하지 않음
const TEMP_DIR = process.env.AGENTHUB_UNITY_TEMP || os.tmpdir();
const PORT_FILE = path.join(TEMP_DIR, 'unity-mcp-port.txt');
const TOKEN_FILE = path.join(TEMP_DIR, 'unity-mcp-token.tmp');
const TOKEN_HEADER = 'X-Unity-MCP-Token';
const DEFAULT_TIMEOUT_MS = 10_000;

export const ACTIONS = [
  'ping', 'status', 'runtime_state', 'console_get', 'console_clear',
  'scenes', 'get_selected', 'get_selected_asset', 'get_overrides', 'select',
  'get_hierarchy', 'get_children', 'find_asset', 'find_references', 'search', 'search_type',
  'get_tags_layers', 'scene_summary', 'collider_summary', 'navmesh_summary', 'component_summary', 'inspect', 'screenshot',
  'refresh',
];

// AI 에게 허용하는 action (MCP·CLI 공통). 에디터 상태를 바꾸는 콘솔 지우기·선택 변경·refresh 는 빼서 조회 전용 유지 (refresh 는 즉석 실행만 씀)
export const READ_ACTIONS = ACTIONS.filter((action) => !['console_clear', 'select', 'refresh'].includes(action));

// 브리지는 일부 작업 오류를 HTTP 200 의 status: error·busy 로 돌려줌
export const isBridgeFailure = (result) => Boolean(result?.status && result.status !== 'ok');

function readTrimmed(file) {
  try {
    // trim 은 BOM(U+FEFF)도 지움
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

export function bridgeInfo() {
  const port = Number(readTrimmed(PORT_FILE));
  const token = readTrimmed(TOKEN_FILE);
  return Number.isInteger(port) && port > 0 && token ? { port, token } : null;
}

export class BridgeError extends Error {}

export async function callUnity(action, params = {}, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const info = bridgeInfo();
  if (!info) throw new BridgeError(`Unity 브리지 정보가 없습니다 (${PORT_FILE}). YulGangS Unity 에디터가 켜져 있고 McpBridge 가 시작됐는지 확인하세요.`);
  let response;
  try {
    response = await fetch(`http://127.0.0.1:${info.port}/exec`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [TOKEN_HEADER]: info.token },
      body: JSON.stringify({ ...params, action }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new BridgeError(`Unity 브리지(포트 ${info.port})에 연결하지 못했습니다: ${error.cause?.code ?? error.message}. 에디터가 꺼졌거나 컴파일·도메인 리로드 중일 수 있습니다.`);
  }
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 2000) };
  }
  if (!response.ok) {
    const reason = { 403: '토큰 불일치', 404: '경로·메서드 없음', 400: '지원하지 않는 action·매개변수', 503: '에디터 메인 스레드 응답 지연(5초 초과)' }[response.status] ?? '';
    throw new BridgeError(`Unity 브리지 HTTP ${response.status}${reason ? ` (${reason})` : ''}: ${body.message ?? body.error ?? text.slice(0, 300)}`);
  }
  return body;
}

// 화면 표시용 상태. state: no-bridge(파일 없음) | unreachable(응답 없음) | error(응답은 했으나 오류) | connected
export async function unityStatus() {
  const info = bridgeInfo();
  if (!info) return { state: 'no-bridge', detail: '브리지 포트·토큰 파일 없음 (에디터 꺼짐 또는 브리지 미시작)' };
  try {
    const status = await callUnity('status', {}, { timeoutMs: 3000 });
    if (status.status && status.status !== 'ok') return { state: 'error', port: info.port, detail: status.message ?? status.status, status };
    return { state: 'connected', port: info.port, status };
  } catch (error) {
    return { state: error.message.includes('HTTP') ? 'error' : 'unreachable', port: info.port, detail: error.message };
  }
}

// screenshot 응답에서 PNG 경로 찾기 (응답 키 이름이 정해져 있지 않아 .png 로 끝나는 문자열 값을 찾음)
export function findPngPath(value) {
  if (typeof value === 'string') return /\.png$/i.test(value) ? value : null;
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      const found = findPngPath(child);
      if (found) return found;
    }
  }
  return null;
}
