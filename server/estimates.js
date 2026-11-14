// 모델 견적 경매: 새 작업을 맡길 Claude 모델·effort 마다 지난 작업 기록으로 예상 비용·성공률을 내고 가장 나은 쪽을 추천
// 성공 = 완료(실패 0) · Codex 지적이 남은 채 끝나면 0.5
// 사용자가 멈춘 작업·진행 중인 작업은 뺌. 같은 프로젝트·분야 → 같은 프로젝트·목적 → 같은 프로젝트 → 전체 순으로 표본이 충분한 범위를 씀
import path from 'node:path';
import { parseClaudeModel, claudeModelChoices } from '../shared/claude-models.js';
import { normalizeRoleModels } from '../shared/role-models.js';

// 범위를 넓히지 않아도 되는 표본 수, 추천 후보가 되려는 최소 표본 수
const SCOPE_MIN_SAMPLES = 6;
const CANDIDATE_MIN_SAMPLES = 2;
// 가장 높은 성공률과 이만큼 이내면 더 싼 모델을 추천
const SUCCESS_TOLERANCE = 0.05;

const sameProject = (a, b) => path.resolve(a ?? '').toLowerCase() === path.resolve(b ?? '').toLowerCase();

// 모델 값 → 화면 이름 ("opus:high" → "Opus · 최신 · effort high")
function workerModelLabel(value) {
  if (!value) return '기본 모델';
  return claudeModelChoices().find((choice) => choice.id === value)?.label ?? value;
}
function workerModelOf(session) {
  // 예전 { claude } · 새 { main: { provider, model } } 모두 읽음. 견적은 Claude 메인 모델만 셈 (Codex 메인은 'codex:' 를 붙여 따로 묶음)
  const main = normalizeRoleModels(session.options?.models, session.provider).main;
  if (main.provider !== 'claude') return `codex:${main.model}`;
  const value = main.model;
  const parsed = parseClaudeModel(value);
  return parsed.modelId ? (parsed.effort ? `${parsed.modelId}:${parsed.effort}` : parsed.modelId) : parsed.effort ?? value;
}

// 작업 하나의 성공 점수 (0~1) 또는 null(셈에서 뺌)
export function taskOutcome(session) {
  if (session.kind !== 'single' || session.hubTask) return null;
  if (session.status === 'failed') return 0;
  if (session.status !== 'completed') return null;
  return session.codexReview?.verdict === 'issues' ? 0.5 : 1;
}

// 작업 AI 비용 (Codex 검증 비용 session.reviewCostUsd 는 뺌)
const workerCost = (session) => Math.max(0, (session.totalCostUsd ?? 0) - (session.reviewCostUsd ?? 0));

const SCOPES = [
  { id: 'category', label: '같은 프로젝트·분야', match: (session, query) => sameProject(session.project ?? session.cwd, query.project) && session.category === query.category },
  { id: 'purpose', label: '같은 프로젝트·목적', match: (session, query) => sameProject(session.project ?? session.cwd, query.project) && session.purpose === query.purpose },
  { id: 'project', label: '같은 프로젝트', match: (session, query) => sameProject(session.project ?? session.cwd, query.project) },
  { id: 'all', label: '모든 작업', match: () => true },
];

// query: { project, category, purpose }. 반환 { scope, samples, models: [...], recommended }
// models: [{ value, label, samples, successRate(라플라스 보정 0~1), rawRate, avgCostUsd, avgTurns, score }]
export function estimateModels(allSessions, query) {
  const scored = allSessions
    .map((session) => ({ session, outcome: taskOutcome(session) }))
    .filter((item) => item.outcome !== null);
  const scope = SCOPES.find((candidate) => (query.project || candidate.id === 'all')
    && (candidate.id !== 'category' || query.category) && (candidate.id !== 'purpose' || query.purpose)
    && scored.filter((item) => candidate.match(item.session, query)).length >= SCOPE_MIN_SAMPLES) ?? SCOPES.at(-1);
  const inScope = scored.filter((item) => scope.match(item.session, query));
  const groups = new Map();
  for (const item of inScope) {
    const value = workerModelOf(item.session);
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value).push(item);
  }
  const models = [...groups.entries()].map(([value, items]) => {
    const total = items.reduce((sum, item) => sum + item.outcome, 0);
    const cost = items.reduce((sum, item) => sum + workerCost(item.session), 0) / items.length;
    return {
      value,
      label: workerModelLabel(value),
      samples: items.length,
      rawRate: total / items.length,
      successRate: (total + 1) / (items.length + 2),
      avgCostUsd: Math.round(cost * 10000) / 10000,
      avgTurns: Math.round((items.reduce((sum, item) => sum + (item.session.turnCount ?? 0), 0) / items.length) * 10) / 10,
    };
  }).sort((a, b) => b.successRate - a.successRate || a.avgCostUsd - b.avgCostUsd);
  // 추천: 표본이 있는 후보 중 성공률이 가장 높은 쪽과 SUCCESS_TOLERANCE 이내면서 가장 싼 모델
  const candidates = models.filter((model) => model.samples >= CANDIDATE_MIN_SAMPLES);
  const best = Math.max(...candidates.map((model) => model.successRate));
  const recommended = candidates
    .filter((model) => model.successRate >= best - SUCCESS_TOLERANCE)
    .sort((a, b) => a.avgCostUsd - b.avgCostUsd || b.successRate - a.successRate)[0] ?? null;
  return {
    scope: { id: scope.id, label: scope.label },
    samples: inScope.length,
    models,
    recommended: recommended && { value: recommended.value, label: recommended.label, reason: `${scope.label} ${recommended.samples}건 · 성공률 ${Math.round(recommended.successRate * 100)}% · 평균 $${recommended.avgCostUsd.toFixed(2)}` },
  };
}
