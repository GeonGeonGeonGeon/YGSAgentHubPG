import test from 'node:test';
import assert from 'node:assert/strict';
import { CODEX_MODELS, codexModelChoices, joinCodexModel } from './codex-models.js';
import { parseModel } from '../server/adapters/codex.js';
import { latestModelSelection } from './latest-models.js';

test('built-in models and custom models produce unique executable choices', () => {
  const choices = codexModelChoices(['gpt-6.2-astra', 'custom-model']);
  assert.equal(new Set(choices.map(({ id }) => id)).size, choices.length);
  for (const { id } of [...CODEX_MODELS, { id: 'custom-model' }]) {
    assert.ok(choices.some((choice) => choice.id === id));
    assert.deepEqual(parseModel(`${id}:high`), { modelId: id, effort: 'high' });
  }
  for (const { id } of choices) {
    const { modelId = '', effort = '' } = parseModel(id);
    assert.equal(joinCodexModel(modelId, effort), id);
    assert.notDeepEqual(parseModel(id), {});
  }
});

test('separate model and effort preserve legacy defaults and allow independent changes', () => {
  assert.deepEqual(parseModel('low'), { effort: 'low' });
  assert.equal(joinCodexModel('', ''), '');
  assert.equal(joinCodexModel('gpt-6-astra', 'low'), 'gpt-6-astra:low');
  assert.equal(joinCodexModel('gpt-6-luna', ''), 'gpt-6-luna');
  assert.equal(joinCodexModel('', 'high'), 'high');
  assert.deepEqual(parseModel('unknown:invalid'), {});
  assert.equal(latestModelSelection('codex', 'gpt-6-sol:high'), 'gpt-6.2-sol:high');
  assert.equal(latestModelSelection('codex', 'gpt-5.6-sol:medium'), 'gpt-6.2-sol:medium');
  assert.equal(latestModelSelection('codex', 'gpt-6.1-sol:low'), 'gpt-6.2-sol:low');
  assert.equal(latestModelSelection('codex', 'gpt-6-astra:high'), 'gpt-6.2-astra:high');
  assert.equal(latestModelSelection('codex', 'gpt-5.6-terra'), 'gpt-6.1-terra');
  assert.equal(latestModelSelection('codex', 'gpt-5.6-luna:high'), 'gpt-6-luna:high');
  assert.equal(latestModelSelection('codex', 'gpt-6.1-sol-pro:high'), 'gpt-6.1-sol-pro:high');
  assert.ok(!codexModelChoices(['gpt-6-sol', 'gpt-5.6-sol', 'gpt-6.1-sol']).some(({ id }) => /^gpt-(6-sol|5\.6-sol|6\.1-sol)(:|$)/.test(id)));
});
