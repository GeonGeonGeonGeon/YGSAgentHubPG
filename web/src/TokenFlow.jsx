import React, { useMemo } from 'react';
import { CHARS_PER_TOKEN, SPIKE_MIN_TOKENS, tokenBreakdown, usageTotal } from '../../shared/token-breakdown.js';
import { describeTool, formatTokens } from './util.js';

// 응답별 처리 토큰의 색 구분 (styles.css 의 .token-usage-* 와 같은 순서)
const USAGE_PARTS = [
  ['cacheRead', '캐시 읽기'],
  ['cacheWrite', '캐시 쓰기'],
  ['input', '새 입력'],
  ['output', '출력'],
];
const PART_COLORS = ['#5b8def', '#e0a03a', '#9b6bd6', '#3fa37a', '#d65b7a', '#4bb3c4', '#a3a33f', '#8c8c8c'];

function CompositionBar({ title, group, extra }) {
  const parts = [...group.parts, ...(extra ? [extra] : [])];
  const totalTokens = parts.reduce((sum, part) => sum + part.tokens, 0);
  if (!totalTokens) return null;
  return (
    <div className="token-composition">
      <div className="token-composition-head">{title} <span className="form-hint">약 {formatTokens(totalTokens)} 토큰</span></div>
      <div className="token-stack" role="img" aria-label={`${title} 구성`}>
        {parts.map((part, index) => (
          <span
            key={part.key}
            className="token-stack-part"
            style={{ flexGrow: part.tokens, background: PART_COLORS[index % PART_COLORS.length] }}
            title={`${part.label}: 약 ${formatTokens(part.tokens)} 토큰 (${part.count ?? 1}건)`}
          />
        ))}
      </div>
      <ul className="token-legend">
        {parts.slice(0, 8).map((part, index) => (
          <li key={part.key}>
            <span className="token-swatch" style={{ background: PART_COLORS[index % PART_COLORS.length] }} aria-hidden="true" />
            {part.label} <b>{Math.round((part.tokens / totalTokens) * 100)}%</b> <span className="form-hint">{formatTokens(part.tokens)}{part.count ? ` · ${part.count}건` : ''}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const signed = (value) => `${value >= 0 ? '+' : '−'}${formatTokens(Math.abs(value))}`;

// 작업 AI 응답별 맥락 크기 막대(급증 빨강·자동 요약 노랑)와 급증 지점별 원인 후보(그 응답 구간의 큰 도구 출력)
function ContextSpikes({ context }) {
  const { points, spikes } = context;
  if (points.length < 2) return null;
  const max = Math.max(1, ...points.map((point) => point.contextTokens));
  return (
    <section>
      <h4>맥락 크기 변화 <span className="form-hint">(작업 AI 응답별, 급증 {spikes.length}번)</span></h4>
      <div className="token-turns context-turns" role="img" aria-label="응답별 맥락 크기">
        {points.map((point, index) => (
          <div
            key={`${point.at}-${index}`}
            className={`context-turn${point.spike ? ' spike' : ''}${point.compacted ? ' compacted' : ''}`}
            style={{ height: `${Math.max(4, (point.contextTokens / max) * 100)}%` }}
            title={[
              `${index + 1}번째 응답 · 맥락 ${formatTokens(point.contextTokens)}${point.delta != null ? ` (${signed(point.delta)})` : ''}`,
              point.compacted ? '줄어듦: 자동 요약으로 추정' : '',
              `이 구간 도구 ${point.toolCount}회 · 출력 약 ${formatTokens(point.outputTokens)}`,
            ].filter(Boolean).join('\n')}
          />
        ))}
      </div>
      {spikes.length > 0 && (
        <ol className="token-list spike-list">
          {spikes.map((point) => {
            const index = points.indexOf(point);
            return (
              <li key={`${point.at}-${index}`}>
                <b>{index + 1}번째 응답</b> 맥락 {formatTokens(point.contextTokens - point.delta)} → {formatTokens(point.contextTokens)} <span className="spike-delta">({signed(point.delta)})</span>
                {point.causes.length
                  ? (
                    <ul className="spike-causes">
                      {point.causes.map((cause, causeIndex) => (
                        <li key={causeIndex} title={cause.call}>
                          약 {formatTokens(cause.tokens)}{cause.truncated ? '+' : ''} ({Math.min(100, Math.round((cause.tokens / point.delta) * 100))}%) · {cause.call ? describeTool(cause.call) : cause.name}
                        </li>
                      ))}
                      {point.toolCount > point.causes.length && <li className="form-hint">그 밖 도구 {point.toolCount - point.causes.length}회 · 구간 출력 합 약 {formatTokens(point.outputTokens)}</li>}
                    </ul>
                  )
                  : <p className="form-hint">이 구간에 도구 출력 없음 — 긴 지시·답변, 첨부, 붙인 안내문 때문일 수 있습니다.</p>}
              </li>
            );
          })}
        </ol>
      )}
      <p className="form-hint">급증 = 직전 응답보다 {formatTokens(SPIKE_MIN_TOKENS)} 이상, 또는 8k 이상이면서 50% 이상 늘어남. 원인 후보는 그 응답 구간의 큰 도구 출력(글자 수 ÷ {CHARS_PER_TOKEN} 추정, % 는 늘어난 양 대비)이며, 서브에이전트 안에서 읽은 내용은 결과 요약만 잡힙니다.</p>
    </section>
  );
}

// 작업 패널 결과 탭의 `토큰 행방`: 응답별 처리 토큰(실측) + 맥락을 차지한 내용(기록 글자 수 기준 추정) + 큰 도구 출력·반복 읽기
export function TokenFlow({ events }) {
  const data = useMemo(() => tokenBreakdown(events ?? []), [events]);
  const measured = data.turns.filter((turn) => turn.usage);
  const maxTurn = Math.max(1, ...measured.map((turn) => usageTotal(turn.usage)));
  const total = usageTotal(data.totals);
  // 마지막 맥락 크기 중 기록으로 설명되지 않는 부분 = 시스템 지시문·도구 정의·붙인 안내문 등 (자동 요약 뒤에는 음수라 표시 안 함)
  const unexplained = data.lastWorkContext ? data.lastWorkContext - data.work.tokens : 0;
  const extra = unexplained > 0 ? { key: 'other', label: '그 밖 (시스템 지시문·도구 정의·안내문)', tokens: unexplained, chars: unexplained * CHARS_PER_TOKEN } : null;

  if (!data.turns.length && !data.work.parts.length) return <p className="form-hint">아직 기록이 없습니다.</p>;
  return (
    <div className="token-flow">
      <section>
        <h4>응답별 처리 토큰 <span className="form-hint">(실측)</span></h4>
        {measured.length === 0
          ? <p className="form-hint">이 기능 전에 실행한 응답이라 토큰 분해 기록이 없습니다. 다음 응답부터 표시됩니다.</p>
          : (
            <>
              <p className="form-hint">
                {measured.length}번 응답 · 합계 {formatTokens(total)} 토큰 · 캐시 읽기 {Math.round((data.totals.cacheRead / Math.max(1, total)) * 100)}%
                {data.measuredTurns < data.turns.length && ` · 기록 없는 응답 ${data.turns.length - data.measuredTurns}번`}
              </p>
              <div className="token-turns" role="img" aria-label="응답별 처리 토큰 막대">
                {measured.map((turn, index) => (
                  <div
                    key={`${turn.at}-${index}`}
                    className={`token-turn${turn.group === 'review' ? ' review' : ''}`}
                    style={{ height: `${Math.max(4, (usageTotal(turn.usage) / maxTurn) * 100)}%` }}
                    title={[
                      `${index + 1}번째 응답${turn.source ? ` · ${turn.source}` : ''}`,
                      ...USAGE_PARTS.map(([key, label]) => `${label} ${formatTokens(turn.usage[key])}`),
                      turn.costUsd != null ? `비용 $${turn.costUsd.toFixed(4)}` : '',
                    ].filter(Boolean).join('\n')}
                  >
                    {USAGE_PARTS.map(([key]) => (
                      <span key={key} className={`token-usage-${key}`} style={{ flexGrow: turn.usage[key] }} />
                    ))}
                  </div>
                ))}
              </div>
              <ul className="token-legend">
                {USAGE_PARTS.map(([key, label]) => (
                  <li key={key}><span className={`token-swatch token-usage-${key}`} aria-hidden="true" />{label} <span className="form-hint">{formatTokens(data.totals[key])}</span></li>
                ))}
                <li><span className="token-swatch review-swatch" aria-hidden="true" />테두리 = 검증 AI 응답</li>
              </ul>
            </>
          )}
      </section>
      <ContextSpikes context={data.context} />
      <section>
        <h4>맥락을 차지한 내용 <span className="form-hint">(기록 글자 수 ÷ {CHARS_PER_TOKEN} 추정)</span></h4>
        <CompositionBar title="작업 AI 대화" group={data.work} extra={extra} />
        <CompositionBar title="검증 AI (매번 새 대화)" group={data.review} />
        {data.legacyTruncated && <p className="form-hint">예전 기록의 도구 출력은 2000자로 잘려 저장돼 실제보다 작게 잡힙니다.</p>}
      </section>
      {data.biggestOutputs.length > 0 && (
        <section>
          <h4>큰 도구 출력</h4>
          <ol className="token-list">
            {data.biggestOutputs.map((output, index) => (
              <li key={index} title={output.call}>
                <b>{formatTokens(Math.round(output.chars / CHARS_PER_TOKEN))}{output.truncated ? '+' : ''}</b> {output.call ? describeTool(output.call) : output.name}
                {output.group === 'review' && <span className="form-hint"> · 검증</span>}
              </li>
            ))}
          </ol>
        </section>
      )}
      {data.repeatedReads.length > 0 && (
        <section>
          <h4>같은 파일 반복 읽기</h4>
          <ul className="token-list">
            {data.repeatedReads.map((read) => <li key={read.file} title={read.file}><b>{read.count}번</b> {read.file.split(/[\\/]/).at(-1)}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
