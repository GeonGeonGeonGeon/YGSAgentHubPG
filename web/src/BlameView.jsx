import React, { useEffect, useMemo, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Spinner } from '@astryxdesign/core/Spinner';
import * as api from './api.js';
import { formatRelative } from './util.js';

// 작업 기준 blame: 지금 파일의 줄마다 마지막으로 바꾼 허브 작업·요청 (server/blame.js 추정치)
// 같은 작업·요청이 이어진 줄은 묶어 첫 줄에만 표시. 표시를 누르면 그 작업(지난 허브 대화 포함)으로 이동
const OWNER_COLORS = 8;

export function BlameView({ session, filePath, onSelectSession }) {
  const [state, setState] = useState({ loading: true });
  const [focusOwner, setFocusOwner] = useState(null);

  useEffect(() => {
    let active = true;
    setState({ loading: true });
    api.fetchBlame(session.id, filePath)
      .then((result) => active && setState({ result }))
      .catch((error) => active && setState({ error: error.message }));
    return () => { active = false; };
  }, [session.id, filePath]);

  const blocks = useMemo(() => {
    const result = state.result;
    if (!result) return [];
    const list = [];
    result.lines.forEach((text, index) => {
      const owner = result.lineOwners[index];
      const last = list.at(-1);
      if (last && last.owner === owner) last.lines.push({ number: index + 1, text });
      else list.push({ owner, lines: [{ number: index + 1, text }] });
    });
    return list;
  }, [state.result]);

  if (state.loading) return <p className="loading-text blame-loading" role="status"><Spinner size="sm" shade="subtle" aria-hidden />blame 계산 중…</p>;
  if (state.error) return <div className="blame-view"><Banner status="error" role="alert" title="blame 을 만들지 못했습니다" description={state.error} /></div>;
  const { result } = state;
  // 지난 허브 대화도 일반 작업처럼 가운데 화면에서 엶 (2026-11-13 허브 관리 대화 화면 없앰)
  const open = (owner) => onSelectSession?.(owner.sessionId);

  return (
    <div className="blame-view">
      <p className="form-hint">
        허브 작업 기록 {result.edits}건으로 추정했습니다. 작업 {result.owners.length}개 · 주인 없는 줄 {result.unowned}개(셸·사람·Codex 수정이거나 기록 이전 코드).
        표시를 누르면 그 작업으로 이동합니다.
      </p>
      {/* 작업 목록·줄 표는 raw 유지: 작업마다 색 띠(--blame-color)와 호버 강조가 표 줄과 연결돼 있고, 줄 표는 코드 줄 높이라 Astryx Button·Table 이 맞지 않음 */}
      <ul className="blame-owners">
        {result.owners.map((owner, index) => (
          <li key={`${owner.sessionId}:${owner.requestSeq}`}>
            <button
              type="button"
              className={`blame-owner blame-color-${index % OWNER_COLORS}${focusOwner === index ? ' focused' : ''}`}
              onMouseEnter={() => setFocusOwner(index)}
              onMouseLeave={() => setFocusOwner(null)}
              onClick={() => open(owner)}
              title={owner.request || '(요청 글 없음)'}
            >
              <strong>{owner.kind === 'hub' ? '허브 대화' : owner.title || '(제목 없음)'}</strong>
              <span className="form-hint"> · {owner.lines}줄 · {formatRelative(owner.at)}{owner.relayed ? ` · ${owner.relayed}` : ''}{owner.sessionId === session.id ? ' · 이 작업' : ''}</span>
              {owner.request && <span className="blame-request">{owner.request}</span>}
            </button>
          </li>
        ))}
      </ul>
      <table className="blame-table">
        <tbody>
          {blocks.map((block) => {
            const owner = block.owner >= 0 ? result.owners[block.owner] : null;
            return block.lines.map((line, lineIndex) => (
              <tr key={line.number} className={`${owner ? `blame-color-${block.owner % OWNER_COLORS}` : 'blame-none'}${focusOwner !== null && focusOwner === block.owner ? ' focused' : ''}`}>
                <td className="blame-who">
                  {lineIndex === 0 && (owner
                    ? <button type="button" className="link-button" onClick={() => open(owner)} title={owner.request || owner.title}>{owner.kind === 'hub' ? '허브 대화' : owner.title || '(제목 없음)'}</button>
                    : <span className="form-hint">—</span>)}
                </td>
                <td className="blame-line-number">{line.number}</td>
                <td className="blame-code"><code>{line.text || ' '}</code></td>
              </tr>
            ));
          })}
        </tbody>
      </table>
    </div>
  );
}
