import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as api from './api.js';
import { AttachmentBar, useAttachments } from './attachments.jsx';
import { DiffViewer, LineStats, fileStatusLabel } from './DiffViewer.jsx';
import { CopyButton, Markdown, MarkdownContext } from './markdown.jsx';
import { HubMessage, HubPassedRow, HubTurnList, HubTurnNav, HubViewContext, buildTurns, isPassedReview, matchEditedPath, useHubTurns, useReadMark } from './HubTurns.jsx';
import { submitOnEnter } from './NewSessionForm.jsx';
import { TitleRow } from './Usage.jsx';
import { TaskChecklist } from './TaskChecklist.jsx';
import { checklistProgress, completeWarning } from './checklist-model.js';
import { StatusShape, sessionCategoryColor, statusShapeOf } from './ui2.jsx';
import { AutoRetryNotice, PermissionRequests, PlanApprovalBanner } from './TaskAutomationCards.jsx';
import { TaskWorkflow } from './TaskWorkflow.jsx';
import { BudgetBanner, FailureDiagnosis, PokeBar, StallBanner } from './RunInterventions.jsx';
import { AlertTray } from './AlertTray.jsx';
import { canHold, heldQueue, isHeld, stripStageReport, taskReports, waitLabel } from '../../shared/workflow.js';
import { parseFindings } from '../../shared/review-findings.js';
import { partPlainText, splitReport } from './reportParts.js';
import { useConfirm } from './ConfirmDialog.jsx';
import { latestActivity, shortSeconds } from './panel-utils.js';
import { endsWithQuestion } from '../../shared/questions.js';
import { recordUsage } from './shortcutUsage.js';
import { consumeInputFocusRequest, focusLater, isTypingTarget, requestInputFocus, usePublishedActions } from './sessionActions.js';
import {
  EVENT_KIND_LABELS, PENDING_STATUSES, PURPOSES, STATUS_LABELS,
  appendEvents, categoryLabel, categoryOf, checklistItemDraft, childrenOf, copyText, createEventSync, describeActivity, describeTool, formatDuration, formatTokens, projectOf, providerLabel,
  isReadOnlyTask, subtaskBlockReason, subtaskPrefill, useNow, useResultViewRequest, useStoredState,
} from './util.js';

// 하단에서 이 거리 안이면 "맨 아래를 보고 있음" 으로 판단
const STICK_TO_BOTTOM_PX = 48;
const TOOL_KINDS = new Set(['tool', 'tool_result', 'system']);
// 이 시간 넘게 새 기록이 없으면 멈춘 것처럼 보이므로 안내
const QUIET_WARNING_MS = 2 * 60_000;
const FAILURE_CAUSE_MAX_CHARS = 400;
const TOAST_DURATION_MS = 6000;
// 완료 처리(과거 기록으로 이동)할 수 있는 끝난 상태. 서버 index.js 의 CLOSABLE_STATUSES 와 같게 유지
const CLOSABLE_STATUSES = new Set(['completed', 'failed', 'stopped', 'blocked']);

// allSessions: 선행 작업 이름·상태 표시용 전체 요약 목록
// peerSession: 허브 관리 대화에서 상대 AI 의 현재 대화 요약 (함께 보기·주고받기 표시용)
// inPane: 허브 좌우 구역 안에 표시 (상대 대화가 옆 구역에 보이므로 합쳐 보기 없음)
// 대기 지시를 자동 전송하지 않도록 고른 세션 표시 (localStorage, App 의 flushQueuedMessage 판단에도 씀)
export const queueHoldKey = (sessionId) => `queueHold:${sessionId}`;

// 작업 화면 머리줄의 분야·목적 선택. 바꾸면 목록·통계 분류만 바뀌고 이미 시작한 작업의 지시문은 그대로
function ClassificationPicker({ session, categories, onError }) {
  const update = (patch) => api.updateSession(session.id, patch).catch((error) => onError(error.message));
  const known = categories.some((category) => category.id === categoryOf(session));
  return (
    <span className="classification-picker" title="분야·목적 바꾸기 (목록·통계 분류용. 이미 시작한 작업의 지시문·서브에이전트는 시작 때 값 그대로)">
      <select value={categoryOf(session)} onChange={(event) => update({ category: event.target.value })} aria-label="작업 분야">
        {!known && <option value={categoryOf(session)}>{categoryLabel(categories, session.category)}</option>}
        {categories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(categories, category.id)}</option>)}
      </select>
      <select value={session.purpose ?? 'general'} onChange={(event) => update({ purpose: event.target.value })} aria-label="작업 목적">
        {PURPOSES.map((purpose) => <option key={purpose.id} value={purpose.id}>{purpose.label}</option>)}
      </select>
      {!session.hubTask && session.status !== 'running' && (
        <button type="button" className={`unity-toggle${session.options?.unity ? ' on' : ''}`} aria-pressed={Boolean(session.options?.unity)}
          title={session.options?.unity ? 'Unity 에디터 연동 켜짐 — AI 가 켜져 있는 Unity 에디터를 조회·즉석 테스트합니다. 누르면 끔 (다음 실행부터)' : '필요할 때 Unity 에디터 연동 켜기 — AI 가 Unity 에디터로 확인·테스트할 수 있게 됩니다 (다음 실행부터)'}
          onClick={() => update({ unity: !session.options?.unity })}>🎮</button>
      )}
      {session.status === 'running' && session.options?.unity && <span className="unity-badge" title="Unity 에디터 연동으로 실행">🎮</span>}
    </span>
  );
}

export function SessionView({ session, allSessions, categories = [], maxConcurrent,showChecklist = true, peerSession = null, inPane = false, queuedMessage, onQueue, onSelect, onCopyToNew, onDeleted, onOpenNextUnseen = null }) {
  const [prompt, setPrompt] = useStoredState(`draft:${session.id}`, '');
  const [errorMessage, setErrorMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [toast, setToast] = useState(null);
  // null 이면 닫힘, { path } 면 해당 파일을 연 상태로 Diff 뷰어 표시
  const [diffViewer, setDiffViewer] = useState(null);
  const [confirmDialog, confirm] = useConfirm();
  const attachments = useAttachments();
  const promptRef = useRef(null);
  const isRunning = session.status === 'running';
  const isPending = PENDING_STATUSES.has(session.status);
  // 허브 AI 끼리 주고받는 중이면 사용자 메시지는 대기열로
  const isRelaying = Boolean(session.relay);
  const isBusy = isRunning || isRelaying;
  const totalCostUsd = session.totalCostUsd;
  const [showPeer, setShowPeer] = useStoredState('hub:showPeer', true);
  const peerLabel = peerSession ? providerLabel(peerSession.provider) : '';
  const mergePeer = Boolean(peerSession) && showPeer;
  // 허브 화면은 상대 AI 대화를 시간순으로 합쳐 표시
  const peerEvents = useSessionEvents(mergePeer ? peerSession.id : null);
  const mergedEvents = peerEvents.map((event) => ({ ...event, source: peerLabel }));
  // 함께 볼 때는 서버가 전달하며 남긴 사본(relay)을 숨김. 원문이 상대 대화에 그대로 보이므로
  const ownEvents = mergePeer ? session.events.filter((event) => !event.relay) : session.events;
  const logEvents = mergedEvents.length === 0
    ? ownEvents
    : [...ownEvents, ...mergedEvents.filter((event) => !(mergePeer && event.relay))].sort((a, b) => a.at.localeCompare(b.at));

  const runAction = async (action) => {
    setErrorMessage('');
    try {
      await action();
    } catch (error) {
      setErrorMessage(error.message);
    }
  };

  const showToast = (message, undo) => setToast({ message, undo, id: Date.now() });
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), TOAST_DURATION_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const sendNow = async (text) => {
    setSending(true);
    setErrorMessage('');
    try {
      const summary = await api.sendMessage(session.id, text);
      // 같은 작업 공간·한도 등에 막히면 서버가 지시를 대기열에 넣음 (queueIfCannotRun)
      if (summary?.status === 'queued') showToast('지금은 바로 실행할 수 없어 지시를 대기열에 넣었습니다. 막은 작업이 끝나면 자동으로 보냅니다');
      return true;
    } catch (error) {
      setErrorMessage(error.message);
      return false;
    } finally {
      setSending(false);
    }
  };

  const send = async (event) => {
    event.preventDefault();
    if (!prompt.trim() || sending || attachments.uploading) return;
    const text = attachments.withAttachments(prompt.trim());
    // 실행 중·시작 전이면 대기열에 보관. 끝나는 즉시 자동 전송
    if (isBusy || isPending) {
      onQueue(queuedMessage ? `${queuedMessage}\n\n${text}` : text);
      setPrompt('');
      attachments.clear();
      return;
    }
    if (await sendNow(text)) {
      setPrompt('');
      attachments.clear();
    }
  };

  // 단일·허브의 대기 지시를 끝나는 즉시 보내지 않고 확인 후 보내기. App 의 자동 전송이 같은 key 를 확인
  const [holdQueued, setHoldQueued] = useStoredState(queueHoldKey(session.id), false);
  useEffect(() => {
    if (!queuedMessage) {
      // 화면 상태와 저장값이 어긋나 있어도(App 이 직접 저장) 대기열이 비면 보류를 확실히 해제
      localStorage.removeItem(queueHoldKey(session.id));
      if (holdQueued) setHoldQueued(false);
    }
  }, [queuedMessage]);

  // 응답 중이어도 기다리지 않고 새 대화에서 바로 시작 (지금 대화는 지난 대화로 남아 계속 진행)
  const runInNewChat = async () => {
    if (!prompt.trim() || sending || attachments.uploading) return;
    setErrorMessage('');
    setSending(true);
    const draftKey = `draft:${session.id}`;
    try {
      await api.sendInNewHubConversation(session.provider, attachments.withAttachments(prompt.trim()));
      // 새 대화로 바뀌며 이 화면이 먼저 사라지면 setPrompt 의 저장 삭제가 실행되지 않아 지난 대화 입력칸에 글이 남으므로 직접 지움
      localStorage.removeItem(draftKey);
      setPrompt('');
      attachments.clear();
    } catch (error) {
      // 새 대화로 바뀐 뒤 실패하면 이 화면은 교체돼 오류가 사라지므로 알림으로 알림. 입력은 지우지 않아 이전 대화 입력칸에 남음
      if (error.resetDone) window.alert(`새 대화는 만들었지만 지시를 보내지 못했습니다: ${error.message}\n입력한 내용은 이전 대화의 입력칸에 남아 있습니다.`);
      else setErrorMessage(error.message);
    } finally {
      setSending(false);
    }
  };

  const sendQueued = async () => {
    if (await sendNow(queuedMessage)) onQueue(null);
  };

  // Claude 실행 중이면 대기열 대신 지금 턴에 바로 반영 (서버가 지원하지 않는 턴이거나 응답이 끝나 가면 409 → 'rejected')
  const canInject = isRunning && session.provider === 'claude';
  const injectNow = async (text) => {
    setSending(true);
    setErrorMessage('');
    try {
      await api.injectMessage(session.id, text);
      return 'sent';
    } catch (error) {
      if (error.status === 409) return 'rejected';
      setErrorMessage(error.message);
      return 'error';
    } finally {
      setSending(false);
    }
  };
  const sendInject = async () => {
    if (!prompt.trim() || sending || attachments.uploading) return;
    const text = attachments.withAttachments(prompt.trim());
    const outcome = await injectNow(text);
    if (outcome === 'error') return;
    if (outcome === 'rejected') {
      onQueue(queuedMessage ? `${queuedMessage}\n\n${text}` : text);
      showToast('지금 실행에는 바로 반영할 수 없어 대기열에 추가했습니다');
    }
    setPrompt('');
    attachments.clear();
  };
  // 찌르기: 미리 정한 방향 지시를 지금 턴에 바로 넣음. 넣을 수 없으면 대기열 (RunInterventions.jsx)
  const poke = async (item) => {
    if (sending) return;
    const outcome = await injectNow(item.text);
    if (outcome === 'sent') showToast(`찌르기: ${item.label}`);
    else if (outcome === 'rejected') {
      onQueue(queuedMessage ? `${queuedMessage}\n\n${item.text}` : item.text);
      showToast('지금 실행에는 바로 반영할 수 없어 찌르기를 대기열에 추가했습니다');
    }
  };
  // 실패 진단이 제안한 지시를 입력칸에 넣음 (사용자가 고쳐 보냄)
  const applySuggestion = (text) => {
    setPrompt(text);
    focusLater(() => promptRef.current?.focus());
  };
  const injectQueued = async () => {
    const outcome = await injectNow(queuedMessage);
    if (outcome === 'sent') onQueue(null);
    else if (outcome === 'rejected') showToast('지금 실행에는 바로 반영할 수 없어 대기열에 그대로 둡니다');
  };

  const stop = async () => {
    const ok = await confirm({
      title: '작업 중단',
      message: '이 작업을 중단합니다. 진행 중인 AI 응답은 버려집니다. 이미 수정된 파일은 그대로 남습니다.',
      confirmLabel: '중단',
      danger: true,
    });
    if (ok) runAction(() => api.stopSession(session.id));
  };
  const remove = async () => {
    const ok = await confirm({
      title: '기록 삭제',
      message: `"${session.title}" 기록을 삭제합니다. 작업 폴더의 파일은 그대로 남으며, 삭제한 기록은 되돌릴 수 없습니다.`,
      confirmLabel: '삭제',
      danger: true,
    });
    if (!ok) return;
    runAction(async () => {
      await api.deleteSession(session.id);
      onDeleted();
    });
  };
  // 보관·고정은 확인 창 대신 실행 취소 토스트
  const toggleArchive = () => runAction(async () => {
    const archived = !session.archived;
    await api.updateSession(session.id, { archived });
    showToast(archived ? '보관함으로 옮겼습니다' : '보관을 해제했습니다', () => api.updateSession(session.id, { archived: !archived }));
  });
  const togglePin = () => runAction(async () => {
    const pinned = !session.pinned;
    await api.updateSession(session.id, { pinned });
    showToast(pinned ? '목록 위에 고정했습니다' : '고정을 해제했습니다', () => api.updateSession(session.id, { pinned: !pinned }));
  });
  const cancelPending = async () => {
    const ok = await confirm(session.launch?.followUp
      ? { title: '대기 지시 취소', message: '대기 중인 지시를 버리고 작업을 대기 전 상태로 되돌립니다. 필요하면 지시를 다시 보내세요.', confirmLabel: '취소하기', danger: true }
      : { title: '대기 취소', message: '아직 시작하지 않은 이 작업을 취소합니다. 나중에 `다시 시도` 로 다시 대기열에 넣을 수 있습니다.', confirmLabel: '취소하기', danger: true });
    if (ok) runAction(() => api.stopSession(session.id));
  };
  const closeWorktree = async (action) => {
    const { branch, baseBranch } = session.worktree;
    const ok = await confirm(action === 'merge'
      ? { title: '원래 브랜치에 병합', message: `작업 공간의 변경을 커밋해 ${baseBranch} 에 병합하고, 작업 공간 폴더와 브랜치 ${branch} 를 정리합니다. 원래 폴더에 커밋 안 된 변경이 겹치면 병합이 취소됩니다.`, confirmLabel: '병합' }
      : { title: '변경 버리기', message: `작업 공간 폴더와 브랜치 ${branch} 를 삭제합니다. 이 작업이 만든 변경은 모두 사라지며 되돌릴 수 없습니다.`, confirmLabel: '버리기', danger: true });
    if (ok) runAction(() => api.worktreeAction(session.id, action));
  };
  const exportMarkdown = () => runAction(async () => {
    let changedFiles = null;
    try {
      changedFiles = await api.fetchChanges(session.id);
    } catch {
      // 변경 파일 조회 실패는 보고서에서 생략
    }
    downloadText(`${session.title.replace(/[\\/:*?"<>|]/g, '_')}.md`, buildReport(session, logEvents, changedFiles));
    showToast('Markdown 보고서를 내려받았습니다');
  });

  const firstPrompt = session.request ?? session.launch?.prompt ?? session.events.find((event) => event.kind === 'user')?.text ?? '';
  const copyDraft = (prompt) => ({
    mode: session.hubTask ? 'hub' : 'single',
    provider: session.provider,
    cwd: projectOf(session),
    prompt,
    category: session.category,
    completionCriteria: session.completionCriteria,
    options: session.options && { isolate: session.options.isolate, timeLimitMinutes: session.options.timeLimitMinutes ?? 0, models: session.options.models ?? {},
      noSubagents: Boolean(session.options.noSubagents), budgetUsd: session.options.budgetUsd ?? 0, purpose: session.purpose ?? 'general', unity: session.options.unity,
      autoSubtasks: Boolean(session.options.autoSubtasks) },
  });
  const copyToNew = () => onCopyToNew(copyDraft(firstPrompt));
  // 하위 작업: 자식은 parentId 로 역산. 추가는 부모 설정을 채운 새 작업 화면으로 (허브 좌우 구역에서는 안 씀)
  const subtasks = childrenOf(allSessions, session.id);
  const subtaskBlocked = subtaskBlockReason(session, allSessions);
  const canAddSubtask = !inPane && !subtaskBlocked;
  const addSubtask = (draft = '') => onCopyToNew(subtaskPrefill(session, draft));
  // 작업 AI 가 최종 보고에 남긴 하위 작업 제안. 승인하면 대기열 자식이 생기고 서버가 부모·자식 갱신을 보냄
  const proposals = session.subtaskProposals ?? [];
  const approveProposal = (proposal) => runAction(async () => {
    await api.approveSubtask(session.id, proposal.key);
    showToast(`"${proposal.title}" 하위 작업을 대기열에 추가했습니다`);
  });
  // 대기 제안을 선행 순서대로 모두 승인. 막힌 제안은 사유를 오류 줄에 표시
  const approveAllProposals = () => runAction(async () => {
    const { approved, failed } = await api.approveAllSubtasks(session.id);
    if (approved.length) showToast(`하위 작업 ${approved.length}개를 대기열에 추가했습니다`);
    if (failed.length) setErrorMessage(`승인하지 못한 제안: ${failed.map((item) => `${item.title}(${item.error})`).join(', ')}`);
  });
  const rejectProposal = async (proposal) => {
    const dependents = proposals.filter((candidate) => candidate.status === 'pending' && candidate.dependsOnKey === proposal.key);
    const ok = await confirm({
      title: '하위 작업 제안 거절',
      message: `"${proposal.title}" 제안을 거절합니다. 거절한 제안은 다시 승인할 수 없습니다.${dependents.length ? ` 이 제안을 선행으로 둔 제안 ${dependents.length}개(${dependents.map((item) => item.title).join(', ')})도 승인할 수 없게 됩니다.` : ''}`,
      confirmLabel: '거절',
      danger: true,
    });
    if (ok) await runAction(() => api.rejectSubtask(session.id, proposal.key));
  };
  const parentTask = session.parentId ? allSessions.find((candidate) => candidate.id === session.parentId) : null;
  const canRetry = session.status === 'failed' || session.status === 'stopped';
  const canReviewChanges = session.kind !== 'hub' && !isPending;
  // 허브 관리 대화는 작업이 아니라 대화라 결과 요약 카드를 붙이지 않음
  const showSummary = session.kind !== 'hub' && !isRunning && logEvents.some((event) => event.kind === 'result');
  // 결과 요약을 로그 옆에 두기 (이 브라우저 전체 설정, 화면 폭 1280px 이상에서만 옆 배치 — CSS)
  const [summarySide, setSummarySide] = useStoredState('summary:side', false);
  const summaryBeside = summarySide && showSummary;
  // 남은 문제 → 같은 프로젝트·설정의 새 작업 초안
  const newTaskFromRemaining = (text) => onCopyToNew({
    ...copyDraft(`이전 작업 "${session.title || '작업'}" 의 남은 문제를 이어서 처리해 주세요.\n\n${text}`),
    completionCriteria: '',
  });

  // 다른 검토 필요 작업이 있으면 완료 처리하고 바로 다음 검토 필요 작업으로 (onOpenNextUnseen 이 없으면 숨김)
  // 옮겨 간 화면에서 바로 다음 지시를 쓸 수 있도록 입력창 포커스를 요청
  // 완료 처리 전 확인: 남은(대기·진행·막힘) 체크리스트 항목이 있으면 목록을 보여 주고 확인받음. 취소하면 false
  const confirmComplete = async () => {
    const warning = completeWarning(session);
    return !warning || confirm({ title: '남은 체크리스트 항목이 있습니다', message: warning, confirmLabel: '그래도 완료 처리' });
  };
  const completeTask = () => runAction(async () => {
    if (await confirmComplete()) await api.completeSession(session.id);
  });
  const completeAndOpenNext = () => runAction(async () => {
    if (!(await confirmComplete())) return;
    await api.completeSession(session.id);
    requestInputFocus();
    onOpenNextUnseen();
  });
  // 체크리스트 막힌 항목의 '답하기'(TaskChecklist): 이 작업의 입력창에 답 초안을 채우고 포커스
  useEffect(() => {
    if (inPane) return undefined;
    const handleReply = (event) => {
      if (event.detail?.sessionId !== session.id) return;
      setPrompt((previous) => (previous ? `${previous}\n${event.detail.text}` : event.detail.text));
      focusLater(() => promptRef.current?.focus());
    };
    window.addEventListener('checklist-reply', handleReply);
    return () => window.removeEventListener('checklist-reply', handleReply);
  }, [session.id, inPane]);
  const completeNextButton = onOpenNextUnseen && (
    <button
      onClick={completeAndOpenNext}
      title="완료 처리하고 다음 검토 필요 작업을 엽니다"
    >
      완료 처리하고 다음 검토 필요 작업 →
    </button>
  );

  const placeholder = isRelaying
    ? `${peerLabel || '다른 AI'} 와 주고받는 중 · 입력한 메시지는 끝나는 즉시 자동 전송됩니다`
    : isPending
    ? `${session.launch?.followUp ? '지시 대기 중' : '아직 시작 전'} · 입력한 지시는 대기열에 보관됩니다`
    : isBusy
      ? `실행 중 · 입력한 지시는 끝나는 즉시 자동 전송됩니다 (Enter 대기열 추가${canInject ? ', Alt+Shift+Enter 지금 반영' : ''}${session.kind === 'hub' ? ', Ctrl+Enter 새 대화로 즉시 실행' : ''})`
      : session.kind === 'hub'
        ? '추가 지시 (Enter 전송, Shift+Enter 줄바꿈, Ctrl+Enter 새 대화로 즉시 실행)'
        : '추가 지시 (Enter 전송, Shift+Enter 줄바꿈)';

  // 허브 좌우 구역은 두 화면이 함께 떠 있어 어느 쪽 동작인지 알 수 없으므로 올리지 않음
  const canClose = session.kind === 'single' && CLOSABLE_STATUSES.has(session.status) && !session.archived;
  const held = isHeld(session);
  const heldPosition = held ? heldQueue(allSessions ?? []).findIndex((item) => item.id === session.id) + 1 || '?' : 0;
  const focusPrompt = () => focusLater(() => promptRef.current?.focus());
  usePublishedActions('session', [
    { id: 'focus-input', label: '추가 지시 입력창으로 이동', hint: '입력 포커스 지시 메시지', run: focusPrompt },
    canClose && !session.closed && { id: 'complete', label: '완료 처리', hint: '과거 기록으로 이동', run: completeTask },
    canClose && !session.closed && onOpenNextUnseen && { id: 'complete-next', label: '완료 처리하고 다음 검토 필요 작업 열기', hint: '다음 결과 검토 안 읽은', run: completeAndOpenNext },
    canClose && session.closed && { id: 'reopen', label: '완료 처리 취소', run: () => runAction(() => api.reopenSession(session.id)) },
    canHold(session) && { id: 'hold', label: '보류', hint: '나중에 보류 순서대로 검토 목록에서 빼기', run: () => runAction(() => api.holdSession(session.id)) },
    held && { id: 'unhold', label: '보류 해제', hint: '검토 목록으로 되돌리기', run: () => runAction(() => api.unholdSession(session.id)) },
    canRetry && { id: 'retry', label: '다시 시도', hint: '재시도 실패 중단', run: () => runAction(() => api.retrySession(session.id)) },
    isRunning && { id: 'stop', label: '작업 중단', hint: '멈추기 정지', run: stop },
    isPending && { id: 'cancel-pending', label: '대기 중인 작업 취소', hint: '시작 전 대기 취소', run: cancelPending },
    queuedMessage && !isBusy && !isPending && { id: 'send-queued', label: '대기 지시 지금 보내기', hint: '대기열 전송', run: sendQueued },
    queuedMessage && canInject && { id: 'inject-queued', label: '대기 지시를 지금 실행에 바로 반영', hint: '대기열 즉시 반영 끼워넣기', run: injectQueued },
    queuedMessage && { id: 'edit-queued', label: '대기 지시를 입력창으로 가져와 수정', hint: '대기열 수정', run: () => { setPrompt((previous) => (previous ? `${previous}\n${queuedMessage}` : queuedMessage)); onQueue(null); focusPrompt(); } },
    queuedMessage && { id: 'cancel-queued', label: '대기 지시 취소', hint: '대기열 삭제', run: () => onQueue(null) },
    canReviewChanges && { id: 'diff', label: '변경 파일 보기', hint: 'diff 수정 내용', run: () => setDiffViewer({ path: null }) },
  ], !inPane);
  // 다른 작업에서 완료 처리하고 넘어왔으면 바로 입력할 수 있게 포커스
  useEffect(() => {
    if (!inPane && consumeInputFocusRequest()) focusPrompt();
  }, []);

  // 주의 칸(AlertTray, 입력창 위)에 모으는 안내. 급한 순서: urgent(답해야 진행) → warn(결정 필요) → info
  const alertItems = [
    isRunning && session.pendingPermissions?.length > 0 && {
      key: `permission:${session.pendingPermissions.length}`, level: 'urgent', label: `권한 요청 ${session.pendingPermissions.length}`,
      node: <PermissionRequests session={session} onError={setErrorMessage} />,
    },
    session.planPending && session.planReady && session.status === 'completed' && {
      key: 'plan', level: 'urgent', label: '계획 승인',
      node: <PlanApprovalBanner session={session} onError={setErrorMessage} />,
    },
    canRetry && {
      key: `failure:${session.status}`, level: 'urgent', label: session.status === 'failed' ? '실패' : '중단됨',
      node: <FailureBanner session={session} logEvents={logEvents} onRetry={() => runAction(() => api.retrySession(session.id))} onCopyToNew={copyToNew} onUseSuggestion={applySuggestion} />,
    },
    canInject && session.kind === 'single' && session.stall && {
      key: 'stall', level: 'warn', label: '헛돌기 감지',
      node: <StallBanner stall={session.stall} onPoke={poke} onStop={stop} disabled={sending} />,
    },
    session.budgetHit && !isRunning && !isPending && {
      key: `budget:${session.budgetHit.at}`, level: 'warn', label: '비용 상한',
      node: <BudgetBanner key={session.budgetHit.at} session={session} />,
    },
    session.worktree?.state === 'active' && !isRunning && !isPending && {
      key: 'worktree', level: 'warn', label: '작업 공간 병합 선택',
      node: (
        <div className="action-banner action-banner-worktree" role="status">
          <p>
            <strong>독립 작업 공간(브랜치 {session.worktree.branch})에서 작업했습니다.</strong>
            {' '}원래 폴더는 그대로입니다. `변경 파일` 로 확인한 뒤 반영 여부를 고르세요.
          </p>
          <div className="action-banner-buttons">
            <button className="primary-button" onClick={() => closeWorktree('merge')}>{session.worktree.baseBranch} 에 병합</button>
            <button onClick={() => setDiffViewer({ path: null })}>변경 파일 보기</button>
            <button className="danger-button" onClick={() => closeWorktree('discard')}>변경 버리기</button>
          </div>
        </div>
      ),
    },
    session.autoRetry && session.status === 'failed' && {
      key: 'auto-retry', level: 'info', label: '자동 재시도',
      node: <AutoRetryNotice autoRetry={session.autoRetry} />,
    },
    session.kind === 'single' && !isBusy && isLongContext(session) && {
      key: 'context', level: 'info', label: '맥락 큼',
      node: (
        <div className="context-notice" role="status">
          맥락이 커졌습니다 ({session.contextTokens ? `${formatTokens(session.contextTokens)} 토큰` : `입력 ${formatTokens(session.lastInputTokens)}`}).
          추가 지시마다 이 전체를 다시 처리하므로, 새 주제이거나 길게 이어갈 일이면 새 작업으로 시작하는 편이 사용량이 적습니다.
          {' '}<button type="button" className="link-button" onClick={copyToNew}>복제해 새 작업</button>
        </div>
      ),
    },
  ].filter(Boolean);

  return (
    <div className={`session-view ${session.kind === 'hub' ? 'session-hub' : ''}`}>
      {/* 제목 중심 머리말: 1줄 제목만, 2줄 상태·프로젝트·모델·비용 + 단추. 왼쪽 진행 링, 분야 색 띠(--category-color) */}
      <header
        className={`session-header${session.kind === 'single' ? ' session-header-category' : ''}`}
        style={session.kind === 'single' ? { '--category-color': sessionCategoryColor(categories, session) } : undefined}
      >
        {session.kind === 'single' && <ProgressRing session={session} />}
        <div className="session-header-main">
          {session.parentId && (
            <button type="button" className="link-button subtask-parent-link" onClick={() => onSelect(session.parentId)} title={`상위 작업: ${parentTask?.title ?? '(목록에 없음)'}`}>
              ↑ {parentTask?.title ?? '(목록에 없음)'}
            </button>
          )}
          {isReadOnlyTask(session) && <span className="form-hint" title="파일 수정 도구·Bash 없이 실행되고, 부모·다른 하위 작업을 기다리지 않고 동시에 실행됩니다"> · 읽기</span>}
          <EditableTitle session={session} onError={setErrorMessage} />
          <div className="session-header-sub">
            <div className="session-meta">
              <span className={`status status-${session.status}`}><StatusShape session={session} />{waitLabel(session) ?? STATUS_LABELS[session.status]}</span>
              {session.kind === 'single' && (
                <ClassificationPicker session={session} categories={categories} onError={setErrorMessage} />
              )}
              {session.provider} · <span title={session.cwd}>{projectOf(session)}</span>
              {session.worktree && (
                <span className={`worktree-badge worktree-${session.worktree.state}`} title={session.worktree.path}>
                  {' '}⑂ {session.worktree.branch}{session.worktree.state === 'merged' ? ' (병합됨)' : session.worktree.state === 'discarded' ? ' (버림)' : ''}
                </span>
              )}
              {session.provider === 'codex'
                ? ` · ${session.hasEstimatedCost ? `추정 $${totalCostUsd.toFixed(4)}${session.hasUnpricedUsage ? ' (일부 미집계)' : ''}` : '금액 기록 없음'}`
                : ` · $${totalCostUsd.toFixed(4)}`}
              {session.costRecalcCandidate && (
                <>
                  {' '}
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => api.recalculateCost(session.id).catch((error) => setErrorMessage(error.message))}
                    title="예전 기록은 CLI 가 알려준 누적 비용을 응답마다 그대로 더해 실제보다 크게 표시됐을 수 있습니다. 누르면 누적값의 증가분만 더해 다시 계산합니다 (되돌릴 수 없음)"
                  >
                    비용 보정
                  </button>
                </>
              )}
            </div>
            <div className="session-actions">
              {canReviewChanges && <button onClick={() => setDiffViewer({ path: null })} title="이 작업이 바꾼 파일과 변경 내용 보기">변경 파일</button>}
              {session.kind !== 'hub' && <button onClick={copyToNew} title="같은 요청·프로젝트·AI·옵션으로 새 작업 화면 열기 (수정 후 실행)">복제</button>}
              {isRunning && <button className="danger-button" onClick={stop}>중단</button>}
              <MoreMenu
                items={[
                  session.kind !== 'hub' && { label: 'Markdown 보고서로 내보내기', onClick: exportMarkdown },
                  { label: '첫 지시 복사', onClick: () => copyText(firstPrompt).then((ok) => ok && showToast('첫 지시를 복사했습니다')) },
                  { label: session.pinned ? '고정 해제' : '목록 위에 고정', onClick: togglePin },
                  session.kind !== 'hub' && {
                    label: session.archived ? '보관 해제' : '보관',
                    disabled: !session.archived && (isRunning || isPending || session.status === 'waiting'),
                    onClick: toggleArchive,
                  },
                  { label: '삭제', danger: true, disabled: isRunning, onClick: remove },
                ]}
              />
            </div>
          </div>
          {isRunning && session.kind === 'single' && <ActivityCaption events={session.events} />}
        </div>
      </header>
      {session.kind === 'single' && <TaskWorkflow key={session.id} session={session} onError={setErrorMessage} />}
      {/* 시작 전 작업은 아래 대기 요청 카드가 대신함 */}
      {session.kind !== 'hub' && !isPending && <RequestPanel text={firstPrompt} />}
      {(subtasks.length > 0 || canAddSubtask || proposals.length > 0) && (
        <SubtaskCard subtasks={subtasks} blockReason={inPane ? '허브 화면에서는 추가할 수 없음' : subtaskBlocked} onAdd={() => addSubtask()} onSelect={onSelect}
          proposals={proposals} parentStopped={session.status === 'stopped'} onApprove={approveProposal} onApproveAll={approveAllProposals} onReject={rejectProposal}
          autoApprove={Boolean(session.options?.autoSubtasks)} parentCost={session.totalCostUsd ?? 0} />
      )}
      {session.kind === 'hub' && session.retired && (
        <div className="hub-past-banner" role="status">
          지난 대화 기록입니다. 여기에 메시지를 보내면 이 대화가 이어지며, 현재 대화는 위 목록에서 다시 열 수 있습니다.
        </div>
      )}
      {(peerSession || (inPane && isRelaying)) && (
        <div className="hub-peer-bar">
          {peerSession && (
            <label className="checkbox-label">
              <input type="checkbox" checked={showPeer} onChange={(event) => setShowPeer(event.target.checked)} />
              {peerLabel} 대화 함께 보기
            </label>
          )}
          {isRelaying
            ? (
              <span className="hub-relay-status" role="status">
                <span className="run-status-pulse" aria-hidden="true" />
                {session.relay.waitingFor ? `${providerLabel(session.relay.waitingFor)} 의 답을 기다리는 중` : '상대 AI 와 주고받는 중'}
                {' '}({session.relay.hops}/{session.relay.maxHops})
                <button onClick={() => runAction(() => api.stopSession(session.id))}>멈추기</button>
              </span>
            )
            : <span className="form-hint">"{peerLabel} 에게 검토 받아줘" 처럼 요청하면 두 AI 가 주고받으며 진행합니다. 필요하면 AI 가 스스로 요청하기도 합니다</span>}
        </div>
      )}
      {isRunning && <RunStatusBar session={session} logEvents={logEvents} />}
      {canInject && session.kind === 'single' && !session.stall && <PokeBar onPoke={poke} disabled={sending} />}
      {/* 형제 요소끼리 key 가 겹치면 React 가 다시 그릴 때마다 요소를 중복 생성하므로 종류별 접두어를 붙임 */}
      {/* 오른쪽 작업 패널이 펼쳐져 있으면 체크리스트는 패널 탭에서 보여줌 */}
      {showChecklist && <TaskChecklist key={`checklist:${session.id}`} session={session} segments={false} startCollapsed onMakeSubtask={canAddSubtask ? (item) => addSubtask(checklistItemDraft(item)) : null} />}
      {isPending && (
        <PendingBanner
          session={session}
          allSessions={allSessions}
          maxConcurrent={maxConcurrent}
          onStartNow={() => runAction(() => api.startNow(session.id))}
          onCancel={cancelPending}
          onSelect={onSelect}
        />
      )}
      {/* 보류한 작업: 홈 '보류한 작업' 목록의 순서를 보여 줌 */}
      {held && (
        <div className="close-banner" role="status">
          <span>보류한 작업입니다 · 홈 <strong>보류한 작업</strong> 목록 {heldPosition}번째. 추가 지시를 보내면 보류가 풀립니다.</span>
          <button onClick={() => runAction(() => api.unholdSession(session.id))}>보류 해제</button>
          {canClose && <button onClick={completeTask}>완료 처리</button>}
        </div>
      )}
      {/* 끝난 작업은 결과를 확인한 뒤 완료 처리해 목록의 '과거 기록'으로 옮김. 나중에 할 일이면 보류 */}
      {session.kind === 'single' && CLOSABLE_STATUSES.has(session.status) && !session.archived && !held && (
        session.closed
          ? (
            <div className="close-banner" role="status">
              <span>완료 처리한 작업입니다 · 목록의 <strong>과거 기록</strong> 에 있습니다. 추가 지시를 보내면 다시 꺼내집니다.</span>
              <button onClick={() => runAction(() => api.reopenSession(session.id))}>완료 처리 취소</button>
            </div>
          )
          : (
            <div className="close-banner" role="status">
              <span>결과를 확인했으면 완료 처리해 <strong>과거 기록</strong> 으로 옮기세요.</span>
              <button className="primary-button" onClick={completeTask}>완료 처리</button>
              <button onClick={() => runAction(() => api.holdSession(session.id))} title="검토 목록에서 빼 두고 나중에 보류한 순서대로 이어서 합니다">보류</button>
              {completeNextButton}
            </div>
          )
      )}
      {isPending && session.launch?.prompt && (
        <section className="pending-request" aria-label="실행 대기 중인 요청">
          <h4>실행 대기 중인 요청</h4>
          <Markdown text={session.launch.prompt} />
        </section>
      )}
      {/* 결과 요약 + 로그. 평소엔 display: contents 라 배치 그대로, '옆에 두기'면 넓은 화면에서 로그 왼쪽·요약 오른쪽 */}
      <div className={`result-area ${summaryBeside ? 'result-area-side' : ''}`}>
        {showSummary && (
          <SummaryCardBoundary key={`summary:${session.id}`}>
          <SummaryCard
            session={session}
            logEvents={logEvents}
            onOpenDiff={(path) => setDiffViewer({ path })}
            onNotify={showToast}
            resizable
            side={summaryBeside}
            onToggleSide={() => setSummarySide(!summarySide)}
            onRetry={canRetry ? () => runAction(() => api.retrySession(session.id)) : null}
            onCopyToNew={canRetry ? copyToNew : null}
            onNewTask={session.kind === 'single' && !inPane ? newTaskFromRemaining : null}
          />
          </SummaryCardBoundary>
        )}
        <SessionLog key={`log:${session.id}`} events={logEvents} running={isRunning || (mergePeer && peerSession.status === 'running')} compact={showSummary} autoExpand={summaryBeside} keyboard={!inPane} pane={inPane}
          hub={inPane && session.kind === 'hub' ? {
            sessionId: session.id, provider: session.provider, cwd: session.cwd, busy: isBusy || (mergePeer && peerSession.status === 'running'),
            suggest: applySuggestion, focusInput: focusPrompt, openFile: (path) => setDiffViewer({ path }),
          } : null} />
      </div>
      <AlertTray items={alertItems} />
      {queuedMessage && (
        <div className="queued-message" role="status">
          <span className="queued-label">
            {isBusy || isPending ? `대기 중인 지시 · ${holdQueued ? '끝나면 확인 후 전송' : '끝나면 자동 전송'}` : '대기 중인 지시 · 실행이 끝났습니다'}
          </span>
          <pre>{queuedMessage}</pre>
          {(isBusy || isPending) && (
            <label className="checkbox-label" title="끄면 실행이 끝나도 보내지 않고, 결과를 본 뒤 `지금 보내기` 로 보냅니다">
              <input type="checkbox" checked={!holdQueued} onChange={(event) => setHoldQueued(!event.target.checked)} />
              자동 전송
            </label>
          )}
          {!isBusy && !isPending && <button className="primary-button" onClick={sendQueued} disabled={sending}>지금 보내기</button>}
          {canInject && <button onClick={injectQueued} disabled={sending} title="끝나기를 기다리지 않고 지금 실행 중인 턴에 바로 전달합니다">지금 반영</button>}
          <button onClick={() => { setPrompt((previous) => (previous ? `${previous}\n${queuedMessage}` : queuedMessage)); onQueue(null); }}>수정</button>
          <button onClick={() => onQueue(null)}>취소</button>
        </div>
      )}
      <form className="message-form" onSubmit={send}>
        <div className="message-input">
          <textarea
            ref={promptRef}
            rows={3}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              // 허브 관리 대화에서만 Ctrl(⌘)+Enter 는 새 대화로 즉시 실행
              if (session.kind === 'hub' && event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
                event.preventDefault();
                runInNewChat();
                return;
              }
              // Alt+Shift+Enter 는 지금 반영 (Claude 실행 중일 때만, 그 밖에는 줄바꿈도 하지 않고 무시)
              if (event.key === 'Enter' && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (canInject) sendInject();
                return;
              }
              submitOnEnter(event);
            }}
            {...attachments.inputHandlers}
            placeholder={placeholder}
            aria-label="세션에 보낼 메시지"
          />
          <AttachmentBar state={attachments} compact actions={
            <>
              {session.kind === 'hub' && (
                <button type="button" disabled={sending || !prompt.trim() || attachments.uploading} onClick={runInNewChat}
                  title="(Ctrl+Enter) 지금 대화는 멈추지 않고 지난 대화로 보관한 채 계속 진행하고, 이 지시를 새 대화의 첫 메시지로 바로 보내 병렬로 실행합니다 (같은 폴더의 파일을 동시에 고치지 않게 주의)">새 대화로 즉시 실행</button>
              )}
              {canInject && (
                <button type="button" disabled={sending || !prompt.trim() || attachments.uploading} onClick={sendInject}
                  title="(Alt+Shift+Enter) 끝나기를 기다리지 않고 지금 실행 중인 턴에 바로 전달합니다. 도구 실행 사이에 반영되며, 이미 답을 마무리하는 중이면 그 직후 이어서 처리합니다. 바로 반영할 수 없는 턴(검증 중 등)이면 대기열에 추가합니다">지금 반영</button>
              )}
              <button type="submit" className="primary-button" disabled={sending || !prompt.trim() || attachments.uploading}>
                {sending ? '전송 중…' : isBusy || isPending ? '대기열 추가' : '보내기'}
              </button>
            </>
          } />
        </div>
      </form>
      {errorMessage && <p className="error" role="alert">{errorMessage}</p>}
      {diffViewer && (
        <DiffViewer sessionId={session.id} title={session.title} initialPath={diffViewer.path} onClose={() => setDiffViewer(null)}
          onSendComments={session.kind === 'hub' ? undefined : (text) => { setPrompt((previous) => (previous.trim() ? `${previous}\n\n${text}` : text)); focusPrompt(); }} />
      )}
      {toast && (
        <div className="toast" role="status" key={toast.id}>
          {toast.message}
          {toast.undo && (
            <button className="link-button" onClick={() => { setToast(null); runAction(toast.undo); }}>실행 취소</button>
          )}
        </div>
      )}
      {confirmDialog}
    </div>
  );
}


// 승인 버튼을 막는 이유 (서버 approveProposal 과 같은 조건: 선행 제안이 승인됐고 그 자식 작업이 아직 있어야 함). 없으면 ''
// subtasks: 지금 있는 자식 작업 요약 (승인한 자식을 삭제해도 제안 기록은 approved 로 남음)
function proposalBlockReason(proposal, proposals, subtasks, parentStopped) {
  if (parentStopped) return '중단된 작업의 제안은 승인할 수 없음';
  if (!proposal.dependsOnKey) return '';
  const sibling = proposals.find((candidate) => candidate.key === proposal.dependsOnKey);
  if (sibling?.status === 'approved') {
    return subtasks.some((child) => child.id === sibling.childId) ? '' : `선행 제안 "${sibling.title}" 으로 만든 하위 작업이 삭제돼 승인할 수 없음`;
  }
  return sibling?.status === 'rejected' ? `선행 제안 "${sibling.title}" 을 거절해 승인할 수 없음` : `선행 제안 "${sibling?.title ?? proposal.dependsOnKey}" 을 먼저 승인하세요`;
}

// 하위 작업 목록: 제목·상태, 누르면 그 작업으로 이동. 추가는 부모 설정을 채운 새 작업 화면으로
// proposals: 작업 AI 가 제안한 하위 작업. 대기 제안은 요청을 펼쳐 보고 승인(대기열 자식 생성)·거절
// onApproveAll: 대기 제안 모두 승인 (선행 순서대로). autoApprove: 이 작업은 제안을 자동 승인함
// parentCost: 이 작업(부모) 자신의 비용. 하위 작업 비용과 합쳐 묶음 전체 비용을 보여줌 (Codex 는 추정액)
function SubtaskCard({ subtasks, blockReason, onAdd, onSelect, proposals = [], parentStopped = false, onApprove, onApproveAll, onReject, autoApprove = false, parentCost = 0 }) {
  const [busyKey, setBusyKey] = useState(null);
  // 접기 상태는 작업과 무관하게 브라우저에 기억 (하위 작업이 많으면 대화 기록이 좁아지므로)
  const [open, setOpen] = useStoredState('subtaskCardOpen', true);
  const childrenCost = subtasks.reduce((sum, child) => sum + (child.totalCostUsd ?? 0), 0);
  const ordered = [...subtasks].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  // 승인한 제안은 아래 하위 작업 목록에 같은 제목으로 보이므로, 결정할 일이 남은 대기 제안만 보여줌 (거절 기록도 숨김)
  const orderedProposals = proposals.filter((proposal) => proposal.status === 'pending').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const pendingCount = proposals.filter((proposal) => proposal.status === 'pending').length;
  const titleOf = (key) => proposals.find((candidate) => candidate.key === key)?.title ?? key;
  // 접었을 때 머리줄에 보일 상태별 개수 (예: 완료 3 · 실행 중 1 · 제안 2)
  const statusCounts = new Map();
  for (const child of ordered) {
    const label = STATUS_LABELS[child.status] ?? child.status;
    statusCounts.set(label, (statusCounts.get(label) ?? 0) + 1);
  }
  const collapsedSummary = [...[...statusCounts].map(([label, count]) => `${label} ${count}`), pendingCount > 0 ? `제안 ${pendingCount}` : ''].filter(Boolean).join(' · ');
  const decide = async (proposal, action) => {
    setBusyKey(proposal.key);
    try {
      await action(proposal);
    } finally {
      setBusyKey(null);
    }
  };
  return (
    <section className="subtask-card" aria-label="하위 작업">
      <div className="subtask-card-header">
        <h4>
          <button type="button" className="group-toggle" onClick={() => setOpen(!open)} aria-expanded={open} title={open ? '하위 작업 목록 접기 (대화 기록을 넓게)' : '하위 작업 목록 펼치기'}>
            {open ? '▾' : '▸'} 하위 작업 <span className="subtask-count">{subtasks.length}</span>
          </button>
          {!open && collapsedSummary && <span className="subtask-collapsed-summary">{collapsedSummary}</span>}
        </h4>
        {subtasks.length > 0 && (
          <span className="form-hint subtask-cost" title={`하위 작업 $${childrenCost.toFixed(2)} + 이 작업 $${parentCost.toFixed(2)} (Codex 검증 비용은 추정액 포함)`}>
            합계 ${(childrenCost + parentCost).toFixed(2)}
          </span>
        )}
        <button type="button" onClick={onAdd} disabled={Boolean(blockReason)} title={blockReason || '이 작업의 폴더·분야·모델 설정을 물려받는 하위 작업을 새 작업 화면에서 만듭니다 (체크리스트 항목에서도 만들 수 있음)'}>+ 추가</button>
      </div>
      {open && orderedProposals.length > 0 && (
        <div className="subtask-proposals">
          <p className="form-hint subtask-proposals-hint" title="승인하면 이 작업의 설정을 물려받아 대기열에 추가됩니다">
            AI 제안 승인 대기 {pendingCount}{autoApprove ? ' · 자동 승인' : ''}
            {pendingCount > 1 && (
              <button type="button" className="primary-button subtask-approve-all" disabled={Boolean(busyKey) || parentStopped}
                title={parentStopped ? '중단된 작업의 제안은 승인할 수 없음' : '대기 제안을 선행 순서대로 모두 승인합니다. 선행이 거절·삭제된 제안은 건너뜁니다'}
                onClick={() => decide({ key: '*' }, onApproveAll)}>{busyKey === '*' ? '처리 중…' : '모두 승인'}</button>
            )}
          </p>
          <ul className="subtask-proposal-list">
            {orderedProposals.map((proposal) => {
              const approveBlocked = proposalBlockReason(proposal, proposals, subtasks, parentStopped);
              const busy = busyKey === proposal.key;
              return (
                <li key={proposal.key} className="subtask-proposal">
                  <details>
                    <summary>
                      <span className="subtask-proposal-title" title={proposal.title}>{proposal.title}</span>
                      {proposal.readOnly && <span className="subtask-tag" title="파일을 고치지 않는 하위 작업이라 다른 작업과 동시에 실행됩니다">읽기</span>}
                      {proposal.dependsOnKey && <span className="subtask-tag" title={`선행: ${titleOf(proposal.dependsOnKey)}`}>선행</span>}
                    </summary>
                    <div className="subtask-proposal-prompt"><Markdown text={proposal.prompt} /></div>
                  </details>
                  <span className="subtask-proposal-actions">
                    <button type="button" className="primary-button" disabled={busy || Boolean(busyKey) || Boolean(approveBlocked)} title={approveBlocked || '이 제안으로 하위 작업을 만들어 대기열에 넣습니다'}
                      onClick={() => decide(proposal, onApprove)}>{busy ? '처리 중…' : '승인'}</button>
                    <button type="button" disabled={busy || Boolean(busyKey)} title="이 제안을 거절합니다 (되돌릴 수 없음)" onClick={() => decide(proposal, onReject)}>거절</button>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {open && <ul className="subtask-list">
        {ordered.map((child) => (
          <li key={child.id}>
            <button type="button" className="link-button subtask-link" onClick={() => onSelect(child.id)} title={`${child.title}\n누르면 이 하위 작업으로 이동`}>{child.title}</button>
            <span className={`status status-${child.status}`}>{STATUS_LABELS[child.status] ?? child.status}</span>
            {isReadOnlyTask(child) && <span className="subtask-tag" title="파일을 고치지 않는 하위 작업이라 다른 작업과 동시에 실행됩니다">읽기</span>}
            {child.planPending && !child.launch?.approvePlan && <span className="subtask-tag" title="읽기 전용 계획 단계라 다른 하위 작업과 동시에 실행됩니다. 구현은 같은 작업 공간에서 차례로">계획</span>}
            {child.closed && <span className="subtask-tag" title="완료 처리됨">✓</span>}
          </li>
        ))}
      </ul>}
    </section>
  );
}

// 현재 하는 일 자막: 실행 중 작업 머리에 마지막 도구 호출을 사람 말로 한 줄 (panel-utils.js latestActivity · util.js toolCaption)
function ActivityCaption({ events }) {
  const now = useNow(5000);
  const activity = latestActivity(events);
  if (!activity) return null;
  return (
    <p className="session-caption" title={activity.detail}>
      <span className="run-status-pulse" aria-hidden="true" />
      {activity.caption}
      <span className="session-caption-age">{shortSeconds(now - new Date(activity.at).getTime())}</span>
    </p>
  );
}

// 진행 중 상태: 지금 하는 행동, 경과 시간, 마지막 응답 시각. 1초마다 이 부분만 다시 그림
function RunStatusBar({ session, logEvents }) {
  const now = useNow(1000);
  const lastEvent = logEvents.at(-1);
  const runStartedAt = [...session.events].reverse().find((event) => (event.kind === 'user' && !event.injected) ||(event.kind === 'stage' && event.text.startsWith('사용자')))?.at
    ?? session.updatedAt;
  const quietMs = lastEvent ? now - new Date(lastEvent.at).getTime() : 0;

  return (
    <div className="run-status" role="status" aria-live="polite">
      <div className="run-status-main">
        <span className="run-status-pulse" aria-hidden="true" />
        <span className="run-status-activity">{describeActivity(lastEvent)}</span>
      </div>
      <div className="run-status-times">
        경과 {formatDuration(now - new Date(runStartedAt).getTime())}
        {lastEvent && <> · 마지막 응답 {new Date(lastEvent.at).toLocaleTimeString()} ({formatDuration(quietMs)} 전)</>}
      </div>
      {quietMs > QUIET_WARNING_MS && (
        <p className="run-status-warning">
          2분 넘게 새 응답이 없습니다. 빌드·테스트처럼 오래 걸리는 명령을 실행 중일 수 있습니다. 계속 멈춰 있으면 중단 후 재시도하세요.
        </p>
      )}
    </div>
  );
}

// 실패·중단 시 원인과 복구 버튼을 한곳에
function FailureBanner({ session, logEvents, onRetry, onCopyToNew, onUseSuggestion }) {
  const causeEvent = [...logEvents].reverse().find((event) => event.kind === 'error' || (event.kind === 'result' && event.isError));
  const cause = causeEvent?.text ?? '';
  return (
    <div className="action-banner action-banner-failure" role="alert">
      <p>
        <strong>{session.status === 'failed' ? '작업이 실패했습니다.' : '작업이 중단되었습니다.'}</strong>
        {' '}{session.launch
          ? '시작 전에 멈춘 작업입니다. 다시 시도하면 원래 요청으로 대기열에 다시 넣고, 동시 실행 한도가 허락하면 바로 시작합니다.'
          : '다시 시도하면 마지막 지시를 같은 대화에 다시 보냅니다.'}
      </p>
      {cause && (
        <pre className="failure-cause">
          원인: {cause.length > FAILURE_CAUSE_MAX_CHARS ? `${cause.slice(0, FAILURE_CAUSE_MAX_CHARS)}…` : cause}
        </pre>
      )}
      <div className="action-banner-buttons">
        <button className="primary-button" onClick={onRetry}>다시 시도</button>
        {session.kind !== 'hub' && <button onClick={onCopyToNew}>내용 수정해 새 작업</button>}
        {!session.launch && !session.failureDiagnosis && <FailureDiagnosis session={session} onRetry={onRetry} onUseSuggestion={onUseSuggestion} />}
      </div>
      {!session.launch && session.failureDiagnosis && <FailureDiagnosis session={session} onRetry={onRetry} onUseSuggestion={onUseSuggestion} />}
    </div>
  );
}

const CODEX_REVIEW_LABELS = { pass: '통과', issues: '지적 남음', failed: '검증 못 함' };

// 지적에 재현 방법 의무화: 지적별 재현 방법 유무. 재현 방법이 없는 지적은 낮은 신뢰로 표시 (shared/review-findings.js)
// citations: 검증 인용 확인 결과 (session.citationCheck, server/citations.js). 가리킨 파일·줄·심볼이 없는 지적은 헛지적 의심
function ReviewFindingTrust({ text, citations }) {
  const parsed = parseFindings(text);
  if (!parsed.findings.length) return null;
  const weak = parsed.findings.filter((finding) => !finding.repro);
  const suspects = citations?.suspects ?? [];
  return (
    <div className="review-trust">
      <span className={`review-trust-chip${weak.length ? ' low' : ''}`}>지적 {parsed.findings.length}개 · 재현 방법 {parsed.withRepro}개</span>
      {citations && <span className={`review-trust-chip${suspects.length ? ' low' : ''}`} title="지적이 가리킨 파일·줄 번호·심볼을 허브가 직접 확인했습니다 (파일 이름만 적은 경로는 확인하지 않음)">인용 확인 {citations.checked}개 · 헛지적 의심 {suspects.length}개</span>}
      {weak.length > 0 && (
        <details className="review-trust-weak">
          <summary>낮은 신뢰 {weak.length}개 (재현 방법 없음)</summary>
          <ul>{weak.map((finding, index) => <li key={index}>{finding.title}</li>)}</ul>
        </details>
      )}
      {suspects.length > 0 && (
        <details className="review-trust-weak">
          <summary>헛지적 의심 {suspects.length}개 (가리킨 대상이 없음)</summary>
          <ul>{suspects.map((suspect, index) => <li key={index}>{suspect.title} — {suspect.problems.join('; ')}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
// 결과 읽기 시간 기준 (공백 뺀 글자 수): 분당 읽는 양
const READ_CHARS_PER_MINUTE = 500;

// 완료 요약 카드: 결과 전문(보고 구역별 색 띠·아이콘·복사) · Codex 검증 · 지적 반영 보고 · 변경 파일. 홈 검토 데스크(HomePage.jsx)도 같은 카드를 씀
// 목차 칩: 결과 글의 보고 구역(splitReport, reportParts.js)과 아래 구역(검증 판정·지적 반영·변경 파일). 대상 요소는 data-toc-id 로 찾음
const TOC_LABEL_MAX_CHARS = 18;
const tocLabel = (text) => (text.length > TOC_LABEL_MAX_CHARS ? `${text.slice(0, TOC_LABEL_MAX_CHARS)}…` : text);
const PART_ICONS = { conclusion: '◎', change: '✎', verify: '✓', review: '⚖', warn: '⚠', cause: '⌕', note: 'ℹ' };
// 카드 높이 드래그 범위 (최대는 창 높이 비율)
const SUMMARY_MIN_HEIGHT_PX = 120;
const SUMMARY_MAX_HEIGHT_RATIO = 0.85;
const SUMMARY_KEY_RESIZE_PX = 40;
const NEXT_ACTION_MAX_CHARS = 4000;

// 변경 파일 목록. 결과 턴 수·상태가 바뀌면(후속 지시·지적 반영이 끝남) 다시 받음
function useSessionChanges(sessionId, refreshKey) {
  const [changes, setChanges] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const requestRef = useRef(0);
  const load = async () => {
    const requestId = ++requestRef.current;
    setErrorMessage('');
    try {
      const loaded = await api.fetchChanges(sessionId);
      if (requestId === requestRef.current) setChanges(loaded);
    } catch (error) {
      if (requestId === requestRef.current) setErrorMessage(error.message);
    }
  };
  useEffect(() => {
    load();
  }, [sessionId, refreshKey]);
  return { changes, errorMessage, load };
}

// 결과 요약 카드에서 오류가 나도 앱 전체가 꺼지지(검은 화면) 않고 카드 자리에 오류 문구만 보이게
class SummaryCardBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <section className="summary-card summary-card-error" role="alert">
        <strong>결과 요약을 그리다 오류가 났습니다.</strong> <span className="form-hint">{this.state.error.message}</span>{' '}
        <button type="button" className="link-button" onClick={() => this.setState({ error: null })}>다시 그리기</button>
      </section>
    );
  }
}

// 선택 기능 (작업 화면 SessionView 만 넘김, 홈 검토 데스크는 안 넘김)
// resizable: 아래 손잡이로 카드 높이 조절 · side/onToggleSide: 넓은 화면에서 로그 옆에 두기
// onRetry·onCopyToNew: 오류 결과 상단 버튼 · onNewTask(text): 남은 문제를 새 작업 초안으로 (이어할 일 저장도 이때만)
export function SummaryCard({ session, logEvents, onOpenDiff, onNotify, resizable = false, side = false, onToggleSide = null, onRetry = null, onCopyToNew = null, onNewTask = null }) {
  // 접힘은 작업마다 따로 (펼친 상태가 기본이라 접은 작업만 저장됨)
  const [collapsed, setCollapsed] = useStoredState(`collapsed:summary:${session.id}`, false);
  const [height, setHeight] = useStoredState('summary:height', null);
  const [wide, setWide] = useState(false);
  const [showRequest, setShowRequest] = useState(false);
  // 본문은 사용자 지시에 대한 보고, Codex 지적 반영 보고는 따로 덧붙임
  const { main: resultEvent, followUps, latest } = taskReports(logEvents);
  const resultText = (resultEvent && stripStageReport(resultEvent.text ?? '')) || '(결과 내용 없음)';
  const followUpTexts = followUps.map((event) => stripStageReport(event.text ?? '')).filter(Boolean);
  const copyAllText = [resultText, ...followUpTexts.map((text) => `## Codex 지적 반영\n${text}`)].join('\n\n');
  const parts = useMemo(() => splitReport(resultText), [resultText]);
  // 남은 문제 버튼은 최신 보고 기준: 마지막 지적 반영 보고에 남은 문제 구역이 있으면 그것(작업 전체 기준으로 쓰게 지시함), 없으면 처음 보고
  const latestFollowUpText = followUpTexts.at(-1) ?? '';
  const remaining = useMemo(() => {
    const fromFollowUp = latestFollowUpText ? splitReport(latestFollowUpText).find((part) => part.kind === 'warn') : null;
    return fromFollowUp ? { part: fromFollowUp, fromFollowUp: true } : { part: parts.find((part) => part.kind === 'warn') ?? null, fromFollowUp: false };
  }, [latestFollowUpText, parts]);
  const remainingAnchor = parts.find((part) => part.kind === 'warn');
  const review = session.codexReview;
  const requestText = session.request ?? session.launch?.prompt ?? logEvents.find((event) => event.kind === 'user')?.text ?? '';
  const resultCount = logEvents.filter((event) => event.kind === 'result').length;
  const { changes, errorMessage: changesError, load: loadChanges } = useSessionChanges(session.id, `${session.status}:${resultCount}`);
  const files = changes?.files ?? [];
  const totalAdded = files.reduce((sum, file) => sum + (file.added ?? 0), 0);
  const totalRemoved = files.reduce((sum, file) => sum + (file.removed ?? 0), 0);
  const isError = Boolean(latest?.isError);
  const isWide = wide && !collapsed;
  // 결과는 늘 전문. 읽기 시간: 결과·지적 반영·Codex 검증 글의 공백 뺀 글자 수 기준
  const readChars = `${copyAllText}${review?.text ?? ''}`.replace(/\s+/g, '').length;
  const readMinutes = Math.ceil(readChars / READ_CHARS_PER_MINUTE);
  const toggleCollapsed = () => {
    setWide(false);
    setCollapsed(!collapsed);
  };
  // 완료 시 자동 이동: 접혀 있으면 펼치고 카드가 보이게 스크롤 (펼친 뒤 그려지도록 다음 프레임에)
  const cardRef = useRef(null);
  const stickyRef = useRef(null);
  const tocRef = useRef(null);
  useResultViewRequest(session.id, () => {
    setCollapsed(false);
    requestAnimationFrame(() => cardRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  });
  usePublishedActions('summary', [
    resultEvent && { id: 'copy-result', label: '결과 복사', hint: '결과 요약 클립보드', run: () => copyText(copyAllText).then((ok) => ok && onNotify('결과를 복사했습니다')) },
    { id: 'toggle-summary', label: collapsed ? '결과 요약 펼치기' : '결과 요약 접기', run: toggleCollapsed },
    !collapsed && { id: 'toggle-wide-summary', label: wide ? '결과 넓게 보기 닫기' : '결과 넓게 보기', run: () => setWide(!wide) },
    onToggleSide && { id: 'toggle-side-summary', label: side ? '결과 요약 로그 위로' : '결과 요약 로그 옆에 두기', hint: '넓은 화면에서만', run: onToggleSide },
  ]);
  useEffect(() => {
    if (!isWide) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setWide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isWide]);

  // 목차: 보고 구역(구역 머리가 있을 때) + 아래 구역. 아래 구역은 본문의 'Codex 검증' 소제목과 헷갈리지 않게 이름을 달리함
  const tocEntries = [
    ...(parts.length > 1 ? parts.map((part, index) => ({ id: `part-${index}`, label: part.label })) : []),
    review && { id: 'review', label: '검증 판정', extra: true },
    followUpTexts.length > 0 && { id: 'followups', label: '지적 반영', extra: true },
    changes && { id: 'changes', label: '변경 파일', extra: true },
  ].filter(Boolean);
  const targetOf = (id) => cardRef.current?.querySelector(`[data-toc-id="${id}"]`);
  // 고정 머리(머리줄·목차)의 아래 끝 화면 위치. 이동·현재 위치 판단의 기준선
  const stickyBottom = () => {
    const card = cardRef.current;
    const sticky = stickyRef.current;
    return card.getBoundingClientRect().top + card.clientTop + (parseFloat(getComputedStyle(sticky).top) || 0) + sticky.offsetHeight;
  };
  const jumpTo = (id) => {
    const card = cardRef.current;
    const element = targetOf(id);
    if (!card || !element) return;
    if (element.tagName === 'DETAILS') element.open = true;
    requestAnimationFrame(() => {
      const delta = element.getBoundingClientRect().top - (stickyBottom() + 8);
      card.scrollTo({ top: Math.max(0, card.scrollTop + delta), behavior: 'smooth' });
    });
  };
  // 머리 배지에서 이동: 접혀 있으면 펼친 뒤 그려지고 나서 이동
  const openAndJump = (id) => {
    if (!collapsed) return jumpTo(id);
    setCollapsed(false);
    setTimeout(() => jumpTo(id), 60);
  };

  // 스크롤 상태: 진행 막대·아래 더 있음 표시·지금 읽는 목차 칩
  const [scrollInfo, setScrollInfo] = useState({ scrollable: false, progress: 0, more: false, active: null });
  const measureRef = useRef(null);
  measureRef.current = () => {
    const card = cardRef.current;
    if (!card || !stickyRef.current) return;
    const range = card.scrollHeight - card.clientHeight;
    const scrollable = !collapsed && range > 4;
    const progress = scrollable ? Math.round((card.scrollTop / range) * 1000) / 1000 : 0;
    const more = scrollable && card.scrollTop < range - 8;
    const line = stickyBottom() + 12;
    let active = tocEntries[0]?.id ?? null;
    for (const entry of tocEntries) {
      const element = targetOf(entry.id);
      if (element && element.getBoundingClientRect().top <= line) active = entry.id;
    }
    setScrollInfo((previous) => (previous.scrollable === scrollable && previous.progress === progress && previous.more === more && previous.active === active
      ? previous : { scrollable, progress, more, active }));
  };
  const frameRef = useRef(0);
  const scheduleMeasure = () => {
    cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => measureRef.current());
  };
  // 렌더 직후 바로 재지 않고 다음 프레임에 잼. 잰 값이 배치를 바꿔(아래 더 있음 버튼 등) 다시 재는 일이 반복돼도
  // 렌더 중 연쇄 갱신(React 최대 갱신 깊이 초과 → 화면 전체가 꺼짐)이 되지 않게
  useEffect(() => scheduleMeasure());
  useEffect(() => {
    const card = cardRef.current;
    if (!card || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(card);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frameRef.current);
    };
  }, []);
  // 지금 읽는 칩이 목차 줄 밖이면 가로로 보이게
  useEffect(() => {
    const toc = tocRef.current;
    const chip = toc?.querySelector('.report-toc-chip.active');
    if (!chip) return;
    if (chip.offsetLeft < toc.scrollLeft || chip.offsetLeft + chip.offsetWidth > toc.scrollLeft + toc.clientWidth) toc.scrollTo({ left: Math.max(0, chip.offsetLeft - 8), behavior: 'smooth' });
  }, [scrollInfo.active]);

  // 높이 손잡이: 드래그 중에는 CSS 변수만 바꾸고 놓을 때 저장. 두 번 누르면 기본 높이(45vh)
  const clampHeight = (value) => Math.round(Math.min(window.innerHeight * SUMMARY_MAX_HEIGHT_RATIO, Math.max(SUMMARY_MIN_HEIGHT_PX, value)));
  const startResize = (event) => {
    const card = cardRef.current;
    if (!card || event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const startY = event.clientY;
    const startHeight = card.getBoundingClientRect().height;
    let next = startHeight;
    handle.setPointerCapture(event.pointerId);
    const move = (moveEvent) => {
      next = clampHeight(startHeight + moveEvent.clientY - startY);
      card.style.setProperty('--summary-max-h', `${next}px`);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      setHeight(Math.round(next));
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };
  const resizeByKey = (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const current = cardRef.current?.getBoundingClientRect().height ?? SUMMARY_MIN_HEIGHT_PX;
    setHeight(clampHeight(current + (event.key === 'ArrowDown' ? SUMMARY_KEY_RESIZE_PX : -SUMMARY_KEY_RESIZE_PX)));
  };

  // 본문의 파일 경로(`a/b.js:12`)를 누르면 이 작업이 고친 파일일 때 변경 보기, 아니면 경로 복사 (markdown.jsx PathChip)
  const markdownContext = useMemo(() => ({
    onPath: (path) => {
      const match = matchEditedPath(path, files.map((file) => file.path));
      if (!match) return false;
      onOpenDiff(match);
      return true;
    },
  }), [changes, onOpenDiff]);

  // 남은 문제 → 이어할 일 (작업 메모의 '이어할 일', TaskWorkflow.jsx)
  const saveNextAction = async (part) => {
    const text = partPlainText(part).slice(0, NEXT_ACTION_MAX_CHARS);
    if (session.nextAction && session.nextAction !== text && !window.confirm(`이미 적힌 이어할 일을 바꿉니다.\n\n지금: ${session.nextAction}`)) return;
    try {
      await api.updateSession(session.id, { nextAction: text });
      onNotify('남은 문제를 이어할 일로 저장했습니다');
    } catch (error) {
      onNotify(`이어할 일을 저장하지 못했습니다: ${error.message}`);
    }
  };

  const renderPart = (part, index) => {
    if (!part.label) return <Markdown key={index} text={part.text} />;
    // 처음 보고의 첫 남은 문제 구역 아래에 붙이되, 내용·표시 여부는 최신 보고의 남은 문제로 판단
    const followable = onNewTask && part === remainingAnchor && remaining.part && !remaining.part.empty;
    return (
      <div key={index} className={`report-part report-part-${part.kind}${part.empty ? ' report-part-empty' : ''}`} data-toc-id={`part-${index}`}>
        {PART_ICONS[part.kind] && <span className="report-part-icon" aria-hidden="true">{PART_ICONS[part.kind]}</span>}
        <span className="report-part-copy"><CopyButton text={part.text} label={`${part.label} 복사`} /></span>
        <Markdown text={part.text} />
        {followable && (
          <div className="report-part-actions">
            {remaining.fromFollowUp && <span className="form-hint">마지막 지적 반영 보고의 남은 문제 기준</span>}
            <button type="button" onClick={() => saveNextAction(remaining.part)} title="이 작업의 이어할 일 메모로 저장 (작업 화면 '완료 조건 · 이어할 일')">이어할 일로 저장</button>
            <button type="button" onClick={() => onNewTask(partPlainText(remaining.part))} title="남은 문제를 내용으로 새 작업 화면 열기 (수정 후 실행)">새 작업으로</button>
          </div>
        )}
      </div>
    );
  };

  const style = height && !isWide ? { '--summary-max-h': `${height}px` } : undefined;
  return (
    <>
      <section ref={cardRef} style={style} onScroll={scheduleMeasure}
        className={`summary-card ${isWide ? 'summary-card-wide' : ''} ${isError ? 'summary-card-error' : ''} ${collapsed ? 'summary-card-collapsed' : ''}`} aria-label="결과 요약">
        {/* 머리와 목차 칩은 카드를 스크롤해도 위에 남음 */}
        <div className="summary-sticky" ref={stickyRef}>
          {isWide && (
            <div className="summary-wide-meta">
              <strong className="summary-wide-title" title={session.title}>{session.title || '작업 결과'}</strong>
              {requestText && (
                <button className="link-button" onClick={() => setShowRequest(!showRequest)} aria-expanded={showRequest}>{showRequest ? '요청 접기' : '요청 보기'}</button>
              )}
            </div>
          )}
          <div className="summary-header">
            <button className="group-toggle" onClick={toggleCollapsed} aria-expanded={!collapsed}>
              {collapsed ? '▸' : '▾'} 결과 요약
            </button>
            {/* 판정·반영·변경량 배지: 누르면 아래 구역을 펼쳐 그 자리로 */}
            <span className="summary-badges">
              {review && (
                <button type="button" className={`summary-badge summary-badge-${review.verdict}`} onClick={() => openAndJump('review')} title="Codex 검증 내용 보기">
                  Codex {CODEX_REVIEW_LABELS[review.verdict] ?? review.verdict} {review.round}/{review.maxRounds}
                </button>
              )}
              {followUpTexts.length > 0 && (
                <button type="button" className="summary-badge" onClick={() => openAndJump('followups')} title="지적 반영 보고 보기">반영 {followUpTexts.length}회</button>
              )}
              {changes && (
                <button type="button" className="summary-badge" onClick={() => openAndJump('changes')} title="변경 파일 목록 보기">
                  변경 {files.length}개{totalAdded > 0 && <span className="line-added"> +{totalAdded}</span>}{totalRemoved > 0 && <span className="line-removed"> −{totalRemoved}</span>}
                </button>
              )}
              {resultEvent && (
                <span className="summary-read-time" title={`공백 뺀 ${readChars.toLocaleString()}자 기준 (분당 약 ${READ_CHARS_PER_MINUTE}자)`}>
                  읽기 {readMinutes <= 1 ? '1분 이내' : `약 ${readMinutes}분`}
                </span>
              )}
            </span>
            <span className="summary-actions">
              {onToggleSide && !collapsed && !isWide && (
                <button className="link-button summary-side-button" onClick={onToggleSide} aria-pressed={side} title={side ? '결과 요약을 로그 위로 되돌리기' : '결과 요약을 로그 오른쪽에 두기 (넓은 화면)'}>
                  {side ? '▤ 위로' : '▥ 옆에 두기'}
                </button>
              )}
              {!collapsed && (
                <button className="link-button" onClick={() => setWide(!wide)} aria-pressed={isWide} title={isWide ? '닫기 (Esc)' : '결과를 화면 가득 크게 보기'}>
                  {isWide ? '✕ 닫기' : '⤢ 넓게 보기'}
                </button>
              )}
              {resultEvent && <CopyButton text={copyAllText} label="결과 복사" />}
            </span>
          </div>
          {!collapsed && tocEntries.length >= 2 && (
            <nav className="report-toc" aria-label="보고 목차" ref={tocRef}>
              {tocEntries.map((entry) => (
                <button key={entry.id} type="button" className={`report-toc-chip${entry.extra ? ' report-toc-chip-extra' : ''}${scrollInfo.active === entry.id ? ' active' : ''}`}
                  onClick={() => jumpTo(entry.id)} title={`${entry.label} 로 이동`} aria-current={scrollInfo.active === entry.id ? 'location' : undefined}>
                  {tocLabel(entry.label)}
                </button>
              ))}
            </nav>
          )}
          {scrollInfo.scrollable && <div className="summary-progress" aria-hidden="true"><span style={{ transform: `scaleX(${scrollInfo.progress})` }} /></div>}
        </div>
        {!collapsed && (
          <MarkdownContext.Provider value={markdownContext}>
            <div className="summary-body">
              {isWide && showRequest && <div className="summary-request"><Markdown text={requestText} /></div>}
              {isError && (
                <div className="summary-failure" role="alert">
                  <span><strong>오류로 끝난 결과입니다.</strong> 아래 내용이 마지막 오류 보고입니다.</span>
                  {onRetry && <button className="primary-button" onClick={onRetry}>다시 시도</button>}
                  {onCopyToNew && <button onClick={onCopyToNew}>내용 수정해 새 작업</button>}
                </div>
              )}
              {resultEvent && <div className="summary-result">{parts.map(renderPart)}</div>}
              {/* 전문에 없는 Codex 검증·지적 반영·변경 파일만 덧붙임. 검증·반영은 머리 배지로 판정을 보이고 기본 접음 */}
              <div className="summary-sections">
                {review && (
                  <details className={`summary-section summary-codex-review summary-codex-review-${review.verdict}`} data-toc-id="review">
                    <summary>Codex 검증 · {CODEX_REVIEW_LABELS[review.verdict] ?? review.verdict} ({review.round}/{review.maxRounds})</summary>
                    {review.verdict === 'issues' && <ReviewFindingTrust text={review.text} citations={session.citationCheck?.round === review.round ? session.citationCheck : null} />}
                    <Markdown text={review.text || '(검증 내용 없음)'} />
                  </details>
                )}
                {followUpTexts.length > 0 && (
                  <details className="summary-section summary-followups" data-toc-id="followups">
                    <summary>지적 반영 보고 (Codex·자동 확인) · {followUpTexts.length}회</summary>
                    {followUpTexts.map((text, index) => (
                      <div key={index} className="followup-turn">
                        <div className="followup-turn-title">{index + 1}회차 반영</div>
                        <Markdown text={text} />
                      </div>
                    ))}
                  </details>
                )}
                <ChangedFiles changes={changes} errorMessage={changesError} onReload={loadChanges} onOpenDiff={onOpenDiff} />
              </div>
            </div>
          </MarkdownContext.Provider>
        )}
        {scrollInfo.more && (
          <button type="button" className="summary-more" onClick={() => cardRef.current?.scrollBy({ top: cardRef.current.clientHeight * 0.8, behavior: 'smooth' })} title="아래로 더 읽기">
            ▼ 아래 더 있음
          </button>
        )}
      </section>
      {resizable && !collapsed && !isWide && (
        <div className="summary-resize" role="separator" aria-orientation="horizontal" aria-label="결과 요약 높이 조절" tabIndex={0}
          onPointerDown={startResize} onDoubleClick={() => setHeight(null)} onKeyDown={resizeByKey}
          title="드래그(또는 ↑↓)로 결과 요약 높이 조절 · 두 번 누르면 기본 높이" />
      )}
    </>
  );
}

// 요약 카드 안의 접이식 목록(머리에 파일 수, 파일이 있으면 펼침). 파일을 누르면 전체 화면 Diff 뷰어로 열림. 목록은 SummaryCard 의 useSessionChanges 가 받음
function ChangedFiles({ changes, errorMessage, onReload: load, onOpenDiff }) {
  const renderFile = (file) => (
    <button key={file.path} className="changed-file" onClick={() => onOpenDiff(file.path)} title={`${file.path} 변경 내용 보기`}>
      <span className={`file-status file-status-${file.status}`}>{fileStatusLabel(file)}</span>
      <span className="changed-file-path">{file.path}</span>
      <LineStats file={file} />
    </button>
  );

  if (errorMessage) return <p className="error-inline" role="alert">{errorMessage} <button className="link-button" onClick={load}>다시 시도</button></p>;
  if (!changes) return <p className="form-hint">변경 파일 확인 중…</p>;

  return (
    <details className="summary-section changed-files" open={changes.files.length > 0} data-toc-id="changes">
      <summary>
        변경 파일 {changes.files.length}개
        {' '}<button className="link-button" onClick={(event) => { event.preventDefault(); load(); }}>새로고침</button>
      </summary>
      {changes.files.length === 0 && <p className="form-hint">AI 가 고친 파일 없음</p>}
      {changes.files.map(renderFile)}
    </details>
  );
}

// 작업 요청 보기: 결과를 읽다가 요구사항을 다시 확인할 수 있게 헤더 아래에 접어 둠
function RequestPanel({ text }) {
  const [open, setOpen] = useStoredState('requestPanel:open', false);
  if (!text.trim()) return null;
  return (
    <section className="request-panel" aria-label="작업 요청">
      <div className="request-panel-header">
        <button className="group-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? '▾' : '▸'} 작업 요청 보기
        </button>
        {!open && <span className="request-panel-preview">{text.trim().split('\n')[0]}</span>}
        {open && <CopyButton text={text} />}
      </div>
      {open && (
        <div className="request-panel-body">
          <Markdown text={text} />
        </div>
      )}
    </section>
  );
}

// 대기·선행 실패 상태: 왜 기다리는지와 바로 시작·취소
function PendingBanner({ session, allSessions, maxConcurrent, onStartNow, onCancel, onSelect }) {
  const dependency = session.dependsOn ? allSessions.find((candidate) => candidate.id === session.dependsOn) : null;
  let reason;
  if (session.status === 'preparing') reason = '독립 작업 공간을 만드는 중입니다.';
  else if (session.status === 'blocked') reason = '선행 작업이 실패하거나 중단되어 시작하지 않았습니다.';
  else if (dependency && dependency.status !== 'completed') {
    reason = '선행 작업이 끝나면 자동으로 시작합니다.';
  } else {
    reason = `동시 실행 한도(${maxConcurrent}개)가 찼거나 같은 프로젝트의 작업이 진행 중이라 차례를 기다립니다.`;
  }
  return (
    <div className={`action-banner ${session.status === 'blocked' ? 'action-banner-failure' : 'action-banner-pending'}`} role="status">
      <p>
        <strong>{STATUS_LABELS[session.status]}</strong> · {reason}
        {dependency && (
          <>
            {' '}선행 작업: <button className="link-button" onClick={() => onSelect(dependency.id)}>{dependency.title}</button> ({STATUS_LABELS[dependency.status]})
          </>
        )}
      </p>
      {session.status !== 'preparing' && (
        <div className="action-banner-buttons">
          <button className="primary-button" onClick={onStartNow} title="동시 실행 한도와 선행 작업 조건을 무시하고 바로 시작">지금 실행</button>
          <button onClick={onCancel}>취소</button>
        </div>
      )}
    </div>
  );
}

function downloadText(fileName, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

// 공유용 보고서: 요청 · 결과 · 변경 파일 · 대화 기록
function buildReport(session, logEvents, changedFiles) {
  const cost = session.totalCostUsd;
  const request = session.request ?? session.launch?.prompt ?? session.events.find((event) => event.kind === 'user')?.text ?? '';
  const reports = taskReports(logEvents);
  const result = [reports.main, ...reports.followUps].map((event) => event?.text).filter(Boolean).join('\n\n---\n\n');
  const lines = [
    `# ${session.title}`,
    '',
    `- 상태: ${STATUS_LABELS[session.status]}`,
    `- 방식: 단일 실행 · AI: ${session.provider}`,
    `- 프로젝트: ${projectOf(session)}${session.worktree ? ` · 브랜치 ${session.worktree.branch}` : ''}`,
    `- 생성: ${new Date(session.createdAt).toLocaleString()} · 마지막 기록: ${new Date(session.updatedAt).toLocaleString()}`,
    `- 비용: $${cost.toFixed(4)}`,
    '',
    '## 요청',
    '',
    request,
    '',
  ];
  if (result) lines.push('## 결과', '', result, '');
  const files = changedFiles?.files ?? [];
  if (files.length) {
    lines.push('## 변경 파일', '');
    for (const file of files) {
      const stats = file.added == null ? '' : ` (+${file.added} −${file.removed})`;
      lines.push(`- ${fileStatusLabel(file)} \`${file.path}\`${stats}`);
    }
    lines.push('');
  }
  lines.push('## 대화 기록', '');
  for (const event of logEvents.filter((candidate) => ['user', 'text', 'result', 'error', 'stage'].includes(candidate.kind))) {
    const label = `${event.source ? `${event.source} ` : ''}${EVENT_KIND_LABELS[event.kind] ?? event.kind}`;
    lines.push(`### ${label} · ${new Date(event.at).toLocaleString()}`, '', event.text, '');
  }
  return lines.join('\n');
}

// 진행 링 머리: 체크리스트 완료/전체를 머리 왼쪽 둥근 링으로. 링 색은 상태 색, 체크리스트가 없으면 숨김
const RING_RADIUS = 15;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
function ProgressRing({ session }) {
  const { done, total } = checklistProgress(session.checklist ?? []);
  if (!total) return null;
  const label = `세부 작업 ${total}개 중 ${done}개 완료`;
  return (
    <div className="progress-ring" role="img" aria-label={label} title={`${label} (에이전트 보고 기준)`} style={{ '--ring-color': `var(--status-${statusShapeOf(session).tone})` }}>
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <circle className="progress-ring-track" cx="18" cy="18" r={RING_RADIUS} />
        <circle className="progress-ring-value" cx="18" cy="18" r={RING_RADIUS} strokeDasharray={`${(RING_LENGTH * done) / total} ${RING_LENGTH}`} transform="rotate(-90 18 18)" />
      </svg>
      <span className="progress-ring-text" aria-hidden="true">{done}/{total}</span>
    </div>
  );
}

function EditableTitle({ session, onError }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(session.title);
  // Enter 저장 직후 입력칸이 사라지며 blur 가 한 번 더 저장하지 않도록
  const editingRef = useRef(false);
  editingRef.current = editing;

  const save = async () => {
    if (!editingRef.current) return;
    editingRef.current = false;
    setEditing(false);
    if (!draft.trim() || draft.trim() === session.title) return;
    try {
      await api.updateSession(session.id, { title: draft });
    } catch (error) {
      onError(error.message);
    }
  };

  if (editing) {
    return (
      <div className="title-edit">
        <input
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') save();
            if (event.key === 'Escape') {
              editingRef.current = false;
              setEditing(false);
            }
          }}
          aria-label="작업 제목"
        />
      </div>
    );
  }
  return (
    <TitleRow
      actions={<button className="title-edit-button" onClick={() => { setDraft(session.title); setEditing(true); }} title="제목 수정" aria-label="제목 수정">✎</button>}
    >
      {session.pinned && <span className="pin-mark">📌</span>}
      {session.title}
    </TitleRow>
  );
}

// 키보드 조작: 열면 첫 항목에 포커스, ↑↓ 이동, Esc 닫기
function MoreMenu({ items }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);
  const triggerRef = useRef(null);
  const enabledItems = items.filter(Boolean);

  useEffect(() => {
    if (!open) return undefined;
    menuRef.current?.querySelector('[role="menuitem"]:not(:disabled)')?.focus();
    const close = (event) => {
      if (!menuRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const handleKeyDown = (event) => {
    if (!open) return;
    const menuItems = [...menuRef.current.querySelectorAll('[role="menuitem"]:not(:disabled)')];
    const index = menuItems.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      menuItems[(index + 1) % menuItems.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      menuItems[(index - 1 + menuItems.length) % menuItems.length]?.focus();
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div className="more-menu" ref={menuRef} onKeyDown={handleKeyDown}>
      <button ref={triggerRef} onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} aria-label="작업 메뉴" title="작업 메뉴">⋯</button>
      {open && (
        <div className="more-menu-list" role="menu">
          {enabledItems.map((item) => (
            <button
              key={item.label}
              role="menuitem"
              className={item.danger ? 'danger-text' : ''}
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// 확인 창은 ConfirmDialog.jsx (허브 화면이 여기서 가져가던 경로 유지)
export { useConfirm };

// 도구 사이의 짧은 진행 멘트("~확인하겠습니다")는 작업 과정에 함께 접음. 긴 설명은 결정·질문이 담길 수 있어 그대로 보임
const PROCESS_NOTE_MAX_CHARS = 200;
const PROCESS_NOTE_MAX_LINES = 2;
const isProcessNote = (event) => {
  const text = event.kind === 'text' ? event.text.trim() : '';
  return text !== '' && text.length <= PROCESS_NOTE_MAX_CHARS && text.split('\n').length <= PROCESS_NOTE_MAX_LINES;
};

// 연속된 도구 실행 기록(+사이의 짧은 진행 멘트)은 '작업 과정' 하나로 묶어 기본으로 접음
// 멘트는 뒤에 도구가 이어질 때만 묶고, 묶음 끝에 남은 멘트(최종 답변 등)는 밖으로 꺼냄
// Claude 는 마지막 답변을 result 로 한 번 더 보내므로, 직전 답변과 같은 정상 result 는 생략
// 응답이 끝날 때마다 그 응답의 비용·맥락 크기를 한 줄로 표시 (Claude 만 기록됨)
function groupEvents(events) {
  const items = [];
  const lastTextBySource = new Map();
  const settleGroup = () => {
    const last = items.at(-1);
    if (last?.type !== 'tools') return;
    const trailing = [];
    while (last.events.at(-1)?.kind === 'text') trailing.unshift(last.events.pop());
    if (last.events.length === 0) items.pop();
    items.push(...trailing.map((event) => ({ type: 'event', event })));
  };
  for (const event of events) {
    if (event.kind === 'text') lastTextBySource.set(event.source, event.text.trim());
    if (TOOL_KINDS.has(event.kind) || isProcessNote(event)) {
      const last = items.at(-1);
      if (last?.type === 'tools') last.events.push(event);
      else items.push({ type: 'tools', events: [event] });
      continue;
    }
    settleGroup();
    const turnUsage = event.kind === 'result' && (event.turnCostUsd != null || event.contextTokens || event.tokenUsage) ? { type: 'turn', event } : null;
    if (event.kind === 'result' && !event.isError && event.text.trim() === lastTextBySource.get(event.source)) {
      if (turnUsage) items.push(turnUsage);
      continue;
    }
    if (turnUsage) {
      items.push({ type: 'event', event }, turnUsage);
      continue;
    }
    items.push({ type: 'event', event });
  }
  settleGroup();
  return items;
}

// 완료 시에는 요약을 먼저 보여주고 과거 응답·도구 기록은 요청할 때만 표시한다.
// autoExpand: 결과 요약을 로그 옆에 둔 상태라 기록을 펼쳐 둠
function SessionLog({ events, running, compact, autoExpand = false, keyboard = false, pane = false, hub = null }) {
  const [expanded, setExpanded] = useState(autoExpand);
  useEffect(() => { setExpanded(autoExpand); }, [compact, autoExpand]);
  usePublishedActions('history', [
    { id: 'toggle-history', label: expanded ? '작업 기록 접기' : '작업 기록 보기', hint: '로그 펼치기', run: () => setExpanded(!expanded) },
  ], keyboard && compact);
  if (!compact) return <EventLog events={events} running={running} keyboard={keyboard} pane={pane} hub={hub} />;
  return (
    <>
      <button className="history-toggle" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} aria-controls="completed-session-log">
        {expanded ? '▾ 작업 기록 접기' : '▸ 작업 기록 보기'}
      </button>
      {expanded && <EventLog events={events} running={running} id="completed-session-log" keyboard={keyboard} pane={pane} />}
    </>
  );
}

// 로그에 포커스가 없고 입력 중이 아닐 때 j/k 한 줄씩, g 맨 위, G 맨 아래 (한글 입력 상태에서도 동작하도록 code 로 판별)
const LOG_KEY_SCROLL_PX = 90;
// Alt+[ ] 로 오가는 메시지 단위 (요청·AI 답변·최종 결과). 도구 실행 묶음 안의 기록은 건너뜀 (허브 턴 카드 안의 기록 포함)
const LOG_MESSAGE_SELECTOR = '.event.event-user, .event.event-text, .event.event-result';
// 허브 구역에서 [ ] 로 오가는 턴 카드
const LOG_TURN_SELECTOR = '.hub-turn';

// 입력창에 있어도 동작하는 로그 이동 키 (Alt+PageUp/PageDown/Home/End/[/]). App.jsx 가 브라우저 기본 동작을 막을 때도 씀
const LOG_ALT_KEY_CODES = new Set(['PageUp', 'PageDown', 'Home', 'End', 'BracketLeft', 'BracketRight']);
export function isLogAltKey(event) {
  return event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey && LOG_ALT_KEY_CODES.has(event.code);
}

// 지금 보고 있는 위치(로그 맨 위) 기준으로 이전·다음 메시지의 시작이 로그 맨 위에 오도록 스크롤
function jumpMessage(log, step, selector = LOG_MESSAGE_SELECTOR) {
  const logTop = log.getBoundingClientRect().top;
  const tops = [...log.querySelectorAll(selector)].filter((row) => !row.closest('.tool-group'))
    .map((row) => row.getBoundingClientRect().top - logTop - 8);
  const target = step > 0 ? tops.find((top) => top > 4) : tops.findLast((top) => top < -4);
  if (target !== undefined) log.scrollTop += target;
  else if (step > 0) log.scrollTop = log.scrollHeight;
  else log.scrollTop = 0;
}

// 허브 좌우 구역의 로그 중 스크롤 키를 받을 로그: 마지막으로 클릭·포커스한 구역의 로그, 없거나 안 보이면 보이는 첫 구역(왼쪽)
// 구역 안의 대화를 바꾸면 로그 DOM 이 새로 생기므로 로그가 아니라 구역(.hub-pane)을 기억
let lastActivePane = null;
function isActivePaneLog(log) {
  const remembered = lastActivePane?.isConnected ? lastActivePane.querySelector('[data-pane-log]') : null;
  const active = remembered && remembered.clientHeight > 0
    ? remembered
    : [...document.querySelectorAll('[data-pane-log]')].find((candidate) => candidate.clientHeight > 0);
  return active === log;
}

// keyboard: 이 로그를 단축키·팔레트 동작의 대상으로 삼음 (허브 좌우 구역처럼 로그가 둘 이상이면 끔)
// pane: 허브 좌우 구역의 로그. 팔레트 동작은 올리지 않고, 활성 구역일 때만 스크롤 키를 받음
// hub: 허브 좌우 구역의 허브 대화. 기록을 사용자 지시마다 턴 카드로 묶고(HubTurns.jsx) 답변 항목·요청 카드로 표시
function EventLog({ events, running, id, keyboard = false, pane = false, hub = null }) {
  const logRef = useRef(null);
  const hubView = useContext(HubViewContext);
  const [readMark, saveReadMark] = useReadMark(hub?.sessionId);
  const atBottomRef = useRef(true);
  const seenCountRef = useRef(events.length);
  const [unreadCount, setUnreadCount] = useState(0);
  // 맨 아래에서 벗어나 있으면 새 메시지가 없어도 최신 내용으로 돌아가는 버튼 표시
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const [showAllTools, setShowAllTools] = useStoredState('log:showAllTools', false);
  // 대화 내용 검색: 원본 events 는 그대로 두고(새 메시지 집계·내보내기는 전체 기준) 표시할 기록만 거름
  // 'filter' 는 일치한 기록만, 'jump' 는 전체 기록을 그대로 두고 일치한 기록을 강조해 ↑↓ 로 오가며 앞뒤 맥락을 봄
  const [logQuery, setLogQuery] = useState('');
  const [searchMode, setSearchMode] = useStoredState('log:searchMode', 'filter');
  const [hitIndex, setHitIndex] = useState(-1);
  const normalizedLogQuery = logQuery.trim().toLowerCase();
  const isHit = (event) => Boolean(normalizedLogQuery) && (event.text ?? '').toLowerCase().includes(normalizedLogQuery);
  const hitEvents = normalizedLogQuery ? events.filter(isHit) : [];
  const hitCount = hitEvents.length;
  const currentHit = hitEvents[hitIndex] ?? null;
  const shownEvents = normalizedLogQuery && searchMode === 'filter' ? hitEvents : events;
  useEffect(() => setHitIndex(-1), [normalizedLogQuery, searchMode]);
  // 일치한 기록 사이 이동 (검색 중에는 도구 기록이 모두 펼쳐져 있음)
  const gotoHit = (step) => {
    if (!hitCount) return;
    setHitIndex((index) => (index === -1 ? (step > 0 ? 0 : hitCount - 1) : (index + step + hitCount) % hitCount));
  };
  useEffect(() => {
    if (hitIndex >= 0) logRef.current?.querySelector('.event-search-current')?.scrollIntoView({ block: 'center' });
  }, [hitIndex]);

  const scrollToBottom = () => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
    atBottomRef.current = true;
    seenCountRef.current = events.length;
    setUnreadCount(0);
    setAwayFromBottom(false);
  };

  // 처음 열 때는 맨 아래로
  useLayoutEffect(() => {
    scrollToBottom();
  }, []);

  // 맨 아래를 보고 있을 때만 따라 내려가고, 위를 읽는 중이면 위치를 유지하고 새 메시지 수만 표시
  // 검색 중에는 결과를 읽는 위치가 흔들리지 않도록 따라 내려가지 않음
  useLayoutEffect(() => {
    if (atBottomRef.current && !normalizedLogQuery) scrollToBottom();
    else setUnreadCount(Math.max(0, events.length - seenCountRef.current));
  }, [events.length, running]);

  // 파일 보기 등으로 로그를 숨겼다(display:none) 다시 보이면 스크롤 위치가 초기화되므로,
  // 맨 아래를 보던 중이면 맨 아래로, 아니면 숨기기 전 위치로 되돌림
  const scrollToBottomRef = useRef(scrollToBottom);
  scrollToBottomRef.current = scrollToBottom;
  usePublishedActions('log', [
    { id: 'toggle-tools', label: showAllTools ? '도구 실행 기록 접기' : '도구 실행 기록 모두 펼치기', hint: '로그 도구', run: () => setShowAllTools(!showAllTools) },
    { id: 'log-bottom', label: '로그 맨 아래로 (G)', hint: '최신 내용', run: () => scrollToBottomRef.current() },
  ], keyboard);
  useEffect(() => {
    if (!pane) return undefined;
    const markActive = (event) => {
      const paneElement = logRef.current?.closest('.hub-pane');
      if (paneElement?.contains(event.target)) lastActivePane = paneElement;
    };
    document.addEventListener('pointerdown', markActive, true);
    document.addEventListener('focusin', markActive, true);
    return () => {
      document.removeEventListener('pointerdown', markActive, true);
      document.removeEventListener('focusin', markActive, true);
    };
  }, [pane]);
  useEffect(() => {
    if (!keyboard && !pane) return undefined;
    const handleKeyDown = (event) => {
      if (event.ctrlKey || event.metaKey || event.isComposing) return;
      // Alt 로그 키는 App 이 로그가 없을 때도 브라우저 기본 동작(Alt+Home 홈페이지 등)을 미리 막으므로 defaultPrevented 로 거르지 않음
      const altLogKey = isLogAltKey(event);
      if (event.defaultPrevented && !altLogKey) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const log = logRef.current;
      if (!log || log.clientHeight === 0) return;
      if (pane && !isActivePaneLog(log)) return;
      // Alt 조합은 입력창에 있어도 동작: PageUp/Down 한 화면씩, Home/End 맨 위·아래, [ ] 이전·다음 메시지(요청·답변)
      if (event.altKey) {
        if (!altLogKey) return;
        if (event.code === 'PageUp' || event.code === 'PageDown') {
          log.scrollTop += (event.code === 'PageDown' ? 1 : -1) * Math.max(LOG_KEY_SCROLL_PX, log.clientHeight - LOG_KEY_SCROLL_PX);
        } else if (event.code === 'Home') {
          log.scrollTop = 0;
        } else if (event.code === 'End') {
          scrollToBottomRef.current();
        } else if (event.code === 'BracketLeft' || event.code === 'BracketRight') {
          jumpMessage(log, event.code === 'BracketRight' ? 1 : -1);
        } else {
          return;
        }
        event.preventDefault();
        recordUsage('log-scroll', 'key');
        return;
      }
      if (isTypingTarget(event.target)) return;
      if (pane && !event.shiftKey && (event.code === 'BracketLeft' || event.code === 'BracketRight')) {
        jumpMessage(log, event.code === 'BracketRight' ? 1 : -1, LOG_TURN_SELECTOR);
      } else if (event.code === 'KeyJ' || event.code === 'KeyK') {
        log.scrollTop += event.code === 'KeyJ' ? LOG_KEY_SCROLL_PX : -LOG_KEY_SCROLL_PX;
      } else if (event.code === 'KeyG') {
        if (event.shiftKey) scrollToBottomRef.current();
        else log.scrollTop = 0;
      } else {
        return;
      }
      event.preventDefault();
      recordUsage('log-scroll', 'key');
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [keyboard, pane]);
  const lastScrollTopRef = useRef(0);
  // 검색 중에는 따라 내려가지 않으므로(위 layout effect 와 같은 규칙) 복귀 때도 저장한 위치로
  const searchingRef = useRef(false);
  searchingRef.current = Boolean(normalizedLogQuery);
  useEffect(() => {
    const log = logRef.current;
    if (!log || typeof ResizeObserver === 'undefined') return undefined;
    let wasHidden = log.clientHeight === 0;
    const observer = new ResizeObserver(() => {
      const hidden = log.clientHeight === 0;
      if (wasHidden && !hidden) {
        if (atBottomRef.current && !searchingRef.current) scrollToBottomRef.current();
        else log.scrollTop = lastScrollTopRef.current;
      }
      wasHidden = hidden;
    });
    observer.observe(log);
    return () => observer.disconnect();
  }, []);

  const handleScroll = () => {
    const log = logRef.current;
    // 숨겨진 동안의 스크롤 이벤트는 위치 판단에 쓰지 않음
    if (log.clientHeight === 0) return;
    lastScrollTopRef.current = log.scrollTop;
    atBottomRef.current = log.scrollHeight - log.scrollTop - log.clientHeight < STICK_TO_BOTTOM_PX;
    setAwayFromBottom(!atBottomRef.current);
    if (atBottomRef.current) {
      seenCountRef.current = events.length;
      setUnreadCount(0);
    }
  };

  const items = groupEvents(shownEvents);
  const lastTextIndex = items.findLastIndex((item) => item.type !== 'tools' && item.type !== 'turn' && ['text', 'result'].includes(item.event.kind));

  // 허브 턴 카드: 일치한 기록만 거르는 검색 중에는 묶지 않고 예전처럼 나열
  const turnMode = Boolean(hub) && !(normalizedLogQuery && searchMode === 'filter');
  const turns = turnMode ? buildTurns(items, { cwd: hub.cwd, provider: hub.provider }) : [];
  const turnNav = useHubTurns({ turns, logRef, readMark, forceExpand: Boolean(normalizedLogQuery) });
  // 맨 아래를 보고 있으면 최신 기록까지 읽은 것으로 저장 (다음에 열 때 '여기부터 새로움' 기준)
  useEffect(() => {
    if (hub && !awayFromBottom && document.visibilityState === 'visible') saveReadMark(events.at(-1)?.at);
  }, [events.length, awayFromBottom]);
  // 답변 속 경로: 이 대화에서 고친 파일이면 변경 보기, 아니면 PathChip 이 복사
  const editedPaths = [...new Set(turns.flatMap((turn) => turn.files))];
  const markdownContext = hub ? {
    foldCode: true,
    onPath: (text) => {
      const matched = matchEditedPath(text, editedPaths);
      if (matched) hub.openFile(matched);
      return Boolean(matched);
    },
  } : null;
  const renderItem = (item, key, opts = {}) => (item.type === 'tools'
    ? <ToolGroup key={key} events={item.events} forceOpen={showAllTools || Boolean(normalizedLogQuery)} isHit={isHit} currentHit={currentHit} mark={logMark(item)} />
    : item.type === 'turn'
      ? <TurnUsage key={key} event={item.event} />
      : <EventRow key={key} event={item.event} hit={isHit(item.event)} current={item.event === currentHit} clampable={opts.clampable} final={opts.final} mark={logMark(item)} hub={opts.hub} />);
  return (
    <div className="event-log-wrap" id={id}>
      {/* 툴바는 스크롤 영역 밖에 두어, 긴 대화를 맨 아래로 열어도 검색창이 항상 보이게 함 */}
      <div className="event-log-toolbar">
        <span>작업 로그</span>
        {turnMode && <HubTurnNav turns={turns} nav={turnNav} />}
        <div className="log-search">
          <input
            type="search"
            value={logQuery}
            onChange={(event) => setLogQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setLogQuery('');
              else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                gotoHit(event.shiftKey ? -1 : 1);
              }
            }}
            placeholder="대화 내용 검색"
            aria-label="대화 내용 검색 (제목 검색과 별개, Enter 다음 결과, Shift+Enter 이전 결과)"
          />
          {normalizedLogQuery && (
            <>
              <span className="log-search-count" role="status">{hitIndex >= 0 ? `${hitIndex + 1}/${hitCount}` : `${hitCount}건`}</span>
              <button type="button" className="log-search-step" onClick={() => gotoHit(-1)} disabled={!hitCount} title="이전 결과 (Shift+Enter)" aria-label="이전 결과">↑</button>
              <button type="button" className="log-search-step" onClick={() => gotoHit(1)} disabled={!hitCount} title="다음 결과 (Enter)" aria-label="다음 결과">↓</button>
              <button type="button" className="link-button" onClick={() => setLogQuery('')}>지우기</button>
            </>
          )}
          <label className="checkbox-label" title="끄면 일치한 기록만 보여주고, 켜면 전체 기록에서 일치한 기록을 강조해 앞뒤 맥락과 함께 봅니다">
            <input type="checkbox" checked={searchMode === 'jump'} onChange={(event) => setSearchMode(event.target.checked ? 'jump' : 'filter')} />
            전체 기록에서 보기
          </label>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={showAllTools} onChange={(event) => setShowAllTools(event.target.checked)} />
          도구 실행 기록 모두 펼치기
        </label>
      </div>
      <div className="event-log" ref={logRef} onScroll={handleScroll} role="log" aria-label="작업 로그" data-pane-log={pane ? '' : undefined}>
        {normalizedLogQuery && shownEvents.length === 0 && (
          <p className="form-hint log-search-empty">"{logQuery.trim()}" 이(가) 들어간 기록이 없습니다.</p>
        )}
        {/* 검색 중에는 일치한 도구 기록이 접혀 가려지지 않게 펼침 */}
        {turnMode
          ? (
            <MarkdownContext.Provider value={markdownContext}>
              <HubTurnList
                turns={turns}
                nav={turnNav}
                running={running}
                busy={hub.busy}
                resultsOnly={Boolean(hubView.resultsOnly) && !normalizedLogQuery}
                readMark={readMark}
                provider={hub.provider}
                renderItem={renderItem}
                onSuggest={hub.suggest}
                onFocusInput={hub.focusInput}
                onOpenFile={hub.openFile}
              />
            </MarkdownContext.Provider>
          )
          : items.map((item, index) => renderItem(item, index, { clampable: index !== lastTextIndex, final: index === lastTextIndex && !running }))}
        {/* 대화하며 보는 위치(맨 아래)에도 진행 중임을 표시 */}
        {running && (
          <div className="event event-pending" role="status">
            <span className="event-kind">응답 중</span>
            <span className="event-pending-text">
              <span className="run-status-pulse" aria-hidden="true" />
              {describeActivity(events.at(-1))}
            </span>
          </div>
        )}
      </div>
      <LogMinimap logRef={logRef} />
      {(unreadCount > 0 || awayFromBottom) && (
        <button className={`new-messages-button ${unreadCount > 0 ? '' : 'new-messages-button-quiet'}`} onClick={scrollToBottom}>
          {unreadCount > 0 ? `새 메시지 ${unreadCount}개 ↓` : '최신 내용으로 ↓'}
        </button>
      )}
    </div>
  );
}

// ── 로그 미니맵: 긴 로그의 스크롤바 옆에 도구 호출·오류·질문·체크리스트 완료 위치를 색 점으로 ──
// 표시 항목(groupEvents 의 묶음 하나)마다 가장 눈여겨볼 종류 하나. 체크리스트 완료는 서버가 붙인 checklistDone (sessions.js)
const MINIMAP_KINDS = { tool: '도구 호출', checklist: '체크리스트 완료', question: '질문', error: '오류' };
function logMark(item) {
  const events = item.type === 'tools' ? item.events : [item.event];
  if (events.some((event) => event.kind === 'error' || event.isError)) return 'error';
  if (item.type === 'event' && ['text', 'result'].includes(item.event.kind) && !item.event.source && endsWithQuestion(item.event.text)) return 'question';
  if (events.some((event) => event.checklistDone?.length)) return 'checklist';
  if (item.type === 'tools' && events.some((event) => event.kind === 'tool')) return 'tool';
  return null;
}

// 로그 높이가 화면의 이 배수 이상일 때만 표시. 같은 종류는 높이 1/MINIMAP_BUCKETS 안에서 한 점으로 합침
const MINIMAP_MIN_RATIO = 1.5;
const MINIMAP_BUCKETS = 240;
const MINIMAP_MEASURE_MS = 250;
const MINIMAP_ORDER = ['tool', 'checklist', 'question', 'error'];

function LogMinimap({ logRef }) {
  const [map, setMap] = useState(null);
  const [view, setView] = useState(null);
  useEffect(() => {
    const log = logRef.current;
    if (!log) return undefined;
    let timer = 0;
    let frame = 0;
    const measure = () => {
      timer = 0;
      const total = log.scrollHeight;
      if (!log.clientHeight || total < log.clientHeight * MINIMAP_MIN_RATIO) {
        setMap(null);
        return;
      }
      const originTop = log.getBoundingClientRect().top - log.scrollTop;
      const buckets = new Map();
      for (const element of log.querySelectorAll('[data-log-mark]')) {
        const kind = element.dataset.logMark;
        const top = element.getBoundingClientRect().top - originTop;
        const key = `${kind}:${Math.round((top / total) * MINIMAP_BUCKETS)}`;
        const bucket = buckets.get(key);
        if (bucket) bucket.count += 1;
        else buckets.set(key, { kind, top, ratio: Math.min(1, Math.max(0, top / total)), count: 1 });
      }
      const dots = [...buckets.values()].sort((a, b) => MINIMAP_ORDER.indexOf(a.kind) - MINIMAP_ORDER.indexOf(b.kind));
      setMap({ dots, top: log.offsetTop, height: log.clientHeight, right: log.offsetWidth - log.clientWidth });
      setView({ top: log.scrollTop / total, height: log.clientHeight / total });
    };
    // 실행 중에는 기록이 계속 붙으므로 바로 재지 않고 모아서 잼
    const schedule = () => { if (!timer) timer = setTimeout(measure, MINIMAP_MEASURE_MS); };
    const updateView = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (log.scrollHeight) setView({ top: log.scrollTop / log.scrollHeight, height: log.clientHeight / log.scrollHeight });
      });
    };
    measure();
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    resize?.observe(log);
    const mutation = new MutationObserver(schedule);
    mutation.observe(log, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'open'] });
    log.addEventListener('scroll', updateView, { passive: true });
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      resize?.disconnect();
      mutation.disconnect();
      log.removeEventListener('scroll', updateView);
    };
  }, [logRef]);
  if (!map) return null;
  const jump = (top) => {
    const log = logRef.current;
    if (log) log.scrollTop = Math.max(0, top - 8);
  };
  return (
    <div className="log-minimap" style={{ top: map.top, height: map.height, right: map.right }} aria-hidden="true">
      {view && <span className="log-minimap-view" style={{ top: `${view.top * 100}%`, height: `${Math.max(2, view.height * 100)}%` }} />}
      {map.dots.map((dot) => (
        <span
          key={`${dot.kind}:${dot.top}`}
          className={`log-minimap-dot log-minimap-${dot.kind}`}
          style={{ top: `${dot.ratio * 100}%` }}
          title={`${MINIMAP_KINDS[dot.kind]}${dot.count > 1 ? ` ${dot.count}건` : ''} — 눌러서 이동`}
          onClick={() => jump(dot.top)}
        />
      ))}
    </div>
  );
}

const FAILURE_REASON_MAX_CHARS = 120;

// 도구 묶음 칩 요약: 도구 호출을 읽기·검색·수정·실행·기타로 나눠 센다. 수정은 Claude Edit·Write 입력에서 줄 수(+/−)를 어림
const TOOL_CHIP_LABELS = { read: '읽기', search: '검색', edit: '수정', run: '실행', other: '기타' };
const READ_TOOLS = new Set(['Read', 'NotebookRead', 'WebFetch']);
const SEARCH_TOOLS = new Set(['Grep', 'Glob', 'WebSearch', 'web_search', 'ToolSearch']);
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'file_change', 'apply_patch']);
const RUN_TOOLS = new Set(['Bash', 'PowerShell', 'shell']);
function toolChipKind(text) {
  const spaceIndex = text.indexOf(' ');
  const name = spaceIndex === -1 ? text : text.slice(0, spaceIndex);
  if (READ_TOOLS.has(name)) return 'read';
  if (SEARCH_TOOLS.has(name) || name.startsWith('mcp__codegraph__')) return 'search';
  if (EDIT_TOOLS.has(name)) return 'edit';
  if (!RUN_TOOLS.has(name)) return 'other';
  // 셸 명령은 흔한 검색·읽기 명령만 따로 셈 (util.js commandCaption 과 같은 기준)
  let command = spaceIndex === -1 ? '' : text.slice(spaceIndex + 1);
  try { command = JSON.parse(command).command ?? command; } catch { /* codex shell 기록은 명령 그대로 */ }
  if (/(^|[\s"'|;&(])(rg|grep|findstr|Select-String|sls|ls|dir|Get-ChildItem|gci|find|tree|codegraph(\.cmd)?)(\s|$)/i.test(command)) return 'search';
  if (/(^|[\s"'|;&(])(cat|type|Get-Content|gc|head|tail|sed -n|nl)\s/i.test(command)) return 'read';
  return 'run';
}
// 바뀐 줄 어림: 이전·새 글의 줄을 서로 지워 남은 수 (Edit 은 앞뒤 맥락 줄이 겹치므로 그 줄은 빠짐)
function lineDelta(before = '', after = '') {
  const remaining = new Map();
  for (const line of String(before).split('\n')) if (before) remaining.set(line, (remaining.get(line) ?? 0) + 1);
  let added = 0;
  for (const line of String(after).split('\n')) {
    if (!after) break;
    if (remaining.get(line)) remaining.set(line, remaining.get(line) - 1);
    else added++;
  }
  let removed = 0;
  for (const count of remaining.values()) removed += count;
  return { added, removed };
}
function editDelta(text) {
  const spaceIndex = text.indexOf(' ');
  let input;
  try { input = JSON.parse(text.slice(spaceIndex + 1)); } catch { return null; }
  const pairs = text.startsWith('Write ') ? [['', input.content]]
    : text.startsWith('MultiEdit ') ? (input.edits ?? []).map((edit) => [edit.old_string, edit.new_string])
      : text.startsWith('Edit ') ? [[input.old_string, input.new_string]] : null;
  if (!pairs) return null;
  return pairs.reduce((sum, [before, after]) => {
    const delta = lineDelta(before, after);
    return { added: sum.added + delta.added, removed: sum.removed + delta.removed };
  }, { added: 0, removed: 0 });
}
function toolChips(events) {
  const counts = { read: 0, search: 0, edit: 0, run: 0, other: 0 };
  let added = 0;
  let removed = 0;
  let measured = false;
  for (const event of events) {
    if (event.kind !== 'tool') continue;
    const kind = toolChipKind(event.text);
    counts[kind]++;
    if (kind !== 'edit') continue;
    const delta = editDelta(event.text);
    if (!delta) continue;
    measured = true;
    added += delta.added;
    removed += delta.removed;
  }
  return { counts, delta: measured ? { added, removed } : null };
}

function ToolGroup({ events, forceOpen, isHit = () => false, currentHit = null, mark = null }) {
  const [open, setOpen] = useState(false);
  const expanded = forceOpen || open;
  const toolCount = events.filter((event) => event.kind === 'tool').length;
  const errorCount = events.filter((event) => event.isError).length;
  const toolNames = [...new Set(events.filter((event) => event.kind === 'tool').map((event) => event.text.split(' ')[0]))];
  const chips = toolChips(events);
  // 접혀 있어도 실패한 도구(권한 거부 포함)는 무엇이 왜 실패했는지 한 줄씩 보임
  // 결과↔호출 짝짓기는 server/changes.js 와 같음: toolUseId 우선, 없으면 대기 중인 첫 호출
  const failures = [];
  // 프롬프트 주입 의심(서버가 tool_result 에 붙인 injection, shared/prompt-injection.js)도 접혀 있을 때 한 줄씩
  const injections = [];
  const callsById = new Map();
  const waitingCalls = [];
  events.forEach((event, index) => {
    if (event.kind === 'tool') {
      // Codex MCP 호출은 결과 기록이 없어 호출 기록에 붙음
      if (event.injection?.length) injections.push({ index, label: describeTool(event.text), kinds: [...new Set(event.injection.map((item) => item.label))].join(', ') });
      if (event.toolUseId) callsById.set(event.toolUseId, event);
      else waitingCalls.push(event);
      return;
    }
    if (event.kind !== 'tool_result') return;
    const call = event.toolUseId ? callsById.get(event.toolUseId) : waitingCalls.shift();
    if (event.injection?.length) injections.push({ index, label: call ? describeTool(call.text) : '도구', kinds: [...new Set(event.injection.map((item) => item.label))].join(', ') });
    if (!event.isError) return;
    const reason = event.text.trim().split('\n')[0];
    failures.push({ index, label: call ? describeTool(call.text) : '도구', reason: reason.length > FAILURE_REASON_MAX_CHARS ? `${reason.slice(0, FAILURE_REASON_MAX_CHARS)}…` : reason });
  });
  return (
    <div className="tool-group" data-log-mark={mark ?? undefined} data-checklist-ids={events.flatMap((event) => event.checklistIds ?? []).join(' ') || undefined}>
      <button className="tool-group-toggle" onClick={() => setOpen(!open)} aria-expanded={expanded} disabled={forceOpen}
        title={toolNames.length ? `도구: ${toolNames.join(', ')}` : undefined}>
        {expanded ? '▾' : '▸'} {toolCount > 0 ? `작업 과정 · 도구 ${toolCount}건` : '작업 과정'}
        {/* 도구 이름 나열 대신 종류별 칩. 이름 전체는 마우스를 올리면 보임 */}
        {Object.entries(chips.counts).filter(([, count]) => count > 0).map(([kind, count]) => (
          <span key={kind} className={`tool-chip tool-chip-${kind}`}>
            {TOOL_CHIP_LABELS[kind]} {count}
            {kind === 'edit' && chips.delta && (chips.delta.added > 0 || chips.delta.removed > 0) && (
              <span className="tool-chip-delta" title="Edit·Write 입력 기준 어림 줄 수"> <span className="tool-chip-add">+{chips.delta.added}</span> <span className="tool-chip-del">−{chips.delta.removed}</span></span>
            )}
          </span>
        ))}
        {errorCount > 0 && <span className="tool-chip tool-chip-fail tool-group-errors">실패 {errorCount}</span>}
        {injections.length > 0 && <span className="tool-group-injection"> · ⚠ 주입 의심 {injections.length}</span>}
      </button>
      {!expanded && failures.length > 0 && (
        <ul className="tool-group-failures">
          {failures.map((failure) => <li key={failure.index}>✕ {failure.label}{failure.reason && ` — ${failure.reason}`}</li>)}
        </ul>
      )}
      {!expanded && injections.length > 0 && (
        <ul className="tool-group-failures tool-group-injections">
          {injections.map((item) => <li key={item.index}>⚠ {item.label} — AI 에게 하는 지시문 형태 ({item.kinds}). 펼쳐서 내용 확인</li>)}
        </ul>
      )}
      {expanded && events.map((event, index) => <EventRow key={index} event={event} hit={isHit(event)} current={event === currentHit} />)}
    </div>
  );
}

// 일반 작업도 허브 대화와 같은 기준으로 맥락이 큰지 판단 (Claude 는 맥락 크기, Codex 는 마지막 응답의 입력 합계)
const LONG_CONTEXT_TOKENS = 100_000;
const LONG_CODEX_INPUT_TOKENS = 500_000;
const isLongContext = (session) => (session.contextTokens ?? 0) >= LONG_CONTEXT_TOKENS
  || (!session.contextTokens && (session.lastInputTokens ?? 0) >= LONG_CODEX_INPUT_TOKENS);

function TurnUsage({ event }) {
  const parts = [];
  if (event.turnCostUsd != null) parts.push(`이번 응답 ${event.estimatedCostUsd != null ? '추정 ' : ''}$${event.turnCostUsd.toFixed(4)}`);
  if (event.contextTokens) parts.push(`맥락 ${formatTokens(event.contextTokens)} 토큰`);
  if (event.tokenUsage) {
    if (event.estimatedCostUsd == null) parts.push(`금액 계산 불가 (${event.model ?? '모델 확인 불가'})`);
  }
  return (
    <div className="turn-usage" title={event.tokenUsage ? `API 기본 단가 기준 추정 (구독 청구액 아님). 장문·속도·도구 할증 제외. 모델: ${event.model ?? '알 수 없음'}. 입력 ${event.tokenUsage.inputTokens}, 캐시 ${event.tokenUsage.cachedInputTokens}, 출력 ${event.tokenUsage.outputTokens}` : '이번 응답의 비용과 마지막 대화 맥락 크기'}>
      {event.source ? `${event.source} · ` : ''}{parts.join(' · ')}
    </div>
  );
}

const LONG_TEXT_CHARS = 1200;
const LONG_TEXT_LINES = 16;

// hit: 대화 내용 검색에 일치한 기록 (강조 표시), current: ↑↓ 로 고른 지금 결과, clampable: 길면 접어도 되는 기록
// final: 실행이 끝난 뒤의 마지막 답변 (로그 타임라인에서 강조 카드로 표시)
// hub: 허브 턴 카드 안의 기록 (HubTurns.jsx HubTurnList 가 넘김). 주고받은 메시지도 Markdown, 답변은 항목·요청 카드로
function EventRow({ event, hit = false, current = false, clampable = false, final = false, mark = null, hub = null }) {
  if (hub && isPassedReview(event)) return <HubPassedRow event={event} mark={mark} />;
  return <EventRowBody event={event} hit={hit} current={current} clampable={clampable} final={final} mark={mark} hub={hub} />;
}

function EventRowBody({ event, hit, current, clampable, final, mark, hub }) {
  const keepRef = useRef(null);
  // 긴 답변을 '접기' 할 때 버튼이 화면의 같은 자리에 남도록 로그 스크롤을 보정
  useLayoutEffect(() => {
    const kept = keepRef.current;
    keepRef.current = null;
    const log = kept?.element.closest('.event-log');
    if (log) log.scrollTop += kept.element.getBoundingClientRect().top - kept.top;
  });
  // 허브 AI 끼리 전달된 메시지는 누가 보낸 요청·답변인지 표시
  const relayLabels = event.relayKind === 'review'
    ? { request: '검토 요청', answer: '검토 피드백' }
    : { request: '요청', answer: '답변' };
  // relayKind 'check': 허브가 직접 돌린 자동 확인(컴파일·테스트) 실패 결과, 'step': 체크리스트 단계 실행기의 다음 단계 지시,
  // 'pair': 작업 중 끼워 넣은 Codex 동시 페어 리뷰 코멘트
  const hubRelayLabel = { check: '허브 자동 확인 결과', step: '허브 단계 실행 지시', pair: 'Codex 페어 리뷰 코멘트' }[event.relayKind];
  const label = hubRelayLabel
    ? hubRelayLabel
    : event.relay
    ? `${providerLabel(event.relayFrom)} ${relayLabels[event.relay]}`
    : event.injected ? '실행 중 추가 지시' : EVENT_KIND_LABELS[event.kind] ?? event.kind;
  // 허브 턴 카드에서는 주고받은 메시지(relay)도 Markdown 으로 (일반 작업의 자동 확인 결과 등은 원문 그대로)
  const rendersMarkdown = event.kind === 'text' || event.kind === 'result' || Boolean(hub && event.relay);
  // 마지막 답변이 아닌 긴 답변은 앞부분만 보이고 `더 보기` 로 펼침 (검색 일치 기록은 그대로)
  const [expanded, setExpanded] = useState(false);
  const lineCount = rendersMarkdown ? event.text.split('\n').length : 0;
  const long = clampable && !hit && rendersMarkdown && (event.text.length > LONG_TEXT_CHARS || lineCount > LONG_TEXT_LINES);
  const toggleExpanded = (clickEvent) => {
    keepRef.current = { element: clickEvent.currentTarget, top: clickEvent.currentTarget.getBoundingClientRect().top };
    setExpanded(!expanded);
  };
  return (
    <div
      className={`event event-${event.kind} ${event.isError ? 'event-is-error' : ''} ${event.source ? 'event-from-peer' : ''} ${event.relay ? `event-relay event-relay-${event.relayKind ?? 'request'} event-relay-${event.relay}` : ''} ${hit ? 'event-search-hit' : ''} ${current ? 'event-search-current' : ''} ${final ? 'event-final' : ''} ${hub?.question ? 'hub-question' : ''}`}
      data-log-mark={mark ?? undefined}
      data-at={event.at}
      data-checklist-ids={event.checklistIds?.join(' ') || undefined}
    >
      <span className="event-kind" title={new Date(event.at).toLocaleString()}>
        {event.source ? `${event.source} ${label}` : label}
        <span className="event-time">{new Date(event.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
      </span>
      {rendersMarkdown
        ? (
          <div className={`event-text${long && !expanded ? ' event-text-clamped' : ''}`}>
            <div className="event-text-body">{hub ? <HubMessage event={event} hub={hub} /> : <Markdown text={event.text} />}</div>
            {long && <button type="button" className="link-button event-more" onClick={toggleExpanded}>{expanded ? '접기' : `더 보기 (${lineCount}줄)`}</button>}
          </div>
        )
        : <pre className="event-text">{event.text}</pre>}
      {event.injection?.length > 0 && (
        <div className="event-injection" role="note">
          <b>⚠ 프롬프트 주입 의심</b> — 이 도구 결과에 AI 에게 하는 지시문 형태가 있습니다. 작업 AI 가 그 지시를 따랐는지 확인하세요 (허브는 표시만 하고 막지 않음)
          <ul>{event.injection.map((item, index) => <li key={index}><b>{item.label}</b>: <code>{item.snippet}</code></li>)}</ul>
        </div>
      )}
    </div>
  );
}

// 선택 화면 외 세션(허브 상대 AI 대화 등)의 이벤트를 불러오고 실시간으로 이어 받음. 재연결 시 다시 조회
export function useSessionEvents(sessionId) {
  const [events, setEvents] = useState([]);
  useEffect(() => {
    setEvents([]);
    if (!sessionId) return undefined;
    let active = true;
    // 조회 중에 온 이벤트를 버리지 않고 응답과 순번 기준으로 합침. 재연결 재조회도 같은 방식
    const sync = createEventSync();
    const load = () => {
      const requestId = sync.begin();
      api.fetchSession(sessionId)
        .then((session) => {
          if (active && sync.isLatest(requestId)) setEvents(sync.finish(session.events));
        })
        .catch(() => {
          if (active && sync.isLatest(requestId)) setEvents((previous) => appendEvents(previous, sync.fail()));
        });
    };
    load();
    const unsubscribe = api.subscribe((message) => {
      if (message.type !== 'event' || message.sessionId !== sessionId || sync.buffer(message.event)) return;
      setEvents((previous) => appendEvents(previous, [message.event]));
    });
    const unsubscribeConnection = api.subscribeConnection(({ reconnected }) => reconnected && load());
    return () => {
      active = false;
      unsubscribe();
      unsubscribeConnection();
    };
  }, [sessionId]);
  return events;
}
