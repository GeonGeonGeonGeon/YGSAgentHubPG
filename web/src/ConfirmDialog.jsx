import React, { useRef, useState } from 'react';
import { useModalFocus } from './useModalFocus.js';

const asList = (value) => (Array.isArray(value) ? value : value ? [value] : []).filter(Boolean);

// 화면 테마에 맞춘 확인 창. confirm(options) 는 선택 결과를 Promise<boolean> 으로 반환
// 순서는 제목 → 대상 → 영향 → 단추로 통일. options: title, target(경로·이름, 문자열 또는 배열 — 한 줄씩 고정폭),
// impact(일어날 일, 문자열 또는 배열 — 목록), message(예전 호출용 설명 글, impact 앞에 그대로), confirmLabel, danger
export function useConfirm() {
  const [request, setRequest] = useState(null);
  const dialogRef = useRef(null);
  const confirmButtonRef = useRef(null);
  const cancelButtonRef = useRef(null);
  // 삭제·중단·버리기 같은 위험한 동작은 Enter 한 번에 실행되지 않도록 '취소' 에 먼저 포커스
  useModalFocus(Boolean(request), dialogRef, request?.danger ? cancelButtonRef : confirmButtonRef);

  const confirm = (options) => new Promise((resolve) => setRequest({ ...options, resolve }));
  const close = (result) => {
    request.resolve(result);
    setRequest(null);
  };

  const targets = asList(request?.target);
  const impacts = asList(request?.impact);
  const dialog = request && (
    <div className="dialog-backdrop" onMouseDown={() => close(false)}>
      <div
        ref={dialogRef}
        className="dialog confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        aria-describedby="dialog-message"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.key === 'Escape' && close(false)}
      >
        <h3 id="dialog-title">{request.title}</h3>
        <div id="dialog-message" className="confirm-body">
          {targets.length > 0 && (
            <div className="confirm-part">
              <span className="confirm-part-label">대상</span>
              {targets.map((target) => <code key={target} className="confirm-target">{target}</code>)}
            </div>
          )}
          {(request.message || impacts.length > 0) && (
            <div className="confirm-part">
              {(targets.length > 0 || impacts.length > 0) && <span className="confirm-part-label">영향</span>}
              {request.message && <p className="confirm-message">{request.message}</p>}
              {impacts.length > 0 && <ul className="confirm-impact">{impacts.map((impact) => <li key={impact}>{impact}</li>)}</ul>}
            </div>
          )}
        </div>
        <div className="dialog-buttons">
          <button ref={cancelButtonRef} onClick={() => close(false)}>취소</button>
          <button ref={confirmButtonRef} className={request.danger ? 'danger-button' : 'primary-button'} onClick={() => close(true)}>
            {request.confirmLabel ?? '확인'}
          </button>
        </div>
      </div>
    </div>
  );
  return [dialog, confirm];
}
