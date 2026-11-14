import React, { useId, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';

const asList = (value) => (Array.isArray(value) ? value : value ? [value] : []).filter(Boolean);

// 화면 테마에 맞춘 확인 창 (Astryx Dialog). confirm(options) 는 선택 결과를 Promise<boolean> 으로 반환
// 순서는 제목 → 대상 → 영향 → 단추로 통일. options: title, target(경로·이름, 문자열 또는 배열 — 한 줄씩 고정폭),
// impact(일어날 일, 문자열 또는 배열 — 목록), message(예전 호출용 설명 글, impact 앞에 그대로), confirmLabel, danger
// 열려 있을 때만 그림: 닫힌 Astryx Dialog 도 <dialog aria-modal="true"> 를 남겨, 허브 단축키의 '대화상자 열림' 검사([aria-modal="true"])가 계속 막히기 때문
// Esc·바깥 누름 = 취소, 닫히면 연 요소로 포커스 복귀 (Dialog 가 맡음)
export function useConfirm() {
  const [request, setRequest] = useState(null);
  const resolveRef = useRef(null);
  const bodyId = useId();

  const confirm = (options) => new Promise((resolve) => {
    resolveRef.current = resolve;
    setRequest(options);
  });
  const close = (result) => {
    resolveRef.current?.(result);
    resolveRef.current = null;
    setRequest(null);
  };

  const targets = asList(request?.target);
  const impacts = asList(request?.impact);
  // 삭제·중단·버리기 같은 위험한 동작은 Enter 한 번에 실행되지 않도록 '취소' 에 먼저 포커스 (data-autofocus)
  const dialog = request && (
    <Dialog
      isOpen
      onOpenChange={(open) => { if (!open) close(false); }}
      width={480}
      role="alertdialog"
      aria-describedby={bodyId}
    >
      <Layout
        header={<DialogHeader title={request.title} />}
        content={(
          <LayoutContent>
            <div id={bodyId} className="confirm-body">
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
          </LayoutContent>
        )}
        footer={(
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button variant="secondary" label="취소" data-autofocus={request.danger ? '' : undefined} onClick={() => close(false)} />
              <Button
                variant={request.danger ? 'destructive' : 'primary'}
                label={request.confirmLabel ?? '확인'}
                data-autofocus={request.danger ? undefined : ''}
                onClick={() => close(true)}
              />
            </HStack>
          </LayoutFooter>
        )}
      />
    </Dialog>
  );
  return [dialog, confirm];
}
