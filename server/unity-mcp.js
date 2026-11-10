// YulGangS Unity 에디터 조회용 stdio MCP 서버. Claude 실행에 --mcp-config 로 붙음 (server/yulgang.js 의 unityMcpConfig)
// 표준 입출력으로 줄 단위 JSON-RPC 를 주고받음. 실제 조회는 unity-bridge.js 가 McpBridge(/exec)에 요청
import fs from 'node:fs';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { READ_ACTIONS, callUnity, findPngPath, isBridgeFailure } from './unity-bridge.js';
import { READY_WAIT_MS, batchStatus, startBatch, stopBatch } from './unity-batch.js';
import { RUN_TOOL_DESCRIPTION, runScratch } from './unity-scratch.js';
import { recordRun, saveTest } from './unity-tests.js';

const RESULT_MAX_CHARS = 20_000;
// screenshot 은 이미지로 돌려주는 unity_screenshot 에서만
const EXEC_ACTIONS = READ_ACTIONS.filter((action) => action !== 'screenshot');
const SCREENSHOT_MAX_BYTES = 5 * 1024 * 1024;

const TOOLS = [
  {
    name: 'unity_exec',
    description: [
      '켜져 있는 YulGangS Unity 에디터를 조회합니다 (조회 전용, 플레이·메뉴·코드 실행 불가).',
      'action 과 params 예: status · runtime_state · console_get(최근 50개) · scenes · get_selected · get_selected_asset',
      '· get_overrides · get_hierarchy{path,maxDepth≤6} · get_children{path} · find_asset{query,type} · find_references{query,limit≤20}',
      '· search{query,limit≤20} · search_type{typeName,limit≤20} · get_tags_layers · scene_summary · collider_summary · navmesh_summary',
      '· component_summary{componentFilter,componentLimit≤20} · inspect{componentFilter,fieldLimit≤30,stringLimit≤300}. 스크린샷은 unity_screenshot 사용',
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: EXEC_ACTIONS },
        params: { type: 'object', description: 'action 매개변수', additionalProperties: true },
      },
      required: ['action'],
    },
  },
  {
    name: 'unity_screenshot',
    description: 'Unity 에디터의 Game 또는 Scene 뷰를 캡처해 이미지로 돌려줍니다.',
    inputSchema: {
      type: 'object',
      properties: {
        view: { type: 'string', enum: ['game', 'scene'] },
        maxWidth: { type: 'integer', minimum: 320, maximum: 1920, description: '기본 960' },
      },
    },
  },
  {
    name: 'unity_run',
    description: RUN_TOOL_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'IEnumerator Run() 본문 C#' },
        usings: { type: 'array', items: { type: 'string' }, description: '추가 using (예: Shinzi)' },
        timeoutSeconds: { type: 'integer', minimum: 5, maximum: 600, description: '기본 120' },
        saveAs: { type: 'string', description: '통과(pass)하면 이 이름으로 허브의 회귀 테스트 모음에 저장 (같은 이름이면 덮어씀). 나중에 다시 확인할 가치가 있는 검증만' },
      },
      required: ['code'],
    },
  },
  {
    name: 'unity_batch',
    description: [
      'Unity 에디터가 꺼져 있을 때(unity_exec 가 브리지 없음 오류) YulGangS 를 화면 없는 백그라운드 에디터(-batchmode)로 띄우거나 멈춥니다.',
      'start 는 브리지가 연결될 때까지 기다립니다 (보통 1~3분, 최대 8분). 띄운 뒤에는 unity_exec·unity_run·unity_screenshot 을 그대로 씁니다.',
      '사람이 에디터를 켜 둔 상태면 start 가 거부되니 그 에디터를 그대로 쓰세요. 실행 중에는 사람이 에디터를 열 수 없으므로 직접 띄웠다면 다 쓴 뒤 stop 하세요.',
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['start', 'stop', 'status'] },
        scene: { type: 'string', description: 'start 때 처음 열 씬 경로 (예: Assets/Scenes/Title.unity). 없으면 열려 있던 씬 또는 빌드 설정 첫 씬' },
      },
      required: ['action'],
    },
  },
];

const clip = (text) => (text.length > RESULT_MAX_CHARS ? `${text.slice(0, RESULT_MAX_CHARS)}\n...(이하 생략)` : text);
const textContent = (value) => [{ type: 'text', text: clip(typeof value === 'string' ? value : JSON.stringify(value, null, 1)) }];

// HTTP 200 의 status: error·busy 도 도구 오류로 표시
const withStatus = (result, content) => (isBridgeFailure(result) ? { content, isError: true } : { content });

async function callTool(name, args = {}) {
  if (name === 'unity_exec') {
    if (!EXEC_ACTIONS.includes(args.action)) throw new Error(`지원하지 않는 action: ${args.action}`);
    const result = await callUnity(args.action, args.params ?? {});
    return withStatus(result, textContent(result));
  }
  if (name === 'unity_screenshot') {
    const result = await callUnity('screenshot', { view: args.view === 'scene' ? 'scene' : 'game', maxWidth: args.maxWidth ?? 960 }, { timeoutMs: 20_000 });
    const pngPath = findPngPath(result);
    const content = textContent(result);
    if (isBridgeFailure(result)) return withStatus(result, content);
    if (pngPath && fs.existsSync(pngPath) && fs.statSync(pngPath).size <= SCREENSHOT_MAX_BYTES) {
      content.push({ type: 'image', data: fs.readFileSync(pngPath).toString('base64'), mimeType: 'image/png' });
    }
    return withStatus(result, content);
  }
  if (name === 'unity_run') {
    const result = await runScratch(args);
    let saved = null;
    if (typeof args.saveAs === 'string' && args.saveAs.trim() && result.result === 'pass') {
      try {
        const test = saveTest({ name: args.saveAs, code: args.code, usings: args.usings, timeoutSeconds: args.timeoutSeconds });
        recordRun(test.id, result);
        saved = `회귀 테스트 모음에 "${test.name}" 으로 저장했습니다`;
      } catch (error) {
        saved = `회귀 테스트 저장 실패: ${error.message}`;
      }
    }
    return withStatus(result, [{ type: 'text', text: clip(JSON.stringify(saved ? { ...result, saved } : result)) }]);
  }
  if (name === 'unity_batch') {
    const result = args.action === 'start' ? await startBatch({ scene: args.scene, wait: READY_WAIT_MS })
      : args.action === 'stop' ? await stopBatch()
        : await batchStatus();
    return withStatus(result, textContent(result));
  }
  throw new Error(`알 수 없는 도구: ${name}`);
}

async function handle(message) {
  switch (message.method) {
    case 'initialize':
      return {
        protocolVersion: message.params?.protocolVersion ?? '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'yulgang-unity', version: '1.0.0' },
      };
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: TOOLS };
    case 'tools/call':
      try {
        return await callTool(message.params?.name, message.params?.arguments);
      } catch (error) {
        return { content: textContent(error.message), isError: true };
      }
    default:
      throw Object.assign(new Error(`지원하지 않는 메서드: ${message.method}`), { code: -32601 });
  }
}

const send = (payload) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...payload })}\n`);

// 진단용 기록: 요청 메서드·도구·action 과 결과 요지 (data/unity-mcp.log, 1MB 넘으면 비우고 다시 씀)
const LOG_FILE = fileURLToPath(new URL('../data/unity-mcp.log', import.meta.url));
const LOG_MAX_BYTES = 1024 * 1024;
function log(text) {
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > LOG_MAX_BYTES) fs.writeFileSync(LOG_FILE, '');
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} [${process.pid}] ${text}\n`);
  } catch {
    // 기록 실패는 무시
  }
}
log('시작');

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  // id 가 없으면 알림(notifications/initialized 등)이라 응답하지 않음
  const call = message.method === 'tools/call' ? ` ${message.params?.name} ${message.params?.arguments?.action ?? message.params?.arguments?.view ?? ''}` : '';
  log(`← ${message.method}${call}`);
  if (message.id === undefined || message.id === null) return;
  try {
    const result = await handle(message);
    send({ id: message.id, result });
    log(`→ ${message.method}${call} ${result.isError ? `오류: ${result.content?.[0]?.text?.slice(0, 200)}` : '성공'}`);
  } catch (error) {
    send({ id: message.id, error: { code: error.code ?? -32603, message: error.message } });
    log(`→ ${message.method} 실패: ${error.message}`);
  }
});
