import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { claudeModelChoices, claudeModelArgs, parseClaudeModel } from '../../shared/claude-models.js';
import { attachDetached, startDetached } from '../detached-run.js';
import { injectionField } from '../../shared/prompt-injection.js';

export const id = 'claude';
export const label = 'Claude';
export const models = claudeModelChoices();
// 모델 값 '모델:effort'·'effort' → { modelId, effort } (Codex 어댑터와 같은 이름, server/index.js 가 역할별 모델의 effort 를 다룰 때 씀)
export const parseModel = parseClaudeModel;

const TOOL_RESULT_PREVIEW_CHARS = 2000;
const FILE_EDIT_TOOLS = 'Edit,Write,NotebookEdit';

// access 는 어댑터 공통 권한 등급. dontAsk 는 사전 허용 외 도구를 묻지 않고 거부, full 은 모든 도구를 승인 없이 허용 (설정 skipPermissions)
const PERMISSION_MODE_BY_ACCESS = { 'read-only': 'dontAsk', edit: 'acceptEdits', 'edit-and-run': 'acceptEdits', full: 'bypassPermissions' };
const DISALLOWED_TOOLS_BY_ACCESS = { 'read-only': [FILE_EDIT_TOOLS, 'Bash'], edit: ['Bash'] };
// 서브에이전트 도구. CLI 버전에 따라 이름이 Task 또는 Agent
const SUBAGENT_TOOLS = ['Task', 'Agent'];
// 비대화(-p) 실행은 사전 허용 안 된 도구를 묻지 못하고 거부하므로 웹 검색을 미리 허용. 읽기 전용이라 모든 등급에 허용
// AGENTHUB_WEB_SEARCH=off 로 끌 수 있음
const WEB_TOOLS = process.env.AGENTHUB_WEB_SEARCH === 'off' ? [] : ['WebSearch', 'WebFetch'];
const ALLOWED_TOOLS_BY_ACCESS = { 'edit-and-run': ['Bash'] };
// 도구 출력은 그대로 맥락이 되어 이후 매 호출마다 다시 처리되므로 CLI 기본값보다 낮게 제한 (환경에 이미 있으면 그 값을 씀)
const OUTPUT_LIMIT_ENV = { MAX_MCP_OUTPUT_TOKENS: '15000', BASH_MAX_OUTPUT_LENGTH: '20000' };
// 실행 중 추가 메시지(liveInput). AGENTHUB_LIVE_INPUT=off 면 예전처럼 프롬프트만 쓰고 stdin 을 바로 닫음
const LIVE_INPUT = process.env.AGENTHUB_LIVE_INPUT !== 'off';
// stream-json 입력의 사용자 메시지 한 줄 (Agent SDK 와 같은 형식)
const userLine = (text) => `${JSON.stringify({ type: 'user', session_id: '', message: { role: 'user', content: text }, parent_tool_use_id: null })}\n`;
// result 직전에 끼워 넣은 메시지가 그 턴에서 처리됐는지 알 수 없으므로, 출력이 이만큼 멈출 때까지 기다린 뒤 stdin 을 닫음
// (CLI 가 다음 턴으로 처리하면 그 사이 출력이 이어지고, 그 턴의 result 에서 다시 판단)
const LIVE_INPUT_SETTLE_MS = 20_000;

// 프롬프트는 stdin 으로 전달. Windows 인자 따옴표 깨짐 방지
// addDirs: 작업 폴더 밖이지만 읽어야 하는 폴더 (첨부파일 보관 폴더)
// noMcp: 사용자·프로젝트 MCP 서버를 하나도 불러오지 않음 (--mcp-config 없이 strict). 도구 정의가 맥락에 실리지 않음
// noSubagents: 서브에이전트 도구를 막음 (호출마다 별도 맥락이라 사용량이 큼)
// maxBudgetUsd: 이번 실행의 비용 상한. 넘으면 CLI 가 실행을 멈춤
// agents: --agents 로 넘길 서브에이전트 정의 { 이름: { description, prompt, tools } } (작업 목적별, server/yulgang.js)
// mcpConfig: --mcp-config 로 더할 MCP 설정 (코드그래프). noMcp 와 함께면 이 설정만 불러옴
// mcpTools: mcpConfig 의 도구 이름. 비대화 실행은 묻지 못하므로 사전 허용
// allowedTools: 그 밖에 사전 허용할 도구 규칙 (허브 대화의 지도 점검 명령 등, server/codegraph.js)
// liveInput: stream-json 입력으로 stdin 을 열어 두고 child.inject(text) 로 실행 중 사용자 메시지를 더 보냄.
// result 가 오면 stdin 을 닫아 프로세스가 끝나게 함. 그 턴 도중에 끼워 넣은 메시지가 있었으면 바로 닫지 않고 출력이
// LIVE_INPUT_SETTLE_MS 동안 멈출 때까지 기다림 (처리 안 된 메시지는 CLI 가 다음 턴으로 처리해 result 가 더 옴)
// permissionPrompt: { name, tool, server } 사전 허용 안 된 도구를 거부하지 않고 이 MCP 도구(server/permission-mcp.js)로 승인받음
//   (--permission-prompt-tool). 승인을 기다리는 동안 MCP 호출이 끊기지 않게 MCP_TOOL_TIMEOUT 을 늘림. read-only 등급(계획 턴)은 쓰지 않음
// snapshot: { dir, hook } 파일 수정 도구 직전에 원본을 보관하는 PreToolUse 훅을 --settings 로 붙임 (server/snapshots.js)
// dangerGuard: { hook, url, token, sessionId } Bash·PowerShell 직전에 위험 명령이면 허브 화면에서 확인받는 PreToolUse 훅 (scripts/danger-hook.js)
// rereadGuard: { hook, stateFile } 이미 읽고 안 바뀐 범위를 다시 Read 하면 "앞서 읽음" 안내로 바꾸는 PreToolUse 훅 (scripts/reread-hook.js)
// outputTrim: { hook } 출력이 길기 쉬운 빌드·테스트 명령을 감싸 앞·오류·끝 줄만 남기는 PreToolUse 훅 (scripts/output-trim-hook.js, 명령을 허용하며 바꾸므로 access 'full' 일 때만)
// syntaxCheck: { hook } .js·.mjs·.cjs 를 고친 직후 node --check 로 문법을 검사해 오류면 Claude 에게 바로 알리는 PostToolUse 훅 (scripts/syntax-check-hook.js)
// noTools: 도구를 하나도 싣지 않음 (--tools "", 한 줄 질문 빠른 경로)
// detached: { dir, onOffset } 있으면 분리 실행 중계(server/detached-run.js) 밑에서 실행해 서버 재시작에도 끊기지 않음 (reattach 로 다시 붙음)
export function run({ prompt, cwd, resumeId, access, appendSystemPrompt, model, noMcp = false, noSubagents = false, maxBudgetUsd, addDirs = [], agents, mcpConfig: baseMcpConfig, mcpTools = [], allowedTools: extraAllowedTools = [], liveInput = false, permissionPrompt, snapshot, dangerGuard, rereadGuard, outputTrim, syntaxCheck, noTools = false, detached, onEvent, onExit }) {
  const live = liveInput && LIVE_INPUT;
  const prompting = Boolean(permissionPrompt) && access !== 'read-only' && access !== 'full';
  const mcpConfig = prompting
    ? { mcpServers: { ...(baseMcpConfig?.mcpServers ?? {}), [permissionPrompt.name]: permissionPrompt.server } }
    : baseMcpConfig;
  // --disable-slash-commands: 스킬 목록이 시스템 프롬프트에 실리지 않음, --exclude-dynamic-system-prompt-sections: 실행마다 바뀌는 부분을 빼 프롬프트 캐시가 잘 맞게 함
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--disable-slash-commands', '--exclude-dynamic-system-prompt-sections', '--permission-mode', PERMISSION_MODE_BY_ACCESS[access] ?? 'acceptEdits'];
  // --replay-user-messages: CLI 가 받은 사용자 메시지를 출력으로 다시 내보내, 끼워 넣은 메시지를 다음 턴으로 집어 들면 바로 출력이 생김
  if (live) args.push('--input-format', 'stream-json', '--replay-user-messages');
  // 승인 도구를 쓰면 Bash 는 막지 않고 승인 대상으로 넘김 (금지 도구는 승인을 묻지 않고 바로 거부되므로)
  const disallowedTools = [...(DISALLOWED_TOOLS_BY_ACCESS[access] ?? []).filter((tool) => !(prompting && tool === 'Bash')), ...(noSubagents ? SUBAGENT_TOOLS : [])];
  if (disallowedTools.length) args.push('--disallowedTools', disallowedTools.join(','));
  args.push(...claudeModelArgs(model));
  if (noMcp) args.push('--strict-mcp-config');
  if (mcpConfig) args.push('--mcp-config', JSON.stringify(mcpConfig));
  if (agents && !noSubagents && Object.keys(agents).length) args.push('--agents', JSON.stringify(agents));
  if (maxBudgetUsd > 0) args.push('--max-budget-usd', String(maxBudgetUsd));
  // 허용 도구는 옵션 하나에 쉼표로 모아 전달 (같은 옵션을 여러 번 쓰면 CLI 버전에 따라 덮어써질 수 있음)
  const allowedTools = [...(ALLOWED_TOOLS_BY_ACCESS[access] ?? []), ...WEB_TOOLS, ...(baseMcpConfig ? mcpTools : []), ...extraAllowedTools];
  if (allowedTools.length) args.push('--allowedTools', allowedTools.join(','));
  if (prompting) args.push('--permission-prompt-tool', permissionPrompt.tool);
  // 훅 명령은 CLI 가 셸로 실행하므로 경로는 / 로, 공백이 있을 수 있어 따옴표로 감쌈
  const hookCommand = (script) => `"${process.execPath.replace(/\\/g, '/')}" "${script.replace(/\\/g, '/')}"`;
  const preToolUse = [
    ...(snapshot?.dir && snapshot.hook ? [{ matcher: 'Edit|Write|MultiEdit|NotebookEdit', hooks: [{ type: 'command', command: hookCommand(snapshot.hook), timeout: 30 }] }] : []),
    // 사용자 확인을 기다리는 동안 끊기지 않게 승인 요청 유효 시간(25분)보다 길게
    ...(dangerGuard?.hook ? [{ matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: hookCommand(dangerGuard.hook), timeout: 26 * 60 }] }] : []),
    ...(rereadGuard?.hook && rereadGuard.stateFile && !noTools ? [{ matcher: 'Read', hooks: [{ type: 'command', command: hookCommand(rereadGuard.hook), timeout: 15 }] }] : []),
    ...(outputTrim?.hook && access === 'full' ? [{ matcher: 'Bash', hooks: [{ type: 'command', command: hookCommand(outputTrim.hook), timeout: 15 }] }] : []),
  ];
  const postToolUse = syntaxCheck?.hook ? [{ matcher: 'Edit|Write|MultiEdit', hooks: [{ type: 'command', command: hookCommand(syntaxCheck.hook), timeout: 20 }] }] : [];
  if (noTools) args.push('--tools', '');
  if ((preToolUse.length || postToolUse.length) && !noTools) {
    args.push('--settings', JSON.stringify({ hooks: { ...(preToolUse.length && { PreToolUse: preToolUse }), ...(postToolUse.length && { PostToolUse: postToolUse }) } }));
  }
  if (appendSystemPrompt) args.push('--append-system-prompt', appendSystemPrompt);
  for (const directory of addDirs) args.push('--add-dir', directory);
  if (resumeId) args.push('--resume', resumeId);

  const env = {
    ...OUTPUT_LIMIT_ENV,
    // 승인을 기다리는 MCP 호출(최대 25분, permissions.js REQUEST_TTL_MS)이 도구 시간 제한에 끊기지 않게
    ...(prompting && { MCP_TOOL_TIMEOUT: String(28 * 60_000) }),
    ...process.env,
    ...(snapshot?.dir && { AGENTHUB_SNAPSHOT_DIR: snapshot.dir }),
    ...(dangerGuard?.hook && { AGENTHUB_PERMISSION_URL: dangerGuard.url, AGENTHUB_PERMISSION_TOKEN: dangerGuard.token, AGENTHUB_SESSION_ID: dangerGuard.sessionId }),
    ...(rereadGuard?.stateFile && { AGENTHUB_REREAD_STATE: rereadGuard.stateFile }),
  };
  const command = process.env.CLAUDE_CMD || 'claude';
  const child = detached?.dir
    ? startDetached({ command, args, cwd, env, dir: detached.dir, onOffset: detached.onOffset })
    : spawn(command, args, { cwd, windowsHide: true, env });
  return wireChild(child, { live, prompt, onEvent, onExit });
}

// 서버 재시작 뒤 분리 실행에 다시 붙음. 요청은 이미 보냈으므로 출력만 offset 뒤부터 이어 읽음 (live: 처음 실행이 실행 중 입력을 받았는지)
export function reattach({ dir, offset = 0, onOffset, live = false, onEvent, onExit }) {
  return wireChild(attachDetached({ dir, offset, onOffset }), { live: live && LIVE_INPUT, prompt: null, onEvent, onExit });
}

// prompt: null 이면 보내지 않음 (다시 붙기)
function wireChild(child, { live, prompt, onEvent, onExit }) {
  // 프로세스가 먼저 끝난 뒤의 쓰기 오류(EPIPE)가 서버를 멈추지 않게
  child.stdin.on('error', () => {});
  // 마지막 result 이후 끼워 넣은 메시지 수, result 뒤 출력이 멈추길 기다리는 타이머
  let injectedSinceResult = 0;
  let settleTimer = null;
  const closeInput = () => {
    clearTimeout(settleTimer);
    settleTimer = null;
    if (!child.stdin.writableEnded) child.stdin.end();
  };
  if (live) {
    if (prompt !== null) child.stdin.write(userLine(prompt));
    // 전달했으면 true. 응답이 끝나 입력을 이미 닫았으면 false (호출한 쪽이 대기열로 돌림)
    child.inject = (text) => {
      if (child.stdin.writableEnded || child.stdin.destroyed) return false;
      child.stdin.write(userLine(text));
      injectedSinceResult += 1;
      return true;
    };
  } else if (prompt !== null) {
    child.stdin.end(prompt);
  }

  // 마지막 모델 호출의 입력+출력 토큰 = 다음 호출이 다시 처리할 대화 맥락 크기. 서브에이전트 호출은 제외
  let contextTokens = 0;
  const handleLine = (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (live && !child.stdin.writableEnded) {
      if (message.type === 'result') {
        if (injectedSinceResult === 0) closeInput();
        else {
          injectedSinceResult = 0;
          clearTimeout(settleTimer);
          settleTimer = setTimeout(closeInput, LIVE_INPUT_SETTLE_MS);
        }
      } else if (settleTimer) {
        // result 뒤에도 출력이 이어지면 다음 턴이 진행 중. 출력이 멈춘 시점부터 다시 셈
        clearTimeout(settleTimer);
        settleTimer = setTimeout(closeInput, LIVE_INPUT_SETTLE_MS);
      }
    }
    const usage = message.type === 'assistant' && !message.parent_tool_use_id && message.message?.usage;
    if (usage) {
      contextTokens = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
        + (usage.cache_read_input_tokens ?? 0) + (usage.output_tokens ?? 0);
    }
    for (const event of toEvents(message)) onEvent(event.kind === 'result' && contextTokens ? { ...event, contextTokens } : event);
  };
  // 분리 실행은 파일에서 읽은 줄을 바로 넘김 (넘긴 위치를 기록해야 다시 붙을 때 이어 읽음)
  if (child.onLines) child.onLines(handleLine);
  else readline.createInterface({ input: child.stdout }).on('line', handleLine);

  let stderrText = '';
  child.stderr.on('data', (chunk) => (stderrText += chunk));
  child.on('error', (error) => {
    onEvent({ kind: 'error', text: `실행 실패: ${error.message}` });
    onExit(-1);
  });
  child.on('close', (exitCode) => {
    clearTimeout(settleTimer);
    if (exitCode !== 0 && stderrText.trim()) onEvent({ kind: 'error', text: stderrText.trim() });
    onExit(exitCode);
  });
  return child;
}

function toEvents(message) {
  switch (message.type) {
    case 'system':
      return message.subtype === 'init'
        ? [{ kind: 'system', text: `model ${message.model}`, providerSessionId: message.session_id }]
        : [];
    case 'assistant':
      return message.message.content.flatMap((block) => {
        if (block.type === 'text') return [{ kind: 'text', text: block.text }];
        // toolUseId: 결과(tool_result)와 짝지어 실패한 도구 호출을 가려내는 데 씀 (server/changes.js)
        if (block.type === 'tool_use') return [{ kind: 'tool', text: `${block.name} ${JSON.stringify(block.input)}`, toolUseId: block.id }];
        return [];
      });
    case 'user':
      return (Array.isArray(message.message.content) ? message.message.content : [])
        .filter((block) => block.type === 'tool_result')
        .map((block) => {
          const text = toolResultText(block.content);
          return {
            kind: 'tool_result',
            text: text.slice(0, TOOL_RESULT_PREVIEW_CHARS),
            // chars: 잘라 저장했을 때 원래 글자 수 (토큰 행방 차트가 맥락에 들어간 실제 크기를 추정)
            ...(text.length > TOOL_RESULT_PREVIEW_CHARS && { chars: text.length }),
            // injection: 잘리기 전 전체 결과에서 찾은 AI 대상 지시문 형태 (shared/prompt-injection.js, 세션 로그 경고)
            ...(!block.is_error && injectionField(text)),
            isError: Boolean(block.is_error),
            toolUseId: block.tool_use_id,
          };
        });
    case 'rate_limit_event': {
      const windows = message.rate_limit_info?.unifiedWindows;
      if (!windows) return [];
      // utilization 은 0~1 비율
      const toWindow = (window) => window && {
        usedPercent: window.utilization * 100,
        resetsAt: new Date(window.resetsAt * 1000).toISOString(),
      };
      return [{
        kind: 'usage',
        usage: { fiveHour: toWindow(windows.five_hour), sevenDay: toWindow(windows.seven_day), observedAt: new Date().toISOString() },
      }];
    }
    case 'result':
      return [{
        kind: 'result',
        text: message.result ?? '',
        isError: Boolean(message.is_error),
        costUsd: message.total_cost_usd,
        providerSessionId: message.session_id,
        // 이번 실행(턴 안 모든 호출 합) 토큰 분해. tokenUsage(Codex)와 이름을 달리해 비용·totalTokens 집계에 섞이지 않게 함
        ...(message.usage && { usageBreakdown: {
          input: message.usage.input_tokens ?? 0,
          cacheWrite: message.usage.cache_creation_input_tokens ?? 0,
          cacheRead: message.usage.cache_read_input_tokens ?? 0,
          output: message.usage.output_tokens ?? 0,
        } }),
      }];
    default:
      return [];
  }
}

function toolResultText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((part) => part.text ?? '').join('\n');
  return '';
}
