import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/HStack';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Link } from '@astryxdesign/core/Link';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { ToastViewport, useToast } from '@astryxdesign/core/Toast';
import * as api from './api.js';
import { CommandPalette } from './CommandPalette.jsx';
import { ShortcutHelp } from './ShortcutHelp.jsx';
import { UpdateNotice } from './UpdateNotice.jsx';
import { rankByUsage, recordUsage, usageIdOfPaletteAction } from './shortcutUsage.js';
import { bindingIdForEvent, bindingIdOf, effectiveShortcuts } from './customShortcuts.js';
import { focusLater, isTypingTarget, runPublishedAction, usePublishedActionList } from './sessionActions.js';
import { StaleServerBanner, useServerRestart, useStaleServerCode } from './ServerRestart.jsx';
import { groupHubConversations } from '../../shared/hub-conversations.js';
import { NewSessionForm, newTaskDraftProject } from './NewSessionForm.jsx';
import { ProjectSettingsDialog } from './ProjectSettings.jsx';
import { SessionView, queueHoldKey, isLogAltKey } from './SessionView.jsx';
import { Sidebar, byReviewOrder, sectionOrderIds } from './Sidebar.jsx';
import { SettingsPage, StatsPage } from './StatsPage.jsx';
import { MdViewerPage } from './MdViewerPage.jsx';
import { HomePage } from './HomePage.jsx';
import { AltKeyHints, RailButton } from './ui2.jsx';
import { Icon } from './icons.jsx';
import { FileChangeView, WorkPanel, WorkPanelCollapsed } from './WorkPanel.jsx';
import { isReviewNeeded, isRunningNow, markSubtaskWait } from '../../shared/workflow.js';
import { PENDING_STATUSES, STATUS_LABELS, appendEvents, createEventSync, orderedProjects, projectLabel, projectOf, readAutoOpenResult, requestResultView, useStoredState } from './util.js';

// 화면 이름 기본값 (설정 appTitle 이 있으면 그 값, server/index.js DEFAULT_APP_TITLE 과 같게)
const APP_TITLE = 'AgentHubPG';
// 지난 허브 관리 대화를 묶어 보이는 분야 id (server/yulgang.js HUB_LEGACY_CATEGORY 와 같게)
const HUB_LEGACY_CATEGORY = 'hub-legacy';
const INITIAL_VIEW = window.history.state?.agenthubView ?? null;
// styles.css 의 --sidebar-width·--work-panel-width 기본값과 같게 유지
const SIDEBAR_WIDTH = 330;
const WORK_PANEL_WIDTH = 320;
const EMPTY_SETTINGS = { projectPaths: [], defaultProjectPath: null, projects: {}, maxConcurrent: 2, oneTaskPerProject: true, prompts: [], categories: [], shortcuts: {} };

// 탭 파비콘(SVG): 기본 아이콘 + 확인할 것이 있으면 오른쪽 위 빨간 숫자 배지, 실행 중이면 오른쪽 아래 파란 점
function setFavicon(running, attention) {
  const badge = attention
    ? `<circle cx="23" cy="9" r="9" fill="#e5534b"/><text x="23" y="13" font-size="${attention > 9 ? 10 : 13}" font-family="sans-serif" font-weight="700" text-anchor="middle" fill="#fff">${attention > 9 ? '9+' : attention}</text>`
    : '';
  const dot = running ? '<circle cx="25" cy="25" r="6" fill="#4c9aff" stroke="#1b1f27" stroke-width="2"/>' : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#2d4a7a"/><text x="${attention ? 12 : 16}" y="23" font-size="18" font-family="sans-serif" font-weight="700" text-anchor="middle" fill="#fff">Y</text>${badge}${dot}</svg>`;
  let link = document.querySelector('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.type = 'image/svg+xml';
  link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

// 작업 완료 알림음. 파일 없이 짧은 두 음을 합성
function playDoneSound() {
  try {
    const context = new AudioContext();
    [[660, 0], [880, 0.15]].forEach(([frequency, offset]) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.15, context.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + offset + 0.25);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(context.currentTime + offset);
      oscillator.stop(context.currentTime + offset + 0.25);
    });
    setTimeout(() => context.close(), 1000);
  } catch {
    // 소리 재생이 막힌 환경은 무시
  }
}

export default function App() {
  const [providers, setProviders] = useState([]);
  const [sessionSummaries, setSessionSummaries] = useState([]);
  const [initialLoad, setInitialLoad] = useState({ loading: true, error: '' });
  // 새로고침하면 브라우저 기록에 남은 마지막 화면(작업·허브·통계)으로 다시 열림
  const [selectedSessionId, setSelectedSessionId] = useState(() => INITIAL_VIEW?.sessionId ?? null);
  const [selectedSession, setSelectedSession] = useState(null);
  const [sessionLoadError, setSessionLoadError] = useState('');
  const [newTaskPrefill, setNewTaskPrefill] = useState(null);
  const [connected, setConnected] = useState(true);
  // 끝났지만 아직 열어보지 않은 작업. 목록 점·탭 제목 숫자로 표시
  const [unseenIds, setUnseenIds] = useState(() => new Set());
  // 실행 중에 입력한 추가 지시. 세션 id → 메시지, 끝나는 즉시 자동 전송
  const [queuedMessages, setQueuedMessages] = useStoredState(QUEUE_STORAGE_KEY, {});
  const [notifyPermission, setNotifyPermission] = useState(() => ('Notification' in window ? Notification.permission : 'unsupported'));
  const [showNotifyPrompt, setShowNotifyPrompt] = useState(false);
  const [notifyPromptDismissed, setNotifyPromptDismissed] = useStoredState('notifyPromptDismissed', false);
  const [sidebarCollapsed, setSidebarCollapsed] = useStoredState('sidebarCollapsed', false);
  const [settings, setSettings] = useState(EMPTY_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  // 프로젝트 작업 공간. 고르면 목록이 그 프로젝트로 좁혀지고 새 작업 기본 경로가 됨
  const [workspace, setWorkspace] = useStoredState('workspace', '');
  // 'home' 이면 홈, 'stats' 면 통계, 'settings' 면 설정 화면. 처음 열면(복원할 화면 없음) 홈
  const [page, setPage] = useState(() => (INITIAL_VIEW ? INITIAL_VIEW.page ?? null : 'home'));
  const [projectSettingsPath, setProjectSettingsPath] = useState(null);
  // 오른쪽 작업 패널(프로젝트를 고르면 표시)에서 고른 변경 파일. 있으면 가운데에 변경 내용·의도를 보여줌
  const [selectedFile, setSelectedFile] = useState(null);
  const [workPanelCollapsed, setWorkPanelCollapsed] = useStoredState('workPanelCollapsed', false);
  const [narrowScreen, setNarrowScreen] = useState(() => window.matchMedia('(max-width: 1000px)').matches);
  const [narrowPanelOpen, setNarrowPanelOpen] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 1000px)');
    const update = () => {
      setNarrowScreen(media.matches);
      setNarrowPanelOpen(false);
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const panelCollapsed = narrowScreen ? !narrowPanelOpen : workPanelCollapsed;
  const setPanelCollapsed = (collapsed) => {
    if (narrowScreen) setNarrowPanelOpen(!collapsed);
    else setWorkPanelCollapsed(collapsed);
  };
  // 끌어서 바꾼 사이드바·작업 패널 폭 (px, 좁은 화면에서는 CSS 가 고정 폭을 씀)
  const [sidebarWidth, setSidebarWidth] = useStoredState('sidebarWidth', SIDEBAR_WIDTH);
  const [workPanelWidth, setWorkPanelWidth] = useStoredState('workPanelWidth', WORK_PANEL_WIDTH);

  const selectedSessionIdRef = useRef(null);
  const restoredViewCheckedRef = useRef(false);
  selectedSessionIdRef.current = selectedSessionId;
  // 마지막으로 연 작업 (완료 시 자동 이동 `follow` 의 대상)
  const lastWatchedIdRef = useRef(null);
  const statusByIdRef = useRef(new Map());
  const flushingIdsRef = useRef(new Set());
  // 조회 응답과 실시간 변경을 합치기 위한 상태 (목록·열린 세션)
  const sessionsRequestRef = useRef(0);
  const pendingSummariesRef = useRef(null);
  const selectedSyncRef = useRef(createEventSync());
  const pendingSelectedSummaryRef = useRef(null);
  // 목록 제목 검색창 포커스 요청 (명령 팔레트의 '목록에서 제목 필터'). 사이드바를 펼친 뒤 검색창이 그려지면 Sidebar 가 처리하고 0 으로 되돌림
  const [searchFocusRequest, setSearchFocusRequest] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const sessionActions = usePublishedActionList();
  // 화면 안 완료 알림 (Astryx 토스트, DoneToasts 가 띄우는 함수를 넣어 둠). 열기로 그 작업으로 이동, 실패·중단은 닫을 때까지 남김
  const showDoneToastRef = useRef(null);
  // 사이드바에 보이는 작업 순서 (목록의 이전·다음 작업·다음 안 읽은 결과 이동용). Sidebar 가 그릴 때마다 채움
  const sidebarOrderRef = useRef([]);
  const sidebarActiveOrderRef = useRef([]);
  // 한 번만 등록하는 단축키 처리에서 쓰는 최신 값: 실제 단축키(기본값 + 팔레트에서 바꾼 값), 그 키가 실행할 동작 목록, 목록 이동
  const shortcutsRef = useRef({});
  const paletteActionsRef = useRef([]);
  const moveSelectionRef = useRef(() => false);

  const loadSessions = async () => {
    // 조회 중에 온 요약 변경은 응답보다 최신이므로 응답 위에 다시 적용. 겹친 조회는 마지막 것만 반영
    const requestId = ++sessionsRequestRef.current;
    pendingSummariesRef.current = new Map();
    try {
      const [loadedProviders, loadedSessions, loadedSettings] = await Promise.all([api.fetchProviders(), api.fetchSessions(), api.fetchSettings()]);
      if (requestId !== sessionsRequestRef.current) return;
      const pendingSummaries = pendingSummariesRef.current;
      pendingSummariesRef.current = null;
      const merged = loadedSessions
        .filter((session) => !pendingSummaries.get(session.id)?.deleted)
        .map((session) => pendingSummaries.get(session.id)?.summary ?? session);
      for (const [sessionId, pending] of pendingSummaries) {
        if (pending.summary && !merged.some((session) => session.id === sessionId)) merged.unshift(pending.summary);
      }
      // 새로고침으로 복원한 작업이 그사이 지워졌으면 새 작업 화면으로 (첫 조회 때만 확인)
      if (!restoredViewCheckedRef.current) {
        restoredViewCheckedRef.current = true;
        const restoredId = selectedSessionIdRef.current;
        if (restoredId && !merged.some((session) => session.id === restoredId)) {
          window.history.replaceState({ agenthubView: { sessionId: null, page: null } }, '');
          setSelectedSessionId(null);
        }
      }
      setProviders(loadedProviders);
      setSessionSummaries(merged);
      setSettings({ ...EMPTY_SETTINGS, ...loadedSettings });
      setSettingsLoaded(true);
      // 화면에 반영한 병합 결과 기준. 조회 응답 기준이면 조회 중 완료된 작업이 running 으로 되돌아가 알림이 반복됨
      statusByIdRef.current = new Map(merged.map((session) => [session.id, session.status]));
      setInitialLoad({ loading: false, error: '' });
    } catch (error) {
      if (requestId !== sessionsRequestRef.current) return;
      pendingSummariesRef.current = null;
      setInitialLoad({ loading: false, error: error.message });
    }
  };

  // 열린 세션 조회 중에 온 이벤트는 버리지 않고 응답과 순번 기준으로 합침
  // 상태·체크리스트·비용 같은 요약 변경도 조회 중에 오면 응답보다 최신이므로 응답 위에 덮어씀
  const loadSelectedSession = (sessionId) => {
    setSessionLoadError('');
    const requestId = selectedSyncRef.current.begin();
    pendingSelectedSummaryRef.current = null;
    api.fetchSession(sessionId)
      .then((session) => {
        if (session.id !== selectedSessionIdRef.current || !selectedSyncRef.current.isLatest(requestId)) return;
        const summary = pendingSelectedSummaryRef.current;
        pendingSelectedSummaryRef.current = null;
        setSelectedSession({ ...session, ...summary, events: selectedSyncRef.current.finish(session.events) });
      })
      .catch((error) => {
        if (sessionId !== selectedSessionIdRef.current || !selectedSyncRef.current.isLatest(requestId)) return;
        const buffered = selectedSyncRef.current.fail();
        setSelectedSession((previous) => previous && { ...previous, events: appendEvents(previous.events, buffered) });
        setSessionLoadError(error.message);
      });
  };

  useEffect(() => {
    loadSessions();
    const unsubscribe = api.subscribe((message) => {
      if (message.type === 'session') {
        notifyIfFinished(message.session);
        pendingSummariesRef.current?.set(message.session.id, { summary: message.session });
        setSessionSummaries((previous) => upsert(previous, message.session));
        if (message.session.id === selectedSessionIdRef.current) {
          pendingSelectedSummaryRef.current = { ...pendingSelectedSummaryRef.current, ...message.session };
          setSelectedSession((previous) => previous && { ...previous, ...message.session });
        }
      } else if (message.type === 'event' && message.sessionId === selectedSessionIdRef.current) {
        if (selectedSyncRef.current.buffer(message.event)) return;
        setSelectedSession((previous) => previous && { ...previous, events: appendEvents(previous.events, [message.event]) });
      } else if (message.type === 'sessionDeleted') {
        pendingSummariesRef.current?.set(message.sessionId, { deleted: true });
        setSessionSummaries((previous) => previous.filter((session) => session.id !== message.sessionId));
        if (message.sessionId === selectedSessionIdRef.current) setSelectedSessionId(null);
      }
    });
    // 끊긴 동안 놓친 이벤트가 있으므로 재연결되면 목록과 열린 세션을 다시 조회
    const unsubscribeConnection = api.subscribeConnection(({ connected: isConnected, reconnected }) => {
      setConnected(isConnected);
      if (reconnected) {
        loadSessions();
        if (selectedSessionIdRef.current) loadSelectedSession(selectedSessionIdRef.current);
      }
    });
    return () => {
      unsubscribe();
      unsubscribeConnection();
    };
  }, []);

  const markSeen = (sessionId) => setUnseenIds((previous) => {
    if (!previous.has(sessionId)) return previous;
    const next = new Set(previous);
    next.delete(sessionId);
    return next;
  });

  useEffect(() => {
    setSelectedSession(null);
    setSessionLoadError('');
    setSelectedFile(null);
    if (selectedSessionId) {
      lastWatchedIdRef.current = selectedSessionId;
      loadSelectedSession(selectedSessionId);
      markSeen(selectedSessionId);
    }
  }, [selectedSessionId]);

  // 다른 탭에 있다 돌아오면 보고 있던 작업은 확인한 것으로 처리
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      if (selectedSessionIdRef.current) markSeen(selectedSessionIdRef.current);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // 단축키: 팔레트 동작의 Alt 키(기본값 Alt+P 명령 팔레트, Alt+N 새 작업, Alt+B 빌드 + 서버 재시작, Alt+U 다음 검토 필요 작업 등 customShortcuts.js 의 DEFAULT_SHORTCUTS,
  // 팔레트에서 바꾼 값이 있으면 그것), 고정 키: Alt+↑↓ 목록의 이전·다음 작업, ? 단축키 도움말, 입력창에서 Esc 로 포커스 해제
  // 한글 입력 상태에서는 event.key 가 한글이 되므로 키 위치(event.code)로 판별
  useEffect(() => {
    const handleKeyDown = (event) => {
      // 로그 이동 키(Alt+Home 등)는 로그가 아직 없거나 창이 열려 있어도 브라우저 기본 동작(홈페이지 열기 등)을 막음. 이동은 SessionView 의 EventLog 가 처리
      if (isLogAltKey(event)) {
        event.preventDefault();
        return;
      }
      // 한글 조합 중, 이미 다른 곳에서 처리한 키, 대화상자(변경 파일·설정·확인 창·팔레트)가 열려 있으면 무시
      if (event.isComposing || event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      const modifier = event.ctrlKey || event.metaKey;
      if (event.key === 'Escape' && !event.altKey && !modifier && event.target instanceof HTMLTextAreaElement) {
        event.target.blur();
        return;
      }
      if (event.code === 'Slash' && event.shiftKey && !event.altKey && !modifier && !isTypingTarget(event.target)) {
        event.preventDefault();
        recordUsage('help', 'key');
        setHelpOpen(true);
        return;
      }
      if (!event.altKey || modifier) return;
      if ((event.code === 'ArrowUp' || event.code === 'ArrowDown') && !event.shiftKey) {
        event.preventDefault();
        const step = event.code === 'ArrowUp' ? -1 : 1;
        const moved = moveSelectionRef.current(step);
        if (moved !== false) recordUsage('move', 'key');
        return;
      }
      // 지금 화면에 없는 동작이어도 키는 막음 (Alt+E 가 브라우저 메뉴를 여는 것을 방지)
      const boundId = bindingIdForEvent(event, shortcutsRef.current);
      if (!boundId) return;
      event.preventDefault();
      const action = paletteActionsRef.current.find((candidate) => bindingIdOf(candidate.id) === boundId);
      if (action) {
        action.run();
        recordUsage(usageIdOfPaletteAction(action.id), 'key');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // 화면 이동을 브라우저 기록에 남겨 뒤로·앞으로(마우스 뒤로 버튼 포함)로 이전 화면에 돌아감
  // 뒤로 가기로 복원한 화면은 history.state 와 같아 새로 쌓이지 않음. 지워진 작업이면 새 작업 화면으로 바꿔 기록
  useEffect(() => {
    const view = { sessionId: selectedSessionId, page };
    const current = window.history.state?.agenthubView;
    if (!current) window.history.replaceState({ agenthubView: view }, '');
    else if (current.sessionId !== view.sessionId || current.page !== view.page) {
      window.history.pushState({ agenthubView: view }, '');
    }
  }, [selectedSessionId, page]);
  useEffect(() => {
    const handlePopState = (event) => {
      const popped = event.state?.agenthubView;
      if (!popped) return;
      const exists = !popped.sessionId || statusByIdRef.current.has(popped.sessionId);
      const view = exists ? popped : { ...popped, sessionId: null };
      if (!exists) window.history.replaceState({ agenthubView: view }, '');
      setNewTaskPrefill(null);
      setPage(view.page);
      setSelectedSessionId(view.sessionId);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // 설정 화면의 화면 크기. 모든 크기가 px 라 zoom 으로 화면 전체 배율을 바꿈
  // 확대하면 화면 높이·폭(--vh·--vw)을 창 크기 ÷ 배율 px 로 맞춰 레이아웃이 창 밖으로 넘치지 않게 함
  const [uiZoom, setUiZoom] = useStoredState('uiZoom', 1);
  useEffect(() => {
    const root = document.documentElement.style;
    const apply = () => {
      root.zoom = uiZoom === 1 ? '' : String(uiZoom);
      root.setProperty('--vh', uiZoom === 1 ? '100vh' : `${window.innerHeight / uiZoom}px`);
      root.setProperty('--vw', uiZoom === 1 ? '100vw' : `${window.innerWidth / uiZoom}px`);
    };
    apply();
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, [uiZoom]);
  // 설정 화면의 글 양. 간결(기본)이면 보조 안내(.verbose-only·빈 화면 설명)를 숨김
  const [uiDensity, setUiDensity] = useStoredState('uiDensity', 'compact');
  useEffect(() => {
    document.documentElement.classList.toggle('density-compact', uiDensity === 'compact');
  }, [uiDensity]);
  // 화면 테마(Astryx·미드나이트·클래식)와 화면 밀도(촘촘·보통·편안). <html> 의 data-hub-theme·data-ui-density 로 styles.css 토큰 값을 바꿈
  // (data-theme 은 Astryx Theme 이 dark/light 로 쓰므로 허브 테마는 다른 속성)
  // 저장 키를 예전 uiTheme 에서 hubTheme 로 바꿔, 미드나이트·클래식을 저장해 둔 사용자도 한 번은 Astryx 로 시작 (설정에서 다시 고를 수 있음)
  const [uiTheme, setUiTheme] = useStoredState('hubTheme', 'astryx');
  const [uiSpacing, setUiSpacing] = useStoredState('uiSpacing', 'normal');
  useEffect(() => {
    document.documentElement.dataset.hubTheme = uiTheme;
  }, [uiTheme]);
  useEffect(() => {
    document.documentElement.dataset.uiDensity = uiSpacing;
  }, [uiSpacing]);

  // 실행이 끝난 세션의 대기 지시 자동 전송
  useEffect(() => {
    // 목록을 받기 전에는 세션 존재 여부를 판단할 수 없음
    if (initialLoad.loading || initialLoad.error) return;
    for (const sessionId of Object.keys(queuedMessages)) {
      const session = sessionSummaries.find((candidate) => candidate.id === sessionId);
      if (!session) {
        setQueuedMessages(({ [sessionId]: removed, ...rest }) => rest);
        continue;
      }
      // 아직 시작 전인 작업은 서버가 메시지를 받지 않으므로 시작해 끝날 때까지 보관
      // 허브 AI 끼리 주고받는 중(relay)에도 서버가 메시지를 받지 않으므로 끝날 때까지 보관
      if (session.status === 'running' || session.relay || PENDING_STATUSES.has(session.status) || flushingIdsRef.current.has(sessionId)) continue;
      // 화면에서 자동 전송을 끈 지시는 사용자가 `지금 보내기` 로 보냄
      if (localStorage.getItem(queueHoldKey(sessionId)) === 'true') continue;
      flushingIdsRef.current.add(sessionId);
      flushQueuedMessage(session, setQueuedMessages).finally(() => flushingIdsRef.current.delete(sessionId));
    }
  }, [sessionSummaries, queuedMessages, initialLoad]);

  // running → 종료 상태 전환 시 알림. 보고 있는 화면이 아니면 '확인 안 함' 으로 표시
  function notifyIfFinished(session) {
    const previousStatus = statusByIdRef.current.get(session.id);
    statusByIdRef.current.set(session.id, session.status);
    if (previousStatus !== 'running' || session.status === 'running') return;
    let isOnScreen = session.id === selectedSessionIdRef.current;
    // 완료 시 자동 이동 (설정). 직접 중단한 작업·지난 허브 대화는 제외하고, 입력 중이거나 확인 창이 떠 있으면 탭 전환·스크롤·이동 모두 하지 않음
    // follow 는 작업을 보고 있지 않을 때 마지막으로 보던 작업으로 옮김
    const autoOpen = readAutoOpenResult();
    const userBusy = isTypingTarget(document.activeElement) || Boolean(document.querySelector('[aria-modal="true"]'));
    if (autoOpen !== 'off' && session.kind === 'single' && session.status !== 'stopped' && document.visibilityState === 'visible' && !userBusy) {
      const canFollow = autoOpen === 'follow' && !isOnScreen && !selectedSessionIdRef.current
        && lastWatchedIdRef.current === session.id;
      if (canFollow) {
        selectSessionRef.current(session.id);
        isOnScreen = true;
      }
      if (isOnScreen) requestResultView(session.id);
    }
    const isViewing = isOnScreen && document.visibilityState === 'visible';
    if (!isViewing) setUnseenIds((previous) => new Set(previous).add(session.id));
    // 다른 화면을 보는 중이면 화면 안에도 알림 (탭이 숨겨져 있으면 브라우저 알림이 대신함)
    if (!isOnScreen && document.visibilityState === 'visible') {
      showDoneToastRef.current?.({ sessionId: session.id, title: session.title, status: session.status });
    }
    // 설정 화면에서 켠 완료 소리. 구독 시점의 값이 아니라 최신 값을 읽도록 저장소에서 직접 확인
    if (localStorage.getItem('notifySound') === 'true') playDoneSound();
    if (!('Notification' in window)) return;
    // 권한은 실행 버튼을 누를 때가 아니라 첫 작업이 끝난 시점에 화면 안에서 물어봄
    if (Notification.permission === 'default') setShowNotifyPrompt(true);
    if (isViewing || Notification.permission !== 'granted') return;
    const notification = new Notification(`${STATUS_LABELS[session.status]} · ${session.title}`, {
      body: `${session.provider} 작업이 끝났습니다.`,
      tag: session.id,
    });
    notification.onclick = () => {
      window.focus();
      selectSessionRef.current(session.id);
      notification.close();
    };
  }

  // 지난 허브 대화도 일반 작업처럼 가운데 화면에서 엶 (같은 묶음의 상대 AI 기록을 합쳐 보여 줌)
  const selectSession = (sessionId) => {
    setPage(null);
    setNewTaskPrefill(null);
    setSelectedSessionId(sessionId);
  };
  // 화면 전체가 같은 설정을 공유. 바꿀 부분만 넘기면 서버에 전체를 저장. 실패하면 예외
  // 담당 목록(categories)은 그걸 고칠 때만 보냄: 서버는 받은 목록에 없는 상주 프로필 파일을 지우므로(server/residents.js syncCategories)
  // 다른 탭·서버가 만든 새 상주를 낡은 목록으로 지우지 않게
  const saveSettings = async (patch) => {
    const { categories: _categories, ...current } = settings;
    const saved = await api.saveSettings({ ...current, ...patch });
    setSettings({ ...EMPTY_SETTINGS, ...saved });
    // Codex 모델 ID 를 바꾸면 선택지도 다시 받음
    if (patch.codexModelIds) setProviders(await api.fetchProviders());
    return saved;
  };
  // 서버가 설정 밖에서 바꾼 값(새 상주 프로필 등)을 다시 받음. 낡은 분야 목록으로 저장해 새 프로필 파일이 지워지지 않게
  const reloadSettings = () => api.fetchSettings().then((loaded) => setSettings({ ...EMPTY_SETTINGS, ...loaded })).catch(() => {});
  // name: 'home'·'mdviewer'(MD 뷰어)·'stats'(통계)·'settings'(설정)
  const openPage = (name) => {
    setSelectedSessionId(null);
    setPage(name);
  };
  const openHome = () => openPage('home');
  const openMdViewer = () => openPage('mdviewer');
  const openStats = () => openPage('stats');
  const openSettings = () => {
    reloadSettings();
    openPage('settings');
  };
  // 다른 탭에서 새 상주를 만들었을 수 있으므로 이 창으로 돌아오면 설정(담당 목록)을 다시 받음
  useEffect(() => {
    window.addEventListener('focus', reloadSettings);
    return () => window.removeEventListener('focus', reloadSettings);
  }, []);
  const selectSessionRef = useRef(selectSession);
  selectSessionRef.current = selectSession;
  // 하위 작업이 대기·실행 중인 부모는 검토 필요가 아니라 대기로 표시 (홈·사이드바·팔레트·다음 검토 필요 작업 공통)
  const taskSummaries = markSubtaskWait(sessionSummaries);
  // 검토 필요 작업 id (`다음 검토 필요 작업` 대상): 실행 중이 아니고 완료 처리·보관 전인 실행 종료·확인 대기·실패·중단·안 읽음 작업 (사이드바 `검토 필요` 와 같은 기준)
  // 지난 허브 관리 대화는 제외 (기록 보기만)
  // 순서는 사이드바 `검토 필요` 구역에 보이는 그대로 (승인 요청 먼저 → 최근 갱신 순, 하위 작업은 부모 아래). 고른 프로젝트 작업이 먼저, 다른 프로젝트 작업은 그 뒤
  const reviewSessions = taskSummaries
    .filter((session) => session.kind !== 'hub' && session.kind !== 'overview' && isReviewNeeded(session, unseenIds.has(session.id)))
    .sort(byReviewOrder);
  const inWorkspace = (session) => !workspace || projectOf(session) === workspace;
  const reviewTaskIds = [...sectionOrderIds(reviewSessions.filter(inWorkspace)), ...sectionOrderIds(reviewSessions.filter((session) => !inWorkspace(session)))];
  // 브라우저 탭 상태 배지: 다른 탭에 있어도 보이게 제목·파비콘에 실행 중 작업 수와 확인할 것(검토 필요 작업) 수
  const runningTaskCount = taskSummaries.filter((session) => session.kind === 'single' && isRunningNow(session)).length;
  const attentionCount = reviewTaskIds.length;
  useEffect(() => {
    const badge = [runningTaskCount && `▶${runningTaskCount}`, attentionCount && `확인 ${attentionCount}`].filter(Boolean).join(' · ');
    const appTitle = settings.appTitle || APP_TITLE;
    document.title = badge ? `${badge} — ${appTitle}` : appTitle;
    setFavicon(runningTaskCount, attentionCount);
  }, [runningTaskCount, attentionCount, settings.appTitle]);
  // 검토 필요 목록에서 지금 작업 바로 아래를 엶 (목록 밖 화면이면 맨 위부터, 끝에서 처음으로 이어짐). 갈 곳이 없으면 false
  // `완료 처리하고 다음` 은 완료 전 렌더의 목록으로 불려 지금 작업 위치를 기준으로 다음을 찾음
  const openNextUnseen = () => {
    const target = reviewTaskIds[(reviewTaskIds.indexOf(selectedSessionId) + 1) % reviewTaskIds.length];
    if (!target || target === selectedSessionId) return false;
    selectSession(target);
    return true;
  };
  // 사이드바 고정 구역 순서(지금 실행 중 → 대기)상 지금 작업 다음(step=1)·이전(step=-1)의 실행 중·대기 작업 (검증·수정 턴, 준비 중 포함. 확인 대기·끝난 작업 제외). 끝에서 반대쪽 끝으로 이어짐
  // 하위 작업이 진행 중인 부모(subtasksActive, 사이드바·홈에서 `대기`)도 포함
  const openAdjacentActive = (step) => {
    const order = sidebarActiveOrderRef.current;
    if (!order.length) return false;
    const index = order.indexOf(selectedSessionId);
    // 진행 중이 아닌 작업·목록에 없는 화면(새 작업·홈·허브)은 처음(다음)·끝(이전)에서 시작
    const target = index === -1 ? order[step > 0 ? 0 : order.length - 1] : order[(index + step + order.length) % order.length];
    if (target === selectedSessionId) return false;
    selectSession(target);
    return true;
  };
  // 이동했으면 true, 목록이 비었거나 이미 끝이라 그대로면 false (단축키 사용 횟수에 넣지 않기 위함)
  const moveSelection = (step) => {
    const order = sidebarOrderRef.current;
    if (!order.length) return false;
    const index = order.indexOf(selectedSessionId);
    const next = index === -1 ? (step > 0 ? 0 : order.length - 1) : Math.min(order.length - 1, Math.max(0, index + step));
    if (order[next] === selectedSessionId) return false;
    selectSession(order[next]);
    return true;
  };
  const toggleSidebar = () => setSidebarCollapsed((previous) => !previous);
  // 입력창으로 이동: 현재 작업 화면이 있으면 그 입력창, 아니면(새 작업·홈·허브) 화면의 첫 입력창
  const focusPrompt = () => {
    if (runPublishedAction('focus-input')) return;
    focusLater(() => document.querySelector('.main textarea:not([disabled])')?.focus());
  };
  moveSelectionRef.current = moveSelection;

  // 빌드 + 서버 재시작 (왼쪽 아이콘 줄·Alt+B·팔레트)과 `재시작해야 적용` 배너. 실행 중인 작업이 시작·끝날 때마다 바뀐 서버 코드를 다시 확인
  const serverRestart = useServerRestart();
  const staleServerCode = useStaleServerCode(sessionSummaries.filter((session) => session.status === 'running').map((session) => session.id).sort().join(','));
  const handleCreated = (session) => {
    statusByIdRef.current.set(session.id, session.status);
    setSessionSummaries((previous) => upsert(previous, session));
    setNewTaskPrefill(null);
    setSelectedSessionId(session.id);
    // 실행하면서 자동 등록된 경로를 목록에 반영
    api.fetchSettings().then((loaded) => setSettings({ ...EMPTY_SETTINGS, ...loaded })).catch(() => {});
  };
  const copyToNewTask = (prefill) => {
    setPage(null);
    setSelectedSessionId(null);
    setNewTaskPrefill({ ...prefill, nonce: Date.now() });
  };
  const enableNotifications = async () => {
    setShowNotifyPrompt(false);
    if (!('Notification' in window)) return;
    setNotifyPermission(await Notification.requestPermission());
  };
  const notifyTitle = {
    granted: '작업 완료 알림 켜짐',
    default: '작업 완료 알림 켜기',
    denied: '알림이 차단됨: 주소창 왼쪽 사이트 정보 아이콘 → 알림 → 허용',
    unsupported: '이 브라우저는 알림을 지원하지 않음',
  }[notifyPermission];
  const setQueuedMessage = (sessionId, message) => setQueuedMessages(({ [sessionId]: previous, ...rest }) => (message ? { ...rest, [sessionId]: message } : rest));

  // 지난 허브 관리 대화(Claude·Codex 짝)는 묶음마다 한 항목으로 AgentHubPG 프로젝트의 `허브 / 지난 허브 대화` 분류에 넣음
  // (2026-11-13 허브 관리 대화 화면을 없애 모두 기록 보기만. 과거 기록으로 보이게 closed 로 표시, 상대 AI 기록은 열 때 합쳐 보여 줌)
  const legacyHub = useMemo(() => {
    const entries = [];
    const peerById = new Map();
    for (const group of groupHubConversations(sessionSummaries.filter((session) => session.kind === 'hub'), { includeCurrent: true })) {
      const main = group.sessions.claude ?? group.sessions.codex;
      const peer = main === group.sessions.claude ? group.sessions.codex : null;
      if (!main) continue;
      entries.push({ ...main, category: HUB_LEGACY_CATEGORY, closed: true });
      if (peer) peerById.set(main.id, peer);
    }
    return { entries, peerById };
  }, [sessionSummaries]);
  // 이전 종합 질의 기록은 목록에서 제외
  const topLevelSessions = [...taskSummaries.filter((session) => session.kind !== 'hub' && session.kind !== 'overview'), ...legacyHub.entries];

  const closeFile = () => setSelectedFile(null);
  // 작업을 고르거나 프로젝트를 고르면 오른쪽 작업 패널을 띄움 (통계·설정 화면, 지난 허브 대화 제외)
  const selectedTask = selectedSession && selectedSession.id === selectedSessionId
    && selectedSession.kind !== 'hub' && selectedSession.kind !== 'overview' ? selectedSession : null;
  const showWorkPanel = Boolean(workspace || selectedTask) && !page;
  // 패널이 사라지면 파일 보기도 함께 닫힘
  const viewingFile = showWorkPanel ? selectedFile : null;

  const renderMain = () => {
    if (selectedSessionId) {
      if (sessionLoadError) {
        return <LoadProblem message={`작업을 불러오지 못했습니다: ${sessionLoadError}`} onRetry={() => loadSelectedSession(selectedSessionId)} />;
      }
      if (!selectedSession) return <p className="loading-text" role="status">불러오는 중…</p>;
      // 파일을 보는 동안 작업 화면은 숨기기만 해 스크롤·입력 상태를 유지
      return (
        <>
          {viewingFile && (
            <FileChangeView
              key={`${selectedSession.id}:${viewingFile.path}`}
              session={selectedSession}
              file={viewingFile}
              onClose={closeFile}
              onSelectSession={selectSession}
            />
          )}
          <div className="main-pane" hidden={Boolean(viewingFile)}>
            <SessionView
              key={selectedSession.id}
              session={selectedSession}
              allSessions={sessionSummaries}
              categories={settings.categories}
              maxConcurrent={settings.maxConcurrent}
              providers={providers}
              peerSession={selectedSession.kind === 'hub' ? legacyHub.peerById.get(selectedSession.id) ?? null : null}
              queuedMessage={queuedMessages[selectedSession.id] ?? null}
              onQueue={(message) => setQueuedMessage(selectedSession.id, message)}
              onSelect={selectSession}
              onCopyToNew={copyToNewTask}
              onCreated={handleCreated}
              onDeleted={() => setSelectedSessionId(null)}
              onOpenNextUnseen={reviewTaskIds.some((id) => id !== selectedSession.id) ? openNextUnseen : null}
              onSettingsChanged={reloadSettings}
            />
          </div>
        </>
      );
    }
    if (page === 'home') {
      return (
        <HomePage
          taskComposer={<NewSessionForm quickStart providers={providers} settings={settings} settingsLoaded={settingsLoaded} saveSettings={saveSettings} workspace={workspace} sessions={sessionSummaries} onCreated={handleCreated} />}
          sessions={sessionSummaries}
          categories={settings.categories ?? []}
          workspace={workspace}
          maxConcurrent={settings.maxConcurrent}
          unseenIds={unseenIds}
          onSelect={selectSession}
          onNewTask={() => selectSession(null)}
          onOpenNextUnseen={openNextUnseen}
          reviewCount={reviewTaskIds.length}
          onOpenStats={openStats}
          shortcuts={shortcuts}
        />
      );
    }
    if (page === 'mdviewer') return <MdViewerPage />;
    if (page === 'stats') return <StatsPage sessions={sessionSummaries} categories={settings.categories} shortcuts={shortcuts} onCreated={(session) => { setPage(null); handleCreated(session); }} />;
    if (page === 'settings') return <SettingsPage settings={settings} saveSettings={saveSettings} onSettingsChanged={reloadSettings} uiZoom={uiZoom} onUiZoomChange={setUiZoom} uiDensity={uiDensity} onUiDensityChange={setUiDensity} uiTheme={uiTheme} onUiThemeChange={setUiTheme} uiSpacing={uiSpacing} onUiSpacingChange={setUiSpacing} />;
    return (
      <NewSessionForm
        providers={providers}
        settings={settings}
        settingsLoaded={settingsLoaded}
        saveSettings={saveSettings}
        workspace={workspace}
        sessions={sessionSummaries}
        prefill={newTaskPrefill}
        isFirstUse={!initialLoad.loading && topLevelSessions.length === 0}
        onCreated={handleCreated}
      />
    );
  };

  const paletteProjects = orderedProjects(settings.projectPaths, topLevelSessions);
  // 허브 폴더(settings.hubDir)와 같은 프로젝트 (대소문자 무시)와, 허브를 뺀 맨 위 프로젝트 (사이드바 프로젝트 줄과 같은 순서, 설정에서 바꿈)
  const hubProject = settings.hubDir ? paletteProjects.find((project) => project.toLowerCase() === settings.hubDir.toLowerCase()) ?? settings.hubDir : null;
  const firstOtherProject = paletteProjects.find((project) => project !== hubProject) ?? null;
  const startNewTaskIn = (project) => {
    selectSession(null);
    setWorkspace(project);
    focusLater(() => document.querySelector('.main textarea:not([disabled])')?.focus());
  };
  const paletteActions = [
    // 지금 보고 있는 작업 화면의 동작(완료 처리·중단·다시 시도·대기 지시·결과 복사 등)을 맨 앞에
    ...sessionActions.map((action) => ({ ...action, id: `current:${action.id}` })),
    ...(sessionActions.some((action) => action.id === 'focus-input')
      ? []
      : [{ id: 'focus-prompt', label: '입력창으로 이동', hint: '입력 포커스 요청', run: focusPrompt }]),
    // 팔레트 여는 키도 팔레트에서 바꿀 수 있게 항목으로 둠
    { id: 'palette', label: '명령 팔레트 열기', hint: '단축키 바꾸기', run: () => setPaletteOpen(true) },
    { id: 'help', label: '단축키 도움말', hint: '키보드 단축키 목록', shortcut: '?', run: () => setHelpOpen(true) },
    // 둘 다 고정 프로젝트의 새 작업 입력창만 엶 (startNewTaskIn, 실행은 안 함). Alt+N = 허브를 뺀 맨 위 프로젝트 (그런 프로젝트가 없으면 동작 없음 — 허브 입력창이 열리지 않게)
    // 일반 프로젝트 공간에 쓰던 초안(요청 글·되묻기 질문)이 있으면 그 초안의 프로젝트로 돌아감 (NewSessionForm newTaskDraftProject)
    ...(firstOtherProject ? [{ id: 'new', label: '새 작업 (허브 뺀 맨 위 프로젝트)', hint: firstOtherProject, run: () => startNewTaskIn(newTaskDraftProject() ?? firstOtherProject) }] : []),
    // id 'hub' 는 예전 허브 화면 키의 저장값(settings.shortcuts.hub)을 이어받음
    ...(hubProject ? [{ id: 'hub', label: 'AgentHubPG 새 작업', hint: settings.hubDir, run: () => startNewTaskIn(hubProject) }] : []),
    { id: 'restart', label: '빌드 + 서버 재시작', hint: '화면 빌드 서버 재시작 적용', run: serverRestart.start },
    { id: 'unseen', label: `다음 검토 필요 작업 열기${reviewTaskIds.length ? ` (${reviewTaskIds.length})` : ''}`, hint: '안 읽은 결과', run: openNextUnseen },
    { id: 'active-next', label: '다음 진행 중 작업 열기 (실행 중·대기 작업)', run: () => openAdjacentActive(1) },
    { id: 'active-prev', label: '이전 진행 중 작업 열기 (실행 중·대기 작업)', run: () => openAdjacentActive(-1) },
    { id: 'move', label: '목록의 다음 작업 (이전은 Alt+↑)', shortcut: 'Alt+↓', run: () => moveSelection(1) },
    { id: 'home', label: '홈 (작업 진행 현황) 열기', run: openHome },
    { id: 'mdviewer', label: 'MD 뷰어 열기', hint: '마크다운 파일 미리보기', run: openMdViewer },
    { id: 'stats', label: '통계 열기', run: openStats },
    { id: 'settings', label: '설정 열기', hint: '동시 실행 한도 화면 크기 내 프롬프트 Codex 모델', run: openSettings },
    { id: 'filter', label: '목록에서 제목 필터', hint: '검색', run: () => { setSidebarCollapsed(false); setSearchFocusRequest((previous) => previous + 1); } },
    { id: 'sidebar', label: sidebarCollapsed ? '작업 목록 펼치기' : '작업 목록 접기', run: toggleSidebar },
    ...(showWorkPanel ? [{ id: 'panel', label: panelCollapsed ? '작업 패널 펼치기' : '작업 패널 접기', run: () => setPanelCollapsed(!panelCollapsed) }] : []),
    ...(workspace
      ? [
        { id: 'project-settings', label: `프로젝트 설정 · ${projectLabel(workspace, paletteProjects)}`, hint: workspace, run: () => setProjectSettingsPath(workspace) },
      ]
      : []),
    ...paletteProjects.filter((project) => project !== workspace)
      .map((project) => ({ id: `project:${project}`, label: `프로젝트 전환 · ${projectLabel(project, paletteProjects)}`, hint: project, run: () => setWorkspace(project) })),
  ];

  paletteActionsRef.current = paletteActions;
  const customShortcuts = settings.shortcuts ?? {};
  const shortcuts = effectiveShortcuts(customShortcuts);
  shortcutsRef.current = shortcuts;
  // 버튼 안내에 붙이는 지금 단축키 (키가 없으면 빈 문자열)
  const keyHint = (bindingId) => (shortcuts[bindingId] ? ` (${shortcuts[bindingId]})` : '');
  // combo: 'Alt+X', NO_SHORTCUT(키 없음), null(기본값으로 되돌림)
  const saveCustomShortcut = (bindingId, combo) => {
    const { [bindingId]: removed, ...rest } = settings.shortcuts ?? {};
    return saveSettings({ shortcuts: combo ? { ...rest, [bindingId]: combo } : rest });
  };

  return (
    <div
      className={`layout ${sidebarCollapsed ? 'sidebar-is-collapsed' : ''}`}
      style={{ '--sidebar-width': `${sidebarWidth}px`, '--work-panel-width': `${workPanelWidth}px` }}
    >
      {/* 맨 왼쪽 아이콘 레일: 화면 이동·관리 기능. 작업 목록을 접어도 남음 */}
      <nav className="rail" aria-label="화면 이동">
        <RailButton icon="home" label="홈" tooltip="홈: 진행 현황 장부와 검토 데스크" selected={page === 'home'} onClick={openHome} />
        <RailButton icon="plus" label="새 작업" tooltip={`새 작업${keyHint('new')}`} variant="primary" onClick={() => selectSession(null)} />
        <RailButton
          icon="inbox"
          label={`다음 검토 필요 작업 ${reviewTaskIds.length}개`}
          tooltip={`다음 검토 필요 작업${keyHint('unseen')} · 전체 프로젝트`}
          isDisabled={reviewTaskIds.length === 0}
          onClick={openNextUnseen}
          mark={reviewTaskIds.length > 0 && <Badge variant="warning" label={reviewTaskIds.length > 99 ? '99+' : String(reviewTaskIds.length)} />}
        />
        {/* 빌드 + 서버 재시작 (2026-11-13 허브 관리 대화 화면에서 옮김). 진행 상태·`재시작해야 적용` 배너는 가운데 화면 위 */}
        <RailButton
          icon="refresh"
          label={serverRestart.state === 'building' ? '빌드 중' : serverRestart.state === 'restarting' ? '서버 재시작 중' : '빌드 + 서버 재시작'}
          tooltip={`빌드 + 서버 재시작${keyHint('restart')} · 화면을 빌드하고 성공하면 서버를 다시 시작합니다. 진행 중인 작업이 있으면 먼저 확인합니다`}
          isDisabled={serverRestart.state === 'building' || serverRestart.state === 'restarting'}
          onClick={serverRestart.start}
          mark={staleServerCode.files.length > 0 && <Badge variant="warning" label={String(staleServerCode.files.length)} />}
        />
        <span className="rail-spacer" />
        <RailButton icon="file" label="MD 뷰어" tooltip="MD 뷰어: .md 파일을 끌어다 놓아 목록에 쌓고 미리보기" selected={page === 'mdviewer'} onClick={openMdViewer} />
        <RailButton icon="chart" label="통계" tooltip="프로젝트·AI별 작업·비용 통계" selected={page === 'stats'} onClick={openStats} />
        {/* 알림이 켜져 있으면 눌러도 그대로라 비활성으로 보이지 않게 둠 (차단·미지원만 비활성) */}
        <RailButton
          icon={notifyPermission === 'granted' ? 'bell' : 'bellOff'}
          label={notifyTitle}
          tooltip={notifyTitle}
          isDisabled={notifyPermission === 'denied' || notifyPermission === 'unsupported'}
          onClick={enableNotifications}
        />
        <RailButton icon="gear" label="설정" tooltip="설정: 동시 실행 한도, 완료 소리, 제목 요약, 화면 테마·밀도·크기, Codex 모델 ID, 내 프롬프트" selected={page === 'settings'} onClick={openSettings} />
        <RailButton
          icon={sidebarCollapsed ? 'chevronRight' : 'chevronLeft'}
          label={sidebarCollapsed ? '작업 목록 펼치기' : '작업 목록 접기'}
          tooltip={`${sidebarCollapsed ? '작업 목록 펼치기' : '작업 목록 접기'}${keyHint('sidebar')}`}
          aria-expanded={!sidebarCollapsed}
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
        />
      </nav>
      {!sidebarCollapsed && (
          <aside className="sidebar" aria-label="작업 목록">
            <div className="sidebar-scroll">
              {initialLoad.loading && <p className="loading-text" role="status">목록 불러오는 중…</p>}
              {initialLoad.error && <LoadProblem message={`목록을 불러오지 못했습니다: ${initialLoad.error}`} onRetry={loadSessions} />}
              <Sidebar
                sessions={topLevelSessions}
                selectedSessionId={selectedSessionId}
                unseenIds={unseenIds}
                onSelect={selectSession}
                workspace={workspace}
                onWorkspaceChange={setWorkspace}
                registeredProjects={settings.projectPaths}
                categories={settings.categories}
                onOpenProjectSettings={setProjectSettingsPath}
                searchFocusRequest={searchFocusRequest}
                onSearchFocused={() => setSearchFocusRequest(0)}
                orderRef={sidebarOrderRef}
                activeOrderRef={sidebarActiveOrderRef}
              />
            </div>
          </aside>
      )}
      {!sidebarCollapsed && (
        <ResizeHandle label="작업 목록 폭" side="left" width={sidebarWidth} defaultWidth={SIDEBAR_WIDTH} min={220} max={560} onChange={setSidebarWidth} />
      )}
      <main className="main">
        {!connected && (
          <Banner
            status="warning"
            container="section"
            role="alert"
            title="서버와 연결이 끊겼습니다. 다시 연결하는 중…"
            description="작업은 서버에서 계속 실행되며, 연결되면 화면을 자동으로 다시 불러옵니다."
          />
        )}
        {serverRestart.status}
        <StaleServerBanner stale={staleServerCode} onRestart={serverRestart.start} />
        {showNotifyPrompt && !notifyPromptDismissed && notifyPermission === 'default' && (
          <Banner
            status="info"
            container="section"
            role="status"
            title="작업이 끝났습니다. 다음부터 다른 창을 보고 있어도 끝나면 알려드릴까요?"
            endContent={(
              <HStack gap={2}>
                <Button label="알림 켜기" variant="primary" onClick={enableNotifications} />
                <Button label="괜찮아요" variant="ghost" onClick={() => { setShowNotifyPrompt(false); setNotifyPromptDismissed(true); }} />
              </HStack>
            )}
          />
        )}
        {renderMain()}
      </main>
      {showWorkPanel && !panelCollapsed && (
        <ResizeHandle label="작업 패널 폭" side="right" width={workPanelWidth} defaultWidth={WORK_PANEL_WIDTH} min={240} max={720} onChange={setWorkPanelWidth} />
      )}
      {showWorkPanel && (panelCollapsed
        ? <WorkPanelCollapsed onExpand={() => setPanelCollapsed(false)} />
        : (
          <WorkPanel
            session={selectedTask}
            selectedPath={viewingFile?.path ?? null}
            onSelectFile={setSelectedFile}
            onCollapse={() => setPanelCollapsed(true)}
            onSettingsChanged={reloadSettings}
            onSelectSession={selectSession}
          />
        ))}
      {paletteOpen && (
        <CommandPalette
          actions={rankByUsage(paletteActions).map((action) => ({
            ...action,
            run: () => {
              recordUsage(usageIdOfPaletteAction(action.id), 'palette');
              if (action.id.startsWith('project:')) recordUsage(action.id, 'palette');
              action.run();
            },
          }))}
          shortcuts={shortcuts}
          customShortcuts={customShortcuts}
          onSaveShortcut={saveCustomShortcut}
          onClose={() => setPaletteOpen(false)}
        />
      )}
      {helpOpen && <ShortcutHelp shortcuts={shortcuts} customShortcuts={customShortcuts} actions={paletteActions} onClose={() => setHelpOpen(false)} />}
      <UpdateNotice />
      <AltKeyHints />
      <ToastViewport position="bottomEnd" maxVisible={4}>
        <DoneToasts showRef={showDoneToastRef} onOpen={(sessionId) => selectSessionRef.current(sessionId)} />
      </ToastViewport>
      {projectSettingsPath && (
        <ProjectSettingsDialog
          key={projectSettingsPath}
          projectPath={projectSettingsPath}
          settings={settings}
          providers={providers}
          saveSettings={saveSettings}
          onClose={() => setProjectSettingsPath(null)}
        />
      )}
    </div>
  );
}

const QUEUE_STORAGE_KEY = 'queuedMessages';

// 탭이 여러 개 열려 있어도 한 번만 보내도록 Web Locks 로 직렬화하고,
// 잠금 안에서 저장소를 다시 읽어 이미 다른 탭이 보낸 지시는 건너뜀
function flushQueuedMessage(session, setQueuedMessages) {
  const sessionId = session.id;
  const send = async () => {
    const stored = JSON.parse(localStorage.getItem(QUEUE_STORAGE_KEY) ?? '{}');
    const message = stored[sessionId];
    if (!message) {
      setQueuedMessages(({ [sessionId]: removed, ...rest }) => rest);
      return;
    }
    const { [sessionId]: taken, ...rest } = stored;
    localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(rest));
    try {
      await api.sendMessage(sessionId, message);
      setQueuedMessages(({ [sessionId]: sent, ...others }) => others);
    } catch {
      // 실패하면 대기열에 되돌려 사용자가 확인하도록 둠
      const latest = JSON.parse(localStorage.getItem(QUEUE_STORAGE_KEY) ?? '{}');
      localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify({ ...latest, [sessionId]: message }));
    }
  };
  if (!navigator.locks) return send();
  return navigator.locks.request(`queue:${sessionId}`, { ifAvailable: true }, (lock) => (lock ? send() : undefined));
}

function upsert(sessions, updatedSession) {
  const index = sessions.findIndex((session) => session.id === updatedSession.id);
  if (index === -1) return [updatedSession, ...sessions];
  const next = [...sessions];
  next[index] = updatedSession;
  return next;
}

// 사이드바·작업 패널 폭 조절. 끌거나 ←→(16px)로 바꾸고 두 번 누르면 기본 폭. side 는 손잡이가 붙은 패널 쪽('left'·'right')
function ResizeHandle({ label, side, width, defaultWidth, min, max, onChange }) {
  const [dragging, setDragging] = useState(false);
  const clamp = (value) => Math.round(Math.min(max, Math.max(min, value)));
  const startDrag = (event) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    // 화면 크기(zoom)를 바꿨으면 포인터 이동량(창 px)을 CSS px 로 환산
    const zoom = Number(document.documentElement.style.zoom) || 1;
    setDragging(true);
    const move = (moveEvent) => {
      const delta = (moveEvent.clientX - startX) / zoom;
      onChange(clamp(startWidth + (side === 'left' ? delta : -delta)));
    };
    const stop = () => {
      setDragging(false);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };
  const handleKeyDown = (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const grow = (event.key === 'ArrowRight') === (side === 'left');
    onChange(clamp(width + (grow ? 16 : -16)));
  };
  return (
    <div
      className={`resize-handle ${dragging ? 'dragging' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title={`${label} (끌어서 조절, 두 번 누르면 기본 폭)`}
      onPointerDown={startDrag}
      onDoubleClick={() => onChange(defaultWidth)}
      onKeyDown={handleKeyDown}
    />
  );
}

const TOAST_HIDE_MS = 8000;
const TOAST_DOT = { completed: 'success', failed: 'error', blocked: 'error', stopped: 'warning', waiting: 'accent' };
// 작업 완료 알림: Astryx 토스트(오른쪽 아래, 최대 4개 보임, 같은 작업은 그 자리에서 덮어씀). ToastViewport 안에서 useToast 를 받아 App 에 넘김
// 완료·확인 대기는 8초 뒤 사라지고(마우스·포커스가 있거나 창이 비활성이면 멈춤), 실패·중단은 닫을 때까지 남음
// 토스트 표면이 반전색이라 안쪽은 Astryx 부품·토큰만 씀 (허브 토큰은 :root 에서 고정돼 뒤집히지 않음)
function DoneToasts({ showRef, onOpen }) {
  const showToast = useToast();
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  useEffect(() => {
    showRef.current = ({ sessionId, title, status }) => {
      const label = STATUS_LABELS[status] ?? status;
      showToast({
        uniqueID: sessionId,
        body: `${label} · ${title}`,
        type: status === 'failed' || status === 'blocked' ? 'error' : 'info',
        isAutoHide: status !== 'failed' && status !== 'stopped',
        autoHideDuration: TOAST_HIDE_MS,
        // 제목(링크형 단추, 키보드로도)과 `열기` 모두 작업을 엶. `열기` 는 눈에 보이는 안내라 탭 순서·화면 읽기에서 빼 제목과 겹치지 않게 함
        renderContent: ({ dismiss }) => {
          const open = () => { dismiss(); openRef.current(sessionId); };
          return (
            <div className="done-toast">
              <StatusDot variant={TOAST_DOT[status] ?? 'neutral'} label={label} />
              <div className="done-toast-text">
                <span className="done-toast-status">{label}</span>
                <Link className="done-toast-title" color="primary" size="sm" display="block" maxLines={2} tooltip={`${title}\n이 작업 열기`} onClick={open}>{title}</Link>
              </div>
              <Button size="sm" variant="secondary" label="열기" tabIndex={-1} aria-hidden="true" onClick={open} />
              <IconButton size="sm" variant="ghost" icon={<Icon name="close" size={14} />} label="알림 닫기" tooltip="닫기" onClick={dismiss} />
            </div>
          );
        },
      });
    };
    return () => { showRef.current = null; };
  }, [showToast]);
  return null;
}

function LoadProblem({ message, onRetry }) {
  return (
    <Banner
      className="load-problem"
      status="error"
      role="alert"
      title={message}
      description="서버가 꺼져 있으면 start.bat 으로 다시 실행하세요."
      endContent={<Button label="다시 시도" variant="secondary" onClick={onRetry} />}
    />
  );
}
