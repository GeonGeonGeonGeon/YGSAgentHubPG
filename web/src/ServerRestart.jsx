import React, { useEffect, useRef, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Spinner } from '@astryxdesign/core/Spinner';
import * as api from './api.js';
import { useConfirm } from './ConfirmDialog.jsx';

// 빌드 후 서버 재시작 (2026-11-13 허브 관리 대화 화면에서 옮김: 왼쪽 아이콘 줄 버튼·Alt+B, 상태·`재시작해야 적용` 배너는 모든 화면 위)

// 서버가 뜬 뒤 바뀐 서버 코드(server/·shared/) 목록. 실행 중인 작업이 끝나거나 시작할 때마다(runningKey 변화) 다시 확인
// 목록이 생기면 `재시작해야 적용` 배너를 띄움. 닫으면 그 목록이 바뀔 때까지 숨김
export function useStaleServerCode(runningKey) {
  const [files, setFiles] = useState([]);
  const [dismissedKey, setDismissedKey] = useState('');
  useEffect(() => {
    let cancelled = false;
    api.fetchStaleServerCode()
      .then((data) => { if (!cancelled) setFiles(data.files ?? []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [runningKey]);
  const key = files.join('\n');
  return { files: key && key !== dismissedKey ? files : [], dismiss: () => setDismissedKey(key) };
}

// 빌드 후 서버 재시작 흐름과 진행 상태. 진행 중인 작업이 있으면 목록을 보여주고 중단하고 진행할지 묻는다
// 재시작 뒤 다시 연결되면 새로 빌드된 화면을 받도록 페이지를 새로고침 (입력 초안은 브라우저에 저장되어 남음)
// → { state: '' | 'building' | 'restarting' | 'failed', start, status(확인 창·진행 배너 JSX) }
export function useServerRestart() {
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

  const status = (
    <>
      {confirmDialog}
      {errorMessage && <Banner status="error" role="alert" title={errorMessage} isDismissable dismissLabel="닫기" onDismiss={() => setErrorMessage('')} />}
      {state === 'building' && <Banner status="info" role="status" icon={<Spinner size="sm" shade="subtle" aria-hidden />} title="화면 빌드 중 · 성공하면 서버를 재시작합니다" />}
      {state === 'restarting' && <Banner status="info" role="status" icon={<Spinner size="sm" shade="subtle" aria-hidden />} title="서버 재시작 중 · 다시 연결되면 페이지를 새로고침합니다" />}
      {state === 'failed' && (
        <Banner
          status="error"
          role="alert"
          title="빌드 실패로 재시작하지 않았습니다. 지금 서버는 그대로 동작합니다"
          description={output ? <pre className="hub-restart-output">{output}</pre> : undefined}
          isDismissable
          dismissLabel="닫기"
          onDismiss={() => setState('')}
        />
      )}
    </>
  );
  return { state, start, status };
}

// `재시작해야 적용` 배너 (모든 화면 위)
export function StaleServerBanner({ stale, onRestart }) {
  if (stale.files.length === 0) return null;
  return (
    <Banner
      status="warning"
      container="section"
      role="status"
      title={`서버 코드 ${stale.files.length}개가 바뀌었습니다 · 서버를 재시작해야 적용됩니다`}
      description={stale.files.slice(0, 5).join(', ') + (stale.files.length > 5 ? ` 외 ${stale.files.length - 5}개` : '')}
      endContent={<Button size="sm" label="빌드 + 서버 재시작" onClick={onRestart} />}
      isDismissable
      dismissLabel="닫기"
      onDismiss={stale.dismiss}
    />
  );
}
