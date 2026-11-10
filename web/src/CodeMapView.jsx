import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as api from './api.js';
import { useStoredState } from './util.js';

// 실시간 코드그래프 지도 (작업 패널 `코드 지도` 탭): 작업 AI 가 읽은 심볼(파랑)·고친 심볼(주황)과 고친 심볼의 호출자(노랑, 영향 범위)를
// 노드·선으로 그림. 실행 중에는 기록이 늘 때마다 다시 받아, 최근 1분 안에 건드린 심볼은 깜박임. 자료는 server/code-map.js
const RUNNING_REFRESH_MS = 8000;
const EVENT_REFRESH_DELAY_MS = 2500;
const FRESH_MS = 60_000;
const STATE_LABELS = { edited: '고침', read: '읽음', caller: '호출자(영향 범위)', file: '파일' };
const WIDTH = 640;
const HEIGHT = 460;

const hash = (text) => [...text].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 7);

// 간단한 힘 기반 배치: 노드끼리 밀어내고, 선과 같은 파일끼리는 당기고, 가운데로 모음. 이전 위치를 이어받아 갱신 때 덜 흔들림
function layout(nodes, edges, previous) {
  const positions = new Map();
  for (const node of nodes) {
    const old = previous.get(node.id);
    if (old) positions.set(node.id, { ...old });
    else {
      const angle = (hash(node.id) % 360) * (Math.PI / 180);
      const radius = node.state === 'caller' ? 180 : node.state === 'edited' ? 60 : 120;
      positions.set(node.id, { x: WIDTH / 2 + Math.cos(angle) * radius, y: HEIGHT / 2 + Math.sin(angle) * radius });
    }
  }
  const list = nodes.map((node) => ({ node, p: positions.get(node.id) }));
  const links = [
    ...edges.map((edge) => [positions.get(edge.from), positions.get(edge.to), 90, 0.04]),
    // 같은 파일의 심볼은 약하게 묶음
    ...list.flatMap((a, i) => list.slice(i + 1).filter((b) => b.node.file === a.node.file).map((b) => [a.p, b.p, 60, 0.01])),
  ].filter(([a, b]) => a && b);
  const iterations = previous.size ? 120 : 260;
  for (let step = 0; step < iterations; step += 1) {
    const cooling = 1 - step / iterations;
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = list[i].p;
        const b = list[j].p;
        const dx = a.x - b.x || 0.01;
        const dy = a.y - b.y || 0.01;
        const distanceSquared = Math.max(dx * dx + dy * dy, 25);
        const force = (1800 / distanceSquared) * cooling;
        a.x += dx * force * 0.05; a.y += dy * force * 0.05;
        b.x -= dx * force * 0.05; b.y -= dy * force * 0.05;
      }
    }
    for (const [a, b, length, strength] of links) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.hypot(dx, dy) || 1;
      const pull = (distance - length) * strength * cooling;
      a.x += (dx / distance) * pull; a.y += (dy / distance) * pull;
      b.x -= (dx / distance) * pull; b.y -= (dy / distance) * pull;
    }
    for (const { p } of list) {
      p.x += (WIDTH / 2 - p.x) * 0.01;
      p.y += (HEIGHT / 2 - p.y) * 0.01;
    }
  }
  return positions;
}

function useCodeMap(session, scope) {
  const [state, setState] = useState({ data: null, errorMessage: '', loading: false });
  const sessionId = session?.id;
  const status = session?.status;
  const eventCount = session?.events?.length ?? 0;
  const requestRef = useRef(0);
  const load = async () => {
    if (!sessionId) return;
    const requestId = ++requestRef.current;
    setState((previous) => ({ ...previous, loading: true }));
    try {
      const data = await api.fetchCodeMap(sessionId, scope);
      if (requestId === requestRef.current) setState({ data, errorMessage: '', loading: false });
    } catch (error) {
      if (requestId === requestRef.current) setState({ data: null, errorMessage: error.message, loading: false });
    }
  };
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    setState({ data: null, errorMessage: '', loading: false });
    loadRef.current();
    if (status !== 'running') return undefined;
    const timer = setInterval(() => loadRef.current(), RUNNING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [sessionId, scope, status]);
  useEffect(() => {
    if (status !== 'running') return undefined;
    const timer = setTimeout(() => loadRef.current(), EVENT_REFRESH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [eventCount]);
  return { ...state, reload: () => loadRef.current() };
}

export function CodeMapView({ session }) {
  const [scope, setScope] = useStoredState('codeMapScope', 'all');
  const { data, errorMessage, loading, reload } = useCodeMap(session, scope);
  const positionsRef = useRef(new Map());
  const [hovered, setHovered] = useState(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => { positionsRef.current = new Map(); }, [session?.id, scope]);
  const nodes = data?.nodes ?? [];
  const edges = data?.edges ?? [];
  const positions = useMemo(() => {
    const next = layout(nodes, edges, positionsRef.current);
    positionsRef.current = next;
    return next;
  }, [data]);
  // 화면에 다 들어오게 그림 범위를 맞춤
  const box = useMemo(() => {
    const points = [...positions.values()];
    if (!points.length) return `0 0 ${WIDTH} ${HEIGHT}`;
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const pad = 60;
    const minX = Math.min(...xs) - pad;
    const minY = Math.min(...ys) - pad;
    return `${minX} ${minY} ${Math.max(...xs) - minX + pad} ${Math.max(...ys) - minY + pad}`;
  }, [positions]);
  const neighbors = useMemo(() => {
    if (!hovered) return null;
    const linked = new Set([hovered]);
    for (const edge of edges) {
      if (edge.from === hovered) linked.add(edge.to);
      if (edge.to === hovered) linked.add(edge.from);
    }
    return linked;
  }, [hovered, edges]);
  const counts = nodes.reduce((acc, node) => ({ ...acc, [node.state]: (acc[node.state] ?? 0) + 1 }), {});
  const hoveredNode = nodes.find((node) => node.id === hovered);

  return (
    <div className="code-map">
      <div className="wp-checklist-tools">
        <label>범위 <select value={scope} onChange={(event) => setScope(event.target.value)}>
          <option value="all">작업 전체</option>
          <option value="turn">이번 지시만</option>
        </select></label>
        <button type="button" className="link-button" onClick={reload} disabled={loading}>{loading ? '불러오는 중…' : '새로 고침'}</button>
        {session?.status === 'running' && <span className="form-hint">실행 중 · 자동 갱신</span>}
      </div>
      {errorMessage && <p className="error-inline" role="alert">{errorMessage}</p>}
      {data && !nodes.length && <p className="form-hint">아직 읽거나 고친 코드가 없습니다.</p>}
      {nodes.length > 0 && (
        <>
          <p className="code-map-legend">
            {Object.entries(STATE_LABELS).filter(([state]) => counts[state]).map(([state, label]) => (
              <span key={state} className={`code-map-key code-map-${state}`}>● {label} {counts[state]}</span>
            ))}
            {data.truncated?.files > 0 && <span className="form-hint"> · 파일 {data.truncated.files}개 생략</span>}
            {data.truncated?.callerLookups > 0 && <span className="form-hint"> · 호출자 조회 {data.truncated.callerLookups}개 생략</span>}
          </p>
          <svg className="code-map-svg" viewBox={box} role="img" aria-label={`코드 지도: 심볼 ${nodes.length}개, 호출 관계 ${edges.length}개`}>
            <defs>
              <marker id="code-map-arrow" viewBox="0 0 10 10" refX="16" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" className="code-map-arrowhead" />
              </marker>
            </defs>
            {edges.map((edge) => {
              const from = positions.get(edge.from);
              const to = positions.get(edge.to);
              if (!from || !to) return null;
              const dim = neighbors && !(neighbors.has(edge.from) && neighbors.has(edge.to));
              return <line key={`${edge.from}->${edge.to}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} className={`code-map-edge${dim ? ' dim' : ''}`} markerEnd="url(#code-map-arrow)" />;
            })}
            {nodes.map((node) => {
              const p = positions.get(node.id);
              if (!p) return null;
              const fresh = node.lastAt && now - new Date(node.lastAt).getTime() < FRESH_MS;
              const dim = neighbors && !neighbors.has(node.id);
              return (
                <g key={node.id} transform={`translate(${p.x},${p.y})`} className={`code-map-node code-map-${node.state}${fresh ? ' fresh' : ''}${dim ? ' dim' : ''}`}
                  onMouseEnter={() => setHovered(node.id)} onMouseLeave={() => setHovered(null)}>
                  <title>{`${node.name} (${node.kind}) · ${STATE_LABELS[node.state]}\n${node.file}${node.line ? `:${node.line}` : ''}`}</title>
                  <circle r={node.state === 'edited' ? 9 : node.kind === 'file' ? 6 : 7} />
                  <text x="11" y="4">{node.name.length > 28 ? `${node.name.slice(0, 27)}…` : node.name}</text>
                </g>
              );
            })}
          </svg>
          <p className="form-hint code-map-detail">
            {hoveredNode ? `${hoveredNode.name} · ${hoveredNode.file}${hoveredNode.line ? `:${hoveredNode.line}` : ''} · ${STATE_LABELS[hoveredNode.state]}` : '노드에 마우스를 올리면 위치와 연결된 호출 관계만 강조합니다. 화살표는 호출자 → 고친 심볼입니다.'}
          </p>
        </>
      )}
    </div>
  );
}
