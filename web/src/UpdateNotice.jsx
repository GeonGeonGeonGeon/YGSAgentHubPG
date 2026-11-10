import React, { useEffect, useRef, useState } from 'react';
import * as api from './api.js';
import { useModalFocus } from './useModalFocus.js';
import { copyText } from './util.js';

const SEEN_KEY = 'updateNotice:seen';

// 서버가 시작 때(하루 한 번까지) 확인한 CLI 버전 결과에 새 버전이 있으면 한 번 팝업.
// 같은 확인 결과(checkedAt)는 다시 띄우지 않음 → 같은 날 재시작·새로고침해도 반복되지 않음
export function UpdateNotice() {
  const [result, setResult] = useState(null);
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const outdated = result?.tools?.filter((tool) => tool.outdated) ?? [];
  const open = outdated.length > 0;
  useModalFocus(open, dialogRef, closeRef);

  useEffect(() => {
    const show = (next) => {
      if (next?.checkedAt && localStorage.getItem(SEEN_KEY) !== next.checkedAt) setResult(next);
    };
    const load = () => api.fetchUpdates().then(show).catch(() => {});
    load();
    const unsubscribe = api.subscribe((message) => {
      if (message.type === 'updates') show(message.result);
    });
    // 첫 조회와 WS 연결 사이에 방송된 결과를 놓치지 않도록 (재)연결될 때마다 다시 조회
    const unsubscribeConnection = api.subscribeConnection(({ connected }) => {
      if (connected) load();
    });
    return () => {
      unsubscribe();
      unsubscribeConnection();
    };
  }, []);

  if (!open) return null;
  const close = () => {
    localStorage.setItem(SEEN_KEY, result.checkedAt);
    setResult(null);
  };
  return (
    <div className="dialog-backdrop" onMouseDown={close}>
      <div
        ref={dialogRef}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label="CLI 업데이트 안내"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            close();
          }
        }}
      >
        <h3>새 버전이 있습니다</h3>
        <ul className="update-list">
          {outdated.map((tool) => (
            <li key={tool.id}>
              <strong>{tool.label}</strong> {tool.installed} → {tool.latest}
              <div className="update-command">
                <code>{tool.command}</code>
                <button className="copy-button" onClick={() => copyText(tool.command)}>복사</button>
              </div>
            </li>
          ))}
        </ul>
        <p className="form-hint">터미널에서 위 명령으로 업데이트하세요. 실행 중인 작업·허브 대화는 끝난 뒤 업데이트하는 것이 안전합니다. 이 안내는 서버를 켤 때 하루 한 번까지 확인합니다.</p>
        <div className="dialog-buttons"><button ref={closeRef} className="primary-button" onClick={close}>닫기 (Esc)</button></div>
      </div>
    </div>
  );
}
