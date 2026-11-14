import React, { useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import * as api from './api.js';
import { useConfirm } from './ConfirmDialog.jsx';
import { Icon } from './icons.jsx';
import { formatRelative } from './util.js';

const formatSize = (bytes) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)}GB` : bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)}MB` : `${Math.ceil(bytes / 1024)}KB`);
// 병합 안 한 작업이 남았을 수 있는 작업 공간 (변경 파일·고유 커밋이 있거나 확인 못 함. git 에 등록 안 된 폴더는 확인할 수 없어 포함)
const hasWork = (worktree) => !worktree.registered || worktree.changedFiles !== 0 || (worktree.branch && worktree.uniqueCommits !== 0);
const worktreeNote = (worktree) => {
  if (!worktree.registered) return 'git 에 등록 안 된 폴더';
  const parts = [worktree.branch ?? '브랜치 없음'];
  parts.push(worktree.changedFiles == null ? '변경 확인 못 함' : `변경 파일 ${worktree.changedFiles}개`);
  if (worktree.branch) parts.push(worktree.uniqueCommits == null ? '커밋 확인 못 함' : `병합 안 한 커밋 ${worktree.uniqueCommits}개`);
  return parts.join(' · ');
};

// 설정 화면: 세션이 없는 스냅숏 폴더·어떤 작업도 쓰지 않는 독립 작업 공간을 찾아 고른 것만 지움 (server/orphans.js)
export function OrphanCleanupSection() {
  const [found, setFound] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [confirmDialog, confirm] = useConfirm();
  const scan = async () => {
    setBusy(true);
    setErrorMessage('');
    try {
      const result = await api.fetchOrphans();
      setFound(result);
      // 남은 작업이 없어 보이는 것만 미리 고름
      setSelected(new Set([...result.snapshots.map((item) => `s:${item.sessionId}`), ...result.worktrees.filter((item) => !hasWork(item)).map((item) => `w:${item.path}`)]));
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setBusy(false);
    }
  };
  const toggle = (id) => setSelected((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const clean = async () => {
    const snapshots = found.snapshots.filter((item) => selected.has(`s:${item.sessionId}`)).map((item) => item.sessionId);
    const worktrees = found.worktrees.filter((item) => selected.has(`w:${item.path}`));
    const risky = worktrees.filter(hasWork).length;
    const ok = await confirm({
      title: `스냅숏 ${snapshots.length}개·작업 공간 ${worktrees.length}개를 지울까요?`,
      target: [...worktrees.map((item) => item.path), ...snapshots.map((sessionId) => `스냅숏 ${sessionId.slice(0, 8)}`)],
      impact: [worktrees.length > 0 && '작업 공간 폴더와 agenthub/ 브랜치를 함께 지움', risky > 0 && `작업 공간 ${risky}개에는 병합 안 한 변경이 있을 수 있음`, '되돌릴 수 없음'],
      confirmLabel: '지우기',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setErrorMessage('');
    try {
      const result = await api.cleanOrphans(snapshots, worktrees.map((item) => item.path));
      setMessage(`${result.removed.length}개 정리${result.failed.length ? `, ${result.failed.length}개 실패` : ''}`);
      if (result.failed.length) setErrorMessage(result.failed.map((item) => `${item.target}: ${item.error}`).join('\n'));
      await scan();
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setBusy(false);
    }
  };
  const total = found ? found.snapshots.length + found.worktrees.length : 0;
  return (
    <section className="stats-section">
      {confirmDialog}
      <h3>고아 작업 공간 청소</h3>
      {errorMessage && <Banner status="error" role="alert" title={errorMessage} />}
      <HStack gap={2} vAlign="center">
        <Button label={busy ? '확인 중…' : found ? '다시 찾기' : '찾기'} isLoading={busy} onClick={scan} />
        {message && <span className="form-hint">{message}</span>}
      </HStack>
      {found && !total && <p className="form-hint">정리할 것이 없습니다.</p>}
      {/* 고른 뒤 아래 단추로 한꺼번에 지우는 선택이라 CheckboxInput. 병합 안 한 변경이 있어 보이는 작업 공간은 빨간 경고 아이콘
          (Astryx 체크박스 이름은 글자색을 바꿀 수 없어 예전처럼 줄 전체를 빨갛게 하지 못함) */}
      {total > 0 && (
        <VStack gap={1} paddingBlock={2}>
          {found.snapshots.map((item) => (
            <CheckboxInput
              key={item.sessionId}
              size="sm"
              label={`스냅숏 ${item.sessionId.slice(0, 8)} · ${formatSize(item.sizeBytes)} · ${formatRelative(item.modifiedAt)}`}
              value={selected.has(`s:${item.sessionId}`)}
              onChange={() => toggle(`s:${item.sessionId}`)}
            />
          ))}
          {found.worktrees.map((item) => (
            <CheckboxInput
              key={item.path}
              size="sm"
              title={item.path}
              labelIcon={hasWork(item) ? <span className="stats-failure"><Icon name="warning" size={14} /></span> : undefined}
              label={`작업 공간 ${item.path} · ${worktreeNote(item)} · ${formatSize(item.sizeBytes)}`}
              value={selected.has(`w:${item.path}`)}
              onChange={() => toggle(`w:${item.path}`)}
            />
          ))}
        </VStack>
      )}
      {total > 0 && <Button variant="destructive" label={`고른 ${selected.size}개 지우기`} isDisabled={busy || !selected.size} onClick={clean} />}
      <p className="form-hint">세션이 없는 되돌리기 스냅숏(data/snapshots)과, 어떤 작업도 쓰지 않는 독립 작업 공간(&lt;저장소&gt;.agenthub-worktrees, 기록만 삭제한 작업 등)을 찾습니다. 작업 공간은 폴더와 agenthub/ 브랜치를 함께 지우며, 병합 안 한 변경이 있어 보이는 것은 빨간 경고 표시를 붙이고 미리 고르지 않습니다. 10분 안에 만든 폴더는 제외합니다.</p>
    </section>
  );
}
