// 작업 Claude 의 권한 승인용 stdio MCP 서버. claude -p 에 --permission-prompt-tool mcp__agenthub_permission__approve 로 붙음
// 사전 허용 안 된 도구(Bash 등)를 쓰려 하면 CLI 가 이 도구를 부르고, 허브 서버(/api/permissions)에 요청을 올린 뒤
// 사용자가 화면에서 허용·거부할 때까지 기다려 결과를 돌려줌. 서버에 닿지 못하면 거부
// 환경변수: AGENTHUB_PERMISSION_URL(허브 주소), AGENTHUB_PERMISSION_TOKEN(서버 시작마다 바뀌는 비밀값), AGENTHUB_SESSION_ID
import readline from 'node:readline';

const BASE_URL = process.env.AGENTHUB_PERMISSION_URL || 'http://127.0.0.1:4317';
const TOKEN = process.env.AGENTHUB_PERMISSION_TOKEN || '';
const SESSION_ID = process.env.AGENTHUB_SESSION_ID || '';
// 서버가 한 번에 붙잡아 두는 시간보다 조금 길게
const POLL_TIMEOUT_MS = 75_000;

const TOOLS = [{
  name: 'approve',
  description: '허브가 사용자에게 도구 사용 허가를 받는 내부 도구입니다. 직접 호출하지 마세요.',
  inputSchema: {
    type: 'object',
    properties: {
      tool_name: { type: 'string' },
      input: { type: 'object', additionalProperties: true },
      tool_use_id: { type: 'string' },
    },
    required: ['tool_name', 'input'],
  },
}];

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

const decisionText = (decision) => [{ type: 'text', text: JSON.stringify(decision) }];

// 결과 형식: { behavior: 'allow', updatedInput } 또는 { behavior: 'deny', message }
async function approve(args) {
  const input = args?.input && typeof args.input === 'object' ? args.input : {};
  try {
    const { id } = await post('/api/permissions/request', { sessionId: SESSION_ID, toolName: String(args?.tool_name ?? ''), input, toolUseId: args?.tool_use_id });
    for (;;) {
      const { decision, message } = await post(`/api/permissions/${encodeURIComponent(id)}/wait`, {});
      if (decision === 'allow') return decisionText({ behavior: 'allow', updatedInput: input });
      if (decision === 'deny') return decisionText({ behavior: 'deny', message: message || '사용자가 거부했습니다' });
    }
  } catch (error) {
    return decisionText({ behavior: 'deny', message: `허브에서 승인을 받지 못해 거부했습니다: ${error.message}` });
  }
}

async function handle(message) {
  switch (message.method) {
    case 'initialize':
      return { protocolVersion: message.params?.protocolVersion ?? '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'agenthub-permission', version: '1.0.0' } };
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: TOOLS };
    case 'tools/call':
      if (message.params?.name !== 'approve') return { content: [{ type: 'text', text: `알 수 없는 도구: ${message.params?.name}` }], isError: true };
      return { content: await approve(message.params?.arguments) };
    default:
      throw Object.assign(new Error(`지원하지 않는 메서드: ${message.method}`), { code: -32601 });
  }
}

const send = (payload) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...payload })}\n`);

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message.id === undefined || message.id === null) return;
  try {
    send({ id: message.id, result: await handle(message) });
  } catch (error) {
    send({ id: message.id, error: { code: error.code ?? -32603, message: error.message } });
  }
});
