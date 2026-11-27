// 실행 전 되묻기: 작업 요청에서 결과가 크게 갈리는데 요청만으로 정할 수 없는 점을 haiku 가 객관식 질문(최대 3개)으로 뽑음
// 도구·MCP·세션 기록 없이 한 번 호출 (title.js 와 같은 방식). 실패하면 빈 목록과 이유를 돌려 화면은 그냥 실행함
import { spawn } from 'node:child_process';
import os from 'node:os';

const CLARIFY_TIMEOUT_MS = 45_000;
const PROMPT_MAX_CHARS = 6000;
const CONTEXT_MAX_CHARS = 2000;
export const CLARIFY_MAX_QUESTIONS = 3;
const QUESTION_MAX_CHARS = 200;
const OPTION_MAX_CHARS = 100;
const OPTIONS_MIN = 2;
const OPTIONS_MAX = 4;

// 요청이 길어도 끝에 붙은 [첨부 파일] 목록(web/src/attachments.jsx withAttachments)은 잘리지 않게 본문만 자름
const ATTACHMENT_MARK = '\n\n[첨부 파일]\n';
function clipKeepingAttachments(prompt) {
  const at = prompt.lastIndexOf(ATTACHMENT_MARK);
  if (at < 0) return prompt.slice(0, PROMPT_MAX_CHARS);
  return prompt.slice(0, Math.min(at, PROMPT_MAX_CHARS)) + prompt.slice(at);
}

export function clarifyPrompt({ prompt, project = '', category = '', purpose = '', instructions = '' }) {
  return [
    '당신은 코딩 에이전트에게 작업을 맡기기 직전에 요청을 점검하는 도우미입니다.',
    '아래 요청을 그대로 실행했을 때 결과가 크게 달라질 수 있는데, 요청·맥락만으로는 정할 수 없는 점만 골라 객관식 질문으로 만드세요.',
    `조건: 질문 0~${CLARIFY_MAX_QUESTIONS}개, 질문마다 서로 배타적인 선택지 ${OPTIONS_MIN}~${OPTIONS_MAX}개(짧게, 추천하는 것을 맨 앞에).`,
    '코드를 보면 알 수 있는 사실(파일 위치 등)이나 사소한 취향, 이미 요청에 답이 있는 것은 묻지 마세요. 요청이 충분히 분명하면 빈 배열을 내세요.',
    '"알아서 판단"·"기타" 선택지는 넣지 마세요 (화면이 따로 제공).',
    '요청 끝의 [첨부 파일] 목록은 에이전트가 실행 중에 직접 열어 읽습니다. 첨부가 무엇인지·어떻게 전달할지·내용이 무엇인지는 묻지 마세요.',
    '출력은 JSON 한 개만, 설명·코드펜스 없이: {"questions":[{"question":"...","options":["...","..."]}]}',
    '',
    `<context>\n프로젝트: ${project}\n분야: ${category}\n목적: ${purpose}${instructions ? `\n프로젝트 지침(일부):\n${instructions.slice(0, CONTEXT_MAX_CHARS)}` : ''}\n</context>`,
    '',
    '<request>',
    clipKeepingAttachments(prompt),
    '</request>',
  ].join('\n');
}

// 모델 출력에서 질문 목록만 검사해 꺼냄. 형식이 틀린 질문은 버림
export function parseClarifyOutput(output) {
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
  const clean = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  return (Array.isArray(parsed?.questions) ? parsed.questions : [])
    .map((item) => ({
      question: clean(item?.question, QUESTION_MAX_CHARS),
      options: [...new Set((Array.isArray(item?.options) ? item.options : []).map((option) => clean(option, OPTION_MAX_CHARS)).filter(Boolean))].slice(0, OPTIONS_MAX),
    }))
    .filter((item) => item.question && item.options.length >= OPTIONS_MIN)
    .slice(0, CLARIFY_MAX_QUESTIONS);
}

// haiku 를 도구·MCP·세션 기록 없이 한 번 실행. { output } 또는 { error } (요청 쪼개기 미리보기 split-preview.js 도 씀)
export function runHaikuOnce(text, timeoutMs) {
  return new Promise((resolve) => {
    const args = ['-p', '--model', 'haiku', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--disable-slash-commands'];
    const child = spawn(process.env.CLAUDE_CMD || 'claude', args, { cwd: os.tmpdir(), windowsHide: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.stdin.on('error', () => {});
    child.stdin.end(text);
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.on('error', (error) => { clearTimeout(timer); resolve({ error: `실행 실패: ${error.message}` }); });
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      if (timedOut) return resolve({ error: '시간 초과' });
      resolve(exitCode === 0 ? { output } : { error: `종료 코드 ${exitCode}` });
    });
  });
}

// { questions } 또는 { questions: [], error }
export async function askClarifyingQuestions(input) {
  const { output, error } = await runHaikuOnce(clarifyPrompt(input), CLARIFY_TIMEOUT_MS);
  if (error) return { questions: [], error };
  const questions = parseClarifyOutput(output);
  return questions ? { questions } : { questions: [], error: '응답 형식 오류' };
}
