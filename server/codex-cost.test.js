import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { estimateCodexCost, readThreadContextTokens, readThreadModel } from './codex-cost.js';
import * as sessions from './sessions.js';

test('cached input is discounted and unknown models remain unpriced', () => {
  const usage = { inputTokens: 1_000_000, cachedInputTokens: 800_000, outputTokens: 100_000 };
  assert.equal(estimateCodexCost('gpt-6.1-sol', usage), 1.48);
  assert.equal(estimateCodexCost('unknown', usage), null);
  assert.equal(estimateCodexCost('gpt-6.1-sol-2026-10-16', usage), 1.48);
  assert.equal(estimateCodexCost('gpt-6.1-sol-20261016', usage), 1.48);
  assert.equal(estimateCodexCost('gpt-6.1-sol-pro', usage), null);
  assert.equal(estimateCodexCost('gpt-5.4-mini-2026-10-16', usage), 0.66);
  assert.equal(estimateCodexCost('gpt-6.1-sol', { ...usage, cachedInputTokens: 2_000_000 }), null);
});

test('Codex per-turn estimates are added without cumulative-cost subtraction', () => {
  const session = sessions.createSession({ provider: 'codex', cwd: '.', title: 'cost test' });
  try {
    sessions.appendEvent(session, { kind: 'result', isError: true }, () => {});
    for (const cost of [2, 3]) sessions.appendEvent(session, { kind: 'result', estimatedCostUsd: cost }, () => {});
    assert.equal(session.totalCostUsd, 5);
    assert.equal(session.events[2].turnCostUsd, 3);
    assert.equal(session.hasEstimatedCost, true);
    assert.equal(session.hasUnpricedUsage, undefined);
    sessions.appendEvent(session, { kind: 'result', tokenUsage: { inputTokens: 10, outputTokens: 2 } }, () => {});
    assert.equal(session.hasUnpricedUsage, true);
    assert.equal(session.totalCostUsd, 5);
  } finally { sessions.deleteSession(session.id); }
});

test('context size is the last call input+output from the latest token_count with info', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'agenthub-ctx-'));
  const file = path.join(root, 'rollout-test-thread-ctx.jsonl');
  const count = (info) => JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info } }) + '\n';
  const usage = (input, output) => ({ total_token_usage: { input_tokens: 4_000_000 }, last_token_usage: { input_tokens: input, output_tokens: output } });
  try {
    await fs.writeFile(file, count(usage(90_000, 500)) + count(usage(114_809, 1_000)) + count(null));
    assert.equal(await readThreadContextTokens('thread-ctx', root), 115_809);
    assert.equal(await readThreadContextTokens('../invalid', root), null);
  } finally {
    await fs.unlink(file).catch(() => {});
    await fs.rmdir(root);
  }
});

test('thread lookup reads across chunks and sees model changes on cached paths', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'agenthub-cost-'));
  const file = path.join(root, 'rollout-test-thread-123.jsonl');
  const context = (model) => JSON.stringify({ type: 'turn_context', payload: { model } }) + '\n';
  try {
    await fs.writeFile(file, context('gpt-5.4') + JSON.stringify({ text: 'x'.repeat(70_000) }) + '\n');
    assert.equal(await readThreadModel('thread-123', root), 'gpt-5.4');
    await fs.appendFile(file, context('gpt-6.1-sol') + '{"unfinished":');
    assert.equal(await readThreadModel('thread-123', root), 'gpt-6.1-sol');
    await fs.appendFile(file, 'x'.repeat(2 * 1024 * 1024));
    assert.equal(await readThreadModel('thread-123', root), null);
    assert.equal(await readThreadModel('../invalid', root), null);
  } finally {
    await fs.unlink(file).catch(() => {});
    await fs.rmdir(root);
  }
});
