// 실행 전 요청 쪼개기 미리보기: 큰 요청을 실행 전에 따로 실행할 작업 후보(2~8개)로 나눔. 사용자가 고른 것만 작업이 됨 (화면 SplitPanel.jsx)
// haiku 를 도구·MCP·세션 기록 없이 한 번 (clarify.js 의 runHaikuOnce). 코드를 보지 않고 요청 글만으로 나눔
// 나눌 필요가 없으면 후보 1개 이하 → 화면은 "나누지 않아도 됨" 으로 안내. 실패하면 { tasks: [], error }
import { runHaikuOnce } from './clarify.js';

const SPLIT_TIMEOUT_MS = 60_000;
const PROMPT_MAX_CHARS = 8000;
const CONTEXT_MAX_CHARS = 2000;
export const SPLIT_MAX_TASKS = 8;
const TITLE_MAX_CHARS = 60;
const TASK_PROMPT_MAX_CHARS = 4000;
const KEY_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

export function splitPrompt({ prompt, project = '', category = '', purpose = '', criteria = '', instructions = '' }) {
  return [
    '당신은 코딩 에이전트에게 작업을 맡기기 직전에 큰 요청을 나누는 도우미입니다.',
    `아래 요청을 각각 따로 실행·검증할 수 있는 작업 2~${SPLIT_MAX_TASKS}개로 나누세요. 요청이 이미 작업 하나로 충분하면 작업 1개만 내세요.`,
    '조건:',
    '- 작업마다 결과물이 분명하고(무엇을 만들거나 고치는지), 다른 작업 없이도 요청 글만 읽고 진행할 수 있게 prompt 를 구체적으로 쓰세요.',
    '- 앞 작업의 결과가 있어야 시작할 수 있으면 dependsOnKey 에 그 작업의 key 를 적으세요 (앞에 나온 작업만, 하나만). 없으면 생략.',
    '- 함께 고쳐야 하는 파일·기능은 한 작업에 두세요. 조사·설계만 하는 작업은 그 결과를 쓰는 작업과 합치세요.',
    '- 요청에 없는 일을 새로 만들지 마세요.',
    `- key 는 영문·숫자·-·_ 40자 이내, title 은 ${TITLE_MAX_CHARS}자 이내 한국어.`,
    '출력은 JSON 한 개만, 설명·코드펜스 없이: {"tasks":[{"key":"...","title":"...","prompt":"...","dependsOnKey":"..."}]}',
    '',
    `<context>\n프로젝트: ${project}\n분야: ${category}\n목적: ${purpose}${criteria ? `\n완료 조건: ${criteria}` : ''}${instructions ? `\n프로젝트 지침(일부):\n${instructions.slice(0, CONTEXT_MAX_CHARS)}` : ''}\n</context>`,
    '',
    '<request>',
    prompt.slice(0, PROMPT_MAX_CHARS),
    '</request>',
  ].join('\n');
}

// 모델 출력에서 작업 후보만 검사해 꺼냄. key 가 틀리거나 겹치는 후보·제목/요청이 빈 후보는 버리고,
// 앞에 없는(버려진·뒤에 나온·자기 자신) 선행 key 는 지움 → 선행은 항상 앞 후보라 순환이 없음. 형식이 틀리면 null
export function parseSplitOutput(output) {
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
  if (!Array.isArray(parsed?.tasks)) return null;
  const oneLine = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const tasks = [];
  for (const item of parsed.tasks) {
    const key = typeof item?.key === 'string' ? item.key.trim() : '';
    const title = oneLine(item?.title, TITLE_MAX_CHARS);
    const prompt = typeof item?.prompt === 'string' ? item.prompt.trim().slice(0, TASK_PROMPT_MAX_CHARS) : '';
    if (!KEY_PATTERN.test(key) || tasks.some((task) => task.key === key) || !title || !prompt) continue;
    const dependsOnKey = typeof item?.dependsOnKey === 'string' && tasks.some((task) => task.key === item.dependsOnKey.trim()) ? item.dependsOnKey.trim() : null;
    tasks.push({ key, title, prompt, dependsOnKey });
    if (tasks.length >= SPLIT_MAX_TASKS) break;
  }
  return tasks;
}

// { tasks } 또는 { tasks: [], error }
export async function previewSplit(input) {
  const { output, error } = await runHaikuOnce(splitPrompt(input), SPLIT_TIMEOUT_MS);
  if (error) return { tasks: [], error };
  const tasks = parseSplitOutput(output);
  return tasks ? { tasks } : { tasks: [], error: '응답 형식 오류' };
}
