// UI 디자인 시안 2차 공용 조각: 상태 모양(27 색약 안전)·분야 색(28 분야 색 띠)·완료 순간 표시(46)·Alt 키 힌트(45)
import React, { useEffect, useRef, useState } from 'react';
import { IconButton } from '@astryxdesign/core/IconButton';
import { categoryPath, isHeld } from '../../shared/workflow.js';
import { Icon } from './icons.jsx';
import { categoryOf } from './util.js';

// 아이콘 레일 단추 (App.jsx): Astryx IconButton + 오른쪽 위 표시(개수 Badge·StatusDot).
// 선택된 화면은 secondary(채움), 나머지는 ghost. 아이콘은 Astryx 기본 세트에 없는 모양이라 허브 선형 아이콘을 씀
export function RailButton({ icon, label, tooltip, selected = false, variant, mark = null, ...props }) {
  return (
    <span className="rail-item">
      <IconButton
        icon={<Icon name={icon} />}
        label={label}
        tooltip={tooltip}
        variant={variant ?? (selected ? 'secondary' : 'ghost')}
        aria-current={selected ? 'page' : undefined}
        // Astryx 단추는 title 을 쓰지 않아 Alt 키 힌트(AltKeyHints)가 tooltip 의 Alt+X 를 못 찾음 → data-shortcut 으로 넘김
        data-shortcut={tooltip?.match(COMBO_PATTERN)?.[0]}
        {...props}
      />
      {mark && <span className="rail-mark">{mark}</span>}
    </span>
  );
}

// 상태를 색만이 아니라 모양으로도 구분: ● 실행 ◆ 확인 필요 ▲ 주의 ■ 실패 ✓ 완료 ○ 대기 ‖ 보류
const SHAPES = {
  running: { glyph: '●', label: '실행 중', tone: 'running' },
  attention: { glyph: '◆', label: '확인 필요', tone: 'waiting' },
  warn: { glyph: '▲', label: '주의', tone: 'stopped' },
  failed: { glyph: '■', label: '실패', tone: 'failed' },
  done: { glyph: '✓', label: '완료', tone: 'completed' },
  pending: { glyph: '○', label: '대기', tone: 'pending' },
  held: { glyph: '‖', label: '보류', tone: 'pending' },
};
export function statusShapeOf(session) {
  if (!session) return SHAPES.pending;
  if (session.status === 'running') return session.pendingPermissions?.length ? SHAPES.attention : SHAPES.running;
  if (session.status === 'failed') return SHAPES.failed;
  if (['stopped', 'blocked'].includes(session.status)) return SHAPES.warn;
  if (session.closed || session.archived) return SHAPES.done;
  // 보류한 작업은 지금 확인할 것이 아니라 나중에 할 일 (실패·중단은 위에서 그 모양 유지)
  if (isHeld(session)) return SHAPES.held;
  // 하위 작업이 진행 중인 부모는 확인할 것이 아니라 대기
  if (session.subtasksActive) return SHAPES.pending;
  if (['waiting', 'completed'].includes(session.status)) return SHAPES.attention;
  return SHAPES.pending;
}
// 글자 모양 + 상태 색. 화면 읽기 도구에는 상태 이름을 읽어 줌
export function StatusShape({ session, className = '' }) {
  const shape = statusShapeOf(session);
  return <span className={`status-shape tone-${shape.tone} ${className}`.trim()} role="img" aria-label={shape.label} title={shape.label}>{shape.glyph}</span>;
}

// 분야 색: 대분류 이름으로 고정 색상(hue)을 정해 같은 대분류는 같은 색. 상태 색과 섞이지 않게 채도를 낮춤
const hueOf = (text) => {
  let hash = 0;
  for (const char of String(text)) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return hash % 360;
};
export function categoryColor(categories, id) {
  const category = (categories ?? []).find((item) => item.id === (id || 'other'));
  if (!category || category.id === 'other') return 'var(--text-faint)';
  return `hsl(${hueOf(categoryPath(category).parent)} 30% 56%)`;
}
export const sessionCategoryColor = (categories, session) => categoryColor(categories, categoryOf(session));

// 완료 순간 한 번의 표시: 화면에 보이는 동안 실행이 끝나거나(실행 → 완료·응답 대기) 완료 처리된 작업 id 를 0.6초만 돌려줌
// 목록 구역을 옮기며 행이 새로 그려져도 놓치지 않게 목록 전체 기준으로 이전 상태를 기억
const FINISH_FLASH_MS = 600;
const justFinished = (before, after) => (!before.closed && after.closed)
  || (before.status === 'running' && ['completed', 'waiting'].includes(after.status));
export function useJustFinished(sessions) {
  const previousRef = useRef(null);
  const [flashing, setFlashing] = useState(() => new Set());
  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = new Map(sessions.map((session) => [session.id, { status: session.status, closed: Boolean(session.closed) }]));
    if (!previous) return;
    const finished = sessions.filter((session) => previous.has(session.id) && justFinished(previous.get(session.id), session)).map((session) => session.id);
    if (!finished.length) return;
    setFlashing((current) => new Set([...current, ...finished]));
    // 목록이 다시 그려져도 끝나도록 정리 함수 없이 타이머만 둠
    setTimeout(() => setFlashing((current) => {
      const next = new Set(current);
      for (const id of finished) next.delete(id);
      return next;
    }), FINISH_FLASH_MS);
  }, [sessions]);
  return flashing;
}

// Alt 키 힌트 겹침: Alt 만 잠시 누르고 있으면 단축키가 있는 단추 위에 키 꼬리표를 띄움
// 대상: data-shortcut="Alt+N" 속성이나 title 안의 "(Alt+N)" 안내가 있는 화면에 보이는 요소. 대화 상자가 열려 있으면 띄우지 않음
const ALT_HINT_DELAY_MS = 350;
const COMBO_PATTERN = /Alt\+(?:Shift\+)?(?:[A-Z0-9]|[↑↓←→]|Home|End|PgUp|PgDn)/;
const hintText = (combo) => combo.replace(/^Alt\+/, '').replace(/^Shift\+/, '⇧');
function collectHints() {
  const zoom = Number(document.documentElement.style.zoom) || 1;
  const hints = [];
  const taken = new Set();
  for (const element of document.querySelectorAll('[data-shortcut], [title*="Alt+"]')) {
    const combo = element.dataset.shortcut || element.getAttribute('title')?.match(COMBO_PATTERN)?.[0];
    if (!combo) continue;
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.bottom < 0 || rect.right < 0 || rect.top > window.innerHeight || rect.left > window.innerWidth) continue;
    // 같은 자리(겹친 요소)에 꼬리표가 겹치지 않게 한 번만
    const spot = `${Math.round(rect.left)}:${Math.round(rect.top)}`;
    if (taken.has(spot)) continue;
    taken.add(spot);
    // 화면 크기(zoom)를 바꿨으면 창 px 를 CSS px 로 환산
    hints.push({ key: `${spot}:${combo}`, text: hintText(combo), combo, top: rect.top / zoom, left: (rect.left + rect.width / 2) / zoom });
  }
  return hints;
}
export function AltKeyHints() {
  const [hints, setHints] = useState(null);
  const shownRef = useRef(false);
  useEffect(() => {
    let timer = null;
    const hide = () => {
      clearTimeout(timer);
      timer = null;
      if (shownRef.current) setHints(null);
      shownRef.current = false;
    };
    const onKeyDown = (event) => {
      if (event.key !== 'Alt' || event.ctrlKey || event.metaKey || event.shiftKey) {
        // Alt 와 함께 다른 키를 누르면(단축키 실행) 힌트를 닫음
        hide();
        return;
      }
      if (event.repeat || timer || shownRef.current || document.querySelector('[aria-modal="true"]')) return;
      timer = setTimeout(() => {
        timer = null;
        shownRef.current = true;
        setHints(collectHints());
      }, ALT_HINT_DELAY_MS);
    };
    const onKeyUp = (event) => {
      if (event.key !== 'Alt') return;
      // 힌트를 보여 준 뒤 Alt 만 떼면 브라우저 메뉴로 포커스가 넘어가지 않게 막음
      if (shownRef.current) event.preventDefault();
      hide();
    };
    // 실행 중 작업의 로그 자동 스크롤도 scroll 이벤트를 내므로 닫지 않고 꼬리표 위치만 다시 잡음 (프레임당 한 번)
    let frame = 0;
    const reposition = () => {
      if (!shownRef.current || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (shownRef.current) setHints(collectHints());
      });
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', hide);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('pointerdown', hide, true);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', hide);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('pointerdown', hide, true);
    };
  }, []);
  if (!hints) return null;
  return (
    <div className="alt-hints" aria-hidden="true">
      {hints.map((hint) => <kbd key={hint.key} className="alt-hint" style={{ top: hint.top, left: hint.left }} title={hint.combo}>{hint.text}</kbd>)}
      {hints.length === 0 && <span className="alt-hints-empty">이 화면에는 단축키가 있는 단추가 없습니다</span>}
    </div>
  );
}
