import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Link } from '@astryxdesign/core/Link';
import { MoreMenu } from '@astryxdesign/core/MoreMenu';
import { Selector } from '@astryxdesign/core/Selector';
import { Spinner } from '@astryxdesign/core/Spinner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { ToggleButton } from '@astryxdesign/core/ToggleButton';
import * as api from './api.js';
import { Icon } from './icons.jsx';
import { AttachmentBar, useAttachments } from './attachments.jsx';
import { DiffViewer, fileStatusLabel } from './DiffViewer.jsx';
import { CopyButton, Markdown, MarkdownContext } from './markdown.jsx';
import { HubMessage, HubPassedRow, HubTurnList, HubTurnNav, HubViewContext, buildTurns, isPassedReview, isReviewItem, matchEditedPath, reviewNoteOf, useHubTurns, useReadMark } from './HubTurns.jsx';
import { submitOnEnter } from './NewSessionForm.jsx';
import { RoleModelSelect } from './ModelSelect.jsx';
import { normalizeRoleModels } from '../../shared/role-models.js';
import { isLongConversation, useChatView } from './ChatView.jsx';
import { TitleRow } from './Usage.jsx';
import { checklistProgress, completeWarning } from './checklist-model.js';
import { StatusShape, sessionCategoryColor, statusShapeOf } from './ui2.jsx';
import { AutoRetryNotice, PermissionRequests, PlanApprovalBanner } from './TaskAutomationCards.jsx';
import { TaskWorkflow } from './TaskWorkflow.jsx';
import { BudgetBanner, FailureDiagnosis, StallBanner } from './RunInterventions.jsx';
import { AlertTray } from './AlertTray.jsx';
import { STAGES, canHold, heldQueue, isHeld, progressStageOf, stripStageReport, taskReports, waitLabel } from '../../shared/workflow.js';
import { splitReport } from './reportParts.js';
import { useConfirm } from './ConfirmDialog.jsx';
import { latestActivity } from './panel-utils.js';
import { endsWithQuestion } from '../../shared/questions.js';
import { recordUsage } from './shortcutUsage.js';
import { consumeInputFocusRequest, focusLater, isTypingTarget, requestInputFocus, usePublishedActions } from './sessionActions.js';
import {
  EVENT_KIND_LABELS, PENDING_STATUSES, PURPOSES, STATUS_LABELS,
  appendEvents, categoryLabel, categoryOf, childrenOf, copyText, createEventSync, describeActivity, describeTool, folderName, formatDuration, formatTokens, projectOf, providerLabel,
  isReadOnlyTask, purposeLabel, runTimeOf, subtaskBlockReason, subtaskPrefill, useNow, useResultViewRequest, useStoredState,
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
// peerSession: 지난 허브 관리 대화에서 같은 묶음의 상대 AI 대화 요약 (두 AI 기록 합쳐 보기용)
// 대기 지시를 자동 전송하지 않도록 고른 세션 표시 (localStorage, App 의 flushQueuedMessage 판단에도 씀)
export const queueHoldKey = (sessionId) => `queueHold:${sessionId}`;

// 하위 작업 상태(STATUS_LABELS 키) → Astryx Badge 색
const STATUS_BADGE_VARIANTS = { running: 'info', completed: 'success', failed: 'error', blocked: 'error', stopped: 'warning', waiting: 'teal' };

// 작업 화면 머리줄의 분야·목적 선택. 바꾸면 목록·통계 분류만 바뀌고 이미 시작한 작업의 지시문은 그대로
function ClassificationPicker({ session, categories, onError }) {
  const update = (patch) => api.updateSession(session.id, patch).catch((error) => onError(error.message));
  const known = categories.some((category) => category.id === categoryOf(session));
  const categoryOptions = [
    ...(known ? [] : [{ value: categoryOf(session), label: categoryLabel(categories, session.category) }]),
    ...categories.map((category) => ({ value: category.id, label: categoryLabel(categories, category.id) })),
  ];
  return (
    <span className="classification-picker" title="분야·목적 바꾸기 (목록·통계 분류용. 이미 시작한 작업의 지시문·서브에이전트는 시작 때 값 그대로)">
      <Selector size="sm" width={150} label="작업 분야" isLabelHidden options={categoryOptions} value={categoryOf(session)} onChange={(category) => update({ category })} />
      <Selector size="sm" width={110} label="작업 목적" isLabelHidden options={PURPOSES.map((purpose) => ({ value: purpose.id, label: purpose.label }))}
        value={session.purpose ?? 'general'} onChange={(purpose) => update({ purpose })} />
    </span>
  );
}

// 다음 지시(와 그 검증·반영 턴)에 쓸 메인·검증 모델. 바꾸면 바로 작업에 저장 (PATCH models { main | review }). 지난 허브 대화는 없음, 빠른 답은 메인만
// 메인은 대화를 이어 가야 해 그 작업의 AI 모델만, 검증은 Claude·Codex 어느 쪽이든 고를 수 있음
// 검증 강도 자동(reviewEffortAuto)이면 저장된 기본 effort 를 비운 칸으로 보여 줌 (그래야 같은 effort 를 고정으로 고를 수 있음)
// 저장 중에는 고른 값을 화면에 유지하고 서버 값으로 덮지 않음 (모델 → effort 를 연달아 고를 때 앞 선택이 사라지지 않게)
const EFFORT_ONLY = /^(low|medium|high|xhigh|max)$/;
function NextModelPicks({ session, providers, onError }) {
  const stored = normalizeRoleModels(session.options?.models, session.provider);
  const reviewModel = stored.review.model;
  const serverModels = {
    main: stored.main,
    review: session.options?.reviewEffortAuto ? { ...stored.review, model: reviewModel.includes(':') ? reviewModel.split(':')[0] : EFFORT_ONLY.test(reviewModel) ? '' : reviewModel } : stored.review,
  };
  const serverKey = JSON.stringify(serverModels);
  const [local, setLocal] = useState(serverModels);
  const pending = useRef(0);
  const latest = useRef(serverKey);
  latest.current = serverKey;
  useEffect(() => {
    if (!pending.current) setLocal(JSON.parse(serverKey));
  }, [serverKey]);
  if (session.kind !== 'single') return null;
  const providerLabel = (providerId) => providers.find((option) => option.id === providerId)?.label ?? providerId;
  const picks = session.options?.quick ? ['main'] : ['main', 'review'];
  return picks.map((role) => {
    const title = role === 'main' ? '메인 모델' : '검증 모델';
    const change = (pick) => {
      if (JSON.stringify(pick) === JSON.stringify(local[role])) return;
      setLocal((previous) => ({ ...previous, [role]: pick }));
      pending.current += 1;
      api.updateSession(session.id, { models: { [role]: pick } })
        .catch((error) => {
          onError(error.message);
          // 저장에 실패하면 서버 값으로 되돌림
          if (pending.current === 1) setLocal(JSON.parse(latest.current));
        })
        .finally(() => { pending.current -= 1; });
    };
    return (
      <span key={role} className="next-model-pick" title={`다음 지시부터 ${title}로 쓸 ${role === 'main' ? `${providerLabel(session.provider)} 모델` : 'AI·모델'}·effort. 기본 모델·effort 면 ${session.options?.quick ? '빠른 답 모델' : '작업 목적별 기본 effort'}`}>
        <span className="next-model-name">{role === 'main' ? '메인' : '검증'}</span>
        <RoleModelSelect providers={providers} value={local[role]} onChange={change} ariaLabel={title} lockedProvider={role === 'main' ? session.provider : null} />
      </span>
    );
  });
}

export function SessionView({ session, allSessions, categories = [], maxConcurrent, providers = [], peerSession = null, queuedMessage, onQueue, onSelect, onCopyToNew, onCreated, onDeleted, onOpenNextUnseen = null }) {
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
  const isBusy = isRunning;
  const totalCostUsd = session.totalCostUsd;
  const chatView = useChatView();
  const peerLabel = peerSession ? providerLabel(peerSession.provider) : '';
  const mergePeer = Boolean(peerSession);
  // 지난 허브 대화는 상대 AI 대화를 시간순으로 합쳐 표시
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

  // open: 토스트에 '열기' 버튼 (누르면 실행)
  const showToast = (message, undo, open) => setToast({ message, undo, open, id: Date.now() });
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
    options: session.options && { isolate: session.options.isolate, timeLimitMinutes: session.options.timeLimitMinutes ?? 0, models: session.options.models ?? {},
      noSubagents: Boolean(session.options.noSubagents), budgetUsd: session.options.budgetUsd ?? 0, purpose: session.purpose ?? 'general',
      autoSubtasks: Boolean(session.options.autoSubtasks) },
  });
  const copyToNew = () => onCopyToNew(copyDraft(firstPrompt));
  // Ctrl+Enter: 입력한 지시를 이 작업에 보내지 않고 같은 프로젝트·AI 모델·실행 옵션의 새 작업 첫 요청으로 바로 실행
  // 목적은 이 작업과 같게(서버는 목적을 자동으로 고르지 않음), 분야만 새 요청 글로 다시 고름 (자동). 만든 새 작업을 바로 엶
  const sendAsNewTask = async () => {
    if (!prompt.trim() || sending || attachments.uploading) return;
    const draft = copyDraft(attachments.withAttachments(prompt.trim()));
    setSending(true);
    setErrorMessage('');
    try {
      const created = await api.createSession({ mode: draft.mode, provider: draft.provider, cwd: draft.cwd, prompt: draft.prompt, options: { ...draft.options, purpose: session.purpose ?? 'general', category: 'auto' } });
      setPrompt('');
      attachments.clear();
      onCreated(created);
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setSending(false);
    }
  };
  // 하위 작업: 자식은 parentId 로 역산. 추가는 부모 설정을 채운 새 작업 화면으로
  const subtasks = childrenOf(allSessions, session.id);
  const subtaskBlocked = subtaskBlockReason(session, allSessions);
  const canAddSubtask = !subtaskBlocked;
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
  const readOnlyLog = session.kind === 'hub';
  // 대화가 길어지면(맥락 80k·응답 12회 이상) 같은 설정의 새 작업으로 이어가기를 권장
  const longConversation = session.kind === 'single' && isLongConversation(session);
  const continueInNewTask = () => onCopyToNew(copyDraft(`이전 작업 "${session.title || '작업'}" 에 이어서 진행해 주세요.\n\n`));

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
  const completeNextButton = onOpenNextUnseen && (
    <Button size="sm" label="완료 처리하고 다음 검토 필요 작업 →" tooltip="완료 처리하고 다음 검토 필요 작업을 엽니다" onClick={completeAndOpenNext} />
  );

  const placeholder = isPending
    ? `${session.launch?.followUp ? '지시 대기 중' : '아직 시작 전'} · 입력한 지시는 대기열에 보관됩니다`
    : isBusy
      ? `실행 중 · 입력한 지시는 끝나는 즉시 자동 전송됩니다 (Enter 대기열 추가, Ctrl+Enter 새 작업으로 실행${canInject ? ', Alt+Shift+Enter 지금 반영' : ''})`
      : '추가 지시 (Enter 전송, Ctrl+Enter 새 작업으로 실행, Shift+Enter 줄바꿈)';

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
  ]);
  // 다른 작업에서 완료 처리하고 넘어왔으면 바로 입력할 수 있게 포커스
  useEffect(() => {
    if (consumeInputFocusRequest()) focusPrompt();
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
      node: <StallBanner stall={session.stall} onStop={stop} />,
    },
    session.budgetHit && !isRunning && !isPending && {
      key: `budget:${session.budgetHit.at}`, level: 'warn', label: '비용 상한',
      node: <BudgetBanner key={session.budgetHit.at} session={session} />,
    },
    session.worktree?.state === 'active' && !isRunning && !isPending && {
      key: 'worktree', level: 'warn', label: '작업 공간 병합 선택',
      node: (
        <Banner
          status="info"
          role="status"
          title={`독립 작업 공간(브랜치 ${session.worktree.branch})에서 작업했습니다.`}
          description="원래 폴더는 그대로입니다. `변경 파일` 로 확인한 뒤 반영 여부를 고르세요."
          collapsible={false}
        >
          <div className="banner-actions">
            <Button size="sm" variant="primary" label={`${session.worktree.baseBranch} 에 병합`} onClick={() => closeWorktree('merge')} />
            <Button size="sm" label="변경 파일 보기" onClick={() => setDiffViewer({ path: null })} />
            <Button size="sm" variant="destructive" label="변경 버리기" onClick={() => closeWorktree('discard')} />
          </div>
        </Banner>
      ),
    },
    session.autoRetry && session.status === 'failed' && {
      key: 'auto-retry', level: 'info', label: '자동 재시도',
      node: <AutoRetryNotice autoRetry={session.autoRetry} />,
    },
    // 새 대화 권장 (옛 허브 관리 대화와 같은 기준: 맥락 80k 또는 응답 12회 이상, ChatView.jsx isLongConversation)
    longConversation && !isBusy && {
      key: 'context', level: 'info', label: '새 대화 권장',
      node: (
        <Banner
          status="info"
          role="status"
          title={`대화가 길어졌습니다 (응답 ${session.turnCount ?? 0}회${session.contextTokens ? ` · 맥락 ${formatTokens(session.contextTokens)} 토큰` : session.lastInputTokens ? ` · 입력 ${formatTokens(session.lastInputTokens)}` : ''}).`}
          description="추가 지시마다 이 전체를 다시 처리하므로, 이어서 할 일은 새 작업으로 시작하는 편이 사용량이 적습니다."
          endContent={(
            <>
              <Button size="sm" variant="primary" label="이어서 새 작업" tooltip="같은 프로젝트·분야·모델로 새 작업 화면을 열고 이 작업을 잇는다는 첫 줄을 채웁니다" onClick={continueInNewTask} />
              <Button size="sm" label="복제해 새 작업" onClick={copyToNew} />
            </>
          )}
        />
      ),
    },
  ].filter(Boolean);

  return (
    <HubViewContext.Provider value={{ resultsOnly: chatView.view.resultsOnly }}>
    {/* session-chat: 대화형 배치(ui2-hub.css, 옛 허브 관리 대화의 합쳐 보기 모양)와 읽기 설정 CSS 변수 */}
    <div className={`session-view session-chat ${session.kind === 'hub' ? 'session-hub' : ''} session-page`} style={chatView.style}>
      {/* 머리말 3단: ① 경로 줄(상위 작업 · 프로젝트 · 분야 · 목적) ② 제목 + 동작 단추 ③ 분야·목적 선택 + 상태·AI·비용·작업 공간. 왼쪽 진행 링, 분야 색 띠(--category-color) */}
      <header
        className={`session-header${session.kind === 'single' ? ' session-header-category' : ''}`}
        style={session.kind === 'single' ? { '--category-color': sessionCategoryColor(categories, session) } : undefined}
      >
        {session.kind === 'single' && <ProgressRing session={session} />}
        <div className="session-header-main">
          {(session.kind === 'single' || session.parentId) && (
            <div className="session-crumb">
              {session.parentId && (
                <Link className="subtask-parent-link" size="xsm" display="block" maxLines={1} onClick={() => onSelect(session.parentId)} tooltip={`상위 작업: ${parentTask?.title ?? '(목록에 없음)'}`}>
                  ↑ {parentTask?.title ?? '(목록에 없음)'}
                </Link>
              )}
              {session.kind === 'single' && (
                <span className="session-crumb-path" title={projectOf(session)}>
                  {folderName(projectOf(session))} · {categoryLabel(categories, session.category)} · {purposeLabel(session.purpose)}
                </span>
              )}
              {isReadOnlyTask(session) && <span className="form-hint" title="파일 수정 도구·Bash 없이 실행되고, 부모·다른 하위 작업을 기다리지 않고 동시에 실행됩니다">· 읽기</span>}
            </div>
          )}
          <div className="session-title-line">
            <EditableTitle session={session} onError={setErrorMessage} />
            <div className="session-actions">
              {longConversation && <Badge variant="warning" label="새 대화 권장" title="맥락 80k 이상 또는 응답 12회 이상 · 이어서 할 일은 새 작업으로 시작하는 편이 사용량이 적습니다" />}
              {chatView.controls}
              {canReviewChanges && <Button label="변경 파일" tooltip="이 작업이 바꾼 파일과 변경 내용 보기" onClick={() => setDiffViewer({ path: null })} />}
              {session.kind !== 'hub' && <Button label="복제" tooltip="같은 요청·프로젝트·AI·옵션으로 새 작업 화면 열기 (수정 후 실행)" onClick={copyToNew} />}
              {isRunning && <Button variant="destructive" label="중단" onClick={stop} />}
              {/* Astryx MoreMenu: 열기·↑↓·Esc·바깥 누름 닫기·포커스 복귀를 부품이 맡음 */}
              <MoreMenu
                label="작업 메뉴"
                alignment="end"
                items={[
                  session.kind !== 'hub' && { id: 'export', label: 'Markdown 보고서로 내보내기', onClick: exportMarkdown },
                  { id: 'copy-prompt', label: '첫 지시 복사', onClick: () => copyText(firstPrompt).then((ok) => ok && showToast('첫 지시를 복사했습니다')) },
                  { id: 'pin', label: session.pinned ? '고정 해제' : '목록 위에 고정', onClick: togglePin },
                  session.kind !== 'hub' && {
                    id: 'archive',
                    label: session.archived ? '보관 해제' : '보관',
                    isDisabled: !session.archived && (isRunning || isPending || session.status === 'waiting'),
                    onClick: toggleArchive,
                  },
                  { type: 'divider' },
                  { id: 'delete', label: '삭제', variant: 'destructive', isDisabled: isRunning, onClick: remove },
                ].filter(Boolean)}
              />
            </div>
          </div>
          <div className="session-meta">
            {session.kind === 'single' && (
              <>
                <ClassificationPicker session={session} categories={categories} onError={setErrorMessage} />
                <span className="session-meta-sep" aria-hidden="true" />
              </>
            )}
            <span className="session-meta-info">
              <span className={`status status-${session.status}`}><StatusShape session={session} />{waitLabel(session) ?? STATUS_LABELS[session.status]}</span>
              {session.provider}
              {session.kind !== 'single' && <> · <span title={session.cwd}>{projectOf(session)}</span></>}
              {session.provider === 'codex'
                ? ` · ${session.hasEstimatedCost ? `추정 $${totalCostUsd.toFixed(4)}${session.hasUnpricedUsage ? ' (일부 미집계)' : ''}` : '금액 기록 없음'}`
                : ` · $${totalCostUsd.toFixed(4)}`}
              {session.costRecalcCandidate && (
                <>
                  {' '}
                  <Link
                    type="inherit"
                    onClick={() => api.recalculateCost(session.id).catch((error) => setErrorMessage(error.message))}
                    tooltip="예전 기록은 CLI 가 알려준 누적 비용을 응답마다 그대로 더해 실제보다 크게 표시됐을 수 있습니다. 누르면 누적값의 증가분만 더해 다시 계산합니다 (되돌릴 수 없음)"
                  >
                    비용 보정
                  </Link>
                </>
              )}
              {session.worktree && (
                <>
                  {' · '}
                  <Badge variant={session.worktree.state === 'active' ? 'info' : 'neutral'} title={session.worktree.path}
                    label={`⑂ ${session.worktree.branch}${session.worktree.state === 'merged' ? ' (병합됨)' : session.worktree.state === 'discarded' ? ' (버림)' : ''}`} />
                </>
              )}
            </span>
          </div>
        </div>
      </header>
      {/* 보류한 작업: 홈 '보류한 작업' 목록의 순서를 보여 줌 */}
      {held && (
        <Banner
          className="session-banner"
          status="info"
          role="status"
          title={`보류한 작업입니다 · 홈 '보류한 작업' 목록 ${heldPosition}번째`}
          description="추가 지시를 보내면 보류가 풀립니다."
          endContent={(
            <>
              <Button size="sm" label="보류 해제" onClick={() => runAction(() => api.unholdSession(session.id))} />
              {canClose && <Button size="sm" label="완료 처리" onClick={completeTask} />}
            </>
          )}
        />
      )}
      {/* 끝난 작업은 결과를 확인한 뒤 완료 처리해 목록의 '과거 기록'으로 옮김. 나중에 할 일이면 보류 */}
      {session.kind === 'single' && CLOSABLE_STATUSES.has(session.status) && !session.archived && !held && (
        session.closed
          ? (
            <Banner
              className="session-banner"
              status="success"
              role="status"
              title="완료 처리한 작업입니다 · 목록의 '과거 기록' 에 있습니다."
              description="추가 지시를 보내면 다시 꺼내집니다."
              endContent={<Button size="sm" icon={<Icon name="undo" size={14} />} label="완료 처리 취소" onClick={() => runAction(() => api.reopenSession(session.id))} />}
            />
          )
          : (
            <Banner
              className="session-banner"
              status="info"
              role="status"
              title="결과를 확인했으면 완료 처리해 '과거 기록' 으로 옮기세요."
              endContent={(
                <>
                  <Button size="sm" variant="primary" icon={<Icon name="check" size={14} />} label="완료 처리" onClick={completeTask} />
                  <Button size="sm" label="보류" tooltip="검토 목록에서 빼 두고 나중에 보류한 순서대로 이어서 합니다" onClick={() => runAction(() => api.holdSession(session.id))} />
                  {completeNextButton}
                </>
              )}
            />
          )
      )}
      {session.kind === 'single' && <TaskWorkflow key={session.id} session={session} />}
      {(subtasks.length > 0 || canAddSubtask || proposals.length > 0) && (
        <SubtaskCard subtasks={subtasks} blockReason={subtaskBlocked} onAdd={() => addSubtask()} onSelect={onSelect}
          proposals={proposals} parentStopped={session.status === 'stopped'} onApprove={approveProposal} onApproveAll={approveAllProposals} onReject={rejectProposal}
          autoApprove={Boolean(session.options?.autoSubtasks)} parentCost={session.totalCostUsd ?? 0} />
      )}
      {(session.toolCandidates ?? []).some((candidate) => candidate.status !== 'rejected') && (
        <ToolCandidateCard candidates={session.toolCandidates} onSelect={onSelect}
          onApprove={(candidate) => runAction(async () => {
            await api.approveToolCandidate(session.id, candidate.id);
            showToast('툴 제작 허브 작업을 만들었습니다. 테스트를 통과하면 등록부에 오릅니다');
          })}
          onReject={(candidate) => runAction(() => api.rejectToolCandidate(session.id, candidate.id))} />
      )}
      {readOnlyLog && (
        <Banner className="session-banner" status="info" role="status" title={`지난 허브 관리 대화 기록입니다${peerSession ? ` · ${peerLabel} 기록을 시간순으로 합쳐 보여 줍니다` : ''}.`}
          description="허브 관리 대화는 2026-11-13 부터 기록 보기만 됩니다. 이어서 할 일은 AgentHubPG 프로젝트에서 새 작업으로 시작하세요." />
      )}
      {isRunning && <RunStatusBar session={session} logEvents={logEvents} card />}
      {/* 형제 요소끼리 key 가 겹치면 React 가 다시 그릴 때마다 요소를 중복 생성하므로 종류별 접두어를 붙임 */}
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
      {isPending && session.launch?.prompt && (
        <section className="pending-request" aria-label="실행 대기 중인 요청">
          <h4>실행 대기 중인 요청</h4>
          <Markdown text={session.launch.prompt} />
        </section>
      )}
      {/* 로그 (display: contents 라 배치 그대로). 결과 요약 카드는 마지막 답과 겹쳐 작업 화면에서 뺌 (2026-11-14, 홈 검토 데스크에만) */}
      <div className="result-area">
        {/* 모든 작업 로그를 지시마다 턴 카드로 (HubTurns.jsx, 옛 허브 관리 대화의 합쳐 보기 모양) */}
        <EventLog key={`log:${session.id}`} events={logEvents} running={isRunning || (mergePeer && peerSession.status === 'running')} keyboard provider={session.provider}
          hub={{
            sessionId: session.id, provider: session.provider, cwd: session.cwd, busy: isBusy || (mergePeer && peerSession.status === 'running'),
            suggest: readOnlyLog ? null : applySuggestion, focusInput: focusPrompt, openFile: (path) => setDiffViewer({ path }),
          }} />
      </div>
      <AlertTray items={alertItems} />
      {queuedMessage && (
        <div className="queued-message" role="status">
          <span className="queued-label">
            {isBusy || isPending ? `대기 중인 지시 · ${holdQueued ? '끝나면 확인 후 전송' : '끝나면 자동 전송'}` : '대기 중인 지시 · 실행이 끝났습니다'}
          </span>
          <pre>{queuedMessage}</pre>
          {(isBusy || isPending) && (
            <span title="끄면 실행이 끝나도 보내지 않고, 결과를 본 뒤 `지금 보내기` 로 보냅니다">
              <CheckboxInput size="sm" label="자동 전송" value={!holdQueued} onChange={(checked) => setHoldQueued(!checked)} />
            </span>
          )}
          {!isBusy && !isPending && <Button size="sm" variant="primary" label="지금 보내기" isDisabled={sending} onClick={sendQueued} />}
          {canInject && <Button size="sm" label="지금 반영" tooltip="끝나기를 기다리지 않고 지금 실행 중인 턴에 바로 전달합니다" isDisabled={sending} onClick={injectQueued} />}
          <Button size="sm" label="수정" onClick={() => { setPrompt((previous) => (previous ? `${previous}\n${queuedMessage}` : queuedMessage)); onQueue(null); }} />
          <Button size="sm" variant="ghost" label="취소" onClick={() => onQueue(null)} />
        </div>
      )}
      {/* 입력칸은 textarea 유지: 입력 도크(ui2-hub.css)가 textarea 를 테두리 없는 직계 자식으로 배치함. 지난 허브 대화는 입력 없음 */}
      {!readOnlyLog && (
      <form className="message-form" onSubmit={send}>
        <div className="message-input">
          <textarea
            ref={promptRef}
            rows={3}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              // Alt+Shift+Enter 는 지금 반영 (Claude 실행 중일 때만, 그 밖에는 줄바꿈도 하지 않고 무시)
              if (event.key === 'Enter' && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (canInject) sendInject();
                return;
              }
              // Ctrl+Enter 는 이 작업이 아니라 새 작업으로 실행 (위 sendAsNewTask)
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                sendAsNewTask();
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
              <NextModelPicks session={session} providers={providers} onError={setErrorMessage} />
              {canInject && (
                <Button size="sm" label="지금 반영" isDisabled={sending || !prompt.trim() || attachments.uploading} onClick={sendInject} data-shortcut="Alt+Shift+Enter"
                  tooltip="(Alt+Shift+Enter) 끝나기를 기다리지 않고 지금 실행 중인 턴에 바로 전달합니다. 도구 실행 사이에 반영되며, 이미 답을 마무리하는 중이면 그 직후 이어서 처리합니다. 바로 반영할 수 없는 턴(검증 중 등)이면 대기열에 추가합니다" />
              )}
              <Button size="sm" type="submit" variant="primary" label={sending ? '전송 중…' : isBusy || isPending ? '대기열 추가' : '보내기'}
                isDisabled={sending || !prompt.trim() || attachments.uploading} tooltip="Enter: 이 작업에 보내기 · Ctrl+Enter: 같은 설정의 새 작업으로 실행" />
            </>
          } />
        </div>
      </form>
      )}
      {errorMessage && <Banner className="error session-error" status="error" role="alert" title={errorMessage} />}
      {diffViewer && (
        <DiffViewer sessionId={session.id} title={session.title} initialPath={diffViewer.path} onClose={() => setDiffViewer(null)}
          onSendComments={session.kind === 'hub' ? undefined : (text) => { setPrompt((previous) => (previous.trim() ? `${previous}\n\n${text}` : text)); focusPrompt(); }} />
      )}
      {toast && (
        <div className="toast" role="status" key={toast.id}>
          {toast.message}
          {toast.open && <Button size="sm" variant="ghost" label="열기" onClick={() => { setToast(null); toast.open(); }} />}
          {toast.undo && (
            <Button size="sm" variant="ghost" icon={<Icon name="undo" size={14} />} label="실행 취소" onClick={() => { setToast(null); runAction(toast.undo); }} />
          )}
        </div>
      )}
      {confirmDialog}
    </div>
    </HubViewContext.Provider>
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
// 작업 AI 가 <agenthub-tool-candidate> 로 제안한 툴 후보 (같은 일을 3회 이상 반복). 승인하면 툴 제작 허브 작업이 생기고
// 그 작업의 tool.json test 가 통과해야 tools/registry.json 에 오름 (server/tools-registry.js). 거절한 후보는 숨김
function ToolCandidateCard({ candidates, onSelect, onApprove, onReject }) {
  const [busyId, setBusyId] = useState(null);
  const shown = candidates.filter((candidate) => candidate.status !== 'rejected');
  const decide = async (candidate, action) => {
    setBusyId(candidate.id);
    try {
      await action(candidate);
    } finally {
      setBusyId(null);
    }
  };
  return (
    <section className="subtask-card" aria-label="툴 후보">
      <div className="subtask-card-header">
        <h4>툴 후보 {shown.length}</h4>
        <span className="form-hint">승인하면 툴 제작 허브 작업이 생기고, 테스트를 통과해야 등록됩니다</span>
      </div>
      <ul className="subtask-proposal-list">
        {shown.map((candidate) => (
          <li key={candidate.id} className="subtask-proposal">
            <details>
              <summary>
                <span className="subtask-proposal-title" title={candidate.task}>{candidate.task}</span>
                {candidate.status === 'approved' && <Badge variant={candidate.toolName ? 'success' : 'neutral'} label={candidate.toolName ? `등록됨 ${candidate.toolName}` : '제작 중'} />}
              </summary>
              <div className="subtask-proposal-prompt">
                <Markdown text={[candidate.evidence && `- 근거: ${candidate.evidence}`, candidate.io && `- 예상 입출력: ${candidate.io}`].filter(Boolean).join('\n') || '(근거·입출력 없음)'} />
              </div>
            </details>
            <span className="subtask-proposal-actions">
              {candidate.status === 'pending' ? (
                <>
                  <Button size="sm" variant="primary" label={busyId === candidate.id ? '처리 중…' : '승인'} isDisabled={Boolean(busyId)}
                    tooltip="이 후보로 툴 제작 허브 작업(AgentHubPG)을 만듭니다" onClick={() => decide(candidate, onApprove)} />
                  <Button size="sm" label="거절" isDisabled={Boolean(busyId)} tooltip="이 후보를 거절합니다 (되돌릴 수 없음)" onClick={() => decide(candidate, onReject)} />
                </>
              ) : candidate.buildId && (
                <Button size="sm" variant="ghost" label="제작 작업" tooltip="툴 제작 허브 작업으로 이동" onClick={() => onSelect(candidate.buildId)} />
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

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
          <Button size="sm" variant="ghost" className="subtask-toggle" icon={<Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />}
            label={`하위 작업 ${subtasks.length}`} aria-expanded={open} tooltip={open ? '하위 작업 목록 접기 (대화 기록을 넓게)' : '하위 작업 목록 펼치기'} onClick={() => setOpen(!open)} />
          {!open && collapsedSummary && <span className="subtask-collapsed-summary">{collapsedSummary}</span>}
        </h4>
        {subtasks.length > 0 && (
          <span className="form-hint subtask-cost" title={`하위 작업 $${childrenCost.toFixed(2)} + 이 작업 $${parentCost.toFixed(2)} (Codex 검증 비용은 추정액 포함)`}>
            합계 ${(childrenCost + parentCost).toFixed(2)}
          </span>
        )}
        <Button size="sm" icon={<Icon name="plus" size={14} />} label="추가" isDisabled={Boolean(blockReason)} onClick={onAdd}
          tooltip={blockReason || '이 작업의 폴더·분야·모델 설정을 물려받는 하위 작업을 새 작업 화면에서 만듭니다 (체크리스트 항목에서도 만들 수 있음)'} />
      </div>
      {open && orderedProposals.length > 0 && (
        <div className="subtask-proposals">
          <p className="form-hint subtask-proposals-hint" title="승인하면 이 작업의 설정을 물려받아 대기열에 추가됩니다">
            AI 제안 승인 대기 {pendingCount}{autoApprove ? ' · 자동 승인' : ''}
            {pendingCount > 1 && (
              <Button size="sm" variant="primary" className="subtask-approve-all" label={busyKey === '*' ? '처리 중…' : '모두 승인'} isDisabled={Boolean(busyKey) || parentStopped}
                tooltip={parentStopped ? '중단된 작업의 제안은 승인할 수 없음' : '대기 제안을 선행 순서대로 모두 승인합니다. 선행이 거절·삭제된 제안은 건너뜁니다'}
                onClick={() => decide({ key: '*' }, onApproveAll)} />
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
                      {proposal.readOnly && <Badge label="읽기" title="파일을 고치지 않는 하위 작업이라 다른 작업과 동시에 실행됩니다" />}
                      {proposal.dependsOnKey && <Badge label="선행" title={`선행: ${titleOf(proposal.dependsOnKey)}`} />}
                    </summary>
                    <div className="subtask-proposal-prompt"><Markdown text={proposal.prompt} /></div>
                  </details>
                  <span className="subtask-proposal-actions">
                    <Button size="sm" variant="primary" label={busy ? '처리 중…' : '승인'} isDisabled={busy || Boolean(busyKey) || Boolean(approveBlocked)}
                      tooltip={approveBlocked || '이 제안으로 하위 작업을 만들어 대기열에 넣습니다'} onClick={() => decide(proposal, onApprove)} />
                    <Button size="sm" label="거절" isDisabled={busy || Boolean(busyKey)} tooltip="이 제안을 거절합니다 (되돌릴 수 없음)" onClick={() => decide(proposal, onReject)} />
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
            <Link className="subtask-link" maxLines={1} onClick={() => onSelect(child.id)} tooltip={`${child.title}\n누르면 이 하위 작업으로 이동`}>{child.title}</Link>
            <Badge variant={STATUS_BADGE_VARIANTS[child.status] ?? 'neutral'} label={STATUS_LABELS[child.status] ?? child.status} />
            {isReadOnlyTask(child) && <Badge label="읽기" title="파일을 고치지 않는 하위 작업이라 다른 작업과 동시에 실행됩니다" />}
            {child.planPending && !child.launch?.approvePlan && <Badge label="계획" title="읽기 전용 계획 단계라 다른 하위 작업과 동시에 실행됩니다. 구현은 같은 작업 공간에서 차례로" />}
            {child.closed && <Badge variant="success" label="✓" title="완료 처리됨" />}
          </li>
        ))}
      </ul>}
    </section>
  );
}

// 실행 카드의 진행단계 막대: 분석·계획·구현·검증 (대기는 시작 전·확인 대기 표시라 제외). 지나온 단계·지금 단계 색
const RUN_STEPS = STAGES.filter((stage) => stage.id !== 'queued');
function RunSteps({ session }) {
  const reached = progressStageOf(session);
  const index = RUN_STEPS.findIndex((stage) => stage.id === reached);
  return (
    <ol className="run-steps" aria-label={`진행단계 ${RUN_STEPS[index]?.label ?? '시작 전'} (${index + 1}/${RUN_STEPS.length})`}>
      {RUN_STEPS.map((stage, i) => (
        <li key={stage.id} className={i < index ? 'run-step-done' : i === index ? 'run-step-current' : undefined} title={`${stage.label}: ${stage.hint}`} />
      ))}
    </ol>
  );
}

// 진행 중 상태: 지금 하는 행동, 경과 시간, 마지막 응답 시각. 1초마다 이 부분만 다시 그림
// card: 작업 화면(허브 구역 밖). 카드 안에 스피너 + 지금 하는 일(검증 AI 이름 포함)·최근 도구 대상(파일·명령) + 진행단계 막대
// (예전 머리 자막 ActivityCaption 의 내용을 이 카드가 맡음)
function RunStatusBar({ session, logEvents, card = false }) {
  const now = useNow(1000);
  const lastEvent = logEvents.at(-1);
  const runStartedAt = [...session.events].reverse().find((event) => (event.kind === 'user' && !event.injected) ||(event.kind === 'stage' && event.text.startsWith('사용자')))?.at
    ?? session.updatedAt;
  const quietMs = lastEvent ? now - new Date(lastEvent.at).getTime() : 0;
  // 지난 지시까지 포함한 작업 전체 실행 시간. 지시가 하나뿐이면 경과와 같아 숨김
  const runTime = runTimeOf(session.events, now);
  // 이번 실행의 최근 도구 대상만 (지난 턴 기록은 빼고)
  const tool = card ? latestActivity(logEvents) : null;
  const toolTarget = tool && new Date(tool.at) >= new Date(runStartedAt) ? tool.detail : '';

  return (
    <div className={`run-status${card ? ' run-status-card' : ''}`} role="status" aria-live="polite">
      <div className="run-status-main">
        {card ? <Spinner size="sm" aria-hidden /> : <span className="run-status-pulse" aria-hidden="true" />}
        <span className="run-status-activity">{card && lastEvent?.source ? `${lastEvent.source} · ` : ''}{describeActivity(lastEvent)}</span>
        {card && session.kind === 'single' && <RunSteps session={session} />}
      </div>
      {toolTarget && <div className="run-status-target" title={toolTarget}>{toolTarget}</div>}
      <div className="run-status-times">
        경과 {formatDuration(now - new Date(runStartedAt).getTime())}
        {runTime.turns > 1 && <span title={`지시 ${runTime.turns}번 동안 AI 가 실행한 시간의 합 (지시 사이에 기다린 시간 제외)`}> · 작업 전체 {formatDuration(runTime.totalMs)}</span>}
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
    <Banner
      status={session.status === 'failed' ? 'error' : 'warning'}
      role="alert"
      title={session.status === 'failed' ? '작업이 실패했습니다.' : '작업이 중단되었습니다.'}
      description={session.launch
        ? '시작 전에 멈춘 작업입니다. 다시 시도하면 원래 요청으로 대기열에 다시 넣고, 동시 실행 한도가 허락하면 바로 시작합니다.'
        : '다시 시도하면 마지막 지시를 같은 대화에 다시 보냅니다.'}
      collapsible={false}
    >
      {cause && (
        <pre className="failure-cause">
          원인: {cause.length > FAILURE_CAUSE_MAX_CHARS ? `${cause.slice(0, FAILURE_CAUSE_MAX_CHARS)}…` : cause}
        </pre>
      )}
      <div className="banner-actions">
        <Button size="sm" variant="primary" icon={<Icon name="refresh" size={14} />} label="다시 시도" onClick={onRetry} />
        {session.kind !== 'hub' && <Button size="sm" label="내용 수정해 새 작업" onClick={onCopyToNew} />}
        {!session.launch && !session.failureDiagnosis && <FailureDiagnosis session={session} onRetry={onRetry} onUseSuggestion={onUseSuggestion} />}
      </div>
      {!session.launch && session.failureDiagnosis && <FailureDiagnosis session={session} onRetry={onRetry} onUseSuggestion={onUseSuggestion} />}
    </Banner>
  );
}

// 완료 요약 카드: 결과 보고의 변경 사항(처음 보고 + 지적 반영 보고)과 남은 문제(최신 보고 기준)만 보임. 홈 검토 데스크(HomePage.jsx) 전용
// (작업 화면에서는 마지막 답과 겹쳐 2026-11-14 뺌)
// 두 구역이 하나도 없는 보고는 "변경 사항·남은 문제 없음" 안내만 (전문은 대화 턴 카드에서 봄)
const PART_ICONS = { change: '✎', warn: '⚠' };

// 변경 파일 목록(본문 파일 경로를 변경 보기로 여는 데 씀). 결과 턴 수·상태가 바뀌면(후속 지시·지적 반영이 끝남) 다시 받음
function useSessionChanges(sessionId, refreshKey) {
  const [changes, setChanges] = useState(null);
  const requestRef = useRef(0);
  useEffect(() => {
    const requestId = ++requestRef.current;
    api.fetchChanges(sessionId).then((loaded) => { if (requestId === requestRef.current) setChanges(loaded); }, () => {});
  }, [sessionId, refreshKey]);
  return changes;
}

export function SummaryCard({ session, logEvents, onOpenDiff, onNotify }) {
  const [collapsed, setCollapsed] = useStoredState(`collapsed:summary:${session.id}`, true);
  const [wide, setWide] = useState(false);
  // 변경 사항은 처음 보고와 Codex·자동 확인 지적 반영 보고에서 모두, 남은 문제는 최신 보고 기준(지적 반영 보고에는 작업 전체 기준으로 쓰게 지시함)
  // 반영 턴이 전체 보고를 다시 쓴 기록(reportRewrite)은 taskReports 가 그 보고만 main 으로 줌
  const { main: resultEvent, followUps, latest } = taskReports(logEvents);
  const resultText = (resultEvent && stripStageReport(resultEvent.text ?? '')) || '(결과 내용 없음)';
  const followUpTexts = followUps.map((event) => stripStageReport(event.text ?? '')).filter(Boolean);
  const followUpKey = followUpTexts.join('\u0000');
  const shown = useMemo(() => {
    const reports = [resultText, ...followUpTexts].map((text) => splitReport(text));
    const changeParts = reports.flatMap((parts, index) => parts.filter((part) => part.kind === 'change').map((part) => ({ ...part, round: index })));
    const warn = reports.map((parts) => parts.find((part) => part.kind === 'warn')).filter(Boolean).at(-1) ?? null;
    return [...changeParts, warn].filter(Boolean);
  }, [resultText, followUpKey]);
  const copyAllText = shown.map((part) => part.text).join('\n\n');
  const resultCount = logEvents.filter((event) => event.kind === 'result').length;
  const changes = useSessionChanges(session.id, `${session.status}:${resultCount}`);
  const isError = Boolean(latest?.isError);
  // 검증 주고받기는 로그에서 숨기므로 결과 요약 머리에도 검토 반영 여부를 작게 표시
  const review = useMemo(() => reviewNoteOf(logEvents), [logEvents]);
  const isWide = wide && !collapsed;
  const toggleCollapsed = () => {
    setWide(false);
    setCollapsed(!collapsed);
  };
  // 완료 시 자동 이동: 접혀 있으면 펼치고 카드가 보이게 스크롤 (펼친 뒤 그려지도록 다음 프레임에)
  const cardRef = useRef(null);
  useResultViewRequest(session.id, () => {
    setCollapsed(false);
    requestAnimationFrame(() => cardRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  });
  usePublishedActions('summary', [
    resultEvent && { id: 'copy-result', label: '결과 복사', hint: '결과 요약 클립보드', run: () => copyText(copyAllText).then((ok) => ok && onNotify('결과를 복사했습니다')) },
    { id: 'toggle-summary', label: collapsed ? '결과 요약 펼치기' : '결과 요약 접기', run: toggleCollapsed },
    !collapsed && { id: 'toggle-wide-summary', label: wide ? '결과 넓게 보기 닫기' : '결과 넓게 보기', run: () => setWide(!wide) },
  ]);
  useEffect(() => {
    if (!isWide) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setWide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isWide]);

  // 스크롤 상태: 진행 막대·아래 더 있음 표시
  const [scrollInfo, setScrollInfo] = useState({ scrollable: false, progress: 0, more: false });
  const measureRef = useRef(null);
  measureRef.current = () => {
    const card = cardRef.current;
    if (!card) return;
    const range = card.scrollHeight - card.clientHeight;
    const scrollable = !collapsed && range > 4;
    const progress = scrollable ? Math.round((card.scrollTop / range) * 1000) / 1000 : 0;
    const more = scrollable && card.scrollTop < range - 8;
    setScrollInfo((previous) => (previous.scrollable === scrollable && previous.progress === progress && previous.more === more ? previous : { scrollable, progress, more }));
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

  // 본문의 파일 경로(`a/b.js:12`)를 누르면 이 작업이 고친 파일일 때 변경 보기, 아니면 경로 복사 (markdown.jsx PathChip)
  const markdownContext = useMemo(() => ({
    onPath: (path) => {
      const match = matchEditedPath(path, (changes?.files ?? []).map((file) => file.path));
      if (!match) return false;
      onOpenDiff(match);
      return true;
    },
  }), [changes, onOpenDiff]);

  const renderPart = (part, index) => {
    if (!part.label) return <Markdown key={index} text={part.text} />;
    return (
      <div key={index} className={`report-part report-part-${part.kind}${part.empty ? ' report-part-empty' : ''}`}>
        {PART_ICONS[part.kind] && <span className="report-part-icon" aria-hidden="true">{PART_ICONS[part.kind]}</span>}
        <span className="report-part-copy"><CopyButton text={part.text} label={`${part.label} 복사`} /></span>
        {part.round > 0 && <div className="followup-turn-title">{part.round}회차 지적 반영</div>}
        <Markdown text={part.text} />
      </div>
    );
  };

  return (
    <>
      <section ref={cardRef} onScroll={scheduleMeasure}
        className={`summary-card ${isWide ? 'summary-card-wide' : ''} ${isError ? 'summary-card-error' : ''} ${collapsed ? 'summary-card-collapsed' : ''}`} aria-label="결과 요약">
        {/* 머리는 카드를 스크롤해도 위에 남음 */}
        <div className="summary-sticky">
          {isWide && (
            <div className="summary-wide-meta">
              <strong className="summary-wide-title" title={session.title}>{session.title || '작업 결과'}</strong>
            </div>
          )}
          <div className="summary-header">
            <Button size="sm" variant="ghost" className="summary-toggle" icon={<Icon name={collapsed ? 'chevronRight' : 'chevronDown'} size={14} />}
              label="결과 요약" aria-expanded={!collapsed} onClick={toggleCollapsed} />
            {review && <span className={`review-note${review.passed ? '' : ' review-note-open'}`} title={review.title}>{review.label}</span>}
            <span className="summary-actions">
              {!collapsed && (
                <ToggleButton size="sm" icon={isWide ? <Icon name="close" size={14} /> : null} label={isWide ? '닫기' : '⤢ 넓게 보기'} isPressed={isWide}
                  onPressedChange={() => setWide(!wide)} tooltip={isWide ? '닫기 (Esc)' : '결과를 화면 가득 크게 보기'} />
              )}
              {resultEvent && <CopyButton text={copyAllText} label="결과 복사" />}
            </span>
          </div>
          {scrollInfo.scrollable && <div className="summary-progress" aria-hidden="true"><span style={{ transform: `scaleX(${scrollInfo.progress})` }} /></div>}
        </div>
        {!collapsed && (
          <MarkdownContext.Provider value={markdownContext}>
            <div className="summary-body">
              {isError && (
                <Banner
                  className="summary-failure"
                  status="error"
                  role="alert"
                  title="오류로 끝난 결과입니다."
                  description="아래 내용이 마지막 오류 보고입니다."
                />
              )}
              {resultEvent && <div className="summary-result">{shown.length ? shown.map(renderPart) : <p className="form-hint">보고에 변경 사항·남은 문제가 없습니다.</p>}</div>}
            </div>
          </MarkdownContext.Provider>
        )}
        {scrollInfo.more && (
          <button type="button" className="summary-more" onClick={() => cardRef.current?.scrollBy({ top: cardRef.current.clientHeight * 0.8, behavior: 'smooth' })} title="아래로 더 읽기">
            ▼ 아래 더 있음
          </button>
        )}
      </section>
    </>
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
    <Banner
      className="session-banner"
      status={session.status === 'blocked' ? 'error' : 'info'}
      role="status"
      title={STATUS_LABELS[session.status]}
      description={(
        <>
          {reason}
          {dependency && (
            <>
              {' '}선행 작업: <Link type="inherit" onClick={() => onSelect(dependency.id)}>{dependency.title}</Link> ({STATUS_LABELS[dependency.status]})
            </>
          )}
        </>
      )}
      endContent={session.status === 'preparing' ? null : (
        <>
          <Button size="sm" variant="primary" icon={<Icon name="play" size={14} />} label="지금 실행" tooltip="동시 실행 한도와 선행 작업 조건을 무시하고 바로 시작" onClick={onStartNow} />
          <Button size="sm" label="취소" onClick={onCancel} />
        </>
      )}
    />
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
        {/* onBlur 는 나머지 props 로 실제 input 에 붙음 */}
        <TextInput
          label="작업 제목"
          isLabelHidden
          width="100%"
          hasAutoFocus
          value={draft}
          onChange={setDraft}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') save();
            if (event.key === 'Escape') {
              editingRef.current = false;
              setEditing(false);
            }
          }}
        />
      </div>
    );
  }
  return (
    <TitleRow
      actions={<IconButton size="sm" variant="ghost" icon={<Icon name="pencil" size={14} />} label="제목 수정" onClick={() => { setDraft(session.title); setEditing(true); }} />}
    >
      {session.pinned && <span className="pin-mark">📌</span>}
      {session.title}
    </TitleRow>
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

// 로그에 포커스가 없고 입력 중이 아닐 때 j/k 한 줄씩, g 맨 위, G 맨 아래 (한글 입력 상태에서도 동작하도록 code 로 판별)
const LOG_KEY_SCROLL_PX = 90;
// Alt+[ ] 로 오가는 메시지 단위 (요청·AI 답변·최종 결과). 도구 실행 묶음 안의 기록은 건너뜀 (허브 턴 카드 안의 기록 포함)
const LOG_MESSAGE_SELECTOR = '.event.event-user, .event.event-text, .event.event-result';
// 턴 카드 로그에서 [ ] 로 오가는 턴 카드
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

// keyboard: 이 로그를 단축키·팔레트 동작의 대상으로 삼음
// hub: 턴 카드 표시 값. 기록을 사용자 지시마다 턴 카드로 묶고(HubTurns.jsx) 답변 항목·요청 카드로 표시, [ ] 로 턴 사이 이동
function EventLog({ events, running, id, keyboard = false, hub = null, provider = '' }) {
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
  // 완료 시 자동 이동(설정 `보고 있던 작업 화면에서`): 마지막 답·남은 문제가 보이게 맨 아래로 (2026-11-14 결과 요약 카드 대신)
  useResultViewRequest(hub?.sessionId, () => requestAnimationFrame(() => scrollToBottomRef.current()));
  usePublishedActions('log', [
    { id: 'toggle-tools', label: showAllTools ? '도구 실행 기록 접기' : '도구 실행 기록 모두 펼치기', hint: '로그 도구', run: () => setShowAllTools(!showAllTools) },
    { id: 'log-bottom', label: '로그 맨 아래로 (G)', hint: '최신 내용', run: () => scrollToBottomRef.current() },
  ], keyboard);
  const turnKeys = Boolean(hub);
  useEffect(() => {
    if (!keyboard) return undefined;
    const handleKeyDown = (event) => {
      if (event.ctrlKey || event.metaKey || event.isComposing) return;
      // Alt 로그 키는 App 이 로그가 없을 때도 브라우저 기본 동작(Alt+Home 홈페이지 등)을 미리 막으므로 defaultPrevented 로 거르지 않음
      const altLogKey = isLogAltKey(event);
      if (event.defaultPrevented && !altLogKey) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const log = logRef.current;
      if (!log || log.clientHeight === 0) return;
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
      if (turnKeys && !event.shiftKey && (event.code === 'BracketLeft' || event.code === 'BracketRight')) {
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
  }, [keyboard, turnKeys]);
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
      : <EventRow key={key} event={item.event} hit={isHit(item.event)} current={item.event === currentHit} clampable={opts.clampable} final={opts.final} mark={logMark(item)} hub={opts.hub} provider={provider} />);
  return (
    <div className="event-log-wrap" id={id}>
      {/* 툴바는 스크롤 영역 밖에 두어, 긴 대화를 맨 아래로 열어도 검색창이 항상 보이게 함 */}
      <div className="event-log-toolbar">
        <span>작업 로그</span>
        {turnMode && <HubTurnNav turns={turns} nav={turnNav} />}
        <div className="log-search">
          <TextInput
            type="search"
            size="sm"
            width="min(260px, 100%)"
            label="대화 내용 검색 (제목 검색과 별개, Enter 다음 결과, Shift+Enter 이전 결과)"
            isLabelHidden
            value={logQuery}
            onChange={setLogQuery}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setLogQuery('');
              else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                gotoHit(event.shiftKey ? -1 : 1);
              }
            }}
            placeholder="대화 내용 검색"
          />
          {normalizedLogQuery && (
            <>
              <span className="log-search-count" role="status">{hitIndex >= 0 ? `${hitIndex + 1}/${hitCount}` : `${hitCount}건`}</span>
              <IconButton size="sm" variant="ghost" icon={<Icon name="arrowUp" size={14} />} label="이전 결과" tooltip="이전 결과 (Shift+Enter)" isDisabled={!hitCount} onClick={() => gotoHit(-1)} />
              <IconButton size="sm" variant="ghost" icon={<Icon name="arrowDown" size={14} />} label="다음 결과" tooltip="다음 결과 (Enter)" isDisabled={!hitCount} onClick={() => gotoHit(1)} />
              <Button size="sm" variant="ghost" label="지우기" onClick={() => setLogQuery('')} />
            </>
          )}
          <span className="log-search-option" title="끄면 일치한 기록만 보여주고, 켜면 전체 기록에서 일치한 기록을 강조해 앞뒤 맥락과 함께 봅니다">
            <CheckboxInput size="sm" label="전체 기록에서 보기" value={searchMode === 'jump'} onChange={(checked) => setSearchMode(checked ? 'jump' : 'filter')} />
          </span>
        </div>
        <CheckboxInput size="sm" label="도구 실행 기록 모두 펼치기" value={showAllTools} onChange={setShowAllTools} />
      </div>
      <div className="event-log" ref={logRef} onScroll={handleScroll} role="log" aria-label="작업 로그">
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
              />
            </MarkdownContext.Provider>
          )
          : items.map((item, index) => (hub && isReviewItem(item) ? null : renderItem(item, index, { clampable: index !== lastTextIndex, final: index === lastTextIndex && !running })))}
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
      {/* 위치(absolute)는 Astryx 단추에 legacy CSS 로 걸 수 없어 감싸는 요소에 */}
      {(unreadCount > 0 || awayFromBottom) && (
        <div className="new-messages-button">
          <Button size="sm" elevation="high" variant={unreadCount > 0 ? 'primary' : 'secondary'} icon={<Icon name="arrowDown" size={14} />}
            label={unreadCount > 0 ? `새 메시지 ${unreadCount}개` : '최신 내용으로'} onClick={scrollToBottom} />
        </div>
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
// provider: 작업 AI. 지시·답변 기록 머리의 아바타 글자에 씀 (아바타는 작업 화면 로그에서만 보임, ui2-session.css)
function EventRow({ event, hit = false, current = false, clampable = false, final = false, mark = null, hub = null, provider = '' }) {
  if (hub && isPassedReview(event)) return <HubPassedRow event={event} mark={mark} />;
  return <EventRowBody event={event} hit={hit} current={current} clampable={clampable} final={final} mark={mark} hub={hub} provider={provider} />;
}

// 로그 턴 아바타: 사용자 지시는 '나', AI 답변·전달 메시지는 보낸 AI 첫 글자(Codex 는 X), 허브가 보낸 지시는 '허'. 그 밖의 기록은 없음
function eventAvatar(event, provider) {
  if (!['user', 'text', 'result'].includes(event.kind)) return null;
  let name;
  if (event.kind !== 'user') name = event.source ?? providerLabel(provider);
  else if (event.relayFrom) name = event.relayFrom === 'agenthub' ? '허브' : providerLabel(event.relayFrom);
  else if (event.source) name = event.source;
  else return { tone: 'me', letter: '나', name: '나' };
  if (!name) return null;
  const tone = /codex/i.test(name) ? 'codex' : /claude/i.test(name) ? 'claude' : 'other';
  return { tone, letter: tone === 'codex' ? 'X' : name[0].toUpperCase(), name };
}

function EventRowBody({ event, hit, current, clampable, final, mark, hub, provider }) {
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
  const hubRelayLabel = { check: '허브 자동 확인 결과', step: '허브 단계 실행 지시', pair: '동시 페어 리뷰 코멘트' }[event.relayKind];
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
  const avatar = eventAvatar(event, provider);
  return (
    <div
      className={`event event-${event.kind} ${event.isError ? 'event-is-error' : ''} ${event.source ? 'event-from-peer' : ''} ${event.relay ? `event-relay event-relay-${event.relayKind ?? 'request'} event-relay-${event.relay}` : ''} ${hit ? 'event-search-hit' : ''} ${current ? 'event-search-current' : ''} ${final ? 'event-final' : ''} ${hub?.question ? 'hub-question' : ''}`}
      data-log-mark={mark ?? undefined}
      data-at={event.at}
      data-checklist-ids={event.checklistIds?.join(' ') || undefined}
    >
      <span className="event-kind" title={new Date(event.at).toLocaleString()}>
        {avatar && <span className={`event-avatar event-avatar-${avatar.tone}`} title={avatar.name} aria-hidden="true">{avatar.letter}</span>}
        {event.source ? `${event.source} ${label}` : label}
        <span className="event-time">{new Date(event.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        {hub?.review && <span className={`review-note${hub.review.passed ? '' : ' review-note-open'}`} title={hub.review.title}>{hub.review.label}</span>}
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
