import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { IconButton } from '@astryxdesign/core/IconButton';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';
import { Spinner } from '@astryxdesign/core/Spinner';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { ToggleButton } from '@astryxdesign/core/ToggleButton';
import * as api from './api.js';
import { Icon } from './icons.jsx';
import { DiffLayoutToggle, EditList, FileKindBadge, LineStats, fileStatusLabel, isDocPath, isMarkdownPath } from './DiffViewer.jsx';
import { MarkdownPreview } from './MarkdownPreview.jsx';
import { parseFindings } from '../../shared/review-findings.js';
import { CopyButton, Markdown } from './markdown.jsx';
import { EmptyState, ErrorState, PanelCard, Skeleton } from './PanelParts.jsx';
import { BlameView } from './BlameView.jsx';
import { MemoryProposalList, usePendingMemoryRequests } from './MemoryProposalCard.jsx';
import { ToolsTab, usePendingToolRequests } from './ToolsTab.jsx';
import {
  FILE_SORTS, dirOf, groupByFolder, lastEditSeq, outOfScopeFiles, outOfScopeLabel, planItems, planItemsOfFile, shortSeconds, sortFiles, useNow,
} from './panel-utils.js';
import { PENDING_STATUSES, formatRelative, providerLabel, useStoredState } from './util.js';
import { taskReports } from '../../shared/workflow.js';
import { COMMIT_PREFIX, commitStyleOf, draftCommitMessage } from '../../shared/commit-style.js';

// 실행 중에는 파일이 계속 바뀌므로 변경 목록을 주기적으로 다시 받음 (파일 수정 기록이 생기면 그보다 먼저 바로 받음)
const RUNNING_REFRESH_MS = 15000;
const EDIT_REFRESH_DELAY_MS = 1200;
// 방금 수정된 파일 표시를 유지하는 시간
const FRESH_MS = 60000;
const REASON_PREVIEW_CHARS = 1200;
const REQUEST_PREVIEW_CHARS = 2000;
const EMPTY_MAP = {};

// 변경 파일 목록: 작업이 바뀌면 비우고, 실행 중에는 주기적으로 + 파일 수정 기록이 생길 때 바로 다시 받음
// freshAt: 이번 조회에서 새로 생기거나 수정 횟수가 늘어난 파일의 시각 (방금 수정 표시용)
function useChanges(session) {
  const [state, setState] = useState({ changes: null, errorMessage: '', loading: false, loadedAt: 0, freshAt: EMPTY_MAP });
  const requestRef = useRef(0);
  const previousCountsRef = useRef(null);
  const sessionId = session?.id;
  const status = session?.status;
  const canReview = Boolean(session) && session.kind !== 'hub' && !PENDING_STATUSES.has(status);
  const editSeq = useMemo(() => lastEditSeq(session?.events), [session?.events]);

  const load = useCallback(async () => {
    if (!sessionId) return;
    const requestId = ++requestRef.current;
    setState((previous) => ({ ...previous, loading: true, errorMessage: '' }));
    try {
      const loaded = await api.fetchChanges(sessionId);
      if (requestId !== requestRef.current) return;
      const counts = Object.fromEntries(loaded.files.map((file) => [file.path, file.edits?.length ?? 0]));
      const previousCounts = previousCountsRef.current;
      previousCountsRef.current = counts;
      setState((previous) => {
        const freshAt = { ...previous.freshAt };
        if (previousCounts) {
          for (const [filePath, count] of Object.entries(counts)) if (count > (previousCounts[filePath] ?? 0)) freshAt[filePath] = Date.now();
        }
        return { changes: loaded, errorMessage: '', loading: false, loadedAt: Date.now(), freshAt };
      });
    } catch (error) {
      if (requestId === requestRef.current) setState((previous) => ({ ...previous, errorMessage: error.message, loading: false }));
    }
  }, [sessionId]);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    requestRef.current++;
    previousCountsRef.current = null;
    setState({ changes: null, errorMessage: '', loading: false, loadedAt: 0, freshAt: EMPTY_MAP });
  }, [sessionId]);
  useEffect(() => {
    if (!canReview) return undefined;
    load();
    if (status !== 'running') return undefined;
    const timer = setInterval(load, RUNNING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [sessionId, status, canReview, load]);
  const seenEditSeqRef = useRef(editSeq);
  useEffect(() => {
    // 작업을 바꾼 직후의 순번 변화는 위 효과가 이미 받아오므로 건너뜀
    if (seenEditSeqRef.current === editSeq) return undefined;
    seenEditSeqRef.current = editSeq;
    if (!canReview || status !== 'running') return undefined;
    const timer = setTimeout(() => loadRef.current(), EDIT_REFRESH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [editSeq, canReview, status]);
  useEffect(() => { seenEditSeqRef.current = editSeq; }, [sessionId]);

  return { ...state, load, canReview };
}

// ── 오른쪽 패널: 작업·프로젝트를 고르면 표시. 탭 = 변경 파일(고른 작업의 변경 파일 목록과 커밋) · 기억 요청(공용, 상주 기억 수정안·점검) · 툴(공용, 툴 후보 승인·등록된 툴 목록)
// 기억 요청·툴 탭은 아직 안 본 대기 요청이 있으면 빨간 점. 탭을 열어 두면 지금 대기 중인 요청을 본 것으로 기록 (localStorage)
export function WorkPanel({ session, selectedPath, onSelectFile, onCollapse, onSettingsChanged, onSelectSession }) {
  const [tab, setTab] = useStoredState('workPanel:tab', 'changes');
  const memoryIds = usePendingMemoryRequests();
  const [seenMemoryIds, setSeenMemoryIds] = useStoredState('workPanel:memorySeen', []);
  const memoryKey = memoryIds.join();
  useEffect(() => {
    if (tab === 'memory' && seenMemoryIds.join() !== memoryKey) setSeenMemoryIds(memoryIds);
  }, [tab, memoryKey]);
  const unseenMemory = tab !== 'memory' && memoryIds.some((id) => !seenMemoryIds.includes(id));
  const toolIds = usePendingToolRequests();
  const [seenToolIds, setSeenToolIds] = useStoredState('workPanel:toolSeen', []);
  const toolKey = toolIds.join();
  useEffect(() => {
    if (tab === 'tools' && seenToolIds.join() !== toolKey) setSeenToolIds(toolIds);
  }, [tab, toolKey]);
  const unseenTool = tab !== 'tools' && toolIds.some((id) => !seenToolIds.includes(id));
  const data = useChanges(session);
  const files = data.changes?.files ?? [];
  const items = session?.kind === 'single' ? session.checklist ?? [] : [];
  const plan = useMemo(() => planItems(items), [items]);
  // 아래 고정 동작 줄: 변경 파일 목록이 portal 로 커밋 단추를 넣음. 비면 CSS 로 숨김
  const [footSlot, setFootSlot] = useState(null);

  // 머리줄: 제목·변경 파일 수 + 접기 / 본문(카드, 스크롤) / 아래 고정 동작 줄
  return (
    <aside className="work-panel wp-panel" aria-label="작업 패널">
      <div className="wp-tabbar">
        <div className="wp-tabs">
          <TabList size="sm" role="tablist" value={tab} onChange={setTab}>
            <Tab value="changes" label="변경 파일" panelId="wp-panel-body"
              endContent={session && data.changes && files.length > 0 && <Badge className="wp-tab-badge" variant={outOfScopeFiles(files).length > 0 ? 'error' : 'neutral'} label={String(files.length)} />} />
            <Tab value="memory" label="기억 요청" panelId="wp-panel-body"
              endContent={unseenMemory ? <StatusDot variant="error" label="새 기억 요청" /> : memoryIds.length > 0 && <Badge className="wp-tab-badge" variant="neutral" label={String(memoryIds.length)} />} />
            <Tab value="tools" label="툴" panelId="wp-panel-body"
              endContent={unseenTool ? <StatusDot variant="error" label="새 툴 요청" /> : toolIds.length > 0 && <Badge className="wp-tab-badge" variant="neutral" label={String(toolIds.length)} />} />
          </TabList>
        </div>
        <CollapseButton onCollapse={onCollapse} />
      </div>
      <div className="work-panel-body" id="wp-panel-body" role="tabpanel">
        {tab === 'memory'
          ? <MemoryProposalList onResidentCreated={onSettingsChanged} refreshKey={memoryKey} />
          : tab === 'tools'
          ? <ToolsTab refreshKey={toolKey} onSelectSession={onSelectSession} />
          : session
          ? <ChangedFilesTab session={session} data={data} plan={plan} selectedPath={selectedPath} onSelectFile={onSelectFile} footSlot={footSlot} />
          : <EmptyState icon="☰" title="왼쪽에서 작업을 고르세요" hint="고른 작업이 바꾼 파일이 여기에 나옵니다." />}
      </div>
      <div className="wp-foot" ref={setFootSlot} />
    </aside>
  );
}

// 작업 패널 접기 단추 (탭 줄 오른쪽·작업 미선택 머리줄)
function CollapseButton({ onCollapse }) {
  return <IconButton size="sm" variant="ghost" className="work-panel-toggle" icon={<Icon name="chevronRight" size={16} />} label="작업 패널 접기" tooltip="작업 패널 접기" aria-expanded onClick={onCollapse} />;
}

const fileNameOfPath = (filePath) => filePath.split('/').at(-1);

// 턴 단위 저장점·작업 전으로 되돌리기: Claude 가 턴마다 파일을 처음 고치기 직전 서버가 보관한 내용으로 복원 (server/snapshots.js)
// 저장점 = 파일을 고친 턴·되돌리기마다 하나. 그 저장점이 끝난 상태로 되돌림. 마지막 저장점의 끝은 지금 상태라 버튼 없음
// 셸 명령으로 바꾼 파일과 이 기능 전(2026-10-22)에 고친 파일은 보관되지 않아 목록에 없음. 턴별 기록은 2026-10-23 부터
function RestoreBox({ sessionId, onChanged }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    api.fetchSnapshots(sessionId).then(setState).catch((failure) => setError(failure.message));
  }, [sessionId]);
  const files = state?.files;
  const points = state?.points ?? [];
  if (!files?.length && !error) return null;
  // targets: 파일 몇 개만 작업 전으로 / point: 저장점 끝 상태로 (둘 다 없으면 전부 작업 전으로)
  const restore = async ({ targets, point } = {}) => {
    const message = point
      ? `저장점 "${point.label}"(${new Date(point.at).toLocaleTimeString()}) 이 끝난 상태로 되돌립니다.\n그 뒤 턴에서 고친 파일을 그때 내용으로 돌리고, 그 뒤에 새로 만든 파일은 지웁니다.`
      : `${targets ? `"${targets[0].relativePath}"` : '이 작업이 고친 파일 전부'}(${targets ? targets.length : files.length}개)를 작업 전 상태로 되돌립니다.\n이 작업이 새로 만든 파일은 지웁니다.`;
    if (!window.confirm(`${message}\n그 뒤에 직접 고친 내용도 사라집니다 (되돌리기 직전 내용은 새 저장점으로 남음). 진행할까요?`)) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.restoreSnapshots(sessionId, { keys: targets?.map((file) => file.key), point: point?.id });
      setState(result);
      const count = result.restored.length + result.removed.length;
      setNotice(count || result.failed.length
        ? `되돌림: 복원 ${result.restored.length}개 · 삭제 ${result.removed.length}개${result.failed.length ? ` · 실패 ${result.failed.length}개 (${result.failed[0].error})` : ''}`
        : '이미 그 상태라 바꾼 파일이 없습니다');
      await onChanged();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="wp-card restore-box">
      <summary className="form-hint">되돌리기 · 저장점 {points.length}개 · 원본 보관 {files?.length ?? 0}개</summary>
      {error && <Banner status="error" role="alert" title={error} />}
      {points.length > 0 && (
        <div className="restore-points" aria-label="턴 단위 저장점">
          <p className="form-hint">턴 단위 저장점 (오래된 순) — 고른 저장점이 끝난 상태로 되돌립니다</p>
          {points.map((point, index) => (
            <div key={point.id} className={`restore-row${point.kind === 'revert' ? ' restore-row-revert' : ''}`}>
              <span title={point.files.join('\n')}>
                {index + 1}. {point.kind === 'revert' ? '↺ ' : ''}{point.label}
                <span className="form-hint"> · {new Date(point.at).toLocaleTimeString()} · 파일 {point.files.length}개</span>
              </span>
              {index === points.length - 1
                ? <span className="form-hint">지금 상태</span>
                : <Button size="sm" label="이 상태로" isDisabled={busy} onClick={() => restore({ point })} />}
            </div>
          ))}
        </div>
      )}
      <p className="form-hint">파일별 작업 전 원본</p>
      {files?.map((file) => (
        <div key={file.key} className="restore-row">
          <span title={file.path}>{file.existed ? '' : '(새 파일) '}{file.relativePath}</span>
          {file.restoredAt && <span className="form-hint">되돌림 {new Date(file.restoredAt).toLocaleTimeString()}</span>}
          <Button size="sm" icon={<Icon name="undo" size={14} />} label="되돌리기" isDisabled={busy} onClick={() => restore({ targets: [file] })} />
        </div>
      ))}
      {files?.length > 0 && (
        <div className="commit-box-actions">
          <Button size="sm" variant="destructive" label={busy ? '되돌리는 중…' : '모두 작업 전으로'} isLoading={busy} onClick={() => restore()} />
        </div>
      )}
      {notice && <p className="form-hint" role="status">{notice}</p>}
      <p className="form-hint review-points-basis">Claude 의 파일 도구로 턴마다 처음 고치기 직전 내용입니다. 셸 명령으로 바꾼 파일은 보관되지 않습니다. 되돌리기도 저장점으로 남아, 되돌리기를 취소하려면 그 바로 앞 저장점을 고르면 됩니다.</p>
    </details>
  );
}

// 줄 고르기: 조각(hunk)의 바뀐 줄(+/-) 키 `조각번호:줄번호`
const isChangedLine = (line) => line.sign === '+' || line.sign === '-';
const changedKeys = (hunk, hunkIndex) => hunk.lines.flatMap((line, lineIndex) => (isChangedLine(line) ? [`${hunkIndex}:${lineIndex}`] : []));
const pickLines = (hunks, test) => new Set(hunks.flatMap((hunk, hunkIndex) => hunk.lines.flatMap((line, lineIndex) => (isChangedLine(line) && test(line) ? [`${hunkIndex}:${lineIndex}`] : []))));
// 커밋 요청의 parts 값 [{ id, lines }] (고른 줄이 없는 조각은 뺌)
const picksOf = (part) => part.hunks
  .map((hunk, hunkIndex) => ({ id: hunk.id, lines: hunk.lines.flatMap((line, lineIndex) => (part.picked.has(`${hunkIndex}:${lineIndex}`) ? [lineIndex] : [])) }))
  .filter((pick) => pick.lines.length);

// 변경 파일 행 아래에 펼치는 줄 고르기 (소스트리의 줄 단위 스테이징처럼). 이 작업이 바꾼 것으로 보이는 줄은 왼쪽 띠(mine)
function PartialPicker({ part, onToggle, onPreset, onClose }) {
  if (part.loading) return <p className="form-hint partial-picker partial-picker-loading" role="status"><Spinner size="sm" shade="subtle" aria-hidden />바뀐 부분을 불러오는 중…</p>;
  if (part.error) {
    return (
      <div className="partial-picker">
        <Banner status="error" role="alert" title={part.error} endContent={<Button size="sm" variant="ghost" label="파일 전체로" onClick={onClose} />} />
      </div>
    );
  }
  const total = part.hunks.reduce((sum, hunk, hunkIndex) => sum + changedKeys(hunk, hunkIndex).length, 0);
  return (
    <div className="partial-picker">
      <div className="partial-picker-head">
        <span className="form-hint">
          커밋할 줄 {part.picked.size}/{total}
          {part.mine ? '' : ' · 이 작업의 줄을 찾지 못해 전부 골라 둠'}
        </span>
        {part.mine && <Button size="sm" variant="ghost" label="이 작업만" tooltip="왼쪽 띠가 있는 줄(이 작업이 바꾼 것으로 보이는 줄)만 고름" onClick={() => onPreset('mine')} />}
        <Button size="sm" variant="ghost" label="전부" onClick={() => onPreset('all')} />
        <Button size="sm" variant="ghost" label="해제" onClick={() => onPreset('none')} />
        <Button size="sm" variant="ghost" label="파일 전체로" tooltip="줄 고르기를 닫고 파일 전체를 커밋" onClick={onClose} />
      </div>
      {part.hunks.map((hunk, hunkIndex) => {
        const keys = changedKeys(hunk, hunkIndex);
        const on = keys.filter((key) => part.picked.has(key)).length;
        return (
          <div key={hunk.id} className="partial-hunk">
            <div className="partial-hunk-head">
              <CheckboxInput
                size="sm"
                label={hunk.head}
                value={on === keys.length ? true : on > 0 ? 'indeterminate' : false}
                onChange={() => onToggle(keys, on !== keys.length)}
              />
            </div>
            {/* 바뀐 줄 단추는 raw 유지: diff 줄 배치(고정폭·white-space: pre·왼쪽 띠)를 그대로 써야 해 Astryx Button(한 줄 가운데 정렬·고정 높이)이 맞지 않음 */}
            <div className="partial-lines">
              {hunk.lines.map((line, lineIndex) => {
                if (!isChangedLine(line)) return <div key={lineIndex} className="partial-line">{line.sign === '\\' ? `\\${line.text}` : `  ${line.text}`}</div>;
                const key = `${hunkIndex}:${lineIndex}`;
                const picked = part.picked.has(key);
                return (
                  <button
                    type="button"
                    key={lineIndex}
                    className={`partial-line ${line.sign === '+' ? 'added' : 'removed'}${picked ? ' picked' : ''}${line.mine ? ' mine' : ''}`}
                    onClick={() => onToggle([key], !picked)}
                    aria-pressed={picked}
                    title={`${line.sign === '+' ? `새 ${line.new}줄` : `옛 ${line.old}줄`}${line.mine ? ' · 이 작업이 바꾼 줄로 보임' : ''}\n누르면 커밋 대상에 넣거나 뺌`}
                  >
                    {line.sign} {line.text}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// footSlot: 패널 아래 고정 동작 줄 요소 (커밋 단추를 portal 로 넣음)
function ChangedFilesTab({ session, data, plan, selectedPath, onSelectFile, footSlot }) {
  const { changes, errorMessage, loading, loadedAt, freshAt, canReview, load } = data;
  const [query, setQuery] = useState('');
  const [sortId, setSortId] = useStoredState('workPanelFileSort', 'order');
  const [grouped, setGrouped] = useStoredState('workPanelFileGroup', false);
  // 계획 밖 파일은 목록에서만 숨김 (커밋 선택·전체 선택 대상은 그대로)
  const [hideUnplanned, setHideUnplanned] = useStoredState('workPanelHideUnplanned', true);
  const [checked, setChecked] = useState(() => new Set());
  // 줄 고르기를 연 파일: { 경로: { loading } | { error } | { hunks, picked: Set, mine } }. 연 파일은 고른 줄만 커밋
  const [parts, setParts] = useState({});
  const [commitMessage, setCommitMessage] = useState('');
  const [committing, setCommitting] = useState(false);
  const [commitNotice, setCommitNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const now = useNow(5000, Boolean(loadedAt));
  const sessionId = session?.id;

  // 커밋 메시지를 직접 고쳤으면 초안으로 덮어쓰지 않음
  const commitEditedRef = useRef(false);
  // 다른 작업을 고르면 걸러 둔 조건과 커밋 입력을 비움
  useEffect(() => {
    setQuery('');
    setChecked(new Set());
    setParts({});
    // 메시지는 아래 초안 효과가 채움
    commitEditedRef.current = false;
    setCommitNotice('');
    setActionError('');
  }, [sessionId]);

  const allFiles = changes?.files ?? [];
  // 커밋 메시지 초안: `[개발] 작업 제목` 고정, 최근 커밋 제목의 마침표·대소문자만 따름 (shared/commit-style.js)
  const commitStyle = useMemo(() => commitStyleOf(changes?.git?.subjects), [changes?.git?.subjects]);
  const commitDraft = draftCommitMessage({ title: session?.title, purpose: session?.purpose, files: allFiles.map((file) => file.path) }, commitStyle);
  useEffect(() => {
    if (!commitEditedRef.current) setCommitMessage(commitDraft);
  }, [commitDraft, sessionId]);
  const totalAdded = allFiles.reduce((sum, file) => sum + (file.added ?? 0), 0);
  const totalRemoved = allFiles.reduce((sum, file) => sum + (file.removed ?? 0), 0);
  const maxChange = Math.max(1, ...allFiles.map((file) => (file.added ?? 0) + (file.removed ?? 0)));
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  // `범위 밖` 이 함께 붙은 파일은 경고가 우선이라 숨기지 않음
  const isUnplanned = (file) => outOfScopeLabel(file)?.text === '계획 밖';
  const unplannedCount = allFiles.filter(isUnplanned).length;
  const hidingUnplanned = hideUnplanned && unplannedCount > 0;

  const visibleFiles = useMemo(() => {
    let list = allFiles;
    if (hidingUnplanned) list = list.filter((file) => !isUnplanned(file));
    if (terms.length) list = list.filter((file) => terms.every((term) => file.path.toLowerCase().includes(term)));
    return sortFiles(list, sortId);
  }, [allFiles, query, sortId, hidingUnplanned]);
  const groups = useMemo(() => (grouped ? groupByFolder(visibleFiles) : [{ dir: null, files: visibleFiles }]), [grouped, visibleFiles]);
  // 화면에 보이는 순서 그대로의 목록 (↑↓ 이동 기준)
  const orderedFiles = useMemo(() => groups.flatMap((group) => group.files), [groups]);

  if (!session) return <EmptyState icon="📂" title="작업을 고르면 변경 파일이 나옵니다" hint="왼쪽 목록에서 작업을 고르면 이 작업에서 AI 가 고친 파일을 여기서 검토합니다." />;
  if (!canReview) {
    return session.kind === 'hub'
      ? <EmptyState icon="💬" title="허브 대화는 변경 파일을 추적하지 않습니다" />
      : <EmptyState icon="⏳" title="아직 시작하지 않은 작업입니다" hint="실행이 시작되면 AI 가 고친 파일이 여기에 쌓이고 자동으로 갱신됩니다." />;
  }
  if (errorMessage && !changes) return <ErrorState message={errorMessage} onRetry={load} />;
  if (!changes) return <Skeleton rows={5} />;

  // 목록 포커스에서 ↑↓ 로 파일 이동
  const handleKeyDown = (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const index = orderedFiles.findIndex((file) => file.path === selectedPath);
    const nextIndex = index === -1 ? 0 : event.key === 'ArrowDown' ? Math.min(orderedFiles.length - 1, index + 1) : Math.max(0, index - 1);
    const next = orderedFiles[nextIndex];
    if (next) {
      onSelectFile(next);
      event.currentTarget.querySelector(`[data-path="${CSS.escape(next.path)}"]`)?.focus();
    }
  };

  // 커밋: 서버가 git 상태를 붙여 준 경우(저장소 안, 실행 중 아님)에만. 이미 커밋했거나 되돌린 파일(clean)은 대상에서 뺌
  const gitInfo = changes.git;
  const committable = gitInfo ? allFiles.filter((file) => file.gitState && file.gitState !== 'clean' && file.gitState !== 'outside') : [];
  // 줄 고르기에서 아무 줄도 안 고른 파일은 빼고, 불러오는 중·오류인 파일이 있으면 커밋을 막음 (파일 전체로 잘못 커밋되지 않게)
  const checkedFiles = committable.filter((file) => checked.has(file.path) && !(parts[file.path]?.picked && parts[file.path].picked.size === 0));
  const partialCount = checkedFiles.filter((file) => parts[file.path]?.picked).length;
  const partialBlocked = checkedFiles.some((file) => parts[file.path] && !parts[file.path].picked);
  const toggleChecked = (filePath) => setChecked((previous) => {
    const next = new Set(previous);
    if (!next.delete(filePath)) next.add(filePath);
    return next;
  });
  const closePartial = (filePath) => setParts(({ [filePath]: _closed, ...rest }) => rest);
  const openPartial = async (file) => {
    setParts((previous) => ({ ...previous, [file.path]: { loading: true } }));
    setChecked((previous) => new Set(previous).add(file.path));
    let next;
    try {
      const result = await api.fetchHunks(session.id, file.path);
      const mine = result.hunks.some((hunk) => hunk.lines.some((line) => line.mine));
      next = { hunks: result.hunks, mine, picked: pickLines(result.hunks, mine ? (line) => line.mine : () => true) };
    } catch (error) {
      next = { error: error.message };
    }
    // 불러오는 사이 닫았으면 다시 열지 않음
    setParts((previous) => (previous[file.path] ? { ...previous, [file.path]: next } : previous));
  };
  const updatePicked = (filePath, change) => setParts((previous) => {
    const part = previous[filePath];
    return part?.picked ? { ...previous, [filePath]: { ...part, picked: change(part) } } : previous;
  });
  const togglePicked = (filePath, keys, on) => updatePicked(filePath, (part) => {
    const picked = new Set(part.picked);
    for (const key of keys) if (on) picked.add(key); else picked.delete(key);
    return picked;
  });
  const presetPicked = (filePath, preset) => updatePicked(filePath, (part) => pickLines(part.hunks, preset === 'mine' ? (line) => line.mine : () => preset === 'all'));
  const commit = async (targets) => {
    if (committing || !targets.length || partialBlocked) return;
    setCommitting(true);
    setCommitNotice('');
    setActionError('');
    try {
      const partPicks = Object.fromEntries(targets.filter((file) => parts[file.path]?.picked).map((file) => [file.path, picksOf(parts[file.path])]));
      const result = await api.commitChanges(session.id, targets.map((file) => file.path), commitMessage, partPicks);
      setChecked(new Set());
      setParts({});
      const extra = `${result.partialFiles?.length ? ` (줄 골라 ${result.partialFiles.length}개)` : ''}${result.metaFiles.length ? ` (.meta ${result.metaFiles.length}개 포함)` : ''}`;
      const hookNote = result.extraFiles?.length ? ` · 커밋 훅이 더한 파일 ${result.extraFiles.length}개: ${result.extraFiles.join(', ')}` : '';
      setCommitNotice(`커밋 ${result.hash} · ${result.branch} · 파일 ${result.files.length}개${extra}${hookNote}`);
      if (result.indexWarning) setActionError(result.indexWarning);
      await load();
    } catch (error) {
      setActionError(error.message);
    } finally {
      setCommitting(false);
    }
  };

  const renderFile = (file) => {
    const fresh = now - (freshAt[file.path] ?? 0) < FRESH_MS && session.status === 'running';
    const planned = planItemsOfFile(plan, file.path);
    const size = (file.added ?? 0) + (file.removed ?? 0);
    const dir = dirOf(file.path);
    return (
      <div key={file.path} className={`wp-file${file.path === selectedPath ? ' selected' : ''}${fresh ? ' fresh' : ''}`}>
        {gitInfo && (
          <CheckboxInput
            size="sm"
            className="diff-file-check"
            label={`${file.path} 커밋 대상으로 선택`}
            isLabelHidden
            value={checked.has(file.path)}
            isDisabled={!committable.includes(file)}
            disabledMessage={file.gitState === 'clean' ? '변경 없음 (이미 커밋했거나 원래대로 되돌림)' : file.gitState === 'outside' ? '이 저장소 밖의 파일' : undefined}
            onChange={() => toggleChecked(file.path)}
          />
        )}
        {/* 파일 행 본체는 raw 유지: ↑↓ 이동이 data-path 로 단추를 찾아 포커스하고, 종류 표식·이름·흐린 폴더 배치라 Astryx Button 에 맞지 않음 */}
        <button
          data-path={file.path}
          className="wp-file-main"
          onClick={() => onSelectFile(file.path === selectedPath ? null : file)}
          aria-current={file.path === selectedPath ? 'true' : undefined}
          title={`${file.path}\n누르면 가운데에서 수정 내용·의도를 봅니다 (다시 누르면 작업 로그로)`}
        >
          <FileKindBadge path={file.path} />
          <span className="wp-file-name">
            <span className={`file-status file-status-${file.status}`}>{fileStatusLabel(file)}</span> {fileNameOfPath(file.path)}
            {!grouped && dir && <span className="wp-file-dir">{dir}</span>}
          </span>
          {fresh && <Badge className="wp-file-new" variant="info" label="방금 수정" />}
        </button>
        {/* 오른쪽: +N −N 과 그 아래 변경량 막대 */}
        <span className="wp-file-stats">
          <LineStats file={file} />
          {size > 0 && (
            <span className="wp-change-bar" aria-hidden="true">
              <span className="added" style={{ width: `${((file.added ?? 0) / maxChange) * 100}%` }} />
              <span className="removed" style={{ width: `${((file.removed ?? 0) / maxChange) * 100}%` }} />
            </span>
          )}
        </span>
        {/* 둘째 줄(있을 때만): 줄 고르기·커밋됨·범위 밖·계획 표시 */}
        <span className="wp-file-side">
          {gitInfo && file.gitState === 'changed' && (
            <Button
              size="sm"
              variant="ghost"
              label={parts[file.path] ? '줄 고르기 닫기' : '줄 고르기'}
              tooltip={parts[file.path] ? '줄 고르기를 닫고 파일 전체를 커밋' : '이 파일에서 커밋할 줄만 고름 (이 작업이 바꾼 줄을 미리 골라 둠)'}
              aria-expanded={Boolean(parts[file.path])}
              onClick={() => (parts[file.path] ? closePartial(file.path) : openPartial(file))}
            />
          )}
          {file.gitState === 'clean' && <Badge variant="success" label="커밋됨" title="git 에 바뀐 내용이 없음 (이미 커밋했거나 원래대로 되돌림)" />}
          {outOfScopeLabel(file) && <Badge variant="warning" label={outOfScopeLabel(file).text} title={outOfScopeLabel(file).title} />}
          {planned.length > 0 && (
            <Badge
              variant="neutral"
              label={`계획 ${planned.map((item) => item.number).join('·')}`}
              title={`계획 항목\n${planned.map((item) => `${item.number}. ${item.label}`).join('\n')}`}
            />
          )}
        </span>
        {parts[file.path] && (
          <PartialPicker
            part={parts[file.path]}
            onToggle={(keys, on) => togglePicked(file.path, keys, on)}
            onPreset={(preset) => presetPicked(file.path, preset)}
            onClose={() => closePartial(file.path)}
          />
        )}
      </div>
    );
  };
  const filtering = terms.length > 0 || hidingUnplanned;
  const clearFilters = () => {
    setQuery('');
    // 체크박스가 보일 때(계획 밖 파일이 있을 때)만 끔. 저장된 설정이라 다른 작업에 번지지 않게
    if (hidingUnplanned) setHideUnplanned(false);
  };

  const canCommit = Boolean(gitInfo) && committable.length > 0;

  // 카드: 변경 파일(머리·도구·경고·목록) → 커밋 메시지 → 결과 알림 → 되돌리기 → 커밋 기록. 커밋 단추는 패널 아래 고정 줄
  return (
    <>
      <PanelCard
        className="wp-files-card"
        title="변경 파일"
        meta={<>{allFiles.length}개 <span className="line-added">+{totalAdded}</span> <span className="line-removed">−{totalRemoved}</span></>}
        actions={<Button size="sm" variant="ghost" icon={<Icon name="refresh" size={14} />} label="새로고침" tooltip="변경 파일 목록 다시 받기" isLoading={loading} onClick={load} />}
        aria-label="변경 파일"
      >
        <p className="form-hint wp-refresh-note">
          {loadedAt ? `${shortSeconds(now - loadedAt)} 갱신` : '확인 중…'}
          {session.status === 'running' ? ' · 실행 중이라 자동 갱신' : ''}
        </p>
        {errorMessage && <ErrorState message={errorMessage} onRetry={load} />}
        {allFiles.length > 0 && (
          <div className="wp-file-tools">
            <TextInput
              type="search"
              size="sm"
              label="변경 파일 경로 검색"
              isLabelHidden
              width="100%"
              value={query}
              onChange={setQuery}
              placeholder="경로 검색 (띄어쓰기로 여러 단어)"
            />
            <div className="wp-file-tools-row">
              <Selector
                size="sm"
                label="정렬 기준"
                isLabelHidden
                options={FILE_SORTS.map(([id, label]) => ({ value: id, label }))}
                value={sortId}
                onChange={setSortId}
              />
              <CheckboxInput size="sm" label="폴더별" value={grouped} onChange={setGrouped} />
              {unplannedCount > 0 && <CheckboxInput size="sm" label={`계획 밖 제외 (${unplannedCount})`} value={hideUnplanned} onChange={setHideUnplanned} />}
              <CopyButton text={visibleFiles.map((file) => file.path).join('\n')} label="경로 복사" />
            </div>
          </div>
        )}
        {outOfScopeFiles(allFiles).length > 0 && (
          <Banner
            className="out-of-scope-warning"
            status="warning"
            role="status"
            title={`요청 범위 밖 수정 ${outOfScopeFiles(allFiles).length}개`}
            description={`${changes.review?.scope?.length ? `수정 범위(${changes.review.scope.join(', ')})` : '체크리스트 계획'}에 없는 파일입니다. 의도한 수정인지 확인하세요`}
          >
            <ul className="out-of-scope-files">
              {outOfScopeFiles(allFiles).map((file) => <li key={file.path}>{file.path}</li>)}
            </ul>
          </Banner>
        )}
        {allFiles.length === 0 && (
          session.status === 'running'
            ? <EmptyState icon="🔍" title="AI 가 아직 파일을 고치지 않았습니다" hint="분석·조사 단계일 수 있습니다. 파일이 바뀌면 자동으로 나타납니다." />
            : <EmptyState icon="∅" title="AI 가 고친 파일이 없습니다" hint="조사·질문 작업이거나, 셸 명령으로 바꾼 파일은 기록에 남지 않아 빠집니다.">
              <Button size="sm" label="다시 확인" isLoading={loading} onClick={load} />
            </EmptyState>
        )}
        {allFiles.length > 0 && visibleFiles.length === 0 && (
          <EmptyState icon="🔎" title="조건에 맞는 파일이 없습니다">
            {filtering && <Button size="sm" label="조건 해제" onClick={clearFilters} />}
          </EmptyState>
        )}
        <nav className="work-panel-files" aria-label="변경 파일 목록" onKeyDown={handleKeyDown}>
          {groups.map((group) => (
            <React.Fragment key={group.dir ?? '*'}>
              {group.dir !== null && <div className="wp-group-head" title={group.dir}>{group.dir || '(작업 폴더 바로 아래)'} <Badge variant="neutral" label={group.files.length} /></div>}
              {group.files.map(renderFile)}
            </React.Fragment>
          ))}
        </nav>
      </PanelCard>
      {canCommit && (
        <PanelCard title="커밋" meta={<>브랜치 <strong>{gitInfo.branch}</strong></>} aria-label="커밋">
          <TextArea
            label="커밋 메시지"
            isLabelHidden
            width="100%"
            value={commitMessage}
            onChange={(value) => {
              commitEditedRef.current = true;
              setCommitMessage(value);
            }}
            rows={2}
            placeholder="커밋 메시지"
          />
          <p className="form-hint review-points-basis" title={commitStyle ? `최근 커밋 예: ${commitStyle.example}` : undefined}>
            커밋 메시지는 항상 {COMMIT_PREFIX} 로 시작 (지워도 커밋할 때 붙음){commitStyle?.period ? ' · 최근 커밋처럼 마침표' : ''}
          </p>
          {commitMessage !== commitDraft && (
            <div className="commit-box-actions">
              <Button size="sm" variant="ghost" icon={<Icon name="undo" size={14} />} label="초안으로" tooltip="직접 고친 커밋 메시지를 자동 초안으로 되돌림" onClick={() => { commitEditedRef.current = false; setCommitMessage(commitDraft); }} />
            </div>
          )}
          <p className="form-hint review-points-basis">
            이 작업이 고친 파일만 커밋합니다 (다른 파일의 변경·스테이징은 그대로). 같은 파일에 작업 전 변경이나 다른 작업의 변경이 섞였으면 '줄 고르기' 로 이 작업의 줄만 골라 커밋하세요 (수정된 파일만). Unity .meta 는 자동 포함.
          </p>
        </PanelCard>
      )}
      {commitNotice && <Banner className="commit-notice" status="success" role="status" title={commitNotice} />}
      {actionError && <Banner className="commit-notice" status="error" role="alert" title={actionError} />}
      {session.kind === 'single' && session.status !== 'running' && <RestoreBox key={`restore:${session.id}:${session.turnCount ?? 0}`} sessionId={session.id} onChanged={load} />}
      {changes.commits?.length > 0 && (
        <details className="wp-card commit-history">
          <summary className="form-hint">이 작업의 커밋 {changes.commits.length}건</summary>
          {changes.commits.slice().reverse().map((entry) => (
            <p key={`${entry.hash}-${entry.at}`} className="form-hint" title={entry.files.join('\n')}>
              {entry.hash} · {formatRelative(entry.at)} · {entry.files.length}개 · {entry.message.split('\n')[0]}
            </p>
          ))}
        </details>
      )}
      {canCommit && footSlot && createPortal(
        <div className="wp-foot-actions">
          <Button
            label={checkedFiles.length === committable.length ? '선택 해제' : '전체 선택'}
            tooltip="커밋할 수 있는 파일을 모두 선택하거나 해제"
            onClick={() => setChecked(checkedFiles.length === committable.length ? new Set() : new Set(committable.map((file) => file.path)))}
          />
          <Button
            variant="primary"
            label={committing ? '커밋 중…' : `선택 ${checkedFiles.length}개 커밋${partialCount ? ` (줄 골라 ${partialCount}개)` : ''}`}
            isLoading={committing}
            isDisabled={!commitMessage.trim() || !checkedFiles.length || partialBlocked}
            onClick={() => commit(checkedFiles)}
          />
        </div>,
        footSlot,
      )}
    </>
  );
}

// ── 가운데: 고른 파일의 변경 의도와 변경 내용(코드 보기) ──
export function FileChangeView({ session, file, onClose, onSelectSession = null }) {
  // 수정 조각 대신 지금 파일 전체를 줄마다 마지막으로 바꾼 작업과 함께 보기 (BlameView)
  const [blameOn, setBlameOn] = useStoredState('fileBlameOn', false);
  // 목록에서 받은 파일(수정 기록 포함)을 먼저 보여주고, 새로고침하면 최신 기록으로 교체
  const [current, setCurrent] = useState(file);
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [wrap, setWrap] = useStoredState('codeViewWrap', false);
  const [layout, setLayout] = useStoredState('diffLayout', 'unified');
  const [intentOpen, setIntentOpen] = useStoredState('fileIntentOpen', true);
  // md 파일 보기 방식: 'preview'(문서 미리보기) | 'diff'(수정 조각). 변경 파일 창(DiffViewer)과 같은 저장 값
  const [docView, setDocView] = useStoredState('docView', 'preview');

  useEffect(() => {
    setCurrent(file);
    setLoadError('');
  }, [file]);
  useEffect(() => {
    if (!revision) return undefined;
    let active = true;
    setLoadError('');
    api.fetchChanges(session.id)
      .then(({ files }) => active && setCurrent(files.find((candidate) => candidate.path === file.path) ?? { ...file, edits: [] }))
      .catch((error) => active && setLoadError(error.message));
    return () => {
      active = false;
    };
  }, [revision]);

  // Esc 로 작업 로그로 돌아감 (입력 중이거나 대화상자가 열려 있으면 무시)
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      if (event.target.closest?.('input, textarea, select')) return;
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const notes = useMemo(() => findEditIntents([
    { label: providerLabel(session.provider), events: session.events ?? [] },
  ], file.path), [session.events, file.path]);
  const mentions = useMemo(() => summaryMentions(session, file.path), [session.events, file.path]);
  // 미니맵의 Codex 지적 표식: 마지막 검증 보고의 지적 제목 (이 파일을 언급하고 코드 조각을 인용한 것만 줄에 연결됨)
  const findings = useMemo(() => {
    const review = (session.events ?? []).findLast((event) => event.kind === 'result' && event.source);
    return review ? parseFindings(review.text).findings : [];
  }, [session.events]);

  // 지운 파일·내용이 남지 않은 수정 기록(Codex·셸)만 있는 파일은 미리보기 없음 (DiffViewer 와 같은 조건)
  const canPreview = isMarkdownPath(file.path) && current.status !== 'D' && (current.edits ?? []).some((edit) => edit.after !== undefined);
  const blameShown = blameOn && current.status !== 'D';
  const previewShown = canPreview && docView !== 'diff' && !blameShown;

  return (
    <section className="file-change-view" aria-label={`${file.path} 변경 내용`}>
      <header className="file-change-header">
        <FileKindBadge path={file.path} />
        <span className={`file-status file-status-${current.status}`}>{fileStatusLabel(current)}</span>
        <span className="file-change-path" title={file.path}>{file.path}</span>
        <LineStats file={current} />
        {canPreview && !blameShown && (
          <SegmentedControl size="sm" label="문서 보기 방식" value={previewShown ? 'preview' : 'diff'} onChange={setDocView}>
            <SegmentedControlItem value="preview" label="미리보기" title="지금 파일을 문서로 보기. 이 작업이 바꾼 절은 왼쪽 막대" />
            <SegmentedControlItem value="diff" label="변경" title="수정 조각(바뀌기 전·후 줄) 보기" />
          </SegmentedControl>
        )}
        {!blameShown && !previewShown && <DiffLayoutToggle layout={layout} onChange={setLayout} />}
        <CheckboxInput size="sm" label="줄바꿈" value={wrap || isDocPath(file.path)} isDisabled={isDocPath(file.path)} onChange={setWrap} />
        <Button size="sm" variant="ghost" icon={<Icon name="refresh" size={14} />} label="새로고침" tooltip="변경 내용·의도 다시 받기" onClick={() => setRevision((previous) => previous + 1)} />
        {current.status !== 'D' && (
          <ToggleButton
            size="sm"
            label="작업 기준 blame"
            tooltip="지금 파일의 줄마다 마지막으로 바꾼 허브 작업과 요청 (작업 기록으로 추정). 다시 누르면 수정 조각 보기"
            isPressed={blameOn}
            onPressedChange={setBlameOn}
          />
        )}
        <Button size="sm" icon={<Icon name="chevronLeft" size={14} />} label="작업 로그" tooltip="작업 로그로 돌아가기 (Esc)" onClick={onClose} />
      </header>
      <div className="file-intent">
        <Button
          size="sm"
          variant="ghost"
          icon={<Icon name={intentOpen ? 'chevronDown' : 'chevronRight'} size={14} />}
          label={`변경 의도${notes.length > 0 ? ` · 수정 기록 ${notes.reduce((sum, note) => sum + note.count, 0)}건` : ''}`}
          aria-expanded={intentOpen}
          onClick={() => setIntentOpen(!intentOpen)}
        />
        {intentOpen && (
          <div className="file-intent-body">
            {mentions.length > 0 && (
              <div className="file-intent-mentions">
                <h5>결과 보고에서 이 파일 언급</h5>
                <Markdown text={mentions.join('\n')} />
              </div>
            )}
            {notes.length === 0 && (
              <p className="form-hint">
                수정 직전 설명을 찾지 못했습니다. 기록 형식이 달라 연결하지 못했을 수 있습니다.
              </p>
            )}
            {notes.map((note, index) => <IntentNote key={index} note={note} />)}
          </div>
        )}
      </div>
      {loadError && <Banner className="file-change-error" status="error" role="alert" title="불러오기 실패" description={loadError} />}
      {blameShown
        ? <BlameView key={revision} session={session} filePath={file.path} onSelectSession={onSelectSession} />
        : previewShown
          ? <MarkdownPreview key={revision} sessionId={session.id} path={file.path} />
          : <EditList file={current} wrap={wrap} layout={layout} minimap findings={findings} />}
    </section>
  );
}

function IntentNote({ note }) {
  const [expanded, setExpanded] = useState(false);
  const isLong = note.reason.length > REASON_PREVIEW_CHARS;
  const reason = isLong && !expanded ? `${note.reason.slice(0, REASON_PREVIEW_CHARS).trimEnd()}…` : note.reason;
  return (
    <article className="file-intent-note">
      <div className="file-intent-meta">
        <strong>{note.label}</strong> · {note.tool}{note.count > 1 ? ` ×${note.count}` : ''}{note.at && ` · ${formatRelative(note.at)}`}
      </div>
      {reason ? <Markdown text={reason} /> : <p className="form-hint">수정 직전에 남긴 설명 없음</p>}
      {isLong && <Button size="sm" variant="ghost" label={expanded ? '접기' : '전문 보기'} aria-expanded={expanded} onClick={() => setExpanded(!expanded)} />}
      {note.request && (
        <details className="file-intent-request">
          <summary>이때 받은 요청</summary>
          <div className="work-panel-pre">{note.request.length > REQUEST_PREVIEW_CHARS ? `${note.request.slice(0, REQUEST_PREVIEW_CHARS)}…` : note.request}</div>
        </details>
      )}
    </article>
  );
}

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const normalizePath = (filePath) => filePath.replace(/\\/g, '/').toLowerCase();

// 도구 기록에서 고친 파일 경로 추출 (Claude: "Edit {json}", Codex: "file_change update a.js, add b.js")
function editedPaths(event) {
  const spaceIndex = event.text.indexOf(' ');
  if (spaceIndex === -1) return [];
  const toolName = event.text.slice(0, spaceIndex);
  const rest = event.text.slice(spaceIndex + 1);
  if (EDIT_TOOLS.has(toolName)) {
    try {
      const input = JSON.parse(rest);
      const filePath = input.file_path ?? input.notebook_path;
      return filePath ? [filePath] : [];
    } catch {
      return [];
    }
  }
  if (toolName === 'shell_change') {
    try {
      return (JSON.parse(rest).files ?? []).map((file) => file?.path).filter((filePath) => typeof filePath === 'string' && filePath);
    } catch {
      return [];
    }
  }
  if (toolName === 'file_change') return rest.split(', ').map((change) => change.slice(change.indexOf(' ') + 1).trim()).filter(Boolean);
  return [];
}

// 도구 기록 경로는 절대경로일 수 있고 변경 목록은 저장소 기준 상대경로라 끝부분으로 비교
function matchesFile(editedPath, relativePath) {
  const edited = normalizePath(editedPath);
  const target = normalizePath(relativePath);
  return edited === target || edited.endsWith(`/${target}`);
}

// 파일을 고친 도구 기록마다 직전 AI 설명(의도)과 그때의 요청을 모음. 같은 설명 아래 연속 수정은 하나로 묶음
export function findEditIntents(sources, relativePath) {
  const notes = [];
  for (const { label, events } of sources) {
    let request = '';
    let reason = '';
    let reasonSeq = null;
    for (const event of events) {
      if (event.kind === 'user') {
        request = event.text ?? '';
        reason = '';
        reasonSeq = null;
      } else if (event.kind === 'text') {
        reason = event.text ?? '';
        reasonSeq = event.seq;
      } else if (event.kind === 'tool' && typeof event.text === 'string' && editedPaths(event).some((filePath) => matchesFile(filePath, relativePath))) {
        const toolName = event.text.slice(0, event.text.indexOf(' '));
        const last = notes.at(-1);
        if (last && last.label === label && last.reasonSeq === reasonSeq && last.request === request) {
          last.count++;
          last.at = event.at;
          if (!last.tools.includes(toolName)) last.tools.push(toolName);
          last.tool = last.tools.join('·');
          continue;
        }
        notes.push({ label, request, reason, reasonSeq, count: 1, at: event.at, tools: [toolName], tool: toolName });
      }
    }
  }
  return notes;
}

// 결과 보고(사용자 지시에 대한 보고 + Codex 지적 반영 보고)에서 이 파일을 언급한 줄
function summaryMentions(session, relativePath) {
  const baseName = relativePath.split('/').at(-1);
  const { main, followUps } = taskReports(session.events);
  const texts = [main, ...followUps].map((event) => event?.text).filter(Boolean);
  const lines = new Set();
  for (const text of texts) {
    for (const line of text.split('\n')) {
      if (line.includes(relativePath) || line.includes(baseName)) lines.add(line.trim());
    }
  }
  return [...lines].filter(Boolean).slice(0, 12);
}

// 오른쪽 패널을 접었을 때 남는 좁은 막대
export function WorkPanelCollapsed({ onExpand }) {
  return (
    <aside className="work-panel work-panel-collapsed" aria-label="작업 패널 (접힘)">
      <IconButton size="sm" variant="ghost" icon={<Icon name="chevronLeft" size={16} />} label="작업 패널 펼치기" tooltip="작업 패널 펼치기 (변경 파일·프로젝트)" aria-expanded={false} onClick={onExpand} />
    </aside>
  );
}
