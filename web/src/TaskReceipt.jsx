import React from 'react';
import { CopyButton } from './markdown.jsx';
import { toolNameOf, usageOf } from '../../shared/token-breakdown.js';
import { STATUS_LABELS, formatTokens } from './util.js';

// ── 작업 영수증: 응답(result)마다 토큰·도구·비용을 한 줄씩, 끝에 작업·검증 소계와 합계 ──
// 구간 = 같은 쪽(작업 AI / 검증 AI(event.source)) 의 직전 응답 뒤 첫 기록부터 이 응답까지. 도구 수·걸린 시간은 그 구간 기준
const TOP_TOOLS = 3;
const SEGMENT_KINDS = new Set(['user', 'text', 'tool', 'tool_result', 'result']);

const emptySegment = () => ({ startAt: null, trigger: null, tools: 0, failedTools: 0, toolCounts: new Map() });

export function buildReceipt(events) {
  const lines = [];
  const segments = { work: emptySegment(), review: emptySegment() };
  const counts = { work: 0, review: 0 };
  for (const event of events ?? []) {
    // 검증 요청 메시지(relay: request)는 source 없이 기록되지만 검증 구간의 시작
    const group = event.source || (event.kind === 'user' && event.relay === 'request') ? 'review' : 'work';
    const segment = segments[group];
    // 진행 단계 표시(stage) 같은 서버 기록은 구간 시작으로 보지 않음 (검증 시작 표시가 다음 작업 구간 시간에 섞이지 않게)
    if (!segment.startAt && event.at && SEGMENT_KINDS.has(event.kind)) segment.startAt = event.at;
    if (event.kind === 'user' && group === 'work' && !event.injected) segment.trigger = event.relay ? 'feedback' : 'prompt';
    if (event.kind === 'tool') {
      segment.tools += 1;
      const name = toolNameOf(event.text);
      segment.toolCounts.set(name, (segment.toolCounts.get(name) ?? 0) + 1);
    } else if (event.kind === 'tool_result' && event.isError) segment.failedTools += 1;
    else if (event.kind === 'result') {
      counts[group] += 1;
      lines.push({
        key: event.seq ?? lines.length,
        group,
        label: group === 'review'
          ? `${event.source} ${counts.review}회차`
          : segment.trigger === 'feedback' ? '지적 반영' : '지시 처리',
        startAt: segment.startAt,
        at: event.at,
        model: event.model ?? null,
        usage: usageOf(event),
        costUsd: event.turnCostUsd ?? null,
        estimated: event.estimatedCostUsd != null,
        unpriced: event.turnCostUsd == null,
        isError: Boolean(event.isError),
        tools: segment.tools,
        failedTools: segment.failedTools,
        topTools: [...segment.toolCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP_TOOLS),
        toolKinds: segment.toolCounts.size,
      });
      segments[group] = emptySegment();
    }
  }
  const subtotal = (group) => {
    const list = lines.filter((line) => line.group === group);
    return {
      count: list.length,
      costUsd: list.reduce((sum, line) => sum + (line.costUsd ?? 0), 0),
      tools: list.reduce((sum, line) => sum + line.tools, 0),
      estimated: list.some((line) => line.estimated),
      unpriced: list.filter((line) => line.unpriced).length,
    };
  };
  return { lines, work: subtotal('work'), review: subtotal('review') };
}

const money = (value, estimated) => `${estimated ? '추정 ' : ''}$${value.toFixed(4)}`;
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
const minutesBetween = (start, end) => {
  if (!start || !end) return '';
  const minutes = Math.round((new Date(end) - new Date(start)) / 60_000);
  return minutes < 1 ? '1분 미만' : minutes < 60 ? `${minutes}분` : `${Math.floor(minutes / 60)}시간 ${minutes % 60}분`;
};
const usageText = (usage) => (usage
  ? `입력 ${formatTokens(usage.input)} · 캐시 쓰기 ${formatTokens(usage.cacheWrite)} · 캐시 읽기 ${formatTokens(usage.cacheRead)} · 출력 ${formatTokens(usage.output)}`
  : '토큰 기록 없음');
const toolsText = (line) => (line.tools
  ? `도구 ${line.tools}회 (${line.topTools.map(([name, count]) => `${name} ${count}`).join(', ')}${line.toolKinds > line.topTools.length ? ' 외' : ''})${line.failedTools ? ` · 실패 ${line.failedTools}` : ''}`
  : '도구 없음');
const lineCost = (line) => (line.unpriced ? '금액 없음' : money(line.costUsd, line.estimated));

// 붙여 넣기용 글 영수증
function receiptText(session, receipt) {
  const rule = '─'.repeat(32);
  const rows = receipt.lines.map((line, index) => [
    `${index + 1}. ${line.label}${line.isError ? ' (오류)' : ''} · ${clock(line.startAt)}~${clock(line.at)} (${minutesBetween(line.startAt, line.at)})${line.model ? ` · ${line.model}` : ''}`,
    `   ${usageText(line.usage)}`,
    `   ${toolsText(line)}`,
    `   = ${lineCost(line)}`,
  ].join('\n'));
  const total = receipt.work.costUsd + receipt.review.costUsd;
  return [
    `작업 영수증 · ${session.title}`,
    `발행 ${new Date().toLocaleString()} · 상태 ${STATUS_LABELS[session.status] ?? session.status}`,
    rule,
    ...rows,
    rule,
    `작업 소계 (응답 ${receipt.work.count}) ${money(receipt.work.costUsd, receipt.work.estimated)}`,
    `검증 소계 (응답 ${receipt.review.count}) ${money(receipt.review.costUsd, receipt.review.estimated)}`,
    `합계 ${money(total, receipt.work.estimated || receipt.review.estimated)} · 작업 기록 합계 $${(session.totalCostUsd ?? 0).toFixed(4)}`,
  ].join('\n');
}

export function TaskReceipt({ session }) {
  const receipt = buildReceipt(session.events);
  if (receipt.lines.length === 0) return <p className="form-hint">아직 끝난 응답이 없습니다.</p>;
  const total = receipt.work.costUsd + receipt.review.costUsd;
  const recorded = session.totalCostUsd ?? 0;
  const unpriced = receipt.work.unpriced + receipt.review.unpriced;
  return (
    <div className="receipt">
      <ol className="receipt-lines">
        {receipt.lines.map((line) => (
          <li key={line.key} className={`receipt-line receipt-${line.group}`}>
            <div className="receipt-line-head">
              <span className="receipt-label">{line.label}{line.isError ? ' (오류)' : ''}</span>
              <span className="receipt-cost" title={line.estimated ? 'API 기본 단가 기준 추정 (구독 청구액 아님)' : line.unpriced ? '이 응답은 금액 기록이 없습니다' : 'CLI 보고 금액'}>{lineCost(line)}</span>
            </div>
            <div className="receipt-meta">{clock(line.startAt)}~{clock(line.at)} ({minutesBetween(line.startAt, line.at)}){line.model ? ` · ${line.model}` : ''}</div>
            <div className="receipt-meta">{usageText(line.usage)}</div>
            <div className="receipt-meta">{toolsText(line)}</div>
          </li>
        ))}
      </ol>
      <dl className="receipt-totals">
        <dt>작업 소계 <span className="form-hint">응답 {receipt.work.count} · 도구 {receipt.work.tools}</span></dt><dd>{money(receipt.work.costUsd, receipt.work.estimated)}</dd>
        <dt>검증 소계 <span className="form-hint">응답 {receipt.review.count} · 도구 {receipt.review.tools}</span></dt><dd>{money(receipt.review.costUsd, receipt.review.estimated)}</dd>
        <dt className="receipt-grand">합계</dt><dd className="receipt-grand">{money(total, receipt.work.estimated || receipt.review.estimated)}</dd>
      </dl>
      {(Math.abs(total - recorded) >= 0.0001 || unpriced > 0) && (
        <p className="form-hint">
          {Math.abs(total - recorded) >= 0.0001 && `작업 기록 합계는 $${recorded.toFixed(4)} 입니다(예전 기록 보정·응답 밖 비용 차이). `}
          {unpriced > 0 && `금액 기록이 없는 응답 ${unpriced}개는 합계에서 빠졌습니다.`}
        </p>
      )}
      <CopyButton text={receiptText(session, receipt)} label="영수증 복사" />
    </div>
  );
}
