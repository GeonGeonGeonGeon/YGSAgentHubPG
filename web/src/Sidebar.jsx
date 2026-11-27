import React, { useEffect, useRef, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { ContextMenu } from '@astryxdesign/core/ContextMenu';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { IconButton } from '@astryxdesign/core/IconButton';
import { InfoTip } from '@astryxdesign/core/InfoTip';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { TextInput } from '@astryxdesign/core/TextInput';
import { ToggleButton } from '@astryxdesign/core/ToggleButton';
import { Token } from '@astryxdesign/core/Token';
import { VStack } from '@astryxdesign/core/VStack';
import * as api from './api.js';
import { Icon } from './icons.jsx';
import { STAGES, awaitsApproval, canHold, categoryPath, isHeld, isReviewNeeded, isRunningNow, stageLabel, waitKindOf } from '../../shared/workflow.js';
import { checklistProgress, completeWarning } from './checklist-model.js';
import { recordUsage } from './shortcutUsage.js';
import { StatusShape, sessionCategoryColor, useJustFinished } from './ui2.jsx';
import { STATUS_LABELS, buildQueueInfo, categoryLabel, categoryOf, copyText, folderName, formatRelative, formatRelativeShort, projectLabel, projectOf, providerLabel, residentLabel, residentName, useNow, useStoredState } from './util.js';

// 복구가 필요한 상태. 확인 대기(waiting)는 실패가 아니므로 제외
const PROBLEM_STATUSES = new Set(['failed', 'stopped', 'blocked']);
// 서버 index.js 의 CLOSABLE_STATUSES(완료 처리 가능한 끝난 상태)와 같게 유지
const CLOSABLE_STATUSES = new Set(['completed', 'failed', 'stopped', 'blocked']);
// 서버가 보관을 거절하는 상태
const NOT_ARCHIVABLE_STATUSES = new Set(['running', 'waiting', 'queued']);
// 맨 위 요약 줄: 누르면 그 조건만 보기
const SUMMARY_FILTERS = [
  { id: 'running', label: '실행 중', hint: '지금 AI 가 실행 중인 작업' },
  { id: 'attention', label: '검토 필요', hint: '사용자 확인 대기·실행 종료·실패·중단 중 완료 처리하지 않은 작업' },
  { id: 'queued', label: '대기', hint: '실행 순서를 기다리는 작업' },
];
// 필터 패널의 나머지 빠른 필터
const EXTRA_FILTERS = [
  { id: 'all', label: '전체', hint: '모든 작업' },
  { id: 'unseen', label: '안 읽음', hint: '끝났지만 아직 열어보지 않은 작업' },
  { id: 'problem', label: '실패·중단', hint: '실패·중단·선행 실패로 다시 시도가 필요한 작업' },
];
const FILTER_LABELS = Object.fromEntries([...SUMMARY_FILTERS, ...EXTRA_FILTERS].map((filter) => [filter.id, filter.label]));
// 분야마다 완료 처리·보관 기록은 이만큼만 보이고 나머지는 '더 보기'
const RECORD_LIMIT = 3;
// 맨 위 '검토 필요' 구역에서 처음 보이는 개수
const REVIEW_SECTION_LIMIT = 5;
const RECENT_SECTION_LIMIT = 30;

const byCreatedAsc = (a, b) => a.createdAt.localeCompare(b.createdAt);
const byUpdatedDesc = (a, b) => b.updatedAt.localeCompare(a.updatedAt);
// 고정한 작업을 그룹 맨 위로
const pinnedFirst = (compare) => (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || compare(a, b);
const isRecord = (session) => Boolean(session.closed || session.archived);
// 같은 목록에 부모가 있는 하위 작업은 부모 행 아래로 묶음 (부모가 필터로 빠지면 한 줄로 그대로). 하위 작업은 만든 순서
const nestSubtasks = (sessions) => {
  const ids = new Set(sessions.map((session) => session.id));
  const isNested = (session) => Boolean(session.parentId) && ids.has(session.parentId);
  const subtasksOf = new Map();
  for (const session of sessions.filter(isNested)) subtasksOf.set(session.parentId, [...(subtasksOf.get(session.parentId) ?? []), session]);
  for (const list of subtasksOf.values()) list.sort(byCreatedAsc);
  return sessions.filter((session) => !isNested(session)).map((session) => ({ session, subtasks: subtasksOf.get(session.id) ?? [] }));
};
const idsOf = ({ session, subtasks }) => [session.id, ...subtasks.map((subtask) => subtask.id)];
// 고정 구역에 보이는 위→아래 순서의 id (하위 작업은 부모 바로 아래). App 의 `다음 검토 필요·진행 중 작업` 이동 순서로도 씀
export const sectionOrderIds = (sessions) => nestSubtasks(sessions).flatMap(idsOf);
// `검토 필요` 구역 순서: 승인 요청을 기다리는 작업이 맨 위, 나머지는 최근 갱신 순
export const byReviewOrder = (a, b) => awaitsApproval(b) - awaitsApproval(a) || byUpdatedDesc(a, b);
// 행 왼쪽 색 띠의 기준 상태. 완료 처리·보관한 기록은 띠 없이 흐리게
// 대기: 시작 전(대기·준비 중)이거나 하위 작업이 진행 중인 부모 (선행 실패는 제외)
const isWaiting = (session) => session.status === 'queued' || session.status === 'preparing' || Boolean(session.subtasksActive);
const toneOf = (session) => (isRecord(session) ? 'done' : session.status === 'preparing' || session.subtasksActive ? 'queued' : session.status);
const hueOf = (text) => [...text].reduce((hue, character) => (hue * 31 + character.charCodeAt(0)) % 360, 0);

// 하위 작업이 진행 중인 부모(대기 표시)는 끝난 뒤 완료 처리 (작업 화면에서는 가능)
export const canComplete = (session) => session.kind === 'single' && CLOSABLE_STATUSES.has(session.status) && !session.closed && !session.archived && !session.subtasksActive;
const canReopen = (session) => session.kind === 'single' && session.closed && !session.archived;
export const canArchive = (session) => session.archived || !NOT_ARCHIVABLE_STATUSES.has(session.status);

// 검색어와 일치한 글자를 강조
function Highlight({ text, query }) {
  if (!query) return text;
  const lower = text.toLowerCase();
  const parts = [];
  let cursor = 0;
  for (let hit = lower.indexOf(query); hit !== -1; hit = lower.indexOf(query, cursor)) {
    if (hit > cursor) parts.push(text.slice(cursor, hit));
    parts.push(<mark key={hit} className="search-hit">{text.slice(hit, hit + query.length)}</mark>);
    cursor = hit + query.length;
  }
  if (!parts.length) return text;
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

// 분류 트리에서 펼쳐 둘 작업: 실행 중(분석~구현~검증)·대기(시작 전·준비 중·하위 작업 진행 중)
const isInProgress = (session) => session.status === 'running' || isWaiting(session);

// 분류 트리 접힘: 기본은 진행 중인 작업이 있는 분류만 펼침. 직접 접고 편 것과 모두 펼치기·접기는
// 그 분류의 진행 여부가 바뀌거나 '진행 중만 펼치기'(mode auto)를 누를 때까지 유지. 저장하지 않아 새로고침하면 기본으로 (처음 그려질 때의 명령은 무시)
function useAutoCollapse(active, command) {
  const [manual, setManual] = useState(null);
  useEffect(() => { setManual(null); }, [active]);
  const handled = useRef(command.n);
  useEffect(() => {
    if (command.n === handled.current) return;
    handled.current = command.n;
    setManual(command.mode === 'auto' ? null : command.mode === 'close');
  }, [command.n]);
  return [manual ?? !active, setManual];
}

// workspace: 고른 프로젝트 작업 공간 (App 이 소유, 새 작업 기본 경로로도 쓰임). '' 이면 전체
// searchFocusRequest: 명령 팔레트의 '목록에서 제목 필터' 로 들어온 검색창 포커스 요청. 그려진 뒤 포커스하고 onSearchFocused 로 요청 해제
// categories: 작업 분야 목록 (설정). 분야 필터·항목의 분야 표시·과거 기록의 분야별 묶음에 씀
export function Sidebar({ sessions, selectedSessionId, unseenIds, onSelect, workspace, onWorkspaceChange, registeredProjects, categories = [], onOpenProjectSettings, searchFocusRequest = 0, onSearchFocused = () => {}, orderRef = null, activeOrderRef = null }) {
  const [query, setQuery] = useState('');
  const searchInputRef = useRef(null);
  const bodyRef = useRef(null);
  const now = useNow(30000);
  const [filtersOpen, setFiltersOpen] = useStoredState('sidebar:filtersOpen', false);
  // 목록 보기: 'current' 지금 실행·대기·검토할 작업만, 'recent' 마지막 변경 순, 'tree' 분야 트리 전체
  const [listView, setListView] = useStoredState('sidebar:view', 'current');
  // 최근 작업 버튼을 누를 때마다 늘려 그 구역을 새로 그림 → 접어 뒀어도 펼쳐진 채로 보임
  const [recentOpenCount, setRecentOpenCount] = useState(0);
  const [notice, setNotice] = useState('');
  const [treeCommand, setTreeCommand] = useState({ mode: 'auto', n: 0 });
  // 여러 작업 일괄 처리: 선택 모드에서는 행을 누르면 열지 않고 고름
  const [selectMode, setSelectMode] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  const exitSelectMode = () => { setSelectMode(false); setPicked(new Set()); };
  useEffect(() => {
    if (!selectMode) return undefined;
    const onEscape = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select')) return;
      exitSelectMode();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [selectMode]);

  // 사이드바를 막 펼친 경우에도 이 effect 는 검색창이 그려진 뒤 실행됨 (작업이 없어 검색창이 없으면 요청만 해제)
  useEffect(() => {
    if (!searchFocusRequest) return;
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
    onSearchFocused();
  }, [searchFocusRequest]);

  // '/' 로 검색창 포커스 (입력 중이거나 확인 창이 떠 있으면 무시)
  useEffect(() => {
    const focusSearch = (event) => {
      if (event.key !== '/' || event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (document.querySelector('[aria-modal="true"]') || !searchInputRef.current) return;
      event.preventDefault();
      recordUsage('filter', 'key');
      searchInputRef.current.focus();
      searchInputRef.current.select();
    };
    window.addEventListener('keydown', focusSearch);
    return () => window.removeEventListener('keydown', focusSearch);
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const [providerFilter, setProviderFilter] = useStoredState('filter:provider', '');

  const projects = [...new Set([...registeredProjects, ...sessions.map(projectOf)])].sort();
  // 프로젝트 탭: 탭에 없는 값(예전 '모든 프로젝트' '' 포함)이면 고른 작업의 프로젝트, 없으면 첫 탭으로.
  // 다른 프로젝트의 작업을 열면(다음 검토 필요 작업·알림 등) 그 프로젝트 탭으로 옮겨 목록에서 보이게 함
  const selectedProject = sessions.find((session) => session.id === selectedSessionId);
  const selectedProjectPath = selectedProject ? projectOf(selectedProject) : '';
  const lastSelectedProjectRef = useRef('');
  useEffect(() => {
    if (projects.length === 0) return;
    // 열린 작업의 프로젝트가 바뀐 때만 탭을 따라 옮김 (사용자가 다른 탭을 누른 것은 그대로 둠)
    const movedProject = selectedProjectPath !== lastSelectedProjectRef.current;
    lastSelectedProjectRef.current = selectedProjectPath;
    if (movedProject && selectedProjectPath && selectedProjectPath !== workspace) onWorkspaceChange(selectedProjectPath);
    else if (!projects.includes(workspace)) onWorkspaceChange(selectedProjectPath || projects[0]);
  }, [workspace, selectedProjectPath, projects.join('\n')]);
  const providers = [...new Set(sessions.map((session) => session.provider))].sort();
  const normalizedQuery = query.trim().toLowerCase();
  // 빠른 필터: 확인할 결과(안 읽음)나 복구할 작업(실패·중단·선행 실패)만 보기. 화면 필터일 뿐 세션 상태는 바꾸지 않음
  const [quickFilter, setQuickFilter] = useState('all');
  const matchesQuickFilter = (session) => quickFilter === 'all'
    || (quickFilter === 'running' && isRunningNow(session))
    || (quickFilter === 'queued' && isWaiting(session))
    || (quickFilter === 'attention' && isReviewNeeded(session, unseenIds.has(session.id)))
    || (quickFilter === 'unseen' && unseenIds.has(session.id))
    || (quickFilter === 'problem' && PROBLEM_STATUSES.has(session.status));
  const [categoryFilter, storeCategoryFilter] = useStoredState('filter:category', '');
  const setCategoryFilter = id => { storeCategoryFilter(id); window.dispatchEvent(new CustomEvent('task-category', { detail: id })); };
  // 펼친 프로젝트 (2026-11-13): 여러 프로젝트를 함께 펼칠 수 있음. workspace(새 작업 기본 경로)가 다른 프로젝트로 바뀌면 그 프로젝트도 펼침
  const [openProjects, setOpenProjects] = useStoredState('sidebar:openProjects', workspace ? [workspace] : []);
  const lastWorkspaceRef = useRef(workspace);
  useEffect(() => {
    if (workspace === lastWorkspaceRef.current) return;
    lastWorkspaceRef.current = workspace;
    if (workspace) setOpenProjects((open) => (open.includes(workspace) ? open : [...open, workspace]));
  }, [workspace]);
  const openList = projects.filter((project) => openProjects.includes(project));
  // 분야 선택지·요약 개수·필터는 펼친 프로젝트 전체 기준
  const inWorkspace = sessions.filter((session) => openList.includes(projectOf(session)));
  const categoryCounts = inWorkspace.reduce((counts, session) => ({ ...counts, [categoryOf(session)]: (counts[categoryOf(session)] ?? 0) + 1 }), {});
  // 목록에 없는 분야 id(지운 분야)도 선택지로 보여 그 기록을 찾을 수 있게 함
  const categoryButtons = [
    ...categories.filter((category) => categoryCounts[category.id]),
    ...Object.keys(categoryCounts).filter((id) => !categories.some((category) => category.id === id)).map((id) => ({ id, label: categoryLabel(categories, id) })),
  ];
  // 프로젝트·AI·분야·제목 조건까지 적용한 목록. 요약 줄·필터 버튼의 개수도 이 기준이라 누르면 같은 수가 보임
  const baseFiltered = inWorkspace.filter((session) => (!providerFilter || session.provider === providerFilter)
    && (!categoryFilter || categoryOf(session) === categoryFilter)
    && (!normalizedQuery || session.title.toLowerCase().includes(normalizedQuery)));
  const visible = baseFiltered.filter(matchesQuickFilter);
  const reviewable = (session) => isReviewNeeded(session, unseenIds.has(session.id));
  const quickFilterCounts = {
    running: baseFiltered.filter(isRunningNow).length,
    attention: baseFiltered.filter(reviewable).length,
    queued: baseFiltered.filter(isWaiting).length,
    unseen: baseFiltered.filter((session) => unseenIds.has(session.id)).length,
    problem: baseFiltered.filter((session) => PROBLEM_STATUSES.has(session.status)).length,
  };

  const taskOrder = (a, b) => {
    const rank = session => session.status === 'running' ? 0 : isWaiting(session) ? 1 : session.closed || session.archived ? 3 : 2;
    return rank(a) - rank(b) || (rank(a) === 0 ? b.createdAt.localeCompare(a.createdAt) : rank(a) === 1 ? byCreatedAsc(a, b) : byUpdatedDesc(a, b));
  };
  // 펼친 프로젝트 하나의 목록 (분야 트리·고정 구역). 프로젝트마다 따로 계산해 그 프로젝트 아래에 그림
  const projectParts = (project) => {
    const base = baseFiltered.filter((session) => projectOf(session) === project);
    const shown = visible.filter((session) => projectOf(session) === project);
    // 기존 분야 ID를 유지하고 이름 또는 명시적 group으로 대분류·소분류 트리 구성
    const tree = [];
    for (const category of categoryButtons) {
      const tasks = shown.filter(session => categoryOf(session) === category.id).sort(pinnedFirst(taskOrder));
      if (!tasks.length) continue;
      const path = categoryPath(category);
      let branch = tree.find(item => item.title === path.parent);
      if (!branch) { branch = { title: path.parent, leaves: [] }; tree.push(branch); }
      branch.leaves.push({ id: `category:${project}:${category.id}`, title: `${residentLabel(path.child || category.label)} 담당`, sessions: tasks, categoryId: category.id, bulkComplete: true });
    }
    const runningSessions = base.filter(isRunningNow).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const waitingSessions = base.filter((session) => session.status !== 'running' && isWaiting(session)).sort(byCreatedAsc);
    // 트리 위 고정 구역: 분야와 무관하게 지금 실행 중·대기(먼저 등록한 순)·검토할 작업. 빠른 필터를 쓰는 중에는 목록이 이미 좁혀져 있어 생략
    // scope: 여러 프로젝트를 펼쳐도 구역 DOM id 가 겹치지 않게 (접힘 저장 키는 section.id 그대로 공유)
    const scope = projects.indexOf(project);
    const topSections = quickFilter === 'all'
      ? [
        { id: 'running', scope, title: '지금 실행 중', sessions: runningSessions },
        { id: 'queued', scope, title: '대기', sessions: waitingSessions },
        // 승인 요청을 기다리는 작업은 실행 중이어도 맨 위 (답할 때까지 작업이 멈춰 있음)
        { id: 'review', scope, title: '검토 필요', limit: REVIEW_SECTION_LIMIT, sessions: base.filter(reviewable).sort(byReviewOrder) },
      ].filter((section) => section.sessions.length)
      : [];
    const archivedIds = new Set(base.filter((session) => session.archived).map((session) => session.id));
    return {
      shown, tree, topSections,
      treeOrder: tree.flatMap(branch => branch.leaves.flatMap(leaf => nestSubtasks(leaf.sessions).flatMap(idsOf))),
      // `다음·이전 진행 중 작업` 순서: 고정 구역에 보이는 그대로 지금 실행 중 → 대기 순 (하위 작업은 부모 아래, 분야 트리 순서를 따르면 위아래로 오가 보임)
      activeOrder: [...sectionOrderIds(runningSessions), ...sectionOrderIds(waitingSessions)].filter((id) => !archivedIds.has(id)),
    };
  };
  const partsByProject = new Map(openList.map((project) => [project, projectParts(project)]));
  if (orderRef) orderRef.current = [...partsByProject.values()].flatMap((parts) => parts.treeOrder);
  if (activeOrderRef) activeOrderRef.current = [...partsByProject.values()].flatMap((parts) => parts.activeOrder);
  const filtering = Boolean(normalizedQuery || providerFilter || categoryFilter || quickFilter !== 'all');
  // 검색·빠른 필터로 좁힌 목록은 진행 여부와 무관하게 모두 펼침 (실패/중단만 보기 등에서 다 접혀 안 보이지 않게)
  const treeForceOpen = Boolean(normalizedQuery || quickFilter !== 'all');
  // 대기 작업의 차례와 짧은 이유 (자세한 이유는 작업 화면의 대기 안내)
  const queueInfo = buildQueueInfo(sessions);

  // 행의 고정·완료 처리·보관·제목 복사. 목록은 서버 갱신 이벤트로 바뀌므로 실패만 알림
  const runAction = async (task, failure) => {
    try { await task(); } catch (error) { setNotice(`${failure}: ${error.message}`); }
  };
  const actions = {
    togglePin: (session) => runAction(() => api.updateSession(session.id, { pinned: !session.pinned }), '고정을 바꾸지 못했습니다'),
    toggleArchive: (session) => runAction(() => api.updateSession(session.id, { archived: !session.archived }), '보관을 바꾸지 못했습니다'),
    // 남은 체크리스트 항목이 있으면 먼저 확인 (checklist-model completeWarning)
    complete: (session) => { const warning = completeWarning(session); if (!warning || window.confirm(warning)) runAction(() => api.completeSession(session.id), '완료 처리하지 못했습니다'); },
    reopen: (session) => runAction(() => api.reopenSession(session.id), '완료 처리를 취소하지 못했습니다'),
    hold: (session) => runAction(() => api.holdSession(session.id), '보류하지 못했습니다'),
    unhold: (session) => runAction(() => api.unholdSession(session.id), '보류를 풀지 못했습니다'),
    copyTitle: async (session) => setNotice((await copyText(session.title)) ? '제목을 복사했습니다' : '제목을 복사하지 못했습니다'),
  };
  const togglePick = (sessionId) => setPicked((previous) => {
    const next = new Set(previous);
    if (next.has(sessionId)) next.delete(sessionId);
    else next.add(sessionId);
    return next;
  });
  // 방금 끝났거나 완료 처리된 작업 (행이 0.6초 한 번 빛남)
  const finishedIds = useJustFinished(sessions);
  const rowContext = {
    selectedSessionId, unseenIds, onSelect, queueInfo, categories, now, actions,
    selectMode, picked, togglePick, finishedIds,
    query: normalizedQuery,
    sessionsById: new Map(sessions.map((session) => [session.id, session])),
    // 모든 프로젝트 보기에서만 프로젝트 색 표시
    showProject: !workspace && projects.length > 1,
  };

  // 목록에서 ↑↓·Home·End 로 포커스 이동, P 로 고정 (한글 입력 상태에서도 동작하도록 event.code 사용)
  const handleListKeys = (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.classList.contains('session-item')) return;
    if (event.code === 'KeyP' && !event.shiftKey) {
      const session = sessions.find((candidate) => candidate.id === target.dataset.sessionId);
      if (!session) return;
      event.preventDefault();
      actions.togglePin(session);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = [...bodyRef.current.querySelectorAll('.session-item')].filter((element) => element.offsetParent !== null);
    const index = items.indexOf(target);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1);
    if (next < 0 || next >= items.length) return;
    event.preventDefault();
    items[next].focus();
  };

  // 프로젝트 목록 (2026-11-13): 탭 대신 프로젝트를 부모 행처럼 세로로 늘어놓고, 펼친 프로젝트 아래에 그 프로젝트의 작업을 하위 작업처럼 들여 보여줌.
  // 여러 프로젝트를 함께 펼칠 수 있음(openProjects). 닫힌 행을 누르면 펼치고 그 프로젝트를 workspace(새 작업 기본 경로)로, 펼친 행을 누르면 접기만 함.
  // 행 개수: 미완료 작업 수 + 실행 중(●)·검토 필요(!). 오른쪽 톱니는 그 프로젝트 설정. renderTasks(project) = 그 프로젝트 아래 작업 영역
  const toggleProject = (project, open) => {
    if (open) { setOpenProjects((list) => list.filter((item) => item !== project)); return; }
    setOpenProjects((list) => (list.includes(project) ? list : [...list, project]));
    if (project !== workspace) onWorkspaceChange(project);
  };
  const projectTree = (renderTasks) => (projects.length === 0 ? renderTasks('') : (
    <div className="project-tree" role="list" aria-label="프로젝트">
      {projects.map((project, index) => {
        const own = sessions.filter((session) => projectOf(session) === project);
        const current = project === workspace;
        const open = openList.includes(project);
        const childrenId = `project-tasks-${index}`;
        return (
          <section key={project} role="listitem" className={`project-node ${current ? 'current' : ''}`}>
            <div className="project-head">
              <button
                type="button"
                className="project-item"
                title={project}
                aria-expanded={open}
                aria-controls={open ? childrenId : undefined}
                onClick={() => toggleProject(project, open)}
              >
                <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
                <span className="project-name">{projectLabel(project, projects)}</span>
                <span className="count" title="미완료 작업 수">{own.filter((session) => !session.closed && !session.archived).length}</span>
                <StatusCounts sessions={own} unseenIds={unseenIds} />
              </button>
              <IconButton
                size="sm"
                variant="ghost"
                icon={<Icon name="gear" size={16} />}
                label={`${projectLabel(project, projects)} 프로젝트 설정`}
                tooltip="이 프로젝트의 기본 AI·지침·테스트 명령·수정 금지 경로 설정"
                onClick={() => onOpenProjectSettings(project)}
              />
            </div>
            {open && <div id={childrenId} className="project-children" role="group" aria-label={`${projectLabel(project, projects)} 작업`}>{renderTasks(project)}</div>}
          </section>
        );
      })}
    </div>
  ));

  if (sessions.length === 0) {
    return (
      projectTree(() => (
        <EmptyState
          isCompact
          title="아직 작업이 없습니다."
          description="오른쪽 화면에서 프로젝트 경로를 고르고 첫 작업을 실행해 보세요. 실행한 작업은 여기에 쌓입니다."
        />
      ))
    );
  }

  const clearAllFilters = () => { setQuery(''); setProviderFilter(''); setCategoryFilter(''); setQuickFilter('all'); };
  // 적용 중인 조건 칩 (프로젝트는 위 선택 칸에 보이므로 제외)
  const filterChips = [
    normalizedQuery && { key: 'query', label: `"${query.trim()}"`, hint: '검색어', clear: () => setQuery('') },
    providerFilter && { key: 'provider', label: providerLabel(providerFilter), hint: 'AI', clear: () => setProviderFilter('') },
    categoryFilter && { key: 'category', label: residentName(categories, categoryFilter), hint: '담당', clear: () => setCategoryFilter('') },
    quickFilter !== 'all' && { key: 'quick', label: FILTER_LABELS[quickFilter], hint: '상태', clear: () => setQuickFilter('all') },
  ].filter(Boolean);
  const providerOptions = [{ value: '', label: '모든 AI' }, ...providers.map((provider) => ({ value: provider, label: providerLabel(provider) }))];
  // 고른 분야는 새 작업의 기본 분야도 됨. 지금 고른 분야가 목록에 없으면(0개) 그대로 보이게 덧붙임
  const categoryOptions = [
    { value: '', label: '모든 담당' },
    ...categoryButtons.map((category) => ({ value: category.id, label: `${residentName(categories, category.id)} (${categoryCounts[category.id]})` })),
    ...(categoryFilter && !categoryButtons.some((category) => category.id === categoryFilter) ? [{ value: categoryFilter, label: `${residentName(categories, categoryFilter)} (0)` }] : []),
  ];

  const showRecent = listView === 'recent';

  // 펼친 프로젝트 하나의 작업 영역
  const renderTasks = (project) => {
    const { shown, tree, topSections } = partsByProject.get(project) ?? projectParts(project);
    if (shown.length === 0) {
      return (
        // 결과가 없으면 어떤 조건 때문인지 단추 이름으로 보여주고 조건별로 해제
        <EmptyState
          className="sidebar-no-results"
          role="status"
          isCompact
          title="조건에 맞는 작업이 없습니다."
          actions={(
            <VStack gap={1}>
              {normalizedQuery && <Button size="sm" label={`검색어 "${query.trim()}" 지우기`} onClick={() => setQuery('')} />}
              {providerFilter && <Button size="sm" label={`AI ${providerLabel(providerFilter)} → 모든 AI`} onClick={() => setProviderFilter('')} />}
              {categoryFilter && <Button size="sm" label={`${residentName(categories, categoryFilter)} → 모든 담당`} onClick={() => setCategoryFilter('')} />}
              {quickFilter !== 'all' && <Button size="sm" label={`${FILTER_LABELS[quickFilter]}만 보기 → 전체 보기`} onClick={() => setQuickFilter('all')} />}
            </VStack>
          )}
        />
      );
    }
    // 현재 작업 보기라도 검색·빠른 필터 중이거나 고정 구역이 비면 분야 트리를 보여 목록이 비지 않게 함
    const showTree = !showRecent && (listView === 'tree' || filtering || topSections.length === 0);
    const showCurrent = listView === 'current' && topSections.length > 0;
    // 최근 작업: 필터를 거친 작업을 마지막 변경 시각 순으로 (보관한 작업 제외). 순서·개수가 정확하도록 하위 작업도 중첩하지 않음
    const recentSection = { id: 'recent', scope: projects.indexOf(project), title: '최근 작업', limit: RECENT_SECTION_LIMIT, flat: true, openOnShow: true, sessions: shown.filter((session) => !session.archived).sort(byUpdatedDesc) };
    return (
      <>
        {showCurrent && topSections.map((section) => <QuickSection key={section.id} section={section} ctx={rowContext} />)}
        {showRecent && <QuickSection key={recentOpenCount} section={recentSection} ctx={rowContext} />}
        {showTree && <>
        <div className="tree-toolbar">
          <span>팀·담당</span>
          <Button size="sm" variant="ghost" label="진행 중만" tooltip="실행 중·대기 작업이 있는 팀·담당만 펼치고 나머지는 접습니다 (기본 상태)" onClick={() => setTreeCommand((previous) => ({ mode: 'auto', n: previous.n + 1 }))} />
          <Button size="sm" variant="ghost" label="모두 펼치기" tooltip="모든 팀·담당을 펼칩니다" onClick={() => setTreeCommand((previous) => ({ mode: 'open', n: previous.n + 1 }))} />
          <Button size="sm" variant="ghost" label="모두 접기" tooltip="모든 팀을 접습니다" onClick={() => setTreeCommand((previous) => ({ mode: 'close', n: previous.n + 1 }))} />
          <ToggleButton
            size="sm"
            label={selectMode ? '선택 끝내기' : '여러 개 선택'}
            tooltip="여러 작업을 골라 한 번에 완료 처리·보관·다시 시도 (Esc 로 끝내기)"
            isPressed={selectMode}
            onPressedChange={(pressed) => (pressed ? setSelectMode(true) : exitSelectMode())}
          />
        </div>
        {tree.map(branch => <CategoryBranch key={`${project}:${branch.title}`} branch={branch} forceOpen={treeForceOpen} unseenIds={unseenIds} command={treeCommand}>
          {branch.leaves.map(group => <div key={group.id} className="category-leaf">
            <SessionGroup
              group={group} ctx={rowContext} forceOpen={treeForceOpen} filtering={filtering} command={treeCommand}
              headerAction={<Button size="sm" variant="ghost" label="담당 선택" tooltip="이 담당을 새 작업 기본값으로 선택" onClick={() => setCategoryFilter(group.categoryId)} />}
            />
          </div>)}
        </CategoryBranch>)}
        </>}
      </>
    );
  };

  return (
    <div className="sidebar-body" ref={bodyRef} onKeyDown={handleListKeys}>
      {/* 현재 작업 = 실행 중·대기·검토 필요만(검색·필터 중에는 분야 트리), 최근 작업 = 마지막 변경 순(보관 제외), 담당 탐색 = 팀·담당별 트리.
          최근 작업은 누를 때마다 구역을 다시 펼침(이미 고른 상태여도 onClick 으로 셈) */}
      <SegmentedControl className="list-view-switch" size="sm" layout="fill" label="목록 보기" value={listView} onChange={setListView}>
        <SegmentedControlItem value="current" label="현재 작업" />
        <SegmentedControlItem value="recent" label="최근 작업" onClick={() => setRecentOpenCount((count) => count + 1)} />
        <SegmentedControlItem value="tree" label="담당 탐색" />
      </SegmentedControl>
      <div className="sidebar-filters">
        <div className="sidebar-filter-row">
          <TextInput
            ref={searchInputRef}
            containerClassName="filter-search"
            type="search"
            size="sm"
            label="작업 제목 검색"
            isLabelHidden
            value={query}
            onChange={setQuery}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                const first = bodyRef.current.querySelector('.session-item');
                if (first) { event.preventDefault(); first.focus(); }
                return;
              }
              if (event.key !== 'Escape') return;
              setQuery('');
              event.currentTarget.blur();
            }}
            placeholder="제목 검색 ( / )"
          />
        </div>
        <div className="sidebar-summary" role="group" aria-label="상태 요약">
          {SUMMARY_FILTERS.map((filter) => (
            <ToggleButton
              key={filter.id}
              size="sm"
              className={`summary-${filter.id} ${quickFilterCounts[filter.id] === 0 ? 'summary-zero' : ''}`}
              label={`${filter.label} ${quickFilterCounts[filter.id]}개`}
              tooltip={`${filter.hint}${quickFilter === filter.id ? ' (다시 누르면 전체 보기)' : ''}`}
              isPressed={quickFilter === filter.id}
              onPressedChange={(pressed) => setQuickFilter(pressed ? filter.id : 'all')}
            >
              <span className="summary-count">{quickFilterCounts[filter.id]}</span> {filter.label}
            </ToggleButton>
          ))}
          <Button
            size="sm"
            variant="ghost"
            className="filter-toggle"
            label={`필터 ${filtersOpen ? '▴' : '▾'}`}
            tooltip="AI·담당·안 읽음·실패 필터 펼치기"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen(!filtersOpen)}
          />
          <InfoTip
            label={`작업 진행단계 ${STAGES.map((stage) => stage.label).join(' → ')}`}
            content={STAGES.map((stage) => <div key={stage.label}>{stage.label}: {stage.hint}</div>)}
          />
        </div>
        {filtersOpen && (
          <div className="filter-panel">
            <div className="sidebar-filter-row">
              <Selector containerClassName="filter-provider" size="sm" label="AI 필터" isLabelHidden placeholder="모든 AI" options={providerOptions} value={providerFilter} onChange={setProviderFilter} />
              <Selector containerClassName="filter-category" size="sm" label="담당 필터" isLabelHidden placeholder="모든 담당" options={categoryOptions} value={categoryFilter} onChange={setCategoryFilter} />
            </div>
            <div className="quick-filters" role="group" aria-label="빠른 필터">
              {EXTRA_FILTERS.map((filter) => (
                <ToggleButton
                  key={filter.id}
                  size="sm"
                  label={`${filter.label}${quickFilterCounts[filter.id] > 0 ? ` ${quickFilterCounts[filter.id]}` : ''}`}
                  tooltip={filter.hint}
                  isPressed={quickFilter === filter.id}
                  onPressedChange={() => setQuickFilter(filter.id)}
                />
              ))}
            </div>
          </div>
        )}
        {filterChips.length > 0 && (
          <div className="filter-chips" aria-label="적용 중인 조건">
            {filterChips.map((chip) => (
              <Token key={chip.key} size="sm" label={chip.label} description={`${chip.hint} 조건`} onRemove={chip.clear} />
            ))}
            <span className="filter-chips-count">{visible.length}개</span>
            {filterChips.length > 1 && <Button size="sm" variant="ghost" label="모두 해제" onClick={clearAllFilters} />}
          </div>
        )}
        {notice && <p className="sidebar-notice" role="status">{notice}</p>}
        {selectMode && (
          <BulkBar
            sessions={sessions.filter((session) => picked.has(session.id))}
            visible={visible}
            onPickAll={() => setPicked(new Set(visible.map((session) => session.id)))}
            onClear={() => setPicked(new Set())}
            onKeep={(ids) => setPicked(new Set(ids))}
            onExit={exitSelectMode}
            onNotice={setNotice}
          />
        )}
      </div>
      {projectTree(renderTasks)}
    </div>
  );
}

// 상태 개수 배지: 실행 중(●)·검토 필요(!)
function StatusCounts({ sessions, unseenIds }) {
  const running = sessions.filter(isRunningNow).length;
  const review = sessions.filter((session) => isReviewNeeded(session, unseenIds.has(session.id))).length;
  return (
    <>
      {running > 0 && <span className="count-running" title={`실행 중 ${running}개`}>● {running}</span>}
      {review > 0 && <span className="count-review" title={`검토 필요 ${review}개`}>! {review}</span>}
    </>
  );
}

// 구역·분류 머리글의 접기 단추 (Astryx Button). 개수는 단추 밖 머리글 글자로 둠
// style: Astryx 단추 글자 크기·색은 부품 층이라 legacy CSS 로 못 덮어 인라인으로 줌 (고정 구역 머리글)
function GroupToggle({ open, label, controls, tooltip, onToggle, style }) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className="group-toggle-button"
      icon={<Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />}
      label={label}
      tooltip={tooltip}
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      style={style}
    />
  );
}
// 고정 구역(지금 실행 중·대기·검토 필요·최근 작업) 머리글: 12px semibold 보조색
const SECTION_HEAD_STYLE = { fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' };

function CategoryBranch({ branch, forceOpen, unseenIds, command, children }) {
  const sessions = branch.leaves.flatMap(leaf => leaf.sessions);
  const [collapsed, setCollapsed] = useAutoCollapse(sessions.some(isInProgress), command);
  const active = sessions.filter(session => !session.closed && !session.archived).length;
  return (
    <section className="category-branch">
      <h3>
        <GroupToggle open={forceOpen || !collapsed} label={branch.title} onToggle={() => setCollapsed(!collapsed)} />
        <span className="count" title="미완료 작업 수">{active}</span><StatusCounts sessions={sessions} unseenIds={unseenIds} />
      </h3>
      <div hidden={!forceOpen && collapsed}>{children}</div>
    </section>
  );
}

// 완료 그룹의 상태 '완료' 작업(실패·중단·확인 대기 제외)을 한 번에 완료 처리. 두 번 눌러 확인
function BulkComplete({ sessions }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!confirming) return undefined;
    const timer = setTimeout(() => setConfirming(false), 4000);
    return () => clearTimeout(timer);
  }, [confirming]);
  if (sessions.length === 0 && !error) return null;
  const run = async () => {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    setBusy(true);
    setError('');
    const results = await Promise.allSettled(sessions.map((session) => api.completeSession(session.id)));
    const failed = results.filter((result) => result.status === 'rejected').length;
    setBusy(false);
    if (!failed) return;
    setError(`${failed}개 실패`);
    setTimeout(() => setError(''), 5000);
  };
  return (
    <Button
      size="sm"
      variant={confirming ? 'primary' : 'ghost'}
      icon={<Icon name="check" size={14} />}
      label={confirming ? `${sessions.length}개 완료 처리?` : error || '모두 완료 처리'}
      tooltip={error || `상태가 '실행 종료' 인 ${sessions.length}개 작업을 완료 처리해 과거 기록으로 옮깁니다 (실패·중단·확인 대기는 제외)`}
      isLoading={busy}
      isDisabled={sessions.length === 0}
      onClick={run}
    />
  );
}

// 다시 시도할 수 있는 작업 (서버 /retry 는 실패·중단만 받음). 완료 처리·보관한 기록은 실수로 다시 돌리지 않게 제외
const canRetry = (session) => session.kind === 'single' && (session.status === 'failed' || session.status === 'stopped') && !session.closed && !session.archived;
const BULK_ACTIONS = [
  { id: 'complete', label: '완료 처리', icon: 'check', done: '완료 처리', eligible: canComplete, run: (session) => api.completeSession(session.id) },
  { id: 'hold', label: '보류', icon: 'pause', done: '보류', eligible: canHold, run: (session) => api.holdSession(session.id) },
  { id: 'archive', label: '보관', icon: 'archive', done: '보관', eligible: (session) => !session.archived && canArchive(session), run: (session) => api.updateSession(session.id, { archived: true }) },
  { id: 'retry', label: '다시 시도', icon: 'refresh', done: '다시 시도', eligible: canRetry, run: (session) => api.retrySession(session.id), confirm: (count) => `실패·중단한 작업 ${count}개를 마지막 지시로 다시 실행합니다. 동시 실행 한도를 넘는 작업은 대기열로 들어가고, 실행마다 비용이 듭니다.` },
];

// 선택 모드 막대: 고른 작업 중 동작마다 해당하는 것만 처리 (버튼에 개수). 실패한 작업만 선택에 남김
function BulkBar({ sessions, visible, onPickAll, onClear, onKeep, onExit, onNotice }) {
  const [busy, setBusy] = useState(false);
  const run = async (action) => {
    const targets = sessions.filter(action.eligible);
    if (!targets.length || (action.confirm && !window.confirm(action.confirm(targets.length)))) return;
    setBusy(true);
    const results = await Promise.allSettled(targets.map(action.run));
    setBusy(false);
    const failed = targets.filter((_, index) => results[index].status === 'rejected');
    const firstError = results.find((result) => result.status === 'rejected')?.reason?.message;
    onNotice(failed.length
      ? `${action.done} ${targets.length - failed.length}개 · 실패 ${failed.length}개${firstError ? ` (${firstError})` : ''}`
      : `${targets.length}개 ${action.done}했습니다`);
    onKeep(failed.map((session) => session.id));
  };
  return (
    <div className="bulk-bar" role="group" aria-label="고른 작업 일괄 처리">
      <div className="bulk-bar-row">
        <strong>{sessions.length}개 선택</strong>
        <Button size="sm" variant="ghost" label={`조건에 맞는 ${visible.length}개 모두`} tooltip="지금 필터 조건에 맞는 작업을 모두 고릅니다 (더 보기로 접힌 기록 포함)" isDisabled={busy} onClick={onPickAll} />
        {sessions.length > 0 && <Button size="sm" variant="ghost" label="선택 해제" isDisabled={busy} onClick={onClear} />}
        <Button size="sm" variant="ghost" className="bulk-bar-exit" label="끝내기" tooltip="선택 끝내기 (Esc)" isDisabled={busy} onClick={onExit} />
      </div>
      <div className="bulk-bar-row">
        {BULK_ACTIONS.map((action) => {
          const count = sessions.filter(action.eligible).length;
          return (
            <Button
              key={action.id}
              size="sm"
              icon={<Icon name={action.icon} size={14} />}
              label={`${action.label} ${count}`}
              tooltip={count ? `고른 작업 중 ${count}개에 적용됩니다` : '고른 작업 중 해당하는 작업이 없습니다'}
              isDisabled={busy || count === 0}
              onClick={() => run(action)}
            />
          );
        })}
        {busy && <span className="form-hint" role="status">처리 중…</span>}
      </div>
    </div>
  );
}

// 트리 위 고정 구역 (지금 실행 중 · 검토 필요). 행에는 소속 분야를 함께 보여줌
function QuickSection({ section, ctx }) {
  const { sessions, limit, flat, openOnShow } = section;
  // openOnShow: 접힘을 저장하지 않아 보일 때(마운트)마다 펼친 채로 시작 (최근 작업 보기)
  const [storedCollapsed, setStoredCollapsed] = useStoredState(`sidebar:section:${section.id}`, false);
  const [shownCollapsed, setShownCollapsed] = useState(false);
  const [collapsed, setCollapsed] = openOnShow ? [shownCollapsed, setShownCollapsed] : [storedCollapsed, setStoredCollapsed];
  const [expanded, setExpanded] = useState(false);
  // flat: 하위 작업도 부모 아래로 옮기지 않고 받은 순서 그대로 한 줄씩 (↳ 표시)
  const roots = flat ? sessions.map((session) => ({ session, subtasks: [] })) : nestSubtasks(sessions);
  const shown = !limit || expanded ? roots : roots.filter((root, index) => index < limit || idsOf(root).includes(ctx.selectedSessionId));
  const listId = `sidebar-section-${section.scope ?? ''}-${section.id}`;
  return (
    <section className={`session-group quick-section quick-section-${section.id}`}>
      <h3>
        <GroupToggle open={!collapsed} label={section.title} controls={listId} onToggle={() => setCollapsed(!collapsed)} style={SECTION_HEAD_STYLE} />
        <span className="count">{sessions.length}</span>
      </h3>
      <div id={listId} hidden={collapsed}>
        {shown.map((root) => <SessionBranch key={root.session.id} {...root} ctx={ctx} showWhere />)}
        {limit && roots.length > limit && (
          <Button size="sm" variant="ghost" className="more-records" label={expanded ? '접기' : `${roots.length - shown.length}개 더 보기`} onClick={() => setExpanded(!expanded)} />
        )}
      </div>
    </section>
  );
}

// headerAction: 머리글 오른쪽에 덧붙일 단추 (담당 트리의 `담당 선택`)
function SessionGroup({ group, ctx, forceOpen = false, filtering = false, command, headerAction = null }) {
  const { selectedSessionId, unseenIds } = ctx;
  const { sessions } = group;
  const [autoCollapsed, setCollapsed] = useAutoCollapse(sessions.some(isInProgress), command);
  const [recordsOpen, setRecordsOpen] = useStoredState(`records-open:${group.id}`, false);
  const collapsed = autoCollapsed && !forceOpen;

  // 완료 처리·보관 기록은 최근 몇 개만 보이고 나머지는 '더 보기'. 고른 작업·안 읽은 결과는 항상 보임. 검색·필터 중에는 모두 보임
  // 하위 작업은 부모 행에 묶여 다니며, 하위 작업 중 하나라도 진행 중이거나 고른·안 읽은 작업이면 부모도 기록으로 숨기지 않음
  const roots = nestSubtasks(sessions);
  const keepsRoot = (root) => idsOf(root).some((id) => id === selectedSessionId || unseenIds.has(id));
  const isRecordRoot = (root) => isRecord(root.session) && root.subtasks.every(isRecord);
  const records = roots.filter(isRecordRoot);
  const keptRecords = new Set([...records.slice(0, RECORD_LIMIT), ...records.filter(keepsRoot)]);
  const showAllRecords = recordsOpen || forceOpen || filtering;
  const shown = showAllRecords ? roots : roots.filter((root) => !isRecordRoot(root) || keptRecords.has(root));
  const hiddenRecords = roots.length - shown.length;

  const listId = `session-group-${group.id}`;
  return (
    <section className="session-group">
      <h3>
        <GroupToggle open={!collapsed} label={group.title} controls={listId} tooltip={group.hint} onToggle={() => setCollapsed(!collapsed)} />
        <span className="count" title="미완료 / 전체 작업">{sessions.filter(session => !session.closed && !session.archived).length}/{sessions.length}</span><StatusCounts sessions={sessions} unseenIds={unseenIds} />
        <span className="group-actions">
          {group.bulkComplete && <BulkComplete sessions={sessions.filter((session) => session.status === 'completed' && !session.closed && !session.archived && !session.subtasksActive)} />}
          {headerAction}
        </span>
      </h3>
      <div id={listId} hidden={collapsed}>
        {sessions.length === 0 && <p className="session-group-empty">없음</p>}
        {shown.map((root) => <SessionBranch key={root.session.id} {...root} ctx={ctx} />)}
        {hiddenRecords > 0 && <Button size="sm" variant="ghost" className="more-records" label={`기록 ${hiddenRecords}개 더 보기`} onClick={() => setRecordsOpen(true)} />}
        {recordsOpen && !forceOpen && !filtering && records.length > RECORD_LIMIT && <Button size="sm" variant="ghost" className="more-records" label="기록 접기" onClick={() => setRecordsOpen(false)} />}
      </div>
    </section>
  );
}

// 부모 작업 행 + 그 아래 들여쓴 하위 작업 행. 접어도 하위 작업을 고른 중이면 펼쳐 보임
function SessionBranch({ session, subtasks, ctx, showWhere = false }) {
  const [collapsed, setCollapsed] = useStoredState(`subtasks-collapsed:${session.id}`, false);
  if (!subtasks.length) return <SessionRow session={session} ctx={ctx} showWhere={showWhere} />;
  const open = !collapsed || subtasks.some((subtask) => subtask.id === ctx.selectedSessionId);
  const fold = {
    open,
    total: subtasks.length,
    done: subtasks.filter((subtask) => subtask.closed || subtask.status === 'completed').length,
    toggle: () => setCollapsed(open),
  };
  const listId = `subtasks-${session.id}`;
  return (
    <>
      <SessionRow session={session} ctx={ctx} showWhere={showWhere} fold={fold} />
      {open
        ? <div id={listId} className="subtask-list" role="group" aria-label={`${session.title} 하위 작업`}>
          {subtasks.map((subtask) => <SessionRow key={subtask.id} session={subtask} ctx={ctx} nested />)}
        </div>
        : <Button size="sm" variant="ghost" className="more-records subtask-more" icon={<Icon name="chevronRight" size={14} />} label={`하위 작업 ${subtasks.length}개 펼치기`} aria-expanded={false} onClick={fold.toggle}>
          하위 작업 {subtasks.length}개 <StatusCounts sessions={subtasks} unseenIds={ctx.unseenIds} />
        </Button>}
    </>
  );
}

// 변경량(서버 summarize 의 changeStat = 작업 기록의 파일 수정 집계, 변경 파일 탭과 같은 기준)
const changeStatText = (stat) => stat && `변경 파일 ${stat.files}개${stat.added + stat.removed > 0 ? ` · +${stat.added} −${stat.removed}줄` : ''}${stat.partial ? ' (일부 파일은 줄 수 모름)' : ''}`;

// 변경량 미니 막대: 길이는 줄 수의 로그 비율(1000줄 이상이면 가득), 초록 추가·빨강 삭제. 줄 수를 모르면 빈 막대
function ChangeBar({ stat }) {
  if (!stat) return null;
  const total = stat.added + stat.removed;
  const fill = total ? Math.min(1, Math.log10(total + 1) / 3) * 100 : 0;
  return (
    <span className="session-change-bar" aria-hidden="true">
      {total > 0 && <span className="added" style={{ width: `${(fill * stat.added) / total}%` }} />}
      {total > 0 && <span className="removed" style={{ width: `${(fill * stat.removed) / total}%` }} />}
    </span>
  );
}

// 작업 행(두 줄): 왼쪽 분야 색 띠 + 상태 모양 + 제목·배지 / 진행단계·보조 정보. 마우스를 올리거나 포커스하면 고정·완료·보관 단추(Astryx IconButton),
// 우클릭·Shift+F10·메뉴 키면 같은 동작 + 제목 복사 메뉴(Astryx ContextMenu, 바깥 누름·Esc 닫기와 포커스 복귀는 ContextMenu 가 맡음)
// fold: 하위 작업이 있는 부모 행의 접기 상태, nested: 부모 아래 들여쓴 하위 작업 행
function SessionRow({ session, ctx, showWhere = false, fold = null, nested = false }) {
  const { selectedSessionId, unseenIds, onSelect, queueInfo, categories, now, actions, query, showProject, sessionsById, selectMode, picked, togglePick, finishedIds } = ctx;
  const parentTitle = session.parentId ? sessionsById.get(session.parentId)?.title ?? '(지운 작업)' : '';
  const selected = session.id === selectedSessionId;
  const isPicked = selectMode && picked.has(session.id);
  const progress = session.checklist?.length ? checklistProgress(session.checklist) : null;
  const project = projectOf(session);
  const where = categoryPath({ id: session.category, label: categoryLabel(categories, categoryOf(session)) });
  // 호버 단추와 우클릭 메뉴가 같은 목록을 씀 (메뉴에는 끝에 제목 복사)
  const rowActions = [
    fold && { id: 'fold', label: fold.open ? '하위 작업 접기' : '하위 작업 펼치기', icon: fold.open ? 'chevronDown' : 'chevronRight', run: fold.toggle, expanded: fold.open },
    { id: 'pin', label: session.pinned ? '고정 해제' : '목록 위에 고정', hint: session.pinned ? '고정 해제 (P)' : '목록 위에 고정 (P)', icon: 'pin', run: actions.togglePin, pressed: Boolean(session.pinned) },
    canComplete(session) && { id: 'complete', label: '완료 처리', icon: 'check', run: actions.complete },
    canReopen(session) && { id: 'reopen', label: '완료 처리 취소', icon: 'undo', run: actions.reopen },
    canHold(session) && { id: 'hold', label: '보류', hint: '보류 (나중에 보류한 순서대로)', icon: 'pause', run: actions.hold },
    isHeld(session) && { id: 'unhold', label: '보류 해제', icon: 'play', run: actions.unhold },
    canArchive(session) && { id: 'archive', label: session.archived ? '보관 해제' : '보관', icon: 'archive', run: actions.toggleArchive },
  ].filter(Boolean);
  const menuItems = [
    ...rowActions.map((action) => ({ id: action.id, label: action.label, icon: <Icon name={action.icon} size={16} />, onClick: () => action.run(session) })),
    { type: 'divider' },
    { id: 'copy', label: '제목 복사', icon: <Icon name="copy" size={16} />, onClick: () => actions.copyTitle(session) },
  ];
  const row = (
    <div className="session-row">
      <button
        className={`session-item session-item-two-line tone-${toneOf(session)} ${selected ? 'selected' : ''} ${isPicked ? 'picked' : ''} ${finishedIds?.has(session.id) ? 'just-finished' : ''}`}
        style={{ '--category-color': sessionCategoryColor(categories, session) }}
        data-session-id={session.id}
        onClick={() => (selectMode ? togglePick(session.id) : onSelect(session.id))}
        aria-current={selected ? 'page' : undefined}
        aria-pressed={selectMode ? isPicked : undefined}
        title={[
          session.title,
          parentTitle && `상위 작업: ${parentTitle}`,
          fold && `하위 작업 ${fold.done}/${fold.total} 완료`,
          [...new Set([stageLabel(session), session.subtasksActive ? `하위 작업 ${session.subtasksActive}개 진행 중` : STATUS_LABELS[session.status]])].join(' · '),
          `${providerLabel(session.provider)} · ${formatRelative(session.updatedAt, now)} 갱신`,
          progress?.total && `체크리스트 ${progress.done}/${progress.total}`,
          changeStatText(session.changeStat),
          project,
          residentName(categories, categoryOf(session)),
          queueInfo(session),
          '우클릭(Shift+F10): 고정·완료 처리·보류·보관 · P: 고정',
        ].filter(Boolean).join('\n')}
      >
        {/* 두 줄 행. 1줄: 상태 모양 + 제목 + 오른쪽 배지(실패·승인 요청·테스트?·하위 작업·체크리스트)
            2줄: 진행단계 · 분야 · AI · 시각 + 변경량·프로젝트. 끝난 작업은 응답 대기·완료 대기로 나눠 보이고, 응답 대기와 실패·중단·선행 실패는 단계 색으로 표시 */}
        <span className="session-lead">
          {selectMode && <span className="session-pick" aria-hidden="true">{isPicked ? '☑' : '☐'}</span>}
          <StatusShape session={session} />
        </span>
        <span className="session-title">
          {unseenIds.has(session.id) && <StatusDot className="session-unseen" variant="warning" label="안 읽은 결과" />}
          {session.pinned && <span className="pin-mark" role="img" aria-label="고정됨"><Icon name="pin" size={12} /></span>}
          {/* 허브 관리 작업은 '허브' 대신 진행단계 배지 (2026-11-13, 2줄째 단계 글자는 생략). 응답 대기는 노란색 */}
          {session.hubTask && <Badge className="hub-badge" variant={waitKindOf(session) === 'reply' ? 'warning' : 'purple'} label={stageLabel(session)} title={`허브 관리 작업 · 진행단계 ${stageLabel(session)}`} />}
          {parentTitle && !nested && <span className="subtask-mark" aria-label="하위 작업">↳</span>}
          <Highlight text={session.title} query={query} />
        </span>
        <span className="session-badges">
          {!session.closed && !session.archived && PROBLEM_STATUSES.has(session.status) && (
            <Badge className="session-attention" variant={session.status === 'stopped' ? 'warning' : 'error'} icon={<Icon name="warning" size={12} />} label={STATUS_LABELS[session.status]} />
          )}
          {awaitsApproval(session) && <Badge className="session-attention" variant="warning" label="승인 요청" title="작업 화면에서 허용·거부" />}
          {session.untestedLogic && !session.closed && <Badge variant="warning" label="테스트?" title={`테스트·확인 근거 없이 로직 파일 ${session.untestedLogic.count}개가 바뀌었습니다 (결과 탭 점검 참고)`} />}
          {fold && <span className={`session-subtasks ${fold.done === fold.total ? 'session-progress-done' : ''}`} aria-label={`하위 작업 ${fold.done}/${fold.total} 완료`}>⤷{fold.done}/{fold.total}</span>}
          {progress?.total > 0 && <span className={`session-progress ${progress.done === progress.total ? 'session-progress-done' : ''}`}>{progress.done}/{progress.total}</span>}
        </span>
        <span className="session-sub">
          {!session.hubTask && (
            <span className={`session-stage session-meta-part ${waitKindOf(session) === 'reply' ? 'status status-waiting' : PROBLEM_STATUSES.has(session.status) ? `status status-${session.status}` : ''} ${session.status === 'running' ? 'stage-running' : ''}`}>
              {stageLabel(session)}
            </span>
          )}
          {showWhere && <span className="session-where session-meta-part">{where.child || where.parent}</span>}
          <span className="session-meta-part">{providerLabel(session.provider)}</span>
          <span className="session-time session-meta-part">{formatRelativeShort(session.updatedAt, now)}</span>
          <span className="session-sub-end">
            <ChangeBar stat={session.changeStat} />
            {showProject && <span className="project-tag" style={{ '--tag-hue': hueOf(project) }} aria-label={`프로젝트 ${folderName(project)}`}>{(folderName(project)[0] ?? '?').toUpperCase()}</span>}
          </span>
        </span>
      </button>
      <div className="row-actions">
        {rowActions.map((action) => (
          <IconButton
            key={action.id}
            size="sm"
            variant="ghost"
            icon={<Icon name={action.icon} size={16} />}
            label={action.label}
            tooltip={action.hint ?? action.label}
            aria-pressed={action.pressed}
            aria-expanded={action.expanded}
            onClick={(event) => { event.stopPropagation(); action.run(session); }}
          />
        ))}
      </div>
    </div>
  );
  return <ContextMenu items={menuItems} size="sm" label={`${session.title} 작업 메뉴`}>{row}</ContextMenu>;
}
