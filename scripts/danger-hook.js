// Claude Code PreToolUse 훅 (Bash·PowerShell 직전). 승인 없이 모두 사용 모드에서도 되돌리기 어려운 명령(shared/danger-commands.js)은
// 허브 화면에서 확인받음: 허브의 승인 요청 API(/api/permissions, permission-mcp.js 와 같은 흐름)에 올리고 허용·거부를 기다림
// 허브가 --settings 로 붙이고 환경변수로 주소·비밀값·세션을 알려 줌. 허브에 닿지 못하거나 거부하면 도구 실행을 막음
// 환경변수: AGENTHUB_PERMISSION_URL, AGENTHUB_PERMISSION_TOKEN, AGENTHUB_SESSION_ID
import { DANGER_TOOL_PREFIX, dangerReason } from '../shared/danger-commands.js';

const BASE_URL = process.env.AGENTHUB_PERMISSION_URL || 'http://127.0.0.1:4317';
const TOKEN = process.env.AGENTHUB_PERMISSION_TOKEN || '';
const SESSION_ID = process.env.AGENTHUB_SESSION_ID || '';
// 서버가 한 번에 붙잡아 두는 시간(60초)보다 조금 길게
const POLL_TIMEOUT_MS = 75_000;

async function post(pathname, body) {
  const response = await fetch(`${BASE_URL}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-AgentHub-Permission-Token': TOKEN },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
  return data;
}

// 막을 때만 출력. 출력 없이 끝나면 원래 권한 모드대로 실행됨
const deny = (reason) => {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
};

// 테이블 제너레이터(서브에이전트 tablegensa)의 작업 사본 준비 명령은 묻지 않음 (2026-11-12 사용자 요청):
// 맨 앞에서 T 를 임시 폴더 아래 ygsgen_* 로 한 번만 정하고, 지우는 대상이 "$T" 와 그 안쪽뿐이며, 그 밖에 위험 명령이 없을 때만
const TABLEGEN_AGENT = 'tablegensa';
const TABLEGEN_TEMP = /^T=\$\(cygpath -u "\$TEMP"\)\/ygsgen_[\w-]+;/;
// 지우는 대상이 "$T" 하나뿐인 구간만 (뒤에 다른 인자가 붙으면 그대로 두어 위험으로 판별)
const TABLEGEN_CLEANUP = /rm -rf "\$T(\/[\w./-]*)?"(?=\s*(;|&&|\|\||\n|$))/g;
function isTablegenTempCleanup(payload, command) {
  if (payload.agent_type !== TABLEGEN_AGENT || !TABLEGEN_TEMP.test(command)) return false;
  if (command.includes('..') || (command.match(/(^|[;&|\s])T=/g) ?? []).length !== 1 || /\b(for|read)\s+T\b/.test(command)) return false;
  return !dangerReason(command.replace(TABLEGEN_CLEANUP, 'true'));
}

async function main(raw) {
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return;
  }
  const command = payload.tool_input?.command;
  const reason = typeof command === 'string' ? dangerReason(command) : null;
  if (reason && isTablegenTempCleanup(payload, command)) return;
  if (!reason) return;
  try {
    const toolName = `${DANGER_TOOL_PREFIX}${payload.tool_name ?? 'Bash'})`;
    const { id } = await post('/api/permissions/request', { sessionId: SESSION_ID, toolName, input: { command, reason } });
    for (;;) {
      const { decision, message } = await post(`/api/permissions/${encodeURIComponent(id)}/wait`, {});
      if (decision === 'allow') return;
      if (decision === 'deny') return deny(`${reason}: ${message || '사용자가 거부했습니다'}. 다른 방법을 쓰거나 필요한 이유를 보고하세요`);
    }
  } catch (error) {
    deny(`${reason}: 허브에서 확인을 받지 못해 막았습니다 (${error.message})`);
  }
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { raw += chunk; });
process.stdin.on('end', () => { main(raw).catch(() => {}); });
