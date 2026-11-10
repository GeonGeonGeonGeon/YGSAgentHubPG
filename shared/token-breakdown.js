// 토큰 행방: 한 세션 기록에서
// (1) 응답별 처리 토큰 (실측: Claude usageBreakdown·Codex tokenUsage, 이 기능 전 기록은 없음)
// (2) 맥락을 차지한 내용 구성 (기록의 글자 수 ÷ CHARS_PER_TOKEN 으로 추정. 시스템 지시문·붙인 안내문·도구 정의는 기록에 없어 빠짐)
// 화면(web/src/TokenFlow.jsx)과 서버(server/insights.js 의 도구 이름)가 같이 씀

// 한글·코드가 섞인 글은 대략 3글자 = 1토큰
export const CHARS_PER_TOKEN = 3;
// 어댑터가 도구 출력을 이 글자 수로 잘라 저장. chars 가 없는 예전 기록에서 이 길이면 실제는 더 큼
const STORED_PREVIEW_CHARS = 2000;
const TOP_OUTPUTS = 8;
const TOP_READS = 8;

// 도구 기록 글자('Read {...}', 'shell npm test', 'mcp server.tool', 'mcp__srv__tool {...}')의 도구 이름
export function toolNameOf(text) {
  const [head = '', second = ''] = String(text ?? '').split(' ', 2);
  if (head === 'mcp') return second || 'mcp';
  const mcp = head.match(/^mcp__[^_]+(?:_[^_]+)*?__(.+)$/);
  return mcp ? mcp[1] : head || '?';
}

const length = (text) => (typeof text === 'string' ? text.length : 0);
export const estimateTokens = (chars) => Math.round(chars / CHARS_PER_TOKEN);

// 응답 한 번의 토큰 분해 { input(캐시 안 된 입력), cacheWrite, cacheRead, output } 또는 null
export function usageOf(event) {
  if (event.usageBreakdown) return { ...event.usageBreakdown };
  if (event.tokenUsage) {
    const { inputTokens = 0, cachedInputTokens = 0, outputTokens = 0 } = event.tokenUsage;
    return { input: Math.max(0, inputTokens - cachedInputTokens), cacheWrite: 0, cacheRead: cachedInputTokens, output: outputTokens };
  }
  return null;
}
export const usageTotal = (usage) => (usage ? usage.input + usage.cacheWrite + usage.cacheRead + usage.output : 0);

function readPathOf(text) {
  const space = String(text ?? '').indexOf(' ');
  try {
    return JSON.parse(text.slice(space + 1)).file_path ?? null;
  } catch {
    return null;
  }
}

// 맥락 급증: 이전 응답보다 SPIKE_MIN_TOKENS 이상, 또는 SPIKE_RATIO_MIN_TOKENS 이상이면서 이전의 SPIKE_RATIO 배 이상 늘어난 응답
export const SPIKE_MIN_TOKENS = 20_000;
const SPIKE_RATIO_MIN_TOKENS = 8_000;
const SPIKE_RATIO = 0.5;
const SPIKE_CAUSES_MAX = 3;

// 작업 AI 대화의 응답별 맥락 크기 변화와 급증 지점. 원인 후보 = 그 응답 구간(직전 작업 AI 응답 뒤 ~ 이 응답)의 큰 도구 출력
// contextTokens 는 응답 마지막 호출의 맥락 크기라 예전 기록에도 있음. 줄어들면 자동 요약(compact)으로 봄
export function contextSpikes(events = []) {
  const points = [];
  let previous = null;
  let outputs = [];
  const toolsById = new Map();
  let lastTool = null;
  for (const event of events) {
    if (event.source) continue;
    if (event.kind === 'tool') {
      lastTool = { name: toolNameOf(event.text), text: event.text };
      if (event.toolUseId) toolsById.set(event.toolUseId, lastTool);
    } else if (event.kind === 'tool_result') {
      const tool = (event.toolUseId && toolsById.get(event.toolUseId)) || lastTool;
      const chars = event.chars ?? length(event.text);
      outputs.push({ name: tool?.name ?? '?', call: tool?.text ?? '', chars, tokens: estimateTokens(chars), truncated: event.chars == null && length(event.text) >= STORED_PREVIEW_CHARS });
    } else if (event.kind === 'result' && event.contextTokens) {
      const before = previous ?? 0;
      const delta = event.contextTokens - before;
      const spike = previous !== null && (delta >= SPIKE_MIN_TOKENS || (delta >= SPIKE_RATIO_MIN_TOKENS && delta >= before * SPIKE_RATIO));
      const causes = [...outputs].sort((a, b) => b.chars - a.chars).slice(0, SPIKE_CAUSES_MAX);
      points.push({
        at: event.at,
        contextTokens: event.contextTokens,
        delta: previous === null ? null : delta,
        spike,
        compacted: previous !== null && delta < 0,
        toolCount: outputs.length,
        outputTokens: outputs.reduce((sum, output) => sum + output.tokens, 0),
        causes: spike ? causes : [],
      });
      previous = event.contextTokens;
      outputs = [];
    }
  }
  return { points, spikes: points.filter((point) => point.spike) };
}

// group: work(작업 AI 대화) | review(검증 AI 의 일회성 턴, source 가 붙은 기록)
export function tokenBreakdown(events = []) {
  const groups = { work: new Map(), review: new Map() };
  const turns = [];
  const outputs = [];
  const reads = new Map();
  const toolsById = new Map();
  let lastTool = null;
  let legacyTruncated = false;
  const add = (group, key, label, chars) => {
    const part = groups[group].get(key) ?? { key, label, chars: 0, count: 0 };
    part.chars += chars;
    part.count += 1;
    groups[group].set(key, part);
  };

  for (const event of events) {
    const group = event.source ? 'review' : 'work';
    if (event.kind === 'user') add(group, 'user', '지시·전달 메시지', length(event.text));
    else if (event.kind === 'text') add(group, 'text', 'AI 답변', length(event.text));
    else if (event.kind === 'tool') {
      const name = toolNameOf(event.text);
      add(group, 'call', '도구 호출 입력', Math.max(0, length(event.text) - name.length - 1));
      lastTool = { name, text: event.text };
      if (event.toolUseId) toolsById.set(event.toolUseId, lastTool);
      if (name === 'Read') {
        const file = readPathOf(event.text);
        if (file) reads.set(file, (reads.get(file) ?? 0) + 1);
      }
    } else if (event.kind === 'tool_result') {
      const tool = (event.toolUseId && toolsById.get(event.toolUseId)) || lastTool;
      const name = tool?.name ?? '?';
      const truncated = event.chars == null && length(event.text) >= STORED_PREVIEW_CHARS;
      legacyTruncated ||= truncated;
      const chars = event.chars ?? length(event.text);
      add(group, `tool:${name}`, `도구 출력 · ${name}`, chars);
      outputs.push({ group, name, call: tool?.text ?? '', chars, truncated, at: event.at });
    } else if (event.kind === 'result') {
      turns.push({ at: event.at, group, source: event.source ?? null, usage: usageOf(event), costUsd: event.turnCostUsd ?? null, contextTokens: event.contextTokens ?? null });
    }
  }

  const summarizeGroup = (map) => {
    const parts = [...map.values()].map((part) => ({ ...part, tokens: estimateTokens(part.chars) })).sort((a, b) => b.chars - a.chars);
    const chars = parts.reduce((sum, part) => sum + part.chars, 0);
    return { parts, chars, tokens: estimateTokens(chars) };
  };
  const measured = turns.filter((turn) => turn.usage);
  const totals = measured.reduce((sum, turn) => ({
    input: sum.input + turn.usage.input,
    cacheWrite: sum.cacheWrite + turn.usage.cacheWrite,
    cacheRead: sum.cacheRead + turn.usage.cacheRead,
    output: sum.output + turn.usage.output,
  }), { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 });
  const lastWorkContext = turns.findLast((turn) => turn.group === 'work' && turn.contextTokens)?.contextTokens ?? null;

  return {
    turns,
    totals,
    measuredTurns: measured.length,
    work: summarizeGroup(groups.work),
    review: summarizeGroup(groups.review),
    lastWorkContext,
    biggestOutputs: outputs.sort((a, b) => b.chars - a.chars).slice(0, TOP_OUTPUTS),
    repeatedReads: [...reads.entries()].filter(([, count]) => count > 1)
      .map(([file, count]) => ({ file, count })).sort((a, b) => b.count - a.count).slice(0, TOP_READS),
    legacyTruncated,
    context: contextSpikes(events),
  };
}
