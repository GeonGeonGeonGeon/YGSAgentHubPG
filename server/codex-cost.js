import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// USD / 1M tokens, Standard short-context rates, checked 2026-10-16.
// https://developers.openai.com/api/docs/pricing and /models/<model>
const RATES = {
  'gpt-6.1-sol': [2, 0.1, 10],
  'gpt-6-sol': [2, 0.2, 10],
  'gpt-6-astra': [10, 1, 50],
  'gpt-6-luna': [0.1, 0.01, 0.5],
  'gpt-5.6-sol': [4, 0.4, 20],
  'gpt-5.5': [5, 0.5, 30],
  'gpt-5.4': [2.5, 0.25, 15],
  'gpt-5.4-mini': [0.75, 0.075, 4.5],
  'gpt-5.3-codex': [1.75, 0.175, 14],
};

export function estimateCodexCost(model, usage) {
  // Only dated snapshots inherit a rate; arbitrary suffixes (e.g. -pro) may have different prices.
  const base = typeof model === 'string' ? model.replace(/-\d{4}-?\d{2}-?\d{2}$/, '') : model;
  const rates = RATES[base];
  if (!rates || !usage) return null;
  const { inputTokens, cachedInputTokens, outputTokens } = usage;
  if (![inputTokens, cachedInputTokens, outputTokens].every((n) => Number.isFinite(n) && n >= 0)
    || cachedInputTokens > inputTokens) return null;
  return ((inputTokens - cachedInputTokens) * rates[0] + cachedInputTokens * rates[1] + outputTokens * rates[2]) / 1e6;
}

const threadFiles = new Map();
const MAX_MODEL_SCAN_BYTES = 2 * 1024 * 1024;

const defaultRoot = () => path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');

// Cache file paths, but re-read the tail so model changes on resumed threads remain visible.
export function readThreadModel(threadId, root = defaultRoot()) {
  return scanThreadTail(threadId, root, '"turn_context"', (entry) => (entry.type === 'turn_context' ? entry.payload?.model : null));
}

// 마지막 모델 호출 한 번의 입력+출력 토큰 = 다음 호출이 다시 처리할 맥락 크기 (Claude 의 contextTokens 와 같은 의미)
// turn.completed 의 usage 는 턴 안 모든 호출의 합이라 맥락 크기가 아님
export function readThreadContextTokens(threadId, root = defaultRoot()) {
  return scanThreadTail(threadId, root, '"token_count"', (entry) => {
    const last = entry.type === 'event_msg' && entry.payload?.type === 'token_count' ? entry.payload.info?.last_token_usage : null;
    const total = (last?.input_tokens ?? 0) + (last?.output_tokens ?? 0);
    return total > 0 ? total : null;
  });
}

// rollout 끝에서 앞으로 읽으며 needle 이 든 줄 중 pick 이 처음 값을 돌려주는 것을 찾음
async function scanThreadTail(threadId, root, needle, pick) {
  if (!/^[a-zA-Z0-9-]+$/.test(threadId ?? '')) return null;
  const key = `${root}:${threadId}`;
  let handle;
  try {
    let file = threadFiles.get(key);
    if (!file) {
      const files = await fs.promises.readdir(root, { recursive: true });
      const relative = files.find((name) => path.basename(name).endsWith(`-${threadId}.jsonl`));
      if (!relative) return null;
      file = path.join(root, relative);
      if (threadFiles.size >= 1000) threadFiles.delete(threadFiles.keys().next().value);
      threadFiles.set(key, file);
    }
    handle = await fs.promises.open(file, 'r');
    const { size } = await handle.stat();
    let position = size;
    const lowerBound = Math.max(0, size - MAX_MODEL_SCAN_BYTES);
    let suffix = Buffer.alloc(0);
    while (position > lowerBound) {
      const length = Math.min(64 * 1024, position - lowerBound);
      position -= length;
      const chunk = Buffer.alloc(length);
      const { bytesRead } = await handle.read(chunk, 0, length, position);
      const combined = Buffer.concat([chunk.subarray(0, bytesRead), suffix]);
      const firstNewline = combined.indexOf(10);
      if (position > 0 && firstNewline < 0) { suffix = combined; continue; }
      const start = position === 0 ? 0 : firstNewline + 1;
      const lines = combined.subarray(start).toString('utf8').split('\n');
      for (let index = lines.length - 1; index >= 0; index--) {
        if (!lines[index].includes(needle)) continue;
        try {
          const found = pick(JSON.parse(lines[index]));
          if (found) return found;
        } catch { /* incomplete rollout line */ }
      }
      suffix = position === 0 ? Buffer.alloc(0) : combined.subarray(0, firstNewline + 1);
    }
    return null;
  } catch {
    threadFiles.delete(key);
    return null;
  } finally { await handle?.close().catch(() => {}); }
}
