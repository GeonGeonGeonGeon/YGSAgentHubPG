// 레시피(다단계 흐름 저장): 조사 → 수정 → 회귀 테스트 → 커밋 같은 흐름을 설정에 저장해 두고,
// 실행하면 단계마다 작업을 하나씩 만들어 앞 단계를 선행 작업(dependsOn)으로 걸어 차례로 실행 (server/index.js /api/recipes/:id/run)
// 각 단계는 시작할 때 앞 단계 작업의 마지막 보고를 요청 앞에 붙여 받음 (recipeContext)
import { randomUUID } from 'node:crypto';
import { lastWorkerResult } from '../shared/questions.js';

export const RECIPES_MAX = 20;
export const RECIPE_STEPS_MAX = 8;
const NAME_MAX_CHARS = 40;
const PROMPT_MAX_CHARS = 4000;
const PREVIOUS_REPORT_MAX_CHARS = 3000;

// {goal} 자리에 실행할 때 적은 목표가 들어감 (없으면 요청 맨 앞에 목표를 붙임)
export const DEFAULT_RECIPES = [{
  id: 'investigate-fix-test-commit',
  name: '조사 → 수정 → 회귀 테스트 → 커밋',
  steps: [
    { title: '조사', prompt: '목표: {goal}\n\n관련 코드를 읽고 원인·관련 파일·수정 방향·위험 요소를 조사해 보고하세요. 이 단계에서는 파일을 고치지 마세요.' },
    { title: '수정', prompt: '목표: {goal}\n\n앞 단계 조사 결과를 바탕으로 수정하세요.' },
    { title: '회귀 테스트', prompt: '목표: {goal}\n\n앞 단계의 수정이 기존 동작을 깨지 않는지 관련 테스트·확인을 실행하고, 문제가 있으면 고치세요.' },
    { title: '커밋', prompt: '목표: {goal}\n\n앞 단계까지의 변경을 확인하고, git 저장소면 이번 목표의 변경만 골라 알맞은 메시지로 커밋하세요. push 는 하지 마세요. git 저장소가 아니면 커밋하지 말고 변경 파일 목록만 보고하세요.' },
  ],
}];

const text = (value, maxChars) => (typeof value === 'string' ? value.trim().slice(0, maxChars) : '');

export function sanitizeRecipes(recipes) {
  return (Array.isArray(recipes) ? recipes : []).slice(0, RECIPES_MAX).map((recipe) => {
    const steps = (Array.isArray(recipe?.steps) ? recipe.steps : []).slice(0, RECIPE_STEPS_MAX)
      .map((step) => ({ title: text(step?.title, NAME_MAX_CHARS), prompt: text(step?.prompt, PROMPT_MAX_CHARS) }))
      .filter((step) => step.prompt);
    return { id: text(recipe?.id, 64) || randomUUID(), name: text(recipe?.name, NAME_MAX_CHARS) || '이름 없는 레시피', steps };
  }).filter((recipe) => recipe.steps.length);
}

// 단계 요청: {goal} 을 목표로 바꿈. 자리 표시가 없으면 목표를 앞에 붙임
export function stepPrompt(step, goal) {
  const trimmedGoal = String(goal ?? '').trim();
  if (step.prompt.includes('{goal}')) return step.prompt.replaceAll('{goal}', trimmedGoal || '(목표 없음)');
  return trimmedGoal ? `목표: ${trimmedGoal}\n\n${step.prompt}` : step.prompt;
}

export function stepTitle(recipe, index) {
  const step = recipe.steps[index];
  return `[${recipe.name}] ${index + 1}/${recipe.steps.length} ${step.title || '단계'}`.slice(0, 60);
}

// 앞 단계 작업의 마지막 보고를 이번 단계 요청에 붙일 글 (앞 단계가 없거나 보고가 없으면 '')
export function recipeContext(session, getSession) {
  const info = session.recipe;
  if (!info?.previousId) return '';
  const previous = getSession(info.previousId);
  const report = lastWorkerResult(previous?.events)?.text?.trim();
  if (!report) return '';
  const clipped = report.length > PREVIOUS_REPORT_MAX_CHARS ? `${report.slice(0, PREVIOUS_REPORT_MAX_CHARS)}\n...(이하 생략)` : report;
  return `[레시피 "${info.name}" 앞 단계(${info.step - 1}/${info.total}) 작업의 보고]\n${clipped}`;
}
