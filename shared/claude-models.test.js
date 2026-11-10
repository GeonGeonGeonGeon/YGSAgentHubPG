import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeModelChoices, claudeModelArgs, parseClaudeModel } from './claude-models.js';

test('all Claude choices are unique and forward model and effort as separate CLI arguments', () => {
  const choices = claudeModelChoices();
  assert.equal(new Set(choices.map(({ id }) => id)).size, choices.length);
  for (const { id } of choices) {
    const { modelId, effort } = parseClaudeModel(id);
    assert.ok(modelId || effort);
    assert.deepEqual(claudeModelArgs(id), [...(modelId ? ['--model', modelId] : []), ...(effort ? ['--effort', effort] : [])]);
  }
  assert.deepEqual(claudeModelArgs('opus:high'), ['--model', 'opus', '--effort', 'high']);
  assert.deepEqual(claudeModelArgs('medium'), ['--effort', 'medium']);
  assert.deepEqual(claudeModelArgs('claude-sonnet-4-6:max'), ['--model', 'sonnet', '--effort', 'max']);
});

test('legacy aliases, CLI default, invalid and unsupported combinations', () => {
  for (const id of ['sonnet', 'opus', 'haiku']) assert.deepEqual(claudeModelArgs(id), ['--model', id]);
  for (const id of ['', 'opus:invalid', 'opus:high:extra', 'unknown:high']) {
    assert.deepEqual(claudeModelArgs(id), []);
  }
});
