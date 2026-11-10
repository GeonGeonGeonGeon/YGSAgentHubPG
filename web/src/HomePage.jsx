import React, { useEffect, useRef, useState } from 'react';
import * as api from './api.js';
import { checklistProgress, completeWarning, openItems } from './checklist-model.js';
import { STAGES, awaitsApproval, canHold, categoryPath, heldQueue, isHeld, markSubtaskWait, progressStageOf, stageLabel, stageOf, waitLabel } from '../../shared/workflow.js';
import { TaskChecklist, hasChecklist } from './TaskChecklist.jsx';
import { UsageDetail, useUsage, usageWarnings } from './Usage.jsx';
import { UnityStatusDetail, useUnityStatus } from './UnityStatus.jsx';
import { canArchive, canComplete } from './Sidebar.jsx';
import { parseToolEvent, shortSeconds, useNow } from './panel-utils.js';
import { STATUS_LABELS, buildQueueInfo, categoryOf, folderName, formatDuration, formatRelative, projectOf, providerLabel, useStoredState } from './util.js';
import { SummaryCard } from './SessionView.jsx';
import { isTypingTarget } from './sessionActions.js';
import { StatusShape, sessionCategoryColor } from './ui2.jsx';

// 실시간 갱신(웹소켓)이 기본이고, 이 주기는 놓친 변경을 보충하는 보조 조회. 실패하면 간격을 늘림
const REFRESH_MS = 5000;
const MAX_BACKOFF_MS = 30_000;
const DAY_MS = 24 * 60 * 60_000;
const LIST_LIMIT = 8;
const RECENT_CLOSED_LIMIT = 5;
const LEFTOVER_LIMIT = 30;
const PROBLEM_STATUSES = new Set(['failed', 'stopped', 'blocked']);
const ACTIVE_STATUSES = new Set(['running', 'queued', 'preparing']);
const NO_IDS = [];
// 각 작업 패널의 진행 막대에 쓰는 단계 (대기는 시작 전·확인 대기 표시라 제외)
const STEPS = STAGES.filter((stage) => stage.id !== 'queued');
// 진행 중: 실행·대기(하위 작업이 진행 중인 부모 포함). 검토 필요: 끝났지만 완료 처리 안 한 작업 + 도구 승인 요청을 기다리는 실행 중 작업
const isActive = (session) => (ACTIVE_STATUSES.has(session.status) && !awaitsApproval(session)) || Boolean(session.subtasksActive);
const REVIEW_FILTERS = [
  { id: 'all', label: '전체' },
  { id: 'unseen', label: '안 읽음' },
  { id: 'problem', label: '실패/중단' },
];

function HomeCard({ title, scope, children, onOpen, openLabel }) {
  return (
    <section className="home-card">
      <header className="home-card-head">
        <h3>{title}</h3>
        {scope && <span className="home-card-note">{scope}</span>}
        {onOpen && <button type="button" className="link-button" onClick={onOpen}>{openLabel} ›</button>}
      </header>
      {children}
    </section>
  );
}

// 숫자 하나와 이름. 값이 있으면 강조, tone 으로 색 구분
function Figure({ value, label, tone, title }) {
  return (
    <div className={`home-figure ${value ? `has ${tone ?? ''}` : ''}`} title={title}>
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

// 홈: 검토·실행 현황과 현재 단계, 카드 아래 체크리스트. 목록은 App 이 실시간으로 받은 것을 쓰고 보조로 다시 조회
export function HomePage({ sessions: initialSessions, categories, workspace, maxConcurrent, unseenIds, hubRunning, hubUnseen, onSelect, onNewTask, onOpenNextUnseen, reviewCount = 0, onOpenHub, onOpenStats, taskComposer, shortcuts = {} }) {
  const [sessions, setSessions] = useState(initialSessions);
  const [error, setError] = useState(null);
  const [refreshedAt, setRefreshedAt] = useState(null);
  const [notice, setNotice] = useState(null);
  // 검토 상태 필터·펼친 작업·입력칸 접힘은 홈을 벗어났다 와도 기억
  const [reviewFilter, setReviewFilter] = useStoredState('home:reviewFilter', 'all');
  const [storedExpanded, setExpandedIds] = useStoredState('home:expanded', NO_IDS);
  const [composerOpen, setComposerOpen] = useStoredState('home:composerOpen', true);
  // 검토 데스크에서 고른 작업 (목록에서 빠지면 첫 작업)
  const [deskId, setDeskId] = useStoredState('home:deskId', '');
  const [showAll, setShowAll] = useState({ review: false, active: false });
  const loadRef = useRef(null);
  const requestSeq = useRef(0);
  const inFlight = useRef(false);
  const failures = useRef(0);
  const activities = useRef(new Map());
  const supportRef = useRef(null);
  const usage = useUsage();
  const unity = useUnityStatus();

  // App 이 받은 최신 목록이 오면 진행 중인 보조 조회 결과는 버림 (늦게 온 옛 응답이 덮지 않게)
  useEffect(() => {
    requestSeq.current += 1;
    setSessions(initialSessions);
  }, [initialSessions]);

  useEffect(() => {
    let alive = true;
    let timer = null;
    const load = async () => {
      if (inFlight.current) return;
      inFlight.current = true;
      const seq = ++requestSeq.current;
      try {
        const loaded = await api.fetchSessions();
        if (!alive) return;
        failures.current = 0;
        setError(null);
        setRefreshedAt(Date.now());
        if (seq === requestSeq.current) setSessions(loaded);
      } catch (loadError) {
        if (!alive) return;
        failures.current += 1;
        setError(loadError.message);
      } finally {
        inFlight.current = false;
      }
    };
    loadRef.current = load;
    const schedule = () => {
      if (!alive) return;
      timer = setTimeout(tick, Math.min(REFRESH_MS * 2 ** failures.current, MAX_BACKOFF_MS));
    };
    const tick = async () => {
      if (!document.hidden) await load();
      schedule();
    };
    // 숨겨진 탭에서는 조회를 건너뛰고, 다시 보이면 바로 갱신
    const onVisible = () => {
      if (document.hidden) return;
      clearTimeout(timer);
      tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    tick();
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // 실행 중 작업의 가장 최근 도구 기록 ("지금 하는 일"). 이 화면을 연 뒤에 도착한 기록만 알 수 있음
  useEffect(() => api.subscribe((message) => {
    if (message.type !== 'event') return;
    const parsed = parseToolEvent(message.event);
    if (parsed) activities.current.set(message.sessionId, { ...parsed, at: message.event.at });
  }), []);

  const topLevel = markSubtaskWait(sessions).filter((session) => session.kind === 'single'
    && (!workspace || projectOf(session) === workspace));
  // 보류한 작업은 진행 중·검토 데스크에서 빼고 아래 '보류한 작업' 목록에 보류한 순서대로
  const open = topLevel.filter((session) => !session.closed && !session.archived && !isHeld(session));
  const heldList = heldQueue(topLevel);
  const reviewMatches = (session) => reviewFilter === 'all'
    || (reviewFilter === 'unseen' ? unseenIds.has(session.id) : PROBLEM_STATUSES.has(session.status));
  const order = (session) => STAGES.findIndex((stage) => stage.id === stageOf(session));
  // 검토 순서: 승인 요청 → 실패/중단 → 안 읽음 → 응답 대기 → 나머지, 같으면 최근 갱신순
  const reviewRank = (session) => (awaitsApproval(session) ? 0 : PROBLEM_STATUSES.has(session.status) ? 1 : unseenIds.has(session.id) ? 2 : session.status === 'waiting' ? 3 : 4);
  const active = open.filter(isActive)
    .sort((a, b) => order(b) - order(a) || (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
  const reviewTasks = open.filter((session) => !isActive(session));
  const review = reviewTasks.filter(reviewMatches)
    .sort((a, b) => reviewRank(a) - reviewRank(b) || b.updatedAt.localeCompare(a.updatedAt));
  const recentClosed = topLevel.filter((session) => session.closed && !session.archived)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, RECENT_CLOSED_LIMIT);
  // 남은 체크리스트 항목 (보관하지 않은 작업, 막힘 → 진행 → 대기, 같으면 최근 갱신 작업 먼저)
  const LEFTOVER_RANK = { blocked: 0, in_progress: 1, pending: 2 };
  const leftovers = topLevel.filter((session) => !session.archived && !isActive(session))
    .flatMap((session) => openItems(session.checklist).map((item) => ({ session, item })))
    .sort((a, b) => LEFTOVER_RANK[a.item.status] - LEFTOVER_RANK[b.item.status] || b.session.updatedAt.localeCompare(a.session.updatedAt));

  // 실행 현황은 전체 대기열 기준(동시 실행 한도는 프로젝트와 무관), 결과·비용은 선택한 프로젝트 기준
  const allTop = sessions.filter((session) => session.kind === 'single');
  // 허브 관리 작업은 동시 실행 한도에서 제외되므로 세지 않음
  const runningCount = allTop.filter((session) => !session.hubTask && (session.status === 'running' || session.status === 'preparing')).length;
  const queuedCount = allTop.filter((session) => session.status === 'queued').length;
  const unseenCount = reviewTasks.filter((session) => unseenIds.has(session.id)).length;
  const problemCount = reviewTasks.filter((session) => PROBLEM_STATUSES.has(session.status)).length;
  const queueInfo = buildQueueInfo(allTop);
  const hasRunning = open.some((session) => session.status === 'running');
  const now = useNow(5000, hasRunning);
  const clock = refreshedAt ?? now;
  const costSince = (ms) => topLevel.filter((session) => clock - new Date(session.createdAt).getTime() < ms)
    .reduce((sum, session) => sum + session.totalCostUsd, 0);
  const createdThisWeek = topLevel.filter((session) => clock - new Date(session.createdAt).getTime() < 7 * DAY_MS).length;

  // 지워졌거나 완료 처리해 목록에서 사라진 작업의 펼침 기록은 걸러냄
  const openIds = new Set(open.map((session) => session.id));
  const expandedIds = storedExpanded.filter((id) => openIds.has(id));
  const expandedSet = new Set(expandedIds);
  const toggleDetail = (id) => setExpandedIds(expandedSet.has(id) ? expandedIds.filter((item) => item !== id) : [...expandedIds, id]);

  const filtersActive = reviewFilter !== 'all';

  const runAction = async (task, failure) => {
    try {
      await task();
      setNotice(null);
      loadRef.current?.();
    } catch (actionError) {
      setNotice(`${failure}: ${actionError.message}`);
    }
  };

  const hold = usage.usageByProvider.hold;
  const alerts = [
    ...(hold ? [`Claude ${hold.window} 사용량 ${hold.usedPercent}%라 ${new Date(hold.resetsAt).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}까지 대기 작업 시작 보류`] : []),
    ...usageWarnings(usage.usageByProvider, usage.now).map((text) => `${text} 사용`),
    ...(unity.state === 'unreachable' || unity.state === 'error' ? [`Unity 에디터 ${unity.label}`] : []),
    ...(unity.state === 'connected' && unity.status?.status?.unity?.compileFailed ? ['Unity 컴파일 오류'] : []),
  ];

  const categoryText = (session) => {
    const path = categoryPath(categories.find((item) => item.id === categoryOf(session)));
    return [path.child ? `${path.parent} › ${path.child}` : path.parent, !workspace && folderName(projectOf(session))].filter(Boolean).join(' · ');
  };
  // 단계 막대 (지나온 단계·지금 단계·문제)
  const stageBars = (session) => {
    const reachedIndex = STEPS.findIndex((item) => item.id === progressStageOf(session));
    return (
      <span className="ledger-stages" role="img" aria-label={`진행 단계: ${STEPS[reachedIndex]?.label ?? '시작 전'}`} title={STEPS.map((item) => item.label).join(' → ')}>
        {STEPS.map((item, index) => (
          <i key={item.id} className={index < reachedIndex ? 'passed' : index === reachedIndex ? (PROBLEM_STATUSES.has(session.status) ? 'current problem' : 'current') : undefined} />
        ))}
      </span>
    );
  };

  // 진행 중 장부 한 줄: 상태 · 작업 · 분야 · 단계 · 지금 하는 일 · 체크 · 시간. ▸ 로 진행 체크리스트를 펼침
  const renderLedgerRow = (session) => {
    const { done, total } = checklistProgress(session.checklist ?? []);
    const expanded = expandedSet.has(session.id);
    const unseen = unseenIds.has(session.id);
    const detailId = `home-task-detail-${session.id}`;
    const queue = queueInfo(session);
    const activity = session.status === 'running' ? activities.current.get(session.id) : null;
    const doing = activity
      ? <><strong>{activity.name}</strong> {activity.target} <span className="ledger-age">{shortSeconds(now - new Date(activity.at).getTime())}</span></>
      : queue || [...new Set([stageLabel(session), session.subtasksActive ? `하위 작업 ${session.subtasksActive}개 진행 중` : STATUS_LABELS[session.status]])].join(' · ');
    return (
      <li key={session.id} className={`ledger-item${expanded ? ' open' : ''}`}>
        <div className="ledger-row">
          <button type="button" className="ledger-expand" aria-expanded={expanded} aria-controls={detailId} aria-label={`${session.title} 진행 체크리스트 ${expanded ? '접기' : '펼치기'}`} onClick={() => toggleDetail(session.id)}>
            {expanded ? '▾' : '▸'}
          </button>
          <button type="button" className="ledger-main" style={{ '--category-color': sessionCategoryColor(categories, session) }} title={`${session.title}\n누르면 이 작업 화면으로 이동`} onClick={() => onSelect(session.id)}>
            <StatusShape session={session} className="ledger-shape" />
            <span className="ledger-title">
              {unseen && <span className="unseen-dot" aria-label="안 읽은 결과" />}
              {session.title}
            </span>
            <span className="ledger-where">{categoryText(session)}</span>
            {stageBars(session)}
            <span className="ledger-doing" title={activity?.detail}>{doing}</span>
            <span className="ledger-check" title={total > 0 ? `체크리스트 ${done}/${total}` : '체크리스트 없음'}>{total > 0 ? `${done}/${total}` : '–'}</span>
            <span className="ledger-time" title={session.status === 'running' ? '작업을 만든 뒤 지금까지' : '마지막 갱신'}>
              {session.status === 'running' ? formatDuration(now - new Date(session.createdAt).getTime()) : formatRelative(session.updatedAt)}
            </span>
          </button>
        </div>
        {expanded && (
          <section id={detailId} className="home-detail ledger-detail" aria-label={`${session.title} 체크리스트`}>
            <h3>
              <span className="home-detail-title">진행 체크리스트</span>
              <button type="button" className="link-button" onClick={() => onSelect(session.id)}>작업 열기 ›</button>
            </h3>
            {hasChecklist(session)
              ? <TaskChecklist key={session.id} session={session} expandAll />
              : <p className="home-empty">이 작업에는 체크리스트가 없습니다.</p>}
          </section>
        )}
      </li>
    );
  };

  const renderLedger = (tasks) => {
    if (!tasks.length) return <p className="home-empty">실행 중이거나 대기 중인 작업이 없습니다.</p>;
    const visible = showAll.active ? tasks : tasks.slice(0, LIST_LIMIT);
    return (
      <>
        <div className="ledger-head" aria-hidden="true">
          <span /><span>작업</span><span className="ledger-where">분야</span><span>단계</span><span className="ledger-doing">지금 하는 일</span><span className="ledger-check">체크</span><span className="ledger-time">시간</span>
        </div>
        <ul className="ledger-list">{visible.map(renderLedgerRow)}</ul>
        {tasks.length > LIST_LIMIT && (
          <button type="button" className="link-button home-more" onClick={() => setShowAll((previous) => ({ ...previous, active: !previous.active }))}>
            {showAll.active ? '접기' : `${tasks.length - LIST_LIMIT}개 더 보기`}
          </button>
        )}
      </>
    );
  };

  // 검토 데스크: 왼쪽 목록에서 고르면 오른쪽에 결과 요약 카드(작업 화면과 같은 카드)와 완료·보관·열기
  const deskSession = review.find((session) => session.id === deskId) ?? review[0] ?? null;
  const deskIndex = deskSession ? review.indexOf(deskSession) : -1;
  const pickDesk = (step) => {
    if (!review.length) return;
    const next = review[Math.min(review.length - 1, Math.max(0, deskIndex + step))];
    setDeskId(next.id);
    requestAnimationFrame(() => document.querySelector(`[data-desk-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' }));
  };
  // 완료·보관하면 목록에서 빠지므로 다음 작업(없으면 이전)을 미리 고름
  const deskNeighborId = () => (review[deskIndex + 1] ?? review[deskIndex - 1])?.id ?? '';
  const completeDesk = (session) => {
    if (!session || !canComplete(session)) return;
    const warning = completeWarning(session);
    if (warning && !window.confirm(warning)) return;
    setDeskId(deskNeighborId());
    runAction(() => api.completeSession(session.id), '완료 처리하지 못했습니다');
  };
  const archiveDesk = (session) => {
    if (!session || !canArchive(session)) return;
    setDeskId(deskNeighborId());
    runAction(() => api.updateSession(session.id, { archived: true }), '보관하지 못했습니다');
  };
  const holdDesk = (session) => {
    if (!session || !canHold(session)) return;
    setDeskId(deskNeighborId());
    runAction(() => api.holdSession(session.id), '보류하지 못했습니다');
  };
  // 보류 순서 바꾸기: 화면에 보이는 이웃과 보류 시각을 맞바꿈
  const moveHeld = (index, step) => runAction(() => api.swapHold(heldList[index].id, heldList[index + step].id), '보류 순서를 바꾸지 못했습니다');
  const deskKeysRef = useRef(null);
  deskKeysRef.current = { pickDesk, completeDesk, archiveDesk, holdDesk, onSelect, deskSession };
  useEffect(() => {
    // J/K 이동 · E 완료 처리 · H 보류 · A 보관 · Enter 작업 열기 (입력 중·대화 상자 열림·단추 포커스의 Enter 는 제외)
    const onKeyDown = (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || event.defaultPrevented) return;
      if (isTypingTarget(event.target) || document.querySelector('[aria-modal="true"]')) return;
      const keys = deskKeysRef.current;
      if (!keys.deskSession) return;
      if (event.code === 'KeyJ') keys.pickDesk(1);
      else if (event.code === 'KeyK') keys.pickDesk(-1);
      else if (event.code === 'KeyE') keys.completeDesk(keys.deskSession);
      else if (event.code === 'KeyA') keys.archiveDesk(keys.deskSession);
      else if (event.code === 'KeyH') keys.holdDesk(keys.deskSession);
      else if (event.key === 'Enter' && !(event.target instanceof HTMLElement && event.target.closest('button, a, summary'))) keys.onSelect(keys.deskSession.id);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  // 고른 작업의 전체 기록(결과·Codex 검증)을 불러옴. 갱신되면 다시 받음
  const [deskFull, setDeskFull] = useState(null);
  useEffect(() => {
    if (!deskSession) return undefined;
    let alive = true;
    api.fetchSession(deskSession.id)
      .then((full) => alive && setDeskFull(full))
      .catch((loadError) => alive && setDeskFull({ id: deskSession.id, loadError: loadError.message }));
    return () => { alive = false; };
  }, [deskSession?.id, deskSession?.updatedAt]);

  const renderDesk = () => {
    if (!review.length) return <p className="home-empty">{filtersActive ? '선택한 조건에 맞는 작업이 없습니다. ' : ''}결과를 확인할 작업이 없습니다.</p>;
    const session = deskSession;
    const full = deskFull?.id === session.id ? deskFull : null;
    return (
      <div className="review-desk">
        <ul className="desk-list" aria-label="검토할 작업">
          {review.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                data-desk-id={item.id}
                className={`desk-item${item.id === session.id ? ' selected' : ''}`}
                style={{ '--category-color': sessionCategoryColor(categories, item) }}
                aria-pressed={item.id === session.id}
                onClick={() => setDeskId(item.id)}
                onDoubleClick={() => onSelect(item.id)}
                title={`${item.title}\n누르면 오른쪽에 결과, 두 번 누르면 작업 화면`}
              >
                <span className="desk-item-head">
                  <StatusShape session={item} className="ledger-shape" />
                  <span className="desk-item-title">{item.title}</span>
                  {unseenIds.has(item.id) && <span className="unseen-dot" aria-label="안 읽은 결과" />}
                </span>
                <span className="desk-item-meta">
                  {PROBLEM_STATUSES.has(item.status) && <span className={`status status-${item.status}`}>⚠ {STATUS_LABELS[item.status]}</span>}
                  {awaitsApproval(item) && <span className="status status-waiting">승인 요청</span>}
                  <span>{categoryText(item)}</span>
                  <span>{formatRelative(item.updatedAt)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <section className="desk-detail" aria-label={`${session.title} 결과`}>
          <div className="desk-detail-head">
            <h4 title={session.title}>{session.title}</h4>
            <span className={`status status-${session.status}`}>{awaitsApproval(session) ? '승인 요청' : waitLabel(session) ?? STATUS_LABELS[session.status]}</span>
          </div>
          <p className="desk-detail-meta">
            {[categoryText(session), providerLabel(session.provider), formatRelative(session.updatedAt), `$${(session.totalCostUsd ?? 0).toFixed(2)}`].filter(Boolean).join(' · ')}
          </p>
          <div className="desk-actions">
            {canComplete(session) && <button type="button" className="primary-button" onClick={() => completeDesk(session)}>✓ 완료 처리 <kbd>E</kbd></button>}
            <button type="button" onClick={() => onSelect(session.id)}>작업 열기 <kbd>Enter</kbd></button>
            {canHold(session) && <button type="button" onClick={() => holdDesk(session)} title="검토 목록에서 빼 두고 아래 '보류한 작업' 목록에 순서대로 모읍니다">보류 <kbd>H</kbd></button>}
            {canArchive(session) && <button type="button" onClick={() => archiveDesk(session)}>보관 <kbd>A</kbd></button>}
            <span className="desk-nav">
              <button type="button" onClick={() => pickDesk(-1)} disabled={deskIndex <= 0} aria-label="이전 작업">↑ <kbd>K</kbd></button>
              <button type="button" onClick={() => pickDesk(1)} disabled={deskIndex >= review.length - 1} aria-label="다음 작업">↓ <kbd>J</kbd></button>
            </span>
          </div>
          {awaitsApproval(session) && <p className="form-hint">도구 승인 요청을 기다리는 중입니다. 작업 화면에서 허용·거부하세요.</p>}
          {!full
            ? <p className="form-hint" role="status">결과 불러오는 중…</p>
            : full.loadError
              ? <p className="error-inline" role="alert">결과를 불러오지 못했습니다: {full.loadError}</p>
              : <SummaryCard key={session.id} session={full} logEvents={full.events ?? []} onOpenDiff={() => onSelect(session.id)} onNotify={setNotice} />}
        </section>
      </div>
    );
  };

  return (
    <div className="stats-page home-page">
      <header className="home-header">
        <div>
          <h2>홈{workspace && <span className="home-scope"> · {folderName(workspace)}</span>}</h2>
          {error ? (
            <p className="form-hint home-sync-error" role="alert">
              ⚠ 목록 갱신 실패: {error}{refreshedAt ? ` (마지막 성공 ${new Date(refreshedAt).toLocaleTimeString()})` : ''}
              {' '}<button type="button" className="link-button" onClick={() => loadRef.current?.()}>다시 시도</button>
            </p>
          ) : (
            <p className="form-hint" title="실시간으로 갱신되며 놓친 변경은 주기적으로 다시 받습니다">
              {refreshedAt ? `갱신 ${new Date(refreshedAt).toLocaleTimeString()}` : '불러오는 중…'}
            </p>
          )}
        </div>
        <div className="home-quick-actions">
          <button type="button" className="primary-button" onClick={onNewTask} title={shortcuts.new}>+ 새 작업</button>
          <button type="button" onClick={onOpenNextUnseen} disabled={!reviewCount} title={`${shortcuts.unseen ? `${shortcuts.unseen} · ` : ''}전체 프로젝트 기준, 허브 관리 대화 제외`}>다음 검토 필요 작업{reviewCount ? ` (${reviewCount})` : ''} · 전체 프로젝트</button>
          <button type="button" onClick={onOpenHub} title={shortcuts.hub}>
            ⚙ 허브 대화{hubRunning ? ' · 응답 중' : hubUnseen ? ' · 새 답변' : ''}
          </button>
          <button type="button" onClick={() => setComposerOpen(!composerOpen)} aria-expanded={composerOpen} title="입력 내용은 접어도 유지됩니다">
            {composerOpen ? '요청 입력 접기 ▴' : '요청 입력 펼치기 ▾'}
          </button>
        </div>
      </header>

      {alerts.length > 0 && (
        <div className="home-alerts" role="status">
          <strong>⚠ 확인 필요</strong>
          <span>{alerts.join(' · ')}</span>
          <button type="button" className="link-button" onClick={() => supportRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>연결 상태 보기 ↓</button>
        </div>
      )}
      {notice && (
        <p className="form-hint home-notice" role="status">⚠ {notice} <button type="button" className="link-button" onClick={() => setNotice(null)}>닫기</button></p>
      )}

      <div hidden={!composerOpen}>{taskComposer}</div>

      <div className="home-cards">
        <HomeCard title="내 확인 필요" scope={workspace ? folderName(workspace) : '전체 프로젝트'}>
          <p className="home-review-total"><strong>{reviewTasks.length}</strong>건</p>
          <div className="home-review-filters" role="group" aria-label="검토 필요 목록 보기 조건" title="누르면 아래 목록이 그 조건으로 좁혀집니다. 안 읽음과 실패/중단에는 같은 작업이 포함될 수 있습니다.">
            {REVIEW_FILTERS.map((filter) => {
              const value = filter.id === 'all' ? reviewTasks.length : filter.id === 'unseen' ? unseenCount : problemCount;
              return (
                <button key={filter.id} type="button" aria-pressed={reviewFilter === filter.id} className={value ? 'has' : undefined} onClick={() => setReviewFilter(reviewFilter === filter.id ? 'all' : filter.id)}>
                  {filter.label} <strong>{value}</strong>
                </button>
              );
            })}
          </div>
        </HomeCard>

        <HomeCard title="실행 현황" scope="전체 프로젝트">
          <div className="home-figures">
            <Figure value={runningCount} label={`실행 중 / ${maxConcurrent ?? '-'}`} tone="running" title="실행·준비 중인 작업 수 / 동시 실행 한도 (전체 프로젝트)" />
            <Figure value={queuedCount} label="대기" title="대기열의 작업 수 (전체 프로젝트)" />
          </div>
        </HomeCard>
      </div>

      <details className="home-glossary verbose-only">
        <summary>ⓘ 상태 용어</summary>
        <p className="form-hint">안 읽음: 아직 열지 않은 결과 · 실행 종료: AI 응답이 끝남 · 완료 처리: 사용자가 검토를 마침</p>
      </details>
      {open.length === 0 ? (
        <p className="home-empty home-start-guide">
          열린 작업이 없습니다. 위 입력칸에 요청을 적고 Enter 로 시작하세요.
        </p>
      ) : (
        <>
          <section className="stats-section">
            <h3 title="AI 가 실행 중이거나 대기 중인 작업">진행 중 <span className="count">{active.length}</span></h3>
            {renderLedger(active)}
          </section>
          <section className="stats-section">
            <h3 title="끝났거나 사용자 응답 대기, 실패·중단돼 확인할 작업">
              검토 데스크 <span className="count">{review.length}</span>
              <span className="desk-keys">J/K 이동 · E 완료 처리 · H 보류 · A 보관 · Enter 작업 열기</span>
            </h3>
            {renderDesk()}
          </section>
        </>
      )}

      {heldList.length > 0 && (
        <section className="stats-section">
          <h3 title="보류한 순서대로(먼저 보류한 작업이 1번). ↑↓ 로 순서를 바꾸고, 추가 지시를 보내거나 완료 처리하면 목록에서 빠집니다">
            보류한 작업 <span className="count">{heldList.length}</span>
            <button type="button" className="link-button desk-keys" onClick={() => onSelect(heldList[0].id)}>1번부터 이어서 하기 ›</button>
          </h3>
          <ol className="home-recent-list home-held-list" aria-label="보류한 작업 (순서대로)">
            {heldList.map((session, index) => (
              <li key={session.id}>
                <span className="home-held-order">{index + 1}</span>
                <StatusShape session={session} className="ledger-shape" />
                <button type="button" className="home-held-title" title={`${session.title}\n누르면 작업 화면`} onClick={() => onSelect(session.id)}>{session.title}</button>
                <span className="home-task-time">{[PROBLEM_STATUSES.has(session.status) && STATUS_LABELS[session.status], categoryText(session), `${formatRelative(session.held)} 보류`].filter(Boolean).join(' · ')}</span>
                <button type="button" className="home-held-move" disabled={index === 0} aria-label={`${session.title} 앞으로`} onClick={() => moveHeld(index, -1)}>↑</button>
                <button type="button" className="home-held-move" disabled={index === heldList.length - 1} aria-label={`${session.title} 뒤로`} onClick={() => moveHeld(index, 1)}>↓</button>
                <button type="button" className="link-button" onClick={() => runAction(() => api.unholdSession(session.id), '보류를 풀지 못했습니다')}>보류 해제</button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* 모든 작업의 남은 체크리스트 항목 (막힘 먼저). 완료 처리한 작업에 남은 항목도 회수할 수 있게 함께 보여 줌 */}
      {leftovers.length > 0 && (
        <details className="home-recent home-leftovers">
          <summary>남은 체크리스트 항목 {leftovers.length}개{leftovers.some((entry) => entry.item.status === 'blocked') ? ` · 막힘 ${leftovers.filter((entry) => entry.item.status === 'blocked').length}` : ''}</summary>
          <ul className="home-recent-list">
            {leftovers.slice(0, LEFTOVER_LIMIT).map(({ session, item }) => (
              <li key={`${session.id}:${item.id}`}>
                <span className={`checklist-badge${item.status === 'blocked' ? ' checklist-badge-failed' : ''}`}>{item.status === 'blocked' ? '막힘' : item.status === 'in_progress' ? '진행' : '대기'}</span>
                <span className="home-recent-title" title={`${item.label}${item.detail ? `\n${item.detail}` : ''}`}>{item.label}</span>
                <span className="home-task-time">{session.title}{session.closed ? ' · 완료 처리됨' : ''}</span>
                <button type="button" className="link-button" onClick={() => onSelect(session.id)}>작업 열기 ›</button>
              </li>
            ))}
          </ul>
          {leftovers.length > LEFTOVER_LIMIT && <p className="form-hint">외 {leftovers.length - LEFTOVER_LIMIT}개는 각 작업 화면에서 확인하세요.</p>}
        </details>
      )}

      {recentClosed.length > 0 && (
        <details className="home-recent">
          <summary>완료 처리한 작업 (최근 갱신순 {recentClosed.length}건)</summary>
          <ul className="home-recent-list">
            {recentClosed.map((session) => (
              <li key={session.id}>
                <span className="home-recent-title" title={session.title}>{session.title}</span>
                <span className="home-task-time">{formatRelative(session.updatedAt)}</span>
                <button type="button" className="link-button" onClick={() => runAction(() => api.reopenSession(session.id), '완료 처리를 취소하지 못했습니다')}>↩ 완료 처리 취소</button>
                <button type="button" className="link-button" onClick={() => onSelect(session.id)}>세부사항 ›</button>
              </li>
            ))}
          </ul>
        </details>
      )}

      <section className="home-support" aria-label="비용과 연결 상태" ref={supportRef}>
        <h3>비용과 연결 상태</h3>
        <div className="home-cards">
          <HomeCard title="비용" onOpen={onOpenStats} openLabel="통계">
            <div className="home-figures">
              <Figure value={`$${costSince(DAY_MS).toFixed(2)}`} label="최근 24시간" title="최근 24시간 안에 만든 작업의 누적 비용 (Codex 추정 포함)" />
              <Figure value={`$${costSince(7 * DAY_MS).toFixed(2)}`} label="최근 7일" title="최근 7일 안에 만든 작업의 누적 비용 (Codex 추정 포함)" />
              <Figure value={createdThisWeek} label="7일 작업 수" title="최근 7일 안에 만든 작업 수 (비용과 같은 기준)" />
            </div>
          </HomeCard>
          <HomeCard title="AI 사용량">
            <UsageDetail usage={usage} />
          </HomeCard>
          <HomeCard title="Unity 에디터">
            <UnityStatusDetail unity={unity} />
          </HomeCard>
        </div>
      </section>
    </div>
  );
}
