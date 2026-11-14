import React, { useEffect, useRef, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Icon } from './icons.jsx';

const LEVEL_ORDER = { urgent: 0, warn: 1, info: 2 };
const BADGE_VARIANTS = { urgent: 'error', warn: 'warning', info: 'neutral' };

// 작업 화면 주의 칸: 권한 요청·실패·계획 승인·비용 상한·헛돌기·작업 공간 병합 등 안내(Astryx Banner)를 입력창 위 한 줄로 모으고 눌러 펼침
// items: [{ key, level: 'urgent'|'warn'|'info', label(칩 글자), node(펼쳤을 때 내용) }]
// 급한 항목(urgent)이 있으면 펼친 채 시작하고, 접은 뒤에도 새 급한 항목이 생기면 다시 펼침. 접어도 내용은 숨기기만 해 입력값을 유지
// 막대는 허브 단추 유지: 아이콘·제목·칩(Astryx Badge)·접기 글자를 한 줄 전체 폭으로 담는 고유 배치
export function AlertTray({ items }) {
  const sorted = [...items].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
  const urgentKeys = sorted.filter((item) => item.level === 'urgent').map((item) => item.key).join('|');
  const [open, setOpen] = useState(Boolean(urgentKeys));
  const seenUrgentRef = useRef(urgentKeys);
  useEffect(() => {
    const before = new Set(seenUrgentRef.current.split('|').filter(Boolean));
    if (urgentKeys.split('|').some((key) => key && !before.has(key))) setOpen(true);
    seenUrgentRef.current = urgentKeys;
  }, [urgentKeys]);
  if (sorted.length === 0) return null;
  const top = sorted[0];
  return (
    <section className={`alert-tray alert-tray-${top.level}`} aria-label="확인할 것">
      <div className="alert-tray-items" hidden={!open}>
        {sorted.map((item) => <div key={item.key} className="alert-tray-item">{item.node}</div>)}
      </div>
      <button type="button" className="alert-tray-bar" onClick={() => setOpen(!open)} aria-expanded={open} title={open ? '접기' : '펼쳐서 내용 보기'}>
        <span className="alert-tray-icon"><Icon name={top.level === 'info' ? 'info' : 'warning'} size={14} /></span>
        <strong>확인할 것 {sorted.length}</strong>
        <span className="alert-tray-chips">
          {sorted.map((item) => <Badge key={item.key} variant={BADGE_VARIANTS[item.level]} label={item.label} />)}
        </span>
        <span className="alert-tray-toggle">{open ? '접기 ▾' : '펼치기 ▴'}</span>
      </button>
    </section>
  );
}
