import React, { useCallback, useEffect, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import * as api from './api.js';
import { Markdown } from './markdown.jsx';
import { residentLabel } from './util.js';

// 작업 패널 툴 탭 (GET /api/tools): 위 = 툴 요청(작업 AI 가 제안한 툴 후보, 승인 대기·제작 중), 아래 = 등록된 툴 목록
// 승인·거절은 작업 화면의 툴 후보 카드와 같은 API. 승인하면 툴 제작 허브 작업이 생기고 테스트를 통과해야 등록부에 오름
export function ToolsTab({ refreshKey = '', onSelectSession }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const load = useCallback(() => api.fetchTools().then((loaded) => { setData(loaded); setError(''); }, (failure) => setError(failure.message)), []);
  useEffect(() => { load(); }, [load, refreshKey]);

  const decide = async (item, action) => {
    setBusyId(item.candidate.id);
    try {
      await action(item.sessionId, item.candidate.id);
      setError('');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusyId(null);
      load();
    }
  };

  const candidates = data?.candidates ?? [];
  const tools = data?.tools ?? [];
  const inactive = tools.filter((tool) => tool.status !== 'active').length;
  return (
    <section className="stats-section memory-requests tool-requests">
      <h3>툴 요청 {candidates.length > 0 && candidates.length}</h3>
      <p className="form-hint memory-proposal-text memory-intro">작업 AI 가 같은 일을 3회 이상 반복하면 툴 후보를 제안합니다. 승인하면 툴 제작 허브 작업이 생기고, 그 작업의 테스트를 통과해야 아래 목록에 등록됩니다.</p>
      {error && <p className="memory-proposal-warn" role="alert">{error}</p>}
      {data && candidates.length === 0 && <p className="form-hint memory-proposal-text">결정을 기다리는 툴 요청이 없습니다.</p>}
      {candidates.map((item) => {
        const { candidate } = item;
        const busy = busyId === candidate.id;
        return (
          <section key={`${item.sessionId}:${candidate.id}`} className="subtask-card memory-proposal-card" aria-label="툴 요청">
            <div className="subtask-card-header">
              <h4>{candidate.task}{candidate.status === 'approved' && <Badge variant="neutral" label="제작 중" />}</h4>
              <span className="form-hint">요청한 작업: {item.title}</span>
            </div>
            <div className="memory-proposal-body">
              <Markdown text={[candidate.evidence && `- 근거: ${candidate.evidence}`, candidate.io && `- 예상 입출력: ${candidate.io}`].filter(Boolean).join('\n') || '(근거·입출력 없음)'} />
              <div className="subtask-proposal-actions memory-proposal-actions">
                {candidate.status === 'pending' ? (
                  <>
                    <Button size="sm" variant="primary" label={busy ? '처리 중…' : '승인'} isDisabled={Boolean(busyId)}
                      tooltip="이 후보로 툴 제작 허브 작업(AgentHubPG)을 만듭니다" onClick={() => decide(item, api.approveToolCandidate)} />
                    <Button size="sm" label="거절" isDisabled={Boolean(busyId)} tooltip="이 후보를 거절합니다 (되돌릴 수 없음)" onClick={() => decide(item, api.rejectToolCandidate)} />
                  </>
                ) : candidate.buildId && (
                  <Button size="sm" variant="ghost" label="제작 작업" tooltip="툴 제작 허브 작업으로 이동" onClick={() => onSelectSession?.(candidate.buildId)} />
                )}
                <Button size="sm" variant="ghost" label="요청한 작업" tooltip="이 툴 후보를 제안한 작업으로 이동" onClick={() => onSelectSession?.(item.sessionId)} />
              </div>
            </div>
          </section>
        );
      })}

      <h3 className="tool-list-title">등록된 툴 {tools.length}{inactive > 0 && ` (비활성 ${inactive})`}</h3>
      {data && tools.length === 0 && <p className="form-hint memory-proposal-text">등록된 툴이 없습니다 (tools/registry.json).</p>}
      <ul className="tool-list">
        {tools.map((tool) => (
          <li key={tool.name} className="tool-row">
            <details>
              <summary>
                <code className="tool-row-name">{tool.name}</code>
                {tool.status !== 'active' && <Badge variant="error" label="비활성" />}
                <span className="form-hint tool-row-scope">{toolScope(tool)}</span>
              </summary>
              <dl className="tool-row-detail">
                <dt>실행</dt><dd><code>{tool.command}</code></dd>
                {tool.input && <><dt>입력</dt><dd>{tool.input}</dd></>}
                <dt>검증일</dt><dd>{tool.verifiedAt || '-'}{tool.failCount > 0 && ` · 연속 실패 ${tool.failCount}`}</dd>
              </dl>
            </details>
            <p className="tool-row-purpose">{tool.purpose}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

// 툴이 보이는 범위: 한 담당 / 프로젝트 공용(category '*') / 모든 작업 공용(project '*')
function toolScope(tool) {
  if (tool.category !== '*') return `${residentLabel(tool.categoryLabel || tool.category)} 담당`;
  return tool.project === '*' ? '모든 작업 공용' : `${tool.project} 공용`;
}

// 작업 패널 툴 탭의 빨간 점용: 승인 대기 툴 후보 id 목록. 20초마다·창에 돌아올 때 다시 받음 (usePendingMemoryRequests 와 같은 방식)
const REQUESTS_POLL_MS = 20000;
export function usePendingToolRequests() {
  const [ids, setIds] = useState([]);
  useEffect(() => {
    let alive = true;
    const load = () => api.fetchTools().then(({ candidates }) => {
      if (!alive) return;
      const next = candidates.filter((item) => item.candidate.status === 'pending').map((item) => `${item.sessionId}:${item.candidate.id}`);
      setIds((previous) => (previous.join() === next.join() ? previous : next));
    }, () => {});
    load();
    const timer = setInterval(load, REQUESTS_POLL_MS);
    window.addEventListener('focus', load);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('focus', load); };
  }, []);
  return ids;
}
