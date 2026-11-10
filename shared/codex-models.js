// 모델·버전과 effort 는 따로 선택하고 저장값은 기존 modelId:effort 형식을 유지한다.
import { latestModelSelection } from './latest-models.js';
export const CODEX_MODELS = [
  { id: 'gpt-6-astra', label: '아스트라 (GPT-6 Astra)' },
  { id: 'gpt-6.1-sol', label: '솔 (GPT-6.1 Sol)' },
  { id: 'gpt-6-luna', label: '루나 (GPT-6 Luna)' },
];
export const CODEX_EFFORTS = [
  { id: 'low', label: 'low' },
  { id: 'medium', label: 'medium' },
  { id: 'high', label: 'high' },
];
export function splitCodexModel(value = '') {
  if (CODEX_EFFORTS.some(({ id }) => id === value)) return { modelId: '', effort: value };
  const [modelId, effort = ''] = value.split(':');
  return { modelId, effort };
}
export function joinCodexModel(modelId, effort) {
  return modelId ? `${modelId}${effort ? `:${effort}` : ''}` : effort;
}
export function codexModelChoices(customIds = []) {
  const models = [...CODEX_MODELS, ...customIds.filter((id) => latestModelSelection('codex', id) === id && !CODEX_MODELS.some((model) => model.id === id)).map((id) => ({ id, label: id }))];
  return [...CODEX_EFFORTS, ...models.flatMap((model) => [model, ...CODEX_EFFORTS.map((effort) => ({
    id: joinCodexModel(model.id, effort.id), label: `${model.label} · ${effort.label}`,
  }))])];
}
