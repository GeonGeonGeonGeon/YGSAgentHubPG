import React, { useEffect, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Link } from '@astryxdesign/core/Link';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import * as api from './api.js';
import { useConfirm } from './ConfirmDialog.jsx';
import { Icon } from './icons.jsx';
import {
  checklistMarkdown, checklistProgress, checklistStepProgress, durationText, emptyReason, lintItem, ownerLabel, progressText, staleMinutes, verificationOf,
} from './checklist-model.js';

const STATES = {
  pending: ['○', '대기'], in_progress: ['◉', '진행 중'],
  done: ['✓', '완료'], blocked: ['!', '막힘'], cancelled: ['–', '제외'],
};
const EDIT_STATUSES = ['pending', 'in_progress', 'done', 'blocked', 'cancelled'];
const STATUS_OPTIONS = EDIT_STATUSES.map((status) => ({ value: status, label: STATES[status][1] }));
// 확인 수준 꼬리표(verificationOf 의 tone) → Astryx Badge 색
const CHECK_BADGE_VARIANTS = { passed: 'success', failed: 'error' };

const STEP_STATES = { passed: ['✓', '통과'], failed: ['✗', '확인 실패'], unconfirmed: ['△', '완료 보고 없음'] };

// 체크리스트 단계 실행기(server/step-runner.js)의 진행: 통과한 항목 수 / 전체, 지금 단계, 단계별 확인 결과
function StepRunStatus({ session }) {
  const run = session.stepRun;
  if (!run) return null;
  const current = run.currentId && (session.checklist ?? []).find((item) => item.id === run.currentId);
  const failed = run.failedId && (run.results.find((result) => result.id === run.failedId) ?? (session.checklist ?? []).find((item) => item.id === run.failedId));
  const description = [
    current && session.status === 'running' && `지금: ${current.label}`,
    failed && `멈춤: ${failed.label}${failed.checks ? ` (${failed.checks})` : ''}`,
    run.finishedAt && !failed && '모든 단계 마침',
  ].filter(Boolean).join(' · ');
  return (
    <Banner className="step-run-status" status={failed ? 'error' : 'info'} role="status" title={`단계 실행 ${run.passed}/${run.total} 통과`}
      description={description || undefined} collapsible={false}>
      {run.results.length > 0 ? (
        <ol className="step-run-results">
          {run.results.map((result) => (
            <li key={result.id} title={result.checks}>{STEP_STATES[result.state]?.[0]} {result.label} <span className="form-hint">{STEP_STATES[result.state]?.[1]} · {result.checks}</span></li>
          ))}
        </ol>
      ) : null}
    </Banner>
  );
}

// 기존 기록에 진행도를 추정해서 채워 넣지 않는다. 항목이 없으면 실행 전·중이거나, 보고가 거부·누락됐을 때만 안내를 표시
export const hasChecklist = (session) => session?.kind === 'single' && !session.options?.quick
  && (session.checklist?.length > 0 || ['running', 'queued', 'preparing', 'blocked'].includes(session.status)
    || Boolean(session.checklistMissed) || (session.checklistRejects?.at(-1)?.round ?? -1) === session.checklistRound);

// 항목 → 로그: 그 항목을 바꾼 마지막 기록(서버가 붙인 checklistIds, SessionView EventRow 의 data-checklist-ids)으로 스크롤
function jumpToLog(id) {
  const targets = document.querySelectorAll(`.event-log:not([data-pane-log]) [data-checklist-ids~="${id}"]`);
  const target = targets[targets.length - 1];
  if (!target) return false;
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  target.classList.add('log-flash');
  setTimeout(() => target.classList.remove('log-flash'), 1600);
  return true;
}

// 막힌 항목 '답하기': 그 작업의 입력 초안(SessionView 의 useStoredState `draft:<id>`, JSON 문자열)에 답 머리를 덧붙이고 작업을 엶
function replyTo(session, item, onOpenTask) {
  const reason = item.detail ? ` (막힌 이유: ${item.detail})` : '';
  const text = `체크리스트 "${item.label}" 항목${reason}에 대한 답: `;
  const key = `draft:${session.id}`;
  let previous = '';
  try { previous = JSON.parse(localStorage.getItem(key) ?? '""') || ''; } catch { previous = ''; }
  localStorage.setItem(key, JSON.stringify(previous ? `${previous}
${text}` : text));
  onOpenTask(session.id);
}

// onOpenTask(id): 있으면 막힌 항목에 '답하기'(작업을 열고 입력 초안을 채움)
// expandAll: 오른쪽 패널용 평면 표시 · onlyOpen: 완료 항목 숨김 · detailsOpen: 모든 항목 상세를 펼친 채로 시작
// 기본은 큰 항목 제목만 보이고, 제목을 누르면 대상 파일·세부 작업·근거·시각·확인 수준이 펼쳐진다
// fileLinks: { find(경로) → 변경 파일 또는 null, onOpen(파일) } 있으면 대상 파일에 수정 여부를 표시하고 눌러서 이동
// onMakeSubtask(항목): 있으면 완료 안 된 항목 상세에 '하위 작업으로 만들기' 버튼 (하위 작업을 만들 수 있는 작업만)
// segments=false · startCollapsed: 작업 화면용. 위 진행 점선(TaskWorkflow)이 진척을 보여주므로 색 띠를 빼고 목록은 접은 채 시작
export function TaskChecklist({ session, expandAll = false, onlyOpen = false, detailsOpen = false, fileLinks = null, onMakeSubtask = null, onOpenTask = null, segments = true, startCollapsed = false }) {
  const [collapsed, setCollapsed] = useState(startCollapsed);
  // 항목별로 직접 펴고 접은 상태. 모두 펼치기 설정이 바뀌면 초기화
  const [openById, setOpenById] = useState({});
  const [editError, setEditError] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [copied, setCopied] = useState(false);
  const [confirmDialog, confirm] = useConfirm();
  // 정체 표시가 갱신 없이도 바뀌도록 실행 중에는 1분마다 다시 그림
  const [, setTick] = useState(0);
  useEffect(() => setOpenById({}), [detailsOpen]);
  useEffect(() => {
    if (session?.status !== 'running') return undefined;
    const timer = setInterval(() => setTick((value) => value + 1), 60000);
    return () => clearInterval(timer);
  }, [session?.status]);
  if (!hasChecklist(session)) return null;
  const allItems = session.checklist ?? [];
  const items = onlyOpen ? allItems.filter((item) => !['done', 'cancelled'].includes(item.status)) : allItems;
  const hiddenDone = allItems.length - items.length;
  const top = checklistProgress(allItems);
  const steps = checklistStepProgress(allItems);
  const interrupted = ['failed', 'stopped'].includes(session.status);
  const paused = session.status === 'waiting';
  const activeLabel = interrupted ? '중단됨' : paused ? '일시 대기' : session.status === 'completed' ? '미완료' : '진행 중';
  const listId = `checklist-${session.id}`;
  const itemDomId = (item) => `${listId}-${item.id}`;
  const isOpen = (item) => openById[item.id] ?? detailsOpen;
  const setOpen = (item, open) => setOpenById((prev) => ({ ...prev, [item.id]: open }));
  const jumpTo = (item) => {
    setCollapsed(false);
    setOpen(item, true);
    requestAnimationFrame(() => document.getElementById(itemDomId(item))?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  };
  // 이번 요청에서 반영되지 않은 보고 (사유 표시)
  const rejects = (session.checklistRejects ?? []).filter((reject) => reject.round === session.checklistRound);
  const rounds = new Set(allItems.map((item) => item.round ?? 0));
  const edit = async (ops) => {
    setBusy(true);
    setEditError('');
    try { await api.editChecklist(session.id, ops); } catch (error) { setEditError(error.message); } finally { setBusy(false); }
  };
  const remove = async (item, parent) => {
    const ok = await confirm({ title: '체크리스트 항목 삭제', message: `"${item.label}" 을(를) 목록에서 지웁니다. 작업 AI 의 다음 보고에 다시 나타날 수 있습니다.`, confirmLabel: '삭제', danger: true });
    if (ok) await edit([{ op: 'remove', id: item.id, ...(parent && { parentId: parent.id }) }]);
  };
  const actions = { edit, remove, busy, session, fileLinks, onMakeSubtask, onOpenTask, interrupted, activeLabel };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(checklistMarkdown(session));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (error) { setEditError(`복사하지 못했습니다: ${error.message}`); }
  };
  const reason = !allItems.length ? emptyReason(session) : null;
  return (
    // expandAll(오른쪽 패널): 테두리·제목·목록 높이 제한 없이 패널에 바로 나열
    <section className={`task-checklist${expandAll ? ' task-checklist-flat' : ''}`} aria-label="작업 진행 체크리스트">
      {confirmDialog}
      <div className="checklist-header">
        {expandAll
          ? null
          : (
            <Button size="sm" variant="ghost" className="checklist-toggle" icon={<Icon name={collapsed ? 'chevronRight' : 'chevronDown'} size={14} />}
              label="작업별 상세 체크리스트" aria-expanded={!collapsed} aria-controls={listId} onClick={() => setCollapsed(!collapsed)} />
          )}
        <span className="checklist-count" role="status" aria-live="polite" title={`큰 항목 ${top.done}/${top.total} · 세부 작업 ${steps.done}/${steps.total} (제외·추정 항목은 세지 않음)`}>{top.total ? `${progressText(allItems)} 완료` : '준비 중'}</span>
      </div>
      <StepRunStatus session={session} />
      {rejects.length > 0 && (
        <details className="checklist-rejects">
          <summary>⚠ 반영되지 않은 보고 {rejects.length}건</summary>
          <ul>{rejects.slice(-8).map((reject, index) => <li key={index}>{reject.id ? <code>{reject.id}</code> : null} {reject.reason}</li>)}</ul>
        </details>
      )}

      {/* 항목 순서대로 상태 색을 이은 띠. 칸을 누르면 그 항목을 펼쳐 보여줌 */}
      {segments && allItems.length > 0 && (
        <div className="checklist-segments" aria-label={`항목 ${top.total}개 중 ${top.done}개 완료`}>
          {allItems.map((item, index) => {
            const label = stateLabel(item, activeLabel);
            // 남은 항목만 보기로 숨긴 완료 항목은 칸만 남기고 누를 수 없게 함
            const hidden = !items.includes(item);
            return (
              <button key={item.id} type="button" disabled={hidden}
                className={`checklist-segment checklist-${item.status}${interrupted ? ' checklist-interrupted' : ''}`}
                title={`${index + 1}. ${item.label} · ${label}${hidden ? ' (숨김)' : ''}`} aria-label={`${index + 1}번 ${item.label} ${label}`}
                onClick={() => jumpTo(item)} />
            );
          })}
        </div>
      )}
      <div id={listId} hidden={collapsed && !expandAll}>
        {allItems.length > 0 && !items.length
          ? <EmptyState className="checklist-empty" isCompact headingLevel={4} title="남은 항목이 없습니다." description={`완료·제외 항목 ${hiddenDone}개는 숨겨져 있습니다.`} />
          : !items.length
            ? <EmptyState className="checklist-empty" isCompact headingLevel={4} title={reason ?? (session.status === 'running' ? '에이전트가 작업 항목을 정리하고 있습니다. 보고가 도착하면 표시됩니다.' : '작업이 시작되면 요청에 맞는 항목을 준비합니다.')} />
            : (
          <ol className="checklist-items">
            {items.map((item, position) => {
              const round = item.round ?? 0;
              const showRound = rounds.size > 1 && (position === 0 || (items[position - 1].round ?? 0) !== round);
              return (
                <React.Fragment key={item.id}>
                  {showRound && <li className="checklist-round" aria-hidden="true">{round === session.checklistRound ? '이번 요청' : round ? `이전 요청 ${round}` : '이전 기록'}</li>}
                  <ChecklistItem id={itemDomId(item)} index={allItems.indexOf(item) + 1} item={item} allItems={allItems}
                    open={isOpen(item)} onToggle={() => setOpen(item, !isOpen(item))} actions={actions} />
                </React.Fragment>
              );
            })}
          </ol>
        )}
        {hiddenDone > 0 && items.length > 0 && <p className="checklist-note">완료·제외 항목 {hiddenDone}개 숨김</p>}
        {editError && <Banner className="checklist-error" status="error" role="alert" title={editError} />}
        {/* maxLength 는 나머지 props 로 실제 input 에 붙어 160자에서 막힘 */}
        <form className="checklist-add" onSubmit={(event) => { event.preventDefault(); if (draft.trim()) edit([{ op: 'add', label: draft.trim() }]).then(() => setDraft('')); }}>
          <TextInput size="sm" containerClassName="checklist-add-input" label="체크리스트 항목 추가" isLabelHidden value={draft} maxLength={160} onChange={setDraft} placeholder="항목 직접 추가 (대상 + 동작)" isDisabled={busy} />
          <Button size="sm" type="submit" label="추가" isDisabled={busy || !draft.trim()} />
        </form>
        <ChecklistHistory session={session} />
        <p className="checklist-note">
          에이전트 보고 기준 · 완료 항목 수이며 남은 시간이나 검증 통과율을 뜻하지 않습니다.
          {' '}<Link type="inherit" onClick={copy} isDisabled={!allItems.length}>{copied ? '복사됨' : '마크다운 복사'}</Link>
        </p>
      </div>
    </section>
  );
}

function stateLabel(item, activeLabel) {
  if (item.source === 'report') return '추정 · 확인 필요';
  return item.status === 'in_progress' ? activeLabel : (STATES[item.status] ?? STATES.pending)[1];
}

// 큰 항목: 번호·제목·상태만 한 줄로 보이고, 누르면 상세가 펼쳐짐
function ChecklistItem({ id, index, item, allItems, open, onToggle, actions }) {
  const { session, interrupted, activeLabel, onMakeSubtask } = actions;
  const [symbol] = STATES[item.status] ?? STATES.pending;
  const activeSteps = item.steps?.filter((step) => step.status !== 'cancelled') ?? [];
  const doneSteps = activeSteps.filter((step) => step.status === 'done').length;
  const detailsId = `${id}-details`;
  const stale = staleMinutes(item, session);
  const check = verificationOf(item, session);
  return (
    <li id={id} className={`checklist-item checklist-${item.status}${interrupted ? ' checklist-interrupted' : ''}${item.source === 'report' ? ' checklist-guess' : ''}`}>
      <button type="button" className="checklist-item-head" onClick={onToggle} aria-expanded={open} aria-controls={detailsId}>
        <span className="checklist-index" aria-hidden="true">{index}</span>
        <span className="checklist-item-label">
          {item.label}
          {item.recheck && <Badge className="checklist-tag" variant="warning" label="재확인" title="완료 뒤 대상 파일이 바뀌어 다시 확인이 필요합니다" />}
          {stale > 0 && <Badge className="checklist-tag" variant="warning" label={`정체 ${stale}분`} title="실행 중인데 이 항목의 보고가 오래 없습니다" />}
          {check && check.tone !== 'self' && <Badge className="checklist-tag" variant={CHECK_BADGE_VARIANTS[check.tone] ?? 'neutral'} label={check.label} title={check.note} />}
          {item.owner === 'user' && <Badge className="checklist-tag" label="✎" title="사용자가 화면에서 마지막으로 고친 항목" />}
        </span>
        <span className="checklist-state"><span aria-hidden="true">{symbol} </span>{stateLabel(item, activeLabel)}</span>
        {/* 세부 개수는 세부가 없어도 칸을 남겨 항목마다 오른쪽 끝 같은 열에 맞춤 */}
        <span className="checklist-step-count" title={activeSteps.length ? `세부 작업 ${doneSteps}/${activeSteps.length} 완료` : undefined}>{activeSteps.length > 0 ? `${doneSteps}/${activeSteps.length}` : ''}</span>
        <span className="checklist-chevron" aria-hidden="true">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div id={detailsId} className="checklist-item-body">
          <ChecklistBody item={item} allItems={allItems} actions={actions} />
          {item.steps?.length > 0 && (
            <ol className="checklist-steps">
              {item.steps.map((step) => <ChecklistStep key={step.id} step={step} parent={item} actions={actions} />)}
            </ol>
          )}
          {item.status === 'done' && !item.evidence && !item.steps?.length && <p className="checklist-note">완료 보고됨 · 확인 근거 미첨부</p>}
          {item.owner && <p className="checklist-note">최근 상태 보고: {ownerLabel(item.owner)}</p>}
          <ItemActions item={item} actions={actions} />
          {onMakeSubtask && !['done', 'cancelled'].includes(item.status) && (
            <div className="checklist-subtask">
              <Button size="sm" variant="ghost" label="↳ 하위 작업으로 만들기" onClick={() => onMakeSubtask(item)}
                tooltip="이 항목의 제목을 작업 내용 초안으로 채운 하위 작업 새 작업 화면을 엽니다" />
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function ChecklistStep({ step, parent, actions }) {
  const { interrupted, activeLabel } = actions;
  const [symbol] = STATES[step.status] ?? STATES.pending;
  const check = verificationOf(step, actions.session);
  return (
    <li className={`checklist-step checklist-${step.status}${interrupted ? ' checklist-interrupted' : ''}`}>
      <span className="checklist-symbol" aria-hidden="true">{symbol}</span>
      <div className="checklist-item-content">
        <div className="checklist-item-title">
          <span>{step.label}{check && check.tone !== 'self' && <Badge className="checklist-tag" variant={CHECK_BADGE_VARIANTS[check.tone] ?? 'neutral'} label={check.label} title={check.note} />}</span>
          <span className="checklist-state">{stateLabel(step, activeLabel)}</span>
        </div>
        <ChecklistBody item={step} actions={actions} step />
        <ItemActions item={step} parent={parent} actions={actions} />
      </div>
    </li>
  );
}

// 대상 파일·설명·확인 근거·선행 항목·시각·확인 수준·품질 경고
function ChecklistBody({ item, allItems = [], actions, step = false }) {
  const { fileLinks, session } = actions;
  const check = verificationOf(item, session);
  const warnings = lintItem(item, { step });
  const deps = (item.dependsOn ?? []).map((dep) => allItems.find((candidate) => candidate.id === dep)).filter(Boolean);
  const times = [
    item.startedAt && `시작 ${clock(item.startedAt)}`,
    item.doneAt && `완료 ${clock(item.doneAt)}`,
    item.startedAt && item.doneAt && `걸린 시간 ${durationText(item.startedAt, item.doneAt)}`,
    !item.doneAt && item.updatedAt && `마지막 보고 ${clock(item.updatedAt)}`,
  ].filter(Boolean);
  return (
    <>
      {item.files?.length > 0 && (
        <ul className="checklist-files" aria-label="대상 파일">
          {item.files.map((file) => {
            const changed = fileLinks?.find(file);
            if (!changed) {
              // 완료했는데 이 작업에서 수정 기록이 없는 계획 파일 (확인만 한 파일이면 정상)
              const untouched = fileLinks && item.status === 'done';
              return <li key={file} title={untouched ? `${file}\n완료 보고됐지만 이 작업에서 수정 기록이 없습니다 (확인만 한 파일이면 정상)` : file}>→ <code>{file}</code>{untouched && <span className="checklist-file-untouched"> · 수정 없음</span>}</li>;
            }
            return (
              <li key={file} title={`${file}\n이 작업에서 수정됨 · 누르면 변경 파일로 이동`}>
                → <Link type="inherit" className="checklist-file-link" onClick={() => fileLinks.onOpen(changed)}><code>{file}</code> <span className="checklist-file-changed">✎ 수정됨</span></Link>
              </li>
            );
          })}
        </ul>
      )}
      {item.status === 'blocked' && <p className="checklist-detail checklist-blocked-reason"><strong>막힌 이유</strong> {item.detail || '보고된 이유 없음'}</p>}
      {item.status !== 'blocked' && item.detail && <p className="checklist-detail">{item.detail}</p>}
      {item.status === 'cancelled' && item.reason && <p className="checklist-detail"><strong>제외 이유</strong> {item.reason}</p>}
      {deps.length > 0 && <p className="checklist-detail"><strong>선행</strong> {deps.map((dep) => `${allItems.indexOf(dep) + 1}. ${dep.label}${['done', 'cancelled'].includes(dep.status) ? ' ✓' : ''}`).join(' · ')}</p>}
      {item.evidence && <p className="checklist-evidence"><strong>확인 근거</strong> {item.evidence}</p>}
      {check && <p className={`checklist-note checklist-check-${check.tone}`}>확인 수준: {check.label}{check.note ? ` — ${check.note}` : ''}</p>}
      {item.source === 'report' && <p className="checklist-note">에이전트가 보고하지 않아 허브가 결과 보고의 변경 사항에서 추정한 항목입니다. 완료·진행 수에 세지 않습니다.</p>}
      {warnings.length > 0 && <p className="checklist-note checklist-lint">⚠ {warnings.join(' · ')}</p>}
      {times.length > 0 && <p className="checklist-note">{times.join(' · ')}</p>}
    </>
  );
}

const clock = (iso) => new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });

// 항목 편집 줄: 상태 바꾸기·이름 고치기·순서·삭제·세부 추가, 막힌 항목 답하기, 로그에서 보기
function ItemActions({ item, parent = null, actions }) {
  const { edit, remove, busy, session, onOpenTask } = actions;
  const [renaming, setRenaming] = useState(false);
  const [label, setLabel] = useState(item.label);
  const [missingLog, setMissingLog] = useState(false);
  const target = { id: item.id, ...(parent && { parentId: parent.id }) };
  const setStatus = async (status) => {
    if (status === item.status) return;
    const reason = status === 'cancelled' ? window.prompt('제외 이유 (선택)', '') : null;
    await edit([{ op: 'status', ...target, status, ...(reason && { reason }) }]);
  };
  return (
    <div className="checklist-actions">
      {item.status === 'blocked' && onOpenTask && <Button size="sm" variant="ghost" icon={<Icon name="undo" size={14} />} label="답하기" tooltip="작업을 열고 입력창에 이 항목에 대한 답 초안을 채웁니다" onClick={() => replyTo(session, item, onOpenTask)} />}
      {!parent && <Button size="sm" variant="ghost" label="로그에서 보기" tooltip="이 항목을 마지막으로 바꾼 로그 위치로 이동" onClick={() => setMissingLog(!jumpToLog(item.id))} />}
      {missingLog && <span className="form-hint">로그에 표시된 기록 없음</span>}
      <Selector size="sm" width={110} label={`${item.label} 상태 바꾸기`} isLabelHidden options={STATUS_OPTIONS} value={item.status} isDisabled={busy} onChange={setStatus} />
      {renaming
        ? (
          <form className="checklist-rename" onSubmit={(event) => { event.preventDefault(); if (label.trim() && label.trim() !== item.label) edit([{ op: 'edit', ...target, label: label.trim() }]); setRenaming(false); }}>
            <TextInput size="sm" width={220} label="항목 이름" isLabelHidden value={label} maxLength={160} hasAutoFocus onChange={setLabel} />
            <Button size="sm" type="submit" label="저장" isDisabled={busy} />
            <Button size="sm" variant="ghost" label="취소" onClick={() => setRenaming(false)} />
          </form>
        )
        : <Button size="sm" variant="ghost" label="이름 고치기" isDisabled={busy} onClick={() => { setLabel(item.label); setRenaming(true); }} />}
      {!parent && <IconButton size="sm" variant="ghost" icon={<Icon name="arrowUp" size={14} />} label="위로" isDisabled={busy} onClick={() => edit([{ op: 'move', id: item.id, delta: -1 }])} />}
      {!parent && <IconButton size="sm" variant="ghost" icon={<Icon name="arrowDown" size={14} />} label="아래로" isDisabled={busy} onClick={() => edit([{ op: 'move', id: item.id, delta: 1 }])} />}
      {!parent && <Button size="sm" variant="ghost" icon={<Icon name="plus" size={14} />} label="세부" tooltip="세부 작업 추가" isDisabled={busy} onClick={() => { const text = window.prompt('추가할 세부 작업', ''); if (text?.trim()) edit([{ op: 'add', parentId: item.id, label: text.trim() }]); }} />}
      <IconButton size="sm" variant="ghost" icon={<Icon name="trash" size={14} />} label="삭제" isDisabled={busy} onClick={() => remove(item, parent)} />
    </div>
  );
}

const KIND_LABELS = { report: '보고', reject: '거부', user: '사용자', review: '검증', fallback: '추정' };
// 변경 이력: 보고·거부·사용자 편집·Codex 판정·추정 채움 (최근 것부터)
function ChecklistHistory({ session }) {
  const log = session.checklistLog ?? [];
  if (!log.length) return null;
  return (
    <details className="checklist-history">
      <summary>변경 이력 {log.length}건</summary>
      <ol>
        {log.slice(-20).reverse().map((entry, index) => (
          <li key={`${entry.at}-${index}`}>
            <span className="form-hint">{clock(entry.at)} · {KIND_LABELS[entry.kind] ?? entry.kind}{entry.round ? ` · 요청 ${entry.round}` : ''}</span>
            <ul>{entry.lines.map((line, lineIndex) => <li key={lineIndex}>{line}</li>)}</ul>
          </li>
        ))}
      </ol>
    </details>
  );
}
