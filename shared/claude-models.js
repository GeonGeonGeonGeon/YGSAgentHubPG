// Opus → Sonnet → Haiku 계열별 최신 별칭만 제공한다. 표시 이름은 별칭이 가리키는 버전 (2026-11-19 기준 5.5, 새 버전이 나오면 label 만 바꿈)
import { latestModelSelection } from './latest-models.js';
const ALL_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const CLAUDE_MODELS = [
  { id: 'opus', label: 'Opus 5.5', efforts: ALL_EFFORTS },
  { id: 'sonnet', label: 'Sonnet 5.5', efforts: ALL_EFFORTS },
  { id: 'haiku', label: 'Haiku 5.5', efforts: ALL_EFFORTS },
];
export function claudeModelChoices() {
  return [...ALL_EFFORTS.map((id) => ({ id, label: `기본 모델 · effort ${id}` })), ...CLAUDE_MODELS.flatMap(({ id, label, efforts }) => [
    { id, label: `${label} · 기본 effort` },
    ...efforts.map((effort) => ({ id: `${id}:${effort}`, label: `${label} · effort ${effort}` })),
  ])];
}
export function parseClaudeModel(value) {
  if (!value) return {};
  if (ALL_EFFORTS.includes(value)) return { effort: value };
  const [modelId, effort, extra] = latestModelSelection('claude', String(value)).split(':');
  const model = CLAUDE_MODELS.find(({ id }) => id === modelId);
  if (!model || extra !== undefined || (effort !== undefined && !model.efforts.includes(effort))) return {};
  return { modelId, ...(effort ? { effort } : {}) };
}
export function claudeModelArgs(value) {
  const { modelId, effort } = parseClaudeModel(value);
  return [...(modelId ? ['--model', modelId] : []), ...(effort ? ['--effort', effort] : [])];
}
