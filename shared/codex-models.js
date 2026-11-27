// 모델·버전과 effort 는 따로 선택하고 저장값은 기존 modelId:effort 형식을 유지한다.
import { CODEX_LATEST_BY_FAMILY, latestModelSelection } from './latest-models.js';
export const CODEX_MODELS = [
  { id: CODEX_LATEST_BY_FAMILY.sol, label: '솔 (GPT-6.2 Sol)' },
  { id: CODEX_LATEST_BY_FAMILY.astra, label: '아스트라 (GPT-6.2 Astra)' },
  { id: CODEX_LATEST_BY_FAMILY.terra, label: '테라 (GPT-6.1 Terra)' },
  { id: CODEX_LATEST_BY_FAMILY.luna, label: '루나 (GPT-6 Luna)' },
];
export const CODEX_EFFORTS = [
  { id: 'low', label: 'low' },
  { id: 'medium', label: 'medium' },
  { id: 'high', label: 'high' },
];
export function joinCodexModel(modelId, effort) {
  return modelId ? `${modelId}${effort ? `:${effort}` : ''}` : effort;
}
export function codexModelChoices(customIds = []) {
  const models = [...CODEX_MODELS, ...customIds.filter((id) => latestModelSelection('codex', id) === id && !CODEX_MODELS.some((model) => model.id === id)).map((id) => ({ id, label: id }))];
  return [...CODEX_EFFORTS, ...models.flatMap((model) => [model, ...CODEX_EFFORTS.map((effort) => ({
    id: joinCodexModel(model.id, effort.id), label: `${model.label} · ${effort.label}`,
  }))])];
}
