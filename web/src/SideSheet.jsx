import React, { useRef } from 'react';
import { useModalFocus } from './useModalFocus.js';

// 긴 양식용 측면 시트: 가운데 창 대신 오른쪽에서 밀려 나와 뒤 화면 맥락이 보임. 대화상자처럼 포커스를 가두고 Esc·바깥 누름으로 닫힘
// as: 'form' 이면 onSubmit 을 받음. footer: 아래 고정 단추 줄. initialFocusRef: 처음 포커스할 입력 (없으면 첫 조작 요소)
// 시트 안에서 확인 창을 띄우면 확인 창은 시트 밖(형제)에 그려야 Esc 가 시트까지 닫지 않음
export function SideSheet({ id, title, subtitle, onClose, as: Tag = 'div', onSubmit, initialFocusRef = null, footer = null, children }) {
  const sheetRef = useRef(null);
  useModalFocus(true, sheetRef, initialFocusRef);
  return (
    <div className="dialog-backdrop sheet-backdrop" onMouseDown={onClose}>
      <Tag
        ref={sheetRef}
        className="side-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={onSubmit}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.key === 'Escape' && onClose()}
      >
        <header className="side-sheet-head">
          <h3 id={`${id}-title`}>{title}</h3>
          <button type="button" className="side-sheet-close" onClick={onClose} aria-label="닫기" title="닫기 (Esc)">✕</button>
          {subtitle && <p className="side-sheet-sub">{subtitle}</p>}
        </header>
        <div className="side-sheet-body">{children}</div>
        {footer && <div className="dialog-buttons side-sheet-foot">{footer}</div>}
      </Tag>
    </div>
  );
}
