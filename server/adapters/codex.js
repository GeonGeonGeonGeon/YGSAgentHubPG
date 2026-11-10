import { spawn, spawnSync } from 'node:child_process';
import readline from 'node:readline';
import { readCodexUsage } from '../usage.js';
import { estimateCodexCost, readThreadContextTokens, readThreadModel } from '../codex-cost.js';
import { CODEX_EFFORTS } from '../../shared/codex-models.js';
import { injectionField } from '../../shared/prompt-injection.js';

export const id = 'codex';
export const label = 'Codex';
// 모델 선택지는 server/index.js 에서 기본 모델·사용자 모델과 조합한다.
export const models = CODEX_EFFORTS;
const EFFORTS = new Set(models.map((candidate) => candidate.id));
// 모델 값은 '모델ID' 또는 '모델ID:추론강도'. 기본 목록과 설정 codexModelIds 를 server/index.js 에서 조합한다.
const MODEL_ID_PATTERN = /^[a-z0-9][\w.-]{0,63}$/i;
export function parseModel(value) {
  if (!value) return {};
  if (EFFORTS.has(value)) return { effort: value };
  const [modelId, effort] = String(value).split(':');
  if (!MODEL_ID_PATTERN.test(modelId) || (effort !== undefined && !EFFORTS.has(effort))) return {};
  return { modelId, effort };
}
// 셸 명령 출력은 그대로 모델 입력이 되므로 실행 전에 범위를 줄이게 함 (화면 저장용 자르기는 입력량을 줄이지 못함)
const SHELL_OUTPUT_HINT = [
  '## 셸 출력 줄이기',
  '명령 출력은 전부 대화 맥락에 들어가 이후 매 호출마다 다시 처리됩니다.',
  '- 검색은 rg 로 경로·파일 종류를 좁히고(-g, --max-count, -l), node_modules·data·dist 같은 큰 폴더를 빼세요.',
  '- 파일은 필요한 구간만 읽으세요 (예: Get-Content -TotalCount, Select-Object -Skip/-First, sed -n 시작,끝p).',
  '- 빌드·테스트처럼 출력이 긴 명령은 끝부분이나 실패 줄만 보세요 (예: | Select-Object -Last 40, | tail -n 40).',
].join('\n');

const TOOL_RESULT_PREVIEW_CHARS = 2000;

// Codex 는 도구 단위 차단이 없어 샌드박스로 권한 구분. 셸 명령은 모든 등급에서 실행 가능
// edit-and-run 은 샌드박스 해제: Windows 샌드박스(read-only·workspace-write 모두)에서
// node 가 상위 경로 lstat EPERM 으로 실패해 테스트 실행 불가
const SANDBOX_BY_ACCESS = {
  'read-only': 'read-only',
  edit: 'workspace-write',
  'edit-and-run': 'danger-full-access',
};
const DEFAULT_SANDBOX = 'workspace-write';
// 웹 검색은 모델 쪽 도구라 샌드박스 네트워크 제한과 무관. 기본 꺼짐이라 설정 덮어쓰기로 켬
// 설정 키는 Codex 버전에 따라 다를 수 있음. 이 옵션 때문에 실행이 실패하면 AGENTHUB_WEB_SEARCH=off 로 끔
const WEB_SEARCH_ARGS = process.env.AGENTHUB_WEB_SEARCH === 'off' ? [] : ['-c', 'tools.web_search=true'];

// exec resume 는 --sandbox 를 받지 않아 -c 설정 덮어쓰기로 지정
// 시스템 프롬프트 추가 옵션이 없어 첫 턴 프롬프트 앞에 역할 지시 삽입. resume 시 대화 기록에 남아 있음
// webSearch: false 면 웹 검색 도구를 켜지 않음 (도구 정의가 맥락에 실리지 않음. 일반 작업 기본)
// codexNoMcp: true 면 사용자 설정(~/.codex/config.toml)의 MCP 서버를 불러오지 않음 (mcp_servers={})
// 추가 설정: 환경변수 AGENTHUB_CODEX_CONFIG 에 `키=값` 을 `;` 로 이어 쓰면 모든 실행에 -c 로 붙임
// (예: model_verbosity=low;model_reasoning_summary=none, 모델이 지원하지 않는 키면 실행이 실패할 수 있어 기본값은 없음)
const EXTRA_CONFIG_ARGS = (process.env.AGENTHUB_CODEX_CONFIG ?? '').split(';').map((pair) => pair.trim())
  .filter((pair) => /^[\w.]+=[\w.-]+$/.test(pair)).flatMap((pair) => ['-c', pair]);
export function run({ prompt, cwd, resumeId, access, appendSystemPrompt, model, webSearch = true, codexNoMcp = false, onEvent, onExit }) {
  const sandbox = SANDBOX_BY_ACCESS[access] ?? DEFAULT_SANDBOX;
  const args = ['exec', '--json', '--skip-git-repo-check', '-c', `sandbox_mode=${sandbox}`, ...(webSearch ? WEB_SEARCH_ARGS : []), ...(codexNoMcp ? ['-c', 'mcp_servers={}'] : []), ...EXTRA_CONFIG_ARGS];
  const { modelId, effort } = parseModel(model);
  if (modelId) args.push('-c', `model=${modelId}`);
  if (effort) args.push('-c', `model_reasoning_effort=${effort}`);
  if (resumeId) args.push('resume', resumeId);
  args.push('-');

  // npm 전역 설치본은 Windows 에서 .cmd 셸 래퍼라 shell 필요. 인자는 고정값·UUID·검사한 모델 ID 라 셸 해석 영향 없음
  const child = spawn(process.env.CODEX_CMD || 'codex', args, { cwd, windowsHide: true, shell: process.platform === 'win32' });
  const systemText = [appendSystemPrompt, SHELL_OUTPUT_HINT].filter(Boolean).join('\n\n');
  child.stdin.end(resumeId ? prompt : `${systemText}\n\n---\n\n${prompt}`);

  let threadId = resumeId;
  let lastMessage = '';
  const pendingResults = [];
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.type === 'thread.started') threadId = message.thread_id;
    if (message.type === 'item.completed' && message.item.type === 'agent_message') lastMessage = message.item.text;
    for (const event of toEvents(message, { threadId, lastMessage })) {
      if (event.kind === 'result' && event.tokenUsage) pendingResults.push(event);
      else onEvent(event);
    }
  });

  let stderrText = '';
  child.stderr.on('data', (chunk) => (stderrText += chunk));
  child.on('error', (error) => {
    onEvent({ kind: 'error', text: `실행 실패: ${error.message}` });
    onExit(-1);
  });
  child.on('close', async (exitCode) => {
    const model = pendingResults.length ? await readThreadModel(threadId) : null;
    const contextTokens = pendingResults.length ? await readThreadContextTokens(threadId) : null;
    pendingResults.forEach((event, index) => {
      const estimatedCostUsd = estimateCodexCost(model, event.tokenUsage);
      // 로그의 마지막 token_count 는 마지막 응답에만 해당
      onEvent({ ...event, model, ...(estimatedCostUsd != null && { estimatedCostUsd }),
        ...(contextTokens && index === pendingResults.length - 1 && { contextTokens }) });
    });
    if (exitCode !== 0 && stderrText.trim()) onEvent({ kind: 'error', text: stderrText.trim() });
    // rate_limits 는 JSON 출력에 없고 rollout 로그에만 기록됨
    const usage = readCodexUsage();
    if (usage) onEvent({ kind: 'usage', usage });
    onExit(exitCode);
  });

  // 셸 래퍼 아래 실제 codex 프로세스까지 종료하도록 프로세스 트리 단위 종료
  return {
    kill: () => (process.platform === 'win32'
      ? spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
      : child.kill()),
  };
}

export function toEvents(message, { threadId, lastMessage }) {
  switch (message.type) {
    case 'thread.started':
      return [{ kind: 'system', text: `codex thread ${message.thread_id}`, providerSessionId: message.thread_id }];
    case 'item.completed':
      return itemEvents(message.item);
    case 'turn.completed':
      return [{ kind: 'result', text: lastMessage, isError: false, providerSessionId: threadId,
        ...(message.usage && { tokenUsage: {
          inputTokens: message.usage.input_tokens ?? 0,
          cachedInputTokens: message.usage.cached_input_tokens ?? 0,
          outputTokens: message.usage.output_tokens ?? 0,
        } }),
      }];
    case 'turn.failed':
      return [{ kind: 'result', text: message.error?.message ?? 'turn failed', isError: true }];
    case 'error':
      return [{ kind: 'error', text: message.message }];
    default:
      return [];
  }
}

function itemEvents(item) {
  switch (item.type) {
    case 'agent_message':
      return [{ kind: 'text', text: item.text }];
    case 'command_execution':
      return [
        { kind: 'tool', text: `shell ${item.command}` },
        {
          kind: 'tool_result',
          text: (item.aggregated_output ?? '').slice(0, TOOL_RESULT_PREVIEW_CHARS),
          // 잘라 저장했을 때 원래 글자 수 (토큰 행방 차트용)
          ...((item.aggregated_output ?? '').length > TOOL_RESULT_PREVIEW_CHARS && { chars: item.aggregated_output.length }),
          // 잘리기 전 전체 출력에서 찾은 AI 대상 지시문 형태 (shared/prompt-injection.js)
          ...(item.exit_code === 0 && injectionField(item.aggregated_output)),
          isError: item.exit_code !== 0,
        },
      ];
    case 'file_change':
      return [{ kind: 'tool', text: `file_change ${item.changes.map((change) => `${change.kind} ${change.path}`).join(', ')}` }];
    case 'mcp_tool_call':
      // 결과는 따로 저장하지 않지만 출력에 결과가 실려 오면 주입 의심만 호출 기록에 붙임 (없으면 검사할 것 없음)
      return [{ kind: 'tool', text: `mcp ${item.server}.${item.tool}`, ...(item.result != null && injectionField(typeof item.result === 'string' ? item.result : JSON.stringify(item.result))) }];
    case 'web_search':
      return [{ kind: 'tool', text: `web_search ${item.query}` }];
    case 'error':
      return [{ kind: 'error', text: item.message }];
    default:
      return [];
  }
}
