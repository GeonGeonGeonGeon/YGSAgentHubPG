import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateModels } from './estimates.js';

const task = (id, { model = 'sonnet', status = 'completed', category = 'ui', cost = 1 } = {}) => ({
  id, kind: 'single', status, title: `작업 ${id}`, project: 'C:/proj', category, purpose: 'feature', totalCostUsd: cost, reviewCostUsd: 0.1, turnCount: 2,
  options: { models: { claude: model } }, codexReview: { verdict: 'pass' }, events: [],
});

test('estimate recommends the cheaper model within the success tolerance', () => {
  const sessions = [
    ...['1', '2', '3', '4'].map((n) => task(`o${n}`, { model: 'opus:high', cost: 3 })),
    ...['1', '2', '3', '4'].map((n) => task(`s${n}`, { model: 'sonnet', cost: 1 })),
    task('f1', { model: 'haiku', status: 'failed', cost: 0.2 }),
    task('f2', { model: 'haiku', status: 'failed', cost: 0.2 }),
  ];
  const estimate = estimateModels(sessions, { project: 'C:/proj', category: 'ui', purpose: 'feature' });
  assert.equal(estimate.scope.id, 'category');
  assert.equal(estimate.recommended.value, 'sonnet');
  assert.equal(estimate.models.find((model) => model.value === 'haiku').rawRate, 0);
  assert.equal(estimate.models.find((model) => model.value === 'sonnet').label, 'Sonnet · 최신 · 기본 effort');
});
