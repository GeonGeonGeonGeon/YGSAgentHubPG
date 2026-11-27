import React, { useEffect, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import * as api from './api.js';

// 상주 기억 상한 (server/residents.js MEMORY_MAX)
const MEMORY_MAX = 3000;
const OP_MARK = { add: '+', remove: '−', edit: '~' };

function ChangeLine({ change }) {
  return (
    <li className={`memory-change memory-change-${change.op}`}>
      <span className="memory-change-mark">{OP_MARK[change.op]}</span>
      {change.op === 'add' && <>[{change.section}] {change.text}</>}
      {change.op === 'remove' && <s>{change.line}</s>}
      {change.op === 'edit' && <><s>{change.line}</s> → {change.text}</>}
    </li>
  );
}

// 완료 처리한 작업마다 서버가 sonnet 으로 만든 상주 기억 수정안 (session.memoryProposal, server/memory-proposals.js)
// 승인하면 프로필 파일(docs/residents/<id>.md)의 기억에 쓰고 반영된 분야 노트를 지움. 고쳐서 승인은 적용 결과 전체를 고쳐 보냄
// shared(기타) 상주는 수정안 대신 새 상주(담당) 제안: 승인하면 빈 프로필 파일을 만듦
// 작업 화면(SessionView)과 설정 화면(MemoryProposalList)이 같이 씀. 거절한 수정안은 부르는 쪽이 숨김
// onDone(proposal, session): 결정 뒤 호출 (작업 요약은 WS 로도 갱신됨)
export function MemoryProposalCard({ sessionId, title = '', proposal, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [residentDraft, setResidentDraft] = useState({ label: '', team: '', keywords: '' });
  const isResident = proposal.kind === 'resident';
  const pending = proposal.status === 'pending';
  useEffect(() => setEditing(false), [proposal.id]);

  const decide = async (action) => {
    setBusy(true);
    setError('');
    try {
      const session = await action();
      setEditing(false);
      onDone?.(proposal, session);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };
  const startEdit = () => {
    if (isResident) setResidentDraft({ label: proposal.newResident.label, team: proposal.newResident.team, keywords: proposal.newResident.keywords });
    else setDraft(proposal.preview ?? '');
    setEditing(true);
  };
  const approve = (body) => decide(() => api.approveMemoryProposal(sessionId, body));

  const applied = proposal.applied;
  const doneLabel = isResident
    ? `만듦 ${proposal.newResident.label} 담당`
    : `기억에 반영됨${applied?.removedNotes ? ` · 노트 ${applied.removedNotes}개 지움` : ''}${applied?.skipped ? ` · ${applied.skipped}줄 건너뜀` : ''}${applied?.notesKept ? ` · 노트 ${applied.notesKept}개 남김` : ''}`;
  const tooLong = !isResident && editing && draft.trim().length > MEMORY_MAX;

  return (
    <section className="subtask-card memory-proposal-card" aria-label={isResident ? '새 상주 제안' : '기억 수정안'}>
      <div className="subtask-card-header">
        <h4>
          {isResident ? '새 상주 제안' : '기억 수정안'} · {proposal.residentName}
          {proposal.status === 'approved' && <Badge variant="success" label={doneLabel} />}
        </h4>
        {pending && (
          <span className="form-hint">
            {isResident ? '승인하면 빈 상주 프로필 파일을 만듭니다' : '승인하면 프로필 파일의 기억에 쓰고, 반영된 분야 노트를 지웁니다'}
          </span>
        )}
      </div>
      {pending && (
        <div className="memory-proposal-body">
          {title && <p className="form-hint memory-proposal-text">작업: {title}</p>}
          {isResident ? (
            editing ? (
              <div className="memory-proposal-fields">
                <TextInput size="sm" label="담당 이름" description="'담당' 은 붙이지 않아도 됩니다" value={residentDraft.label} maxLength={30} onChange={(label) => setResidentDraft((previous) => ({ ...previous, label }))} />
                <TextInput size="sm" label="팀" value={residentDraft.team} maxLength={30} onChange={(team) => setResidentDraft((previous) => ({ ...previous, team }))} />
                <TextInput size="sm" label="추정 단어" value={residentDraft.keywords} maxLength={300} onChange={(keywords) => setResidentDraft((previous) => ({ ...previous, keywords }))} />
              </div>
            ) : (
              <>
                <p className="memory-proposal-text"><b>{proposal.newResident.label} 담당</b>{proposal.newResident.team && ` (팀 ${proposal.newResident.team})`}{proposal.newResident.keywords && ` · 추정 단어 ${proposal.newResident.keywords}`}</p>
                {proposal.newResident.reason && <p className="form-hint memory-proposal-text">{proposal.newResident.reason}</p>}
              </>
            )
          ) : editing ? (
            <TextArea
              label="고친 기억"
              description={`${draft.trim().length}/${MEMORY_MAX}자 · 이 글이 기억 전체를 바꿉니다. ### 절 제목(핵심 파일·관례·함정·검증 방법)은 남겨 두세요`}
              rows={10}
              value={draft}
              onChange={setDraft}
            />
          ) : (
            <>
              {proposal.summary && <p className="memory-proposal-text">{proposal.summary}</p>}
              <ul className="memory-change-list">
                {proposal.changes.map((change, index) => <ChangeLine key={index} change={change} />)}
              </ul>
              {proposal.notes?.length > 0 && (
                <details className="memory-proposal-notes">
                  <summary>반영된 분야 노트 {proposal.notes.length}개 (승인하면 지움)</summary>
                  <ul className="memory-proposal-note-list">{proposal.notes.map((note) => <li key={note.id}>{note.text}</li>)}</ul>
                </details>
              )}
              {proposal.overLimit && <p className="memory-proposal-warn">적용하면 기억이 {proposal.preview?.length ?? 0}자로 상한 {MEMORY_MAX}자를 넘습니다. 고쳐서 승인으로 줄이세요</p>}
            </>
          )}
          {tooLong && <p className="memory-proposal-warn">상한 {MEMORY_MAX}자를 넘었습니다</p>}
          {error && <p className="memory-proposal-warn" role="alert">{error}</p>}
          <div className="subtask-proposal-actions memory-proposal-actions">
            {editing ? (
              <>
                <Button size="sm" variant="primary" label={busy ? '처리 중…' : '고친 내용으로 승인'} isDisabled={busy || tooLong || (isResident && !residentDraft.label.trim())}
                  onClick={() => approve(isResident ? residentDraft : { memory: draft })} />
                <Button size="sm" label="취소" isDisabled={busy} onClick={() => setEditing(false)} />
              </>
            ) : (
              <>
                <Button size="sm" variant="primary" label={busy ? '처리 중…' : '승인'} isDisabled={busy || Boolean(proposal.overLimit)}
                  tooltip={isResident ? '이 이름으로 새 상주 프로필을 만듭니다' : '지금 기억에 위 변경 줄을 적용합니다'} onClick={() => approve()} />
                <Button size="sm" label="고쳐서 승인" isDisabled={busy} onClick={startEdit} />
                <Button size="sm" label="거절" isDisabled={busy} tooltip="이 수정안을 버립니다 (되돌릴 수 없음)" onClick={() => decide(() => api.rejectMemoryProposal(sessionId))} />
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

// 설정 화면: 결정을 기다리는 기억 수정안 모아 보기. onResidentCreated: 새 상주를 만들었을 때 (설정 분야 목록 다시 불러오기)
export function MemoryProposalList({ onResidentCreated }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const load = () => api.fetchMemoryProposals().then(setItems, (failure) => setError(failure.message));
  useEffect(() => { load(); }, []);
  const handleDone = (proposal, session) => {
    load();
    if (proposal.kind === 'resident' && session?.memoryProposal?.status === 'approved') onResidentCreated?.();
  };
  return (
    <section className="stats-section">
      <h3>기억 수정안 ({items?.length ?? 0})</h3>
      <p className="form-hint memory-proposal-text">성공한 작업을 완료 처리하면 담당 상주의 기억 수정안이 생깁니다(빠른 답·하위 작업 제외, 기타 담당은 새 상주 제안). 작업 화면에서도 같은 카드로 결정할 수 있습니다.</p>
      {error && <p className="memory-proposal-warn" role="alert">{error}</p>}
      {items?.length === 0 && <p className="form-hint memory-proposal-text">결정을 기다리는 수정안이 없습니다.</p>}
      {items?.map((item) => <MemoryProposalCard key={item.sessionId} sessionId={item.sessionId} title={item.title} proposal={item.proposal} onDone={handleDone} />)}
    </section>
  );
}
