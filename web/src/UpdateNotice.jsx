import React, { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import * as api from './api.js';
import { CopyButton } from './markdown.jsx';

const SEEN_KEY = 'updateNotice:seen';

// 서버가 시작 때(하루 한 번까지) 확인한 CLI 버전 결과에 새 버전이 있으면 한 번 팝업.
// 같은 확인 결과(checkedAt)는 다시 띄우지 않음 → 같은 날 재시작·새로고침해도 반복되지 않음
// Astryx Dialog 는 새 버전이 있을 때만 그림 (닫힌 Dialog 도 aria-modal 을 남겨 허브 단축키를 막음, ConfirmDialog.jsx 참고)
export function UpdateNotice() {
  const [result, setResult] = useState(null);
  const outdated = result?.tools?.filter((tool) => tool.outdated) ?? [];
  const open = outdated.length > 0;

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
  // Esc·바깥 누름 = 닫기 (Dialog 가 onOpenChange(false) 로 알림), 처음 포커스는 닫기 단추
  return (
    <Dialog
      isOpen
      onOpenChange={(next) => { if (!next) close(); }}
      width="min(440px, calc(var(--vw) - 32px))"
      aria-label="CLI 업데이트 안내"
    >
      <Layout
        header={<DialogHeader title="새 버전이 있습니다" />}
        content={(
          <LayoutContent>
            <ul className="update-list">
              {outdated.map((tool) => (
                <li key={tool.id}>
                  <strong>{tool.label}</strong> {tool.installed} → {tool.latest}
                  <div className="update-command">
                    <code>{tool.command}</code>
                    <CopyButton text={tool.command} />
                  </div>
                </li>
              ))}
            </ul>
            <Text as="p" type="supporting">터미널에서 위 명령으로 업데이트하세요. 실행 중인 작업·허브 대화는 끝난 뒤 업데이트하는 것이 안전합니다. 이 안내는 서버를 켤 때 하루 한 번까지 확인합니다.</Text>
          </LayoutContent>
        )}
        footer={(
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button variant="primary" label="닫기 (Esc)" data-autofocus="" onClick={close} />
            </HStack>
          </LayoutFooter>
        )}
      />
    </Dialog>
  );
}
