// 실패 원클릭 진단: 실패·중단된 작업의 마지막 지시 이후 기록을 haiku 가 읽고 원인 한 줄과 다음 행동(다시 시도·범위 줄이기·지시 보완)을 제안
// 도구·MCP·세션 기록 없이 한 번 호출 (clarify.js 와 같은 방식). 결과는 server/index.js 가 session.failureDiagnosis 로 저장
import { spawn } from 'node:child_process';
import os from 'node:os';

const DIAGNOSIS_TIMEOUT_MS = 60_000;
const LOG_MAX_CHARS = 9000;
const LOG_HEAD_CHARS = 1500;
const CAUSE_MAX_CHARS = 200;
const SUGGESTION_MAX_CHARS = 400;
export const DIAGNOSIS_ACTIONS = ['retry', 'narrow', 'clarify'];

const flat = (text, max) => {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
};

// 마지막 사용자 지시부터 끝까지를 줄 단위 요약으로. 길면 앞(요청)과 뒤(실패 지점)를 남기고 가운데를 뺌
export function failureLog(events, maxChars = LOG_MAX_CHARS) {
  const start = Math.max(0, events.findLastIndex((event) => event.kind === 'user' && !event.injected && event.relay !== 'request'));
  const lines = events.slice(start).map((event) => {
    const who = event.source ? `[${event.source}] ` : '';
    switch (event.kind) {
      case 'user': return `${who}사용자${event.injected ? '(추가 지시)' : ''}: ${flat(event.text, 600)}`;
      case 'text': return `${who}AI: ${flat(event.text, 300)}`;
      case 'tool': return `${who}도구: ${flat(event.text, 200)}`;
      case 'tool_result': return event.isError ? `${who}도구 오류: ${flat(event.text, 400)}` : null;
      case 'error': return `${who}오류: ${flat(event.text, 800)}`;
      case 'result': return `${who}결과${event.isError ? '(오류)' : ''}: ${flat(event.text, 800)}`;
      case 'stage': return `허브: ${flat(event.text, 200)}`;
      default: return null;
    }
  }).filter(Boolean);
  const text = lines.join('\n');
  if (text.length <= maxChars) return text;
  return `${text.slice(0, LOG_HEAD_CHARS)}\n...(가운데 생략)...\n${text.slice(text.length - (maxChars - LOG_HEAD_CHARS))}`;
}

export function diagnosisPrompt({ title = '', status = 'failed', log }) {
  return [
    '당신은 코딩 에이전트 작업이 왜 실패했는지 진단하는 도우미입니다.',
    `아래는 "${title}" 작업이 ${status === 'stopped' ? '중단' : '실패'}로 끝난 실행 기록입니다. 원인 한 줄과 다음 행동 하나를 고르세요.`,
    '다음 행동:',
    '- retry: 사용량 한도·네트워크·일시적 CLI 오류처럼 같은 지시를 다시 보내면 될 때',
    '- narrow: 작업이 너무 커서 헤매거나 같은 시도를 반복하다 시간·비용 한도에 걸렸을 때 (범위를 줄여 다시)',
    '- clarify: 지시가 모호하거나 정보·전제가 틀려 진행할 수 없었을 때 (지시 보완)',
    'suggestion: narrow·clarify 면 사용자가 고쳐 보낼 다음 지시 문장(구체적으로, 200자 이내), retry 면 다시 시도 전에 확인할 점(없으면 빈 문자열).',
    '기록에 없는 내용은 추측하지 말고, 원인을 모르겠으면 cause 에 그렇게 쓰세요.',
    '출력은 JSON 한 개만, 설명·코드펜스 없이: {"cause":"...","action":"retry|narrow|clarify","suggestion":"..."}',
    '',
    '<log>',
    log,
    '</log>',
  ].join('\n');
}

export function parseDiagnosis(output) {
  const text = String(output ?? '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsed;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const cause = flat(parsed?.cause, CAUSE_MAX_CHARS);
  if (!cause) return null;
  return {
    cause,
    action: DIAGNOSIS_ACTIONS.includes(parsed?.action) ? parsed.action : 'retry',
    suggestion: String(parsed?.suggestion ?? '').trim().slice(0, SUGGESTION_MAX_CHARS),
  };
}

// { diagnosis } 또는 { error }
export function diagnoseFailure({ title, status, events }) {
  return new Promise((resolve) => {
    const args = ['-p', '--model', 'haiku', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--disable-slash-commands'];
    const child = spawn(process.env.CLAUDE_CMD || 'claude', args, { cwd: os.tmpdir(), windowsHide: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, DIAGNOSIS_TIMEOUT_MS);
    child.stdin.on('error', () => {});
    child.stdin.end(diagnosisPrompt({ title, status, log: failureLog(events) }));
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.on('error', (error) => { clearTimeout(timer); resolve({ error: `실행 실패: ${error.message}` }); });
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      if (timedOut) return resolve({ error: '시간 초과' });
      const diagnosis = exitCode === 0 ? parseDiagnosis(output) : null;
      resolve(diagnosis ? { diagnosis } : { error: exitCode === 0 ? '응답 형식 오류' : `종료 코드 ${exitCode}` });
    });
  });
}
