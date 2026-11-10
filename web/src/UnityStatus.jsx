import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import * as api from './api.js';
import { Icon } from './icons.jsx';

const POLL_MS = 20_000;
const BUSY_POLL_MS = 3000;
const FRAME_MS = 350;
const FRAME_RETRY_MS = 2000;
const STATE_TEXT = {
  connected: '연결됨',
  'no-bridge': '에디터 꺼짐',
  unreachable: '응답 없음',
  error: '오류',
};

// 미리보기 창 열림·크기. 홈 카드 버튼과 창을 그리는 사이드바 🎮 가 함께 씀 (localStorage 에 보관)
const VIEW_KEY = 'unityBatchView';
const viewListeners = new Set();
let viewState = readView();
function readView() {
  try {
    return { open: false, large: false, ...JSON.parse(localStorage.getItem(VIEW_KEY)) };
  } catch {
    return { open: false, large: false };
  }
}
export function setUnityView(patch) {
  viewState = { ...viewState, ...patch };
  localStorage.setItem(VIEW_KEY, JSON.stringify(viewState));
  viewListeners.forEach((listener) => listener());
}
const subscribeView = (listener) => {
  viewListeners.add(listener);
  return () => viewListeners.delete(listener);
};
const useUnityView = () => useSyncExternalStore(subscribeView, () => viewState);

// Unity 에디터 연결 상태를 20초마다(탭이 보일 때만, 백그라운드 에디터 시작 중이면 3초마다) 확인. 사이드바 🎮 와 홈 카드가 함께 씀
// batch: 화면 없이 띄운 백그라운드 에디터 상태 (stopped·starting·running·exited)
export function useUnityStatus() {
  const [status, setStatus] = useState(null);
  const [checking, setChecking] = useState(false);
  const [acting, setActing] = useState('');
  const [actionError, setActionError] = useState('');
  const check = () => {
    setChecking(true);
    api.fetchUnityStatus()
      .then(setStatus)
      .catch((error) => setStatus({ state: 'error', detail: error.message }))
      .finally(() => setChecking(false));
  };
  const act = (kind, call) => {
    setActing(kind);
    setActionError('');
    call()
      .catch((error) => setActionError(error.message))
      .finally(() => {
        setActing('');
        check();
      });
  };
  useEffect(check, []);
  const fast = status?.batch?.state === 'starting';
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) check();
    }, fast ? BUSY_POLL_MS : POLL_MS);
    return () => clearInterval(timer);
  }, [fast]);
  const batch = status?.batch ?? null;
  const label = batch?.state === 'running' ? '백그라운드 실행 중' : STATE_TEXT[status?.state] ?? '확인 중';
  return {
    status, state: status?.state ?? 'unknown', label, checking, check,
    batch, acting, actionError,
    startBatch: () => act('start', api.startUnityBatch),
    stopBatch: () => act('stop', api.stopUnityBatch),
  };
}

// 홈 카드용 Unity 연결 상태와 백그라운드 에디터 실행·중지
export function UnityStatusDetail({ unity: unityStatus }) {
  const { status, state, label, checking, check, batch, acting, actionError, startBatch, stopBatch } = unityStatus;
  const unity = status?.status?.unity;
  const batchState = batch?.state ?? 'stopped';
  const batchActive = batchState === 'starting' || batchState === 'running';
  const facts = state === 'connected' && unity
    ? [unity.isPlaying ? '플레이 중' : '편집 모드', unity.isCompiling && '컴파일 중', unity.compileFailed && '컴파일 오류'].filter(Boolean)
    : [];
  const note = batchState === 'starting' ? '백그라운드 에디터 시작 중 (처음에는 1~3분)…'
    : state === 'connected' ? facts.join(' · ') || '연결됨'
      : status?.detail ?? 'YulGangS 에디터에서 Tools/YG/Unity CLI Bridge 실행';
  return (
    <>
      <div className={`home-unity unity-${state}`}>
        <span className="unity-dot" aria-hidden="true" />
        <strong>{label}</strong>
        {state === 'connected' && <span className="usage-observed">포트 {status.port}</span>}
      </div>
      <p className="home-card-note">{note}</p>
      {batchState === 'running' && <p className="home-card-note">에디터 화면 없이 실행 중 (pid {batch.pid}). 이 동안에는 Unity 에디터로 프로젝트를 열 수 없습니다</p>}
      {batchState === 'exited' && <p className="home-card-note unity-batch-error">백그라운드 에디터가 종료됐습니다: {batch.detail}</p>}
      {actionError && <p className="home-card-note unity-batch-error">{actionError}</p>}
      <div className="home-card-actions">
        <button type="button" className="link-button" onClick={check} disabled={checking}>{checking ? '확인 중…' : '↻ 다시 확인'}</button>
        {batchActive && (
          <>
            <button type="button" className="link-button" onClick={() => setUnityView({ open: true })}>🖥 화면 보기</button>
            <button type="button" className="link-button" onClick={stopBatch} disabled={Boolean(acting)}>{acting === 'stop' ? '중지 중…' : '■ 백그라운드 중지'}</button>
          </>
        )}
        {!batchActive && state !== 'connected' && (
          <button
            type="button"
            className="link-button"
            onClick={startBatch}
            disabled={Boolean(acting)}
            title="Unity 에디터 화면 없이(-batchmode) YulGangS 를 띄워 AI 가 조회·즉석 실행을 쓰고 화면을 미리보기로 봅니다. 실행 중에는 에디터로 프로젝트를 열 수 없습니다"
          >
            {acting === 'start' ? '시작 요청 중…' : '▶ 백그라운드 에디터 실행'}
          </button>
        )}
      </div>
    </>
  );
}

// 백그라운드 에디터 미리보기: 화면 오른쪽 아래 작은 창. 열려 있는 동안만 화면을 받아 옴(받는 요청이 캡처 요청을 겸함)
// 사이드바를 접어도 남도록 App 최상위에 둠
export function UnityBatchView() {
  const view = useUnityView();
  const [frame, setFrame] = useState('');
  const [waiting, setWaiting] = useState(true);
  useEffect(() => {
    if (!view.open) return undefined;
    let alive = true;
    let timer;
    const load = () => {
      const image = new Image();
      image.onload = () => {
        if (!alive) return;
        setFrame(image.src);
        setWaiting(false);
        timer = setTimeout(load, document.hidden ? FRAME_RETRY_MS : FRAME_MS);
      };
      image.onerror = () => {
        if (!alive) return;
        setWaiting(true);
        timer = setTimeout(load, FRAME_RETRY_MS);
      };
      image.src = api.unityBatchFrameUrl(Date.now());
    };
    load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [view.open]);
  if (!view.open) return null;
  return createPortal(
    <div className={`unity-batch-view ${view.large ? 'large' : ''}`} role="dialog" aria-label="Unity 백그라운드 화면">
      <div className="unity-batch-view-head">
        <span>🎮 Unity 백그라운드{waiting ? ' · 화면 대기 중' : ''}</span>
        <button type="button" className="link-button" onClick={() => setUnityView({ large: !view.large })} title={view.large ? '작게' : '크게'}>{view.large ? '－' : '＋'}</button>
        <button type="button" className="link-button" onClick={() => setUnityView({ open: false })} aria-label="미리보기 닫기">✕</button>
      </div>
      {frame
        ? <img src={frame} alt="Unity 게임 화면" className={waiting ? 'stale' : ''} />
        : <div className="unity-batch-view-empty">백그라운드 에디터가 실행 중이고 씬에 카메라가 있으면 화면이 나타납니다</div>}
    </div>,
    document.body,
  );
}

// 사이드바 아래 Unity 에디터 연결 표시 (YulGangS 의 McpBridge). 누르면 바로 다시 확인
export function UnityStatus() {
  const { status, state, label, checking, check } = useUnityStatus();
  const detail = state === 'connected'
    ? `포트 ${status.port}${status.status ? `\n${JSON.stringify(status.status).slice(0, 300)}` : ''}`
    : status?.detail ?? '확인 중';
  const title = `Unity 에디터 ${label} · 누르면 다시 확인\n${detail}\n\n작업의 'Unity 연동' 을 켜면 AI 가 콘솔·씬 계층·컴포넌트 값·스크린샷을 조회합니다. 에디터가 꺼져 있으면 홈 카드나 AI 가 백그라운드 에디터를 띄웁니다`;
  return (
    <button type="button" className={`rail-button unity-status unity-${state}`} onClick={check} disabled={checking} title={title} aria-label={`Unity 에디터 ${label}`}>
      <Icon name="game" /><span className="unity-dot" aria-hidden="true" />
    </button>
  );
}
