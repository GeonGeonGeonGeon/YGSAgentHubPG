import { spawn } from 'node:child_process';
import os from 'node:os';

export const TITLE_MAX_CHARS = 60;
const SUMMARY_INPUT_MAX_CHARS = 4000;
const SUMMARY_TIMEOUT_MS = 60_000;
// 분야 판단은 작업 생성을 붙잡고 있으므로 짧게
const CLASSIFY_TIMEOUT_MS = 20_000;

// 요약 전 임시 제목
export function fallbackTitle(prompt) {
  return prompt.trim().split('\n')[0].slice(0, TITLE_MAX_CHARS);
}

// 이 길이 이하의 한 줄 요청은 그대로 제목으로 써도 충분해 요약 호출을 생략
const SHORT_PROMPT_MAX_CHARS = 30;
export const needsSummary = (prompt) => {
  const lines = prompt.trim().split('\n').filter((line) => line.trim());
  return lines.length > 1 || (lines[0] ?? '').length > SHORT_PROMPT_MAX_CHARS;
};

// 도구 없이 haiku 에 한 번 묻고 출력 첫 줄을 돌려줌. 실패·시간 초과면 null
function askHaiku(input, timeoutMs) {
  return new Promise((resolve) => {
    const args = ['-p', '--model', 'haiku', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--disable-slash-commands'];
    const child = spawn(process.env.CLAUDE_CMD || 'claude', args, { cwd: os.tmpdir(), windowsHide: true });
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdin.end(input);

    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.on('error', () => resolve(null));
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      const line = output.trim().split('\n')[0]?.trim();
      resolve(exitCode === 0 && line ? line : null);
    });
  });
}

// 작업 내용을 haiku 로 한 줄 요약. 실패하면 null 로 resolve
export async function summarizeTitle(prompt) {
  const line = await askHaiku([
    '아래 작업 요청을 작업 목록에 표시할 제목으로 요약하세요.',
    `조건: 요청과 같은 언어, ${TITLE_MAX_CHARS}자 이내 한 줄, 따옴표·마침표·설명 없이 제목만 출력`,
    '',
    '<request>',
    prompt.slice(0, SUMMARY_INPUT_MAX_CHARS),
    '</request>',
  ].join('\n'), SUMMARY_TIMEOUT_MS);
  const title = line?.replace(/^["'“”]+|["'“”.]+$/g, '').trim();
  return title ? title.slice(0, TITLE_MAX_CHARS) : null;
}

// 작업 분야 '자동': 요청 내용을 보고 haiku 가 분야 목록에서 하나를 고름. 목록에 없는 답·실패면 null (호출한 쪽이 추정 단어로 대신)
export async function classifyCategory(prompt, categories) {
  const choices = categories.map((category) => {
    const name = category.group && !category.label.startsWith(category.group) ? `${category.group} / ${category.label}` : category.label;
    const notes = [category.keywords && `관련 단어: ${category.keywords}`, category.hint && `관련 코드: ${category.hint.slice(0, 200)}`].filter(Boolean).join(' · ');
    return `- ${category.id}: ${name}${notes ? ` (${notes})` : ''}`;
  });
  const line = await askHaiku([
    '아래 작업 요청이 어느 작업 분야에 속하는지 분야 목록에서 하나를 고르세요.',
    '단어가 일치하는지보다 요청이 실제로 다루는 기능·코드가 무엇인지로 판단하고, 어느 분야에도 맞지 않으면 other 를 고르세요.',
    '조건: 고른 분야의 id 하나만 출력 (설명·따옴표 없이)',
    '',
    '<categories>',
    ...choices,
    '</categories>',
    '',
    '<request>',
    prompt.slice(0, SUMMARY_INPUT_MAX_CHARS),
    '</request>',
  ].join('\n'), CLASSIFY_TIMEOUT_MS);
  const id = line?.replace(/[`"'“”.]/g, '').trim();
  return categories.some((category) => category.id === id) ? id : null;
}
