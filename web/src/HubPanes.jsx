import React, { useEffect, useRef, useState } from 'react';
import * as api from './api.js';
import { ADD_MODEL_VALUE, ModelSelect } from './ModelSelect.jsx';
import { HubStart } from './NewSessionForm.jsx';
import { SessionView, useConfirm } from './SessionView.jsx';
import { effectiveShortcuts } from './customShortcuts.js';
import { usePublishedActions } from './sessionActions.js';
import { TitleRow } from './Usage.jsx';
import { HubViewContext, relayPreview, scrollPaneTo } from './HubTurns.jsx';
import { appendEvents, createEventSync, formatTokens, providerLabel as providerLabelOf, useStoredState } from './util.js';
import { groupHubConversations } from '../../shared/hub-conversations.js';

// 읽기 설정 (보기 메뉴). 값은 CSS 변수로 허브 화면에 적용 (ui2-hub.css)
const FONT_SIZES = { small: ['작게', '13px'], normal: ['보통', ''], large: ['크게', '15.5px'], xlarge: ['아주 크게', '17px'] };
const LINE_HEIGHTS = { tight: ['좁게', '1.45'], normal: ['보통', ''], loose: ['넓게', '1.9'] };
const MEASURES = { narrow: ['좁게 (64자)', '64ch'], normal: ['보통 (78자)', ''], wide: ['넓게 (100자)', '100ch'], full: ['구역 전체', 'none'] };
const DEFAULT_VIEW = { fontSize: 'normal', lineHeight: 'normal', measure: 'normal', resultsOnly: false, merged: false };
// 왼쪽 구역 비율 (오른쪽은 나머지). 끌어서 조절, 두 번 누르면 반반
const SPLIT_MIN = 0.2;
const SPLIT_MAX = 0.8;
const WIDE_SPLIT = 0.75;
const clampSplit = (value) => Math.round(Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, value)) * 100) / 100;

// 응답 중 경과 시간 (이 칸만 1초마다 다시 그림)
function Elapsed({ since }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  return <span className="hub-progress-elapsed">{seconds >= 60 ? `${Math.floor(seconds / 60)}분 ` : ''}{seconds % 60}초</span>;
}

// 대화가 이만큼 길어지면 새 대화를 권장. 매 호출마다 맥락 전체가 다시 처리되어 사용량이 커짐
const LONG_CONTEXT_TOKENS = 80_000;
const LONG_CONVERSATION_TURNS = 12;
// 맥락 크기가 없는 예전 Codex 기록은 마지막 응답 한 턴의 입력 합계(턴 안 모든 호출)로 대신 판단하므로 기준을 따로 둠
const LONG_CODEX_INPUT_TOKENS = 400_000;
const isLongConversation = (session) => (session?.contextTokens ?? 0) >= LONG_CONTEXT_TOKENS
  || (!session?.contextTokens && (session?.lastInputTokens ?? 0) >= LONG_CODEX_INPUT_TOKENS)
  || (session?.turnCount ?? 0) >= LONG_CONVERSATION_TURNS;

// 세션 하나를 불러오고 실시간으로 이어 받음. 재연결되면 다시 조회
function useLiveSession(sessionId) {
  const [session, setSession] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  // 조회 실패 후 사용자가 '다시 시도' 할 수 있게 현재 조회 함수를 보관
  const loadRef = useRef(null);
  useEffect(() => {
    setSession(null);
    setErrorMessage('');
    if (!sessionId) return undefined;
    let active = true;
    // 조회 중에 온 이벤트·요약 변경을 버리지 않고 응답과 합침. 재연결 재조회도 같은 방식
    const sync = createEventSync();
    let pendingSummary = null;
    const load = () => {
      const requestId = sync.begin();
      pendingSummary = null;
      api.fetchSession(sessionId)
        .then((loadedSession) => {
          if (!active || !sync.isLatest(requestId)) return;
          const summary = pendingSummary;
          pendingSummary = null;
          setErrorMessage('');
          setSession({ ...loadedSession, ...summary, events: sync.finish(loadedSession.events) });
        })
        .catch((error) => {
          if (!active || !sync.isLatest(requestId)) return;
          const buffered = sync.fail();
          setSession((previous) => previous && { ...previous, events: appendEvents(previous.events, buffered) });
          setErrorMessage(error.message);
        });
    };
    loadRef.current = load;
    load();
    const unsubscribe = api.subscribe((message) => {
      if (message.type === 'session' && message.session.id === sessionId) {
        // 조회 중 변경된 요약(상태 등)은 응답보다 최신이므로 응답 뒤에 덮어씀
        pendingSummary = { ...pendingSummary, ...message.session };
        setSession((previous) => previous && { ...previous, ...message.session });
      } else if (message.type === 'event' && message.sessionId === sessionId && !sync.buffer(message.event)) {
        setSession((previous) => previous && { ...previous, events: appendEvents(previous.events, [message.event]) });
      }
    });
    const unsubscribeConnection = api.subscribeConnection(({ reconnected }) => reconnected && load());
    return () => {
      active = false;
      loadRef.current = null;
      unsubscribe();
      unsubscribeConnection();
    };
  }, [sessionId]);
  return { session, errorMessage, retry: () => loadRef.current?.() };
}

// 빌드 후 서버 재시작 버튼과 진행 상태. 진행 중인 작업이 있으면 목록을 보여주고 중단하고 진행할지 묻는다
// 재시작 뒤 다시 연결되면 새로 빌드된 화면을 받도록 페이지를 새로고침 (입력 초안은 브라우저에 저장되어 남음)
// keyHint: 버튼 안내에 붙일 지금 단축키 (예: ' (Alt+Shift+R)')
function useServerRestart(keyHint = '') {
  // '' | 'building' | 'restarting' | 'failed'
  const [state, setState] = useState('');
  const [output, setOutput] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [confirmDialog, confirm] = useConfirm();
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    const unsubscribe = api.subscribe((message) => {
      if (message.type !== 'restart') return;
      setState(message.state);
      setOutput(message.output ?? '');
    });
    const unsubscribeConnection = api.subscribeConnection(({ reconnected }) => {
      if (reconnected && stateRef.current === 'restarting') location.reload();
    });
    return () => {
      unsubscribe();
      unsubscribeConnection();
    };
  }, []);

  // 확인 창·요청 처리 중에 단축키나 버튼이 다시 시작 흐름을 열지 않도록 막음
  const startingRef = useRef(false);
  const start = async () => {
    if (startingRef.current || stateRef.current === 'building' || stateRef.current === 'restarting') return;
    startingRef.current = true;
    try {
      await startRestart();
    } finally {
      startingRef.current = false;
    }
  };
  const startRestart = async () => {
    setErrorMessage('');
    const confirmed = await confirm({
      title: '빌드 후 서버 재시작',
      message: '화면을 새로 빌드하고, 성공하면 서버를 다시 시작해 server/·web/src/ 변경을 모두 적용합니다. 다시 연결되면 페이지를 새로고침합니다. 빌드가 실패하면 지금 서버를 그대로 둡니다.',
      confirmLabel: '빌드하고 재시작',
    });
    if (!confirmed) return;
    try {
      await api.restartServer(false);
    } catch (error) {
      const running = error.data?.running;
      if (!running) return setErrorMessage(error.message);
      const names = running.slice(0, 5).map((session) => session.title || '(제목 없음)').join(', ');
      const more = running.length > 5 ? ` 외 ${running.length - 5}개` : '';
      const proceed = await confirm({
        title: `진행 중인 작업 ${running.length}개`,
        message: `재시작하면 다음 작업이 중단됩니다: ${names}${more}. 중단된 작업은 재시작 후 다시 시도할 수 있습니다. 그래도 진행할까요?`,
        confirmLabel: '중단하고 재시작',
        danger: true,
      });
      if (!proceed) return;
      try {
        await api.restartServer(true);
      } catch (retryError) {
        setErrorMessage(retryError.message);
      }
    }
  };

  const busy = state === 'building' || state === 'restarting';
  const button = (
    <button className="hub-restart-button" onClick={start} disabled={busy} title={`화면을 빌드하고 성공하면 서버를 다시 시작합니다. 진행 중인 작업이 있으면 먼저 확인합니다${keyHint}`}>
      {state === 'building' ? '빌드 중…' : state === 'restarting' ? '재시작 중…' : '빌드 + 서버 재시작'}
    </button>
  );
  const status = (
    <>
      {confirmDialog}
      {errorMessage && <p className="error-inline" role="alert">{errorMessage}</p>}
      {state === 'building' && <p className="hub-restart-status" role="status">화면 빌드 중 · 성공하면 서버를 재시작합니다</p>}
      {state === 'restarting' && <p className="hub-restart-status" role="status">서버 재시작 중 · 다시 연결되면 페이지를 새로고침합니다</p>}
      {state === 'failed' && (
        <div className="hub-restart-status error-inline" role="alert">
          빌드 실패로 재시작하지 않았습니다. 지금 서버는 그대로 동작합니다
          <button onClick={() => setState('')}>닫기</button>
          {output && <pre>{output}</pre>}
        </div>
      )}
    </>
  );
  return [button, status, start];
}

// 허브 관리 대화: Claude·Codex 대화를 좌우 구역으로 나란히 표시
// 두 AI 가 주고받는 요청·검토 피드백은 양쪽 로그에 모두 남아 사용자가 그대로 볼 수 있음
// onVisibleChange(providerId, sessionId|null): 각 구역이 실제로 화면에 보여주는 대화를 App 에 알림 (완료 알림 판단용)
export function HubPanes({ providers, hubSessions, allSessions, settings, saveSettings, maxConcurrent, queuedMessages, onQueue, onSeen, onVisibleChange, unseenIds, focus }) {
  const [errorMessage, setErrorMessage] = useState('');
  const currentOf = (providerId) => hubSessions.find((session) => session.provider === providerId && !session.retired) ?? null;
  const conversations = groupHubConversations(hubSessions);
  const [selectedConversationId, setSelectedConversationId] = useState(null);
  const selectedConversation = conversations.find((conversation) => conversation.id === selectedConversationId);
  const viewingPast = Boolean(selectedConversation);
  const shownOf = (providerId) => viewingPast ? selectedConversation.sessions[providerId] ?? null : currentOf(providerId);
  const currentIds = providers.map((provider) => currentOf(provider.id)?.id ?? '').join(':');
  useEffect(() => setSelectedConversationId(null), [currentIds]);
  // focus 요청이 오면 그 지난 대화를 엶
  useEffect(() => {
    if (focus) {
      setSelectedConversationId(conversations.find((conversation) => conversation.sessions[focus.providerId]?.id === focus.sessionId)?.id ?? null);
    }
  }, [focus?.nonce]);
  // 단축키(기본 Alt+C 목록 열기 — 팔레트에서 바꿀 수 있음, Alt+↑↓ 이전·다음 대화): 목록 맨 위(현재 대화) 다음이 가장 최근 지난 대화
  const shortcuts = effectiveShortcuts(settings.shortcuts);
  const keyHint = (bindingId) => (shortcuts[bindingId] ? ` (${shortcuts[bindingId]})` : '');
  const pickerRef = useRef(null);
  const conversationIds = ['', ...conversations.map((conversation) => conversation.id)];
  const moveConversation = (step) => {
    const index = Math.max(0, conversationIds.indexOf(selectedConversationId ?? ''));
    const next = Math.min(conversationIds.length - 1, Math.max(0, index + step));
    if (next !== index) setSelectedConversationId(conversationIds[next] || null);
  };
  const openPicker = () => {
    const picker = pickerRef.current;
    if (!picker) return;
    picker.focus();
    try { picker.showPicker?.(); } catch { /* 열 수 없는 상황이면 포커스만 */ }
  };
  const [restartButton, restartStatus, restartServer] = useServerRestart(keyHint('hub-restart'));
  // 주고받기 흐름선: 구역마다 받은 relay 기록을 모아 시각순으로 번호를 매김
  const [relayMarks, setRelayMarks] = useState({});
  const updateRelayMarks = (providerId, marks) => setRelayMarks((previous) => ({ ...previous, [providerId]: marks }));
  const flowMarks = Object.values(relayMarks).flat().sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  // 상단 진행 줄: 구역마다 응답 중·주고받기 상태를 알려 옴
  const [paneStatuses, setPaneStatuses] = useState({});
  const updatePaneStatus = (providerId, status) => setPaneStatuses((previous) => ({ ...previous, [providerId]: status }));
  const [view, setView] = useStoredState('hub:view', DEFAULT_VIEW);
  const viewOf = { ...DEFAULT_VIEW, ...view };
  const changeView = (patch) => setView((previous) => ({ ...DEFAULT_VIEW, ...previous, ...patch }));
  const [split, setSplit] = useStoredState('hub:split', 0.5);
  const panesRef = useRef(null);
  // 합쳐 보기: 왼쪽 구역 하나에 두 AI 기록을 시간순으로 (입력은 왼쪽 AI 로)
  const merged = viewOf.merged && providers.length === 2;
  const shownProviders = merged ? providers.slice(0, 1) : providers;
  const startSplitDrag = (pointerEvent) => {
    const panes = panesRef.current;
    if (!panes) return;
    pointerEvent.preventDefault();
    const rect = panes.getBoundingClientRect();
    const move = (moveEvent) => setSplit(clampSplit((moveEvent.clientX - rect.left) / rect.width));
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };
  const widen = (slot) => {
    const target = slot === 0 ? WIDE_SPLIT : 1 - WIDE_SPLIT;
    setSplit(Math.abs(split - target) < 0.01 ? 0.5 : target);
  };
  const viewStyle = {
    ...(FONT_SIZES[viewOf.fontSize]?.[1] && { '--hub-fs': FONT_SIZES[viewOf.fontSize][1] }),
    ...(LINE_HEIGHTS[viewOf.lineHeight]?.[1] && { '--hub-lh': LINE_HEIGHTS[viewOf.lineHeight][1] }),
    ...(MEASURES[viewOf.measure]?.[1] && { '--hub-measure': MEASURES[viewOf.measure][1] }),
  };
  // 합쳐 보기로 구역이 없는 AI 는 목록 요약(상태·주고받기)으로 표시 (경과 시간은 기록을 불러온 구역만)
  const statusOf = (provider) => {
    if (shownProviders.includes(provider)) return paneStatuses[provider.id];
    const summary = shownOf(provider.id);
    return summary && { running: summary.status === 'running', relay: summary.relay ?? null, since: null };
  };
  const activeStatuses = providers.map((provider) => ({ provider, status: statusOf(provider) }))
    .filter(({ status }) => status && (status.running || status.relay));
  usePublishedActions('hub-conversations', [
    { id: 'hub-conversation-picker', label: '허브 대화 선택 목록 열기', hint: '허브 관리 대화 지난 대화 선택', run: openPicker },
    { id: 'hub-conversation-older', label: '허브: 더 이전 대화 보기', shortcut: 'Alt+↓', run: () => moveConversation(1) },
    { id: 'hub-conversation-newer', label: '허브: 더 최근 대화 보기', shortcut: 'Alt+↑', run: () => moveConversation(-1) },
    { id: 'hub-restart', label: '빌드 + 서버 재시작', hint: '허브 화면 빌드 서버 재시작', run: () => restartServer() },
  ]);
  const currents = providers.map((provider) => currentOf(provider.id)).filter(Boolean);
  const currentTitles = [...new Set(currents.map((session) => session.title).filter((title) => title && !title.startsWith('허브 관리 대화')))];
  const isLong = currents.some(isLongConversation);
  // Claude·Codex 를 함께 지난 대화로 보관하고 빈 새 대화를 바로 만듦
  const startNewConversation = async () => {
    setErrorMessage('');
    try {
      await api.resetHubSession(providers[0].id);
      setSelectedConversationId(null);
    } catch (error) {
      setErrorMessage(error.message);
    }
  };
  const toggleAutoReview = async (enabled) => {
    setErrorMessage('');
    try {
      await saveSettings({ hubAutoReview: enabled });
    } catch (error) {
      setErrorMessage(error.message);
    }
  };

  return (
    <HubViewContext.Provider value={{ resultsOnly: viewOf.resultsOnly }}>
    <div className="hub-panes-view" style={viewStyle}>
      <div className="hub-panes-header">
        <TitleRow
          actions={(
            <span className="hub-header-actions">
              {providers.length > 0 && (
                <button
                  className={`hub-new-conversation ${isLong ? 'hub-new-conversation-suggested' : ''}`}
                  onClick={() => startNewConversation()}
                  title="Claude·Codex 의 지금 대화를 함께 지난 대화로 보관하고 빈 새 대화를 바로 만듦 (응답 중인 대화는 멈추지 않고 지난 대화에서 계속 진행)"
                >
                  + 새 대화
                </button>
              )}
              <label className="checkbox-label hub-auto-review" title="한 AI 가 파일을 고치고 답을 마치면, 상대 AI 가 맥락 없는 일회성 대화로 변경을 확인·검증해 피드백하고 원래 AI 가 반영합니다 (사용자 메시지 1번당 자동 검토 최대 5회, 전체 주고받기 최대 5회)">
                <input type="checkbox" checked={settings.hubAutoReview !== false} onChange={(event) => toggleAutoReview(event.target.checked)} />
                구현 후 자동 상호 검토
              </label>
              <label className="checkbox-label" title="지시·최종 답·주고받은 메시지·오류만 보이고 작업 과정·중간 설명·단계 안내는 숨깁니다 (검색 중에는 전체)">
                <input type="checkbox" checked={viewOf.resultsOnly} onChange={(event) => changeView({ resultsOnly: event.target.checked })} />
                결과만 보기
              </label>
              <details className="hub-view-menu">
                <summary title="글자 크기·줄간격·본문 폭·합쳐 보기">보기</summary>
                <div className="hub-view-menu-body">
                  <label>글자 크기
                    <select value={viewOf.fontSize} onChange={(event) => changeView({ fontSize: event.target.value })}>
                      {Object.entries(FONT_SIZES).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                  </label>
                  <label>줄간격
                    <select value={viewOf.lineHeight} onChange={(event) => changeView({ lineHeight: event.target.value })}>
                      {Object.entries(LINE_HEIGHTS).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                  </label>
                  <label>본문 폭
                    <select value={viewOf.measure} onChange={(event) => changeView({ measure: event.target.value })}>
                      {Object.entries(MEASURES).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                  </label>
                  {providers.length === 2 && (
                    <label className="checkbox-label" title={`${providers[0].label} 구역 하나에 두 AI 의 기록을 시간순으로 합쳐 보여줍니다. 입력은 ${providers[0].label} 로 갑니다`}>
                      <input type="checkbox" checked={viewOf.merged} onChange={(event) => changeView({ merged: event.target.checked })} />
                      두 AI 합쳐 보기
                    </label>
                  )}
                  <button type="button" onClick={() => setSplit(0.5)} disabled={split === 0.5 || merged}>구역 반반으로</button>
                </div>
              </details>
              {restartButton}
            </span>
          )}
        >
          허브 관리 대화 · {providers.map((provider) => provider.label).join(' ⇄ ')}
        </TitleRow>
        <label className="hub-conversation-picker">
          대화 선택{keyHint('hub-conversation-picker')}
          <select ref={pickerRef} value={selectedConversation?.id ?? ''} onChange={(event) => setSelectedConversationId(event.target.value || null)} aria-label="Claude·Codex 대화 함께 열기">
            <option value="">{currentTitles.join(' / ') || '새 대화'}</option>
            {conversations.map((conversation) => {
              const members = Object.values(conversation.sessions);
              const titles = [...new Set(members.map((session) => session.title).filter((title) => title && !title.startsWith('허브 관리 대화')))];
              const missing = providers.filter((provider) => !conversation.sessions[provider.id]).map((provider) => provider.label);
              return (
                <option key={conversation.id} value={conversation.id}>
                  {members.some((session) => session.status === 'running') ? '● 응답 중 · ' : ''}
                  {members.some((session) => unseenIds.has(session.id)) ? '● 새 답변 · ' : ''}
                  {new Date(conversation.createdAt).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                  {' · '}{titles.join(' / ') || '지난 대화'}{missing.length > 0 ? ` (${missing.join('·')} 기록 없음)` : ''}
                </option>
              );
            })}
          </select>
        </label>
        {activeStatuses.length > 0 && (
          <div className="hub-progress" role="status">
            {activeStatuses.map(({ provider, status }) => (
              <span key={provider.id} className="hub-progress-item">
                {status.running
                  ? <><span className="run-status-pulse" aria-hidden="true" /><strong>{provider.label}</strong> 응답 중{status.since && <> · <Elapsed since={status.since} /></>}</>
                  : <><strong>{provider.label}</strong> 상대 답 기다리는 중</>}
                {status.relay && <span title="이번 사용자 메시지에서 두 AI 가 주고받은 횟수 / 최대 (진행률 아님)"> · 주고받기 {status.relay.hops}/{status.relay.maxHops}</span>}
              </span>
            ))}
          </div>
        )}
        {errorMessage && <p className="error-inline" role="alert">{errorMessage}</p>}
        {restartStatus}
      </div>
      <div className={`hub-panes ${merged ? 'hub-panes-merged' : ''}`} ref={panesRef} style={{ '--hub-split': split }}>
        {shownProviders.map((provider, index) => [
          index === 1 && <HubFlowStrip key="flow" providers={providers} marks={flowMarks} />,
          index === 1 && (
            <div
              key="splitter"
              className="hub-splitter"
              role="separator"
              aria-orientation="vertical"
              aria-label="구역 너비 조절 (끌거나 ←→, 두 번 누르면 반반)"
              aria-valuenow={Math.round(split * 100)}
              aria-valuemin={SPLIT_MIN * 100}
              aria-valuemax={SPLIT_MAX * 100}
              tabIndex={0}
              title="끌어서 구역 너비 조절 · 두 번 누르면 반반"
              onPointerDown={startSplitDrag}
              onDoubleClick={() => setSplit(0.5)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                  event.preventDefault();
                  setSplit(clampSplit(split + (event.key === 'ArrowRight' ? 0.05 : -0.05)));
                }
              }}
            />
          ),
          <HubPane
            key={provider.id}
            provider={provider}
            slot={merged ? 'full' : index}
            widened={!merged && Math.abs(split - (index === 0 ? WIDE_SPLIT : 1 - WIDE_SPLIT)) < 0.01}
            onWiden={merged ? undefined : () => widen(index)}
            peerSummary={merged ? shownOf(providers[1].id) : null}
            onStatus={updatePaneStatus}
            onRelayMarks={updateRelayMarks}
            model={settings.hubModels?.[provider.id] ?? ''}
            onModelChange={(model) => saveSettings({ hubModels: { ...settings.hubModels, [provider.id]: model || undefined } })}
            onAddModelId={provider.id === 'codex' ? (modelId) => saveSettings({
              codexModelIds: [...new Set([...(settings.codexModelIds ?? []), modelId])],
              hubModels: { ...settings.hubModels, codex: modelId },
            }) : undefined}
            onVisibleChange={onVisibleChange}
            summary={shownOf(provider.id)}
            viewingPast={viewingPast}
            onDeleted={() => setSelectedConversationId(null)}
            allSessions={allSessions}
            maxConcurrent={maxConcurrent}
            queuedMessages={queuedMessages}
            onQueue={onQueue}
            onSeen={onSeen}
          />,
        ])}
      </div>
    </div>
    </HubViewContext.Provider>
  );
}

// 주고받기 흐름선: 이 대화가 상대 AI 에게서 받은 요청·답변(relay 지시) 목록. 받은 쪽 로그의 기록 시각으로 위치를 찾음
const relayMarksOf = (events, providerId) => (events ?? [])
  .filter((event) => event.kind === 'user' && event.relay && event.relayFrom && event.relayFrom !== providerId)
  .map((event) => ({ at: event.at, from: event.relayFrom, to: providerId, relay: event.relay, relayKind: event.relayKind ?? 'request', preview: relayPreview(event.text) }));

// 두 구역 사이 세로 띠: 주고받은 순서대로 번호·방향 화살표. 누르면 보낸 쪽은 그 직전 답변, 받은 쪽은 받은 메시지로 스크롤
function HubFlowStrip({ providers, marks }) {
  const leftId = providers[0]?.id;
  const labelOf = (id) => providers.find((provider) => provider.id === id)?.label ?? id;
  return (
    <nav className="hub-flow" aria-label="Claude·Codex 주고받기 순서">
      {marks.length === 0 && <span className="hub-flow-empty" title="두 AI 가 요청·검토를 주고받으면 순서가 여기에 쌓입니다">⇄</span>}
      {marks.map((mark, index) => {
        const kind = mark.relayKind === 'review' ? (mark.relay === 'answer' ? '검토 피드백' : '작업 검토 요청') : (mark.relay === 'answer' ? '답변' : '요청');
        return (
          <button
            key={`${mark.at}:${mark.to}`}
            type="button"
            className={`hub-flow-step hub-flow-${mark.relayKind === 'review' ? 'review' : 'request'}`}
            onClick={() => { scrollPaneTo(mark.to, mark.at); scrollPaneTo(mark.from, mark.at); }}
            title={`${index + 1}. ${labelOf(mark.from)} → ${labelOf(mark.to)} ${kind} · ${new Date(mark.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${mark.preview ? `\n\n${mark.preview}` : ''}\n\n누르면 양쪽 구역이 이 지점으로 스크롤`}
            aria-label={`${index + 1}번 ${labelOf(mark.from)} 에서 ${labelOf(mark.to)} 로 ${kind}`}
          >
            <span className="hub-flow-number">{index + 1}</span>
            <span className="hub-flow-arrow" aria-hidden="true">{mark.from === leftId ? '→' : '←'}</span>
          </button>
        );
      })}
    </nav>
  );
}

// slot: 0 왼쪽 · 1 오른쪽 · 'full' 합쳐 보기. peerSummary: 합쳐 보기일 때 함께 보여줄 상대 AI 대화
function HubPane({ provider, slot, widened, onWiden, peerSummary, onStatus, model, onModelChange, onAddModelId, onVisibleChange, onRelayMarks, summary, viewingPast, onDeleted, allSessions, maxConcurrent, queuedMessages, onQueue, onSeen }) {
  const [errorMessage, setErrorMessage] = useState('');
  const sessionId = summary?.id ?? null;
  const { session, errorMessage: loadError, retry } = useLiveSession(sessionId);
  const status = summary?.status;
  // 받은 relay 기록이 바뀔 때만 흐름선에 알림 (기록마다 다시 그리지 않게 시각 목록으로 비교)
  const relayMarks = session?.id === sessionId ? relayMarksOf(session.events, provider.id) : [];
  const relayKey = relayMarks.map((mark) => mark.at).join('|');
  useEffect(() => {
    onRelayMarks?.(provider.id, relayMarks);
  }, [relayKey]);
  useEffect(() => () => onRelayMarks?.(provider.id, []), []);

  // 화면에 보이는 대화만 '보고 있음'. 지난 대화를 보는 중이면 현재 대화의 완료 알림이 오도록 함
  useEffect(() => {
    onVisibleChange(provider.id, sessionId);
  }, [sessionId]);
  useEffect(() => () => onVisibleChange(provider.id, null), []);

  // 화면에 보이는 대화는 확인한 것으로 처리
  useEffect(() => {
    if (sessionId && document.visibilityState === 'visible') onSeen(sessionId);
  }, [sessionId, status]);

  const changeModel = async (nextModel) => {
    setErrorMessage('');
    try {
      if (nextModel === ADD_MODEL_VALUE) {
        const modelId = window.prompt('추가할 Codex 모델 ID (예: gpt-6-sol). 계정에서 쓸 수 없는 모델이면 실행이 실패합니다.')?.trim();
        if (!modelId) return;
        if (!/^[a-z0-9][\w.-]{0,63}$/i.test(modelId)) throw new Error('모델 ID 형식이 올바르지 않습니다 (영문·숫자·. _ - 만, 콜론 제외)');
        const saved = await onAddModelId(modelId);
        if (saved?.hubModels?.codex !== modelId) throw new Error('모델 ID 를 저장하지 못했습니다 (최대 8개까지 등록 가능, 설정에서 정리하세요)');
        return;
      }
      await onModelChange(nextModel);
    } catch (error) {
      setErrorMessage(error.message);
    }
  };

  const isRunning = status === 'running';
  // 보고 있는 대화(지난 대화 포함)의 길이. 맥락 크기는 Claude 만 기록됨
  const loadedSession = session?.id === sessionId ? session : null;
  const shown = loadedSession ?? summary;
  const contextTokens = shown?.contextTokens ?? 0;
  const turnCount = shown?.turnCount ?? 0;
  // 맥락 크기가 있으면 입력 합계는 보여주지 않음 (예전 Codex 기록만 대신 표시)
  const lastInputTokens = contextTokens > 0 ? 0 : (shown?.lastInputTokens ?? 0);
  const cachedPercent = lastInputTokens > 0 ? Math.round(((shown?.lastCachedInputTokens ?? 0) / lastInputTokens) * 100) : 0;
  const isLong = !viewingPast && isLongConversation(shown);
  // 상단 진행 줄에 알림: 응답 중·주고받기 상태와 지금 턴의 시작 시각 (바뀔 때만)
  const turnStartAt = loadedSession?.events.findLast((event) => event.kind === 'user')?.at ?? null;
  const relay = summary?.relay ?? null;
  const statusKey = `${isRunning}|${relay?.hops ?? ''}/${relay?.maxHops ?? ''}|${turnStartAt}`;
  useEffect(() => {
    onStatus?.(provider.id, { running: isRunning, relay, since: turnStartAt });
  }, [statusKey]);
  useEffect(() => () => onStatus?.(provider.id, null), []);
  const waiting = Boolean(relay) && !isRunning;
  return (
    <section
      className={`hub-pane ${isRunning ? 'hub-pane-running' : ''} ${waiting ? 'hub-pane-waiting' : ''}`}
      data-provider={provider.id}
      data-slot={slot}
      aria-label={`${provider.label} 허브 관리 대화`}
    >
      <header className="hub-pane-header">
        <strong>{provider.label}</strong>
        {isRunning && <span className="hub-activity hub-activity-running"><span className="run-status-pulse" aria-hidden="true" />응답 중</span>}
        {waiting && <span className="hub-activity">상대 답 기다리는 중</span>}
        {viewingPast && <span className="hub-activity">지난 대화</span>}
        {peerSummary && <span className="hub-activity" title={`${providerLabelOf(peerSummary.provider)} 기록을 시간순으로 함께 보여줍니다. 입력은 ${provider.label} 로 갑니다`}>합쳐 보기</span>}
        <span className="hub-pane-spacer" />
        {onWiden && (
          <button type="button" className="hub-widen" onClick={onWiden} title={widened ? '두 구역을 반반으로' : '이 구역을 넓게 (구역 사이 경계를 끌어도 조절됨)'}>
            {widened ? '반반' : '넓게'}
          </button>
        )}
        {provider.id === 'codex' && shown && (
          <span title="API 기본 단가 기준 추정액. 구독 청구액과 다르며 장문·속도·도구 할증 제외">
            {shown.hasEstimatedCost ? `추정 $${(shown.totalCostUsd ?? 0).toFixed(4)}${shown.hasUnpricedUsage ? ' (일부 미집계)' : ''}` : '금액 기록 없음'}
          </span>
        )}
        {errorMessage && <span className="error-inline" role="alert" title={errorMessage}>⚠ {errorMessage}</span>}
        {shown && turnCount > 0 && (
          <span
            className={`hub-context ${isLong ? 'hub-context-long' : ''}`}
            title={isLong
              ? '대화가 길어져 매 응답마다 처리하는 맥락이 큽니다. 작업 묶음이 끝났으면 + 새 대화로 시작하면 사용량이 줄어듭니다'
              : lastInputTokens > 0
                ? '응답 수와 마지막 응답 한 턴의 입력 합계(턴 안의 모든 모델 호출 합, 맥락 크기와 다름)·그중 캐시 입력 비율'
                : '응답 수와 마지막 응답 시점의 맥락 크기 (매 호출마다 이만큼 다시 처리됨)'}
          >
            {turnCount}회{contextTokens > 0 && ` · 맥락 ${formatTokens(contextTokens)}`}
            {lastInputTokens > 0 && ` · 입력 ${formatTokens(lastInputTokens)} (캐시 ${cachedPercent}%)`}{isLong && ' · 새 대화 권장'}
          </span>
        )}
        {provider.models?.length > 0 && (
          <ModelSelect provider={provider} value={model} onChange={changeModel} defaultLabel="기본 모델" ariaLabel={`${provider.label} 허브 대화`} onAddModel={onAddModelId ? () => changeModel(ADD_MODEL_VALUE) : undefined} />
        )}
      </header>
      <div className="hub-pane-body">
        {!sessionId && (viewingPast
          ? <p className="loading-text">이 묶음에는 {provider.label} 대화 기록이 없습니다.</p>
          : <HubStart provider={provider} onCreated={() => {}} compact />)}
        {sessionId && loadError && (
          <p className="error-inline hub-pane-error" role="alert">
            대화를 불러오지 못했습니다: {loadError}
            {' '}<button onClick={retry}>다시 시도</button>
          </p>
        )}
        {sessionId && !loadedSession && !loadError && <p className="loading-text" role="status">불러오는 중…</p>}
        {loadedSession && (
          <SessionView
            key={loadedSession.id}
            session={loadedSession}
            allSessions={allSessions}
            maxConcurrent={maxConcurrent}
            peerSession={peerSummary}
            inPane
            queuedMessage={queuedMessages[loadedSession.id] ?? null}
            onQueue={(message) => onQueue(loadedSession.id, message)}
            onSelect={() => {}}
            onCopyToNew={() => {}}
            onDeleted={onDeleted}
          />
        )}
      </div>
    </section>
  );
}
