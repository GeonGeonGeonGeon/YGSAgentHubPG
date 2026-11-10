import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as api from './api.js';
import { DiffLayoutToggle, EditList, FileKindBadge, LineStats, fileStatusLabel } from './DiffViewer.jsx';
import { parseFindings } from '../../shared/review-findings.js';
import { CopyButton, Markdown } from './markdown.jsx';
import { TaskChecklist, hasChecklist } from './TaskChecklist.jsx';
import { checklistProgress, emptyReason } from './checklist-model.js';
import { recordUsage } from './shortcutUsage.js';
import { EmptyState, ErrorState, PanelSummary, ResultTab, Skeleton } from './PanelParts.jsx';
import { NotesBox } from './NotesBox.jsx';
import { BlameView } from './BlameView.jsx';
import { CodeMapView } from './CodeMapView.jsx';
import {
  FILE_SORTS, dirOf, groupByFolder, lastEditSeq, outOfScopeFiles, outOfScopeLabel, planItems, planItemsOfFile, runStats, samePath, shortSeconds, sortFiles, useNow,
} from './panel-utils.js';
import { PENDING_STATUSES, STATUS_LABELS, formatRelative, providerLabel, purposeLabel, useResultViewRequest, useStoredState } from './util.js';
import { taskReports } from '../../shared/workflow.js';
import { COMMIT_PREFIX, commitStyleOf, draftCommitMessage } from '../../shared/commit-style.js';

// [id, 긴 이름(넓은 패널), 짧은 이름(좁은 패널)]
const PANEL_TABS = [['files', '변경 파일', '파일'], ['checklist', '진행 체크리스트', '체크'], ['result', '결과·검증', '결과'], ['similar', '같은 분야', '유사'], ['codemap', '코드 지도', '지도']];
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

// 같은 프로젝트·분야의 다른 작업. 탭 배지에도 개수가 필요해서 패널 바깥에서 한 번만 받음
function useSimilar(session) {
  const [data, setData] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const sessionId = session?.kind === 'single' ? session.id : null;
  const category = session?.category;
  const load = useCallback(() => {
    setData(null);
    setErrorMessage('');
    if (!sessionId) return () => {};
    let cancelled = false;
    api.fetchSimilar(sessionId)
      .then((loaded) => !cancelled && setData(loaded))
      .catch((error) => !cancelled && setErrorMessage(error.message));
    return () => { cancelled = true; };
  }, [sessionId, category]);
  useEffect(() => load(), [load]);
  return { data, errorMessage, reload: load };
}

// ── 오른쪽 패널: 작업·프로젝트를 고르면 표시. 위에 항상 보이는 요약, 아래 탭(변경 파일·체크리스트·결과·같은 분야) ──
// onMakeSubtask(체크리스트 항목): 하위 작업을 만들 수 있는 작업이면 체크리스트 항목에서 하위 작업 새 작업 화면 열기
export function WorkPanel({ session, selectedPath, onSelectFile, onSelectSession, onCollapse, onMakeSubtask = null }) {
  // 탭 선택은 기억함. 예전 값('project')은 체크리스트로 취급
  const [storedTab, setTab] = useStoredState('workPanelTab', 'files');
  const tab = PANEL_TABS.some(([id]) => id === storedTab) ? storedTab : 'checklist';
  const isTask = session?.kind === 'single';
  const data = useChanges(session);
  const similar = useSimilar(session);
  const stats = useMemo(() => runStats(session?.events), [session?.events]);

  const files = data.changes?.files ?? [];
  const items = isTask ? session.checklist ?? [] : [];
  const progress = checklistProgress(items);
  const blocked = items.some((item) => item.status === 'blocked');
  // 탭 배지: [표시할 값, 주의 여부]
  const badges = {
    files: [data.changes && files.length ? String(files.length) : '', outOfScopeFiles(files).length > 0],
    checklist: [progress.total ? `${progress.done}/${progress.total}` : '', blocked],
    result: [stats.lastResult && !session.closed ? '●' : '', false],
    similar: [similar.data?.tasks.length ? String(similar.data.tasks.length) : '', false],
    codemap: ['', false],
  };

  const goTab = (id) => setTab(id);
  // 완료 시 자동 이동: 결과 탭으로
  useResultViewRequest(isTask ? session.id : null, () => setTab('result'));
  const handleTabKeyDown = (event) => {
    // 세로 탭이라 ↑↓ 가 기본, ←→ 도 그대로 받음
    if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(event.key)) return;
    event.preventDefault();
    const index = PANEL_TABS.findIndex(([id]) => id === tab);
    const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight';
    const next = PANEL_TABS[(index + (forward ? 1 : PANEL_TABS.length - 1)) % PANEL_TABS.length][0];
    setTab(next);
    requestAnimationFrame(() => document.getElementById(`wp-tab-${next}`)?.focus());
  };
  // Alt+1~5 로 탭 전환 (한글 입력 상태에서도 동작하도록 code 로 판별)
  useEffect(() => {
    const handler = (event) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const index = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].indexOf(event.code);
      if (index === -1) return;
      event.preventDefault();
      recordUsage('tab', 'key');
      setTab(PANEL_TABS[index][0]);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const plan = useMemo(() => planItems(items), [items]);
  const fileLinks = useMemo(() => ({
    find: (planned) => files.find((file) => samePath(file.path, planned)) ?? null,
    onOpen: (file) => { setTab('files'); onSelectFile(file); },
  }), [files]);

  // 프로젝트만 고르고 작업은 안 골랐으면 빈 탭 4개 대신 안내 한 줄만
  if (!session) {
    return (
      <aside className="work-panel" aria-label="작업 패널">
        <div className="work-panel-tabs">
          <span className="work-panel-idle-title">작업 패널</span>
          <button className="sidebar-toggle work-panel-toggle" onClick={onCollapse} title="작업 패널 접기" aria-label="작업 패널 접기" aria-expanded>»</button>
        </div>
        <div className="work-panel-body">
          <EmptyState icon="☰" title="왼쪽에서 작업을 고르세요" hint="변경 파일·체크리스트·결과·같은 분야가 여기에 나옵니다." />
        </div>
      </aside>
    );
  }

  // 세로 탭 패널: 탭은 패널 바깥(오른쪽 가장자리) 세로 아이콘 줄, 패널 폭 전체는 내용에. 아이콘 아래 짧은 이름·배지
  return (
    <aside className="work-panel work-panel-vtabs" aria-label="작업 패널">
      <div className="wp-main">
        {isTask && <PanelSummary session={session} stats={stats} changes={data.changes} onGoTab={goTab} />}
        <div className="work-panel-body" id="wp-tabpanel" role="tabpanel" aria-labelledby={`wp-tab-${tab}`}>
          {tab === 'files' && (
            <ChangedFilesTab
              session={session}
              data={data}
              plan={plan}
              selectedPath={selectedPath}
              onSelectFile={onSelectFile}
            />
          )}
          {tab === 'checklist' && <ChecklistTab session={session} fileLinks={fileLinks} onMakeSubtask={onMakeSubtask} />}
          {tab === 'result' && (session
            ? <ResultTab session={session} stats={stats} changes={data.changes} onGoTab={goTab} />
            : <EmptyState icon="✓" title="작업을 고르면 결과가 모입니다" hint="왼쪽 목록에서 작업을 고르면 검증 결과·남은 문제·완료 전 점검을 여기서 봅니다." />)}
          {tab === 'similar' && <SimilarTab session={session} similar={similar} changedFiles={files} onSelectSession={onSelectSession} />}
          {tab === 'codemap' && <CodeMapView session={session} />}
        </div>
      </div>
      <div className="wp-vtab-rail">
        <button className="sidebar-toggle work-panel-toggle" onClick={onCollapse} title="작업 패널 접기" aria-label="작업 패널 접기" aria-expanded>»</button>
        <div className="wp-vtab-list" role="tablist" aria-orientation="vertical" aria-label="작업 패널 탭" onKeyDown={handleTabKeyDown}>
          {PANEL_TABS.map(([id, longLabel, shortLabel], index) => {
            const [badge, alert] = badges[id];
            return (
              <button
                key={id}
                id={`wp-tab-${id}`}
                role="tab"
                aria-selected={tab === id}
                aria-controls="wp-tabpanel"
                aria-label={badge && badge !== '●' ? `${longLabel} ${badge}` : longLabel}
                tabIndex={tab === id ? 0 : -1}
                className={`wp-vtab ${tab === id ? 'selected' : ''}`}
                onClick={() => setTab(id)}
                title={`${longLabel} (Alt+${index + 1})`}
              >
                <TabIcon id={id} />
                <span className="wp-vtab-label" aria-hidden="true">{shortLabel}</span>
                {badge && <span className={`wp-tab-badge${alert ? ' alert' : ''}${badge === '●' ? ' dot' : ''}`} aria-hidden="true">{badge}</span>}
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
}

// 세로 탭 아이콘 (icons.jsx 와 같은 24px 격자·선 굵기)
const TAB_ICON_PATHS = {
  files: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M9 13h6M12 10v6" /></>,
  checklist: <path d="M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17M11 6h9M11 12h9M11 18h9" />,
  result: <><circle cx="12" cy="12" r="8.5" /><path d="M8 12.5l2.5 2.5L16 9.5" /></>,
  similar: <><rect x="3" y="4" width="11" height="8" rx="1.5" /><rect x="10" y="12" width="11" height="8" rx="1.5" /></>,
  codemap: <><circle cx="6" cy="6" r="2.5" /><circle cx="18" cy="8" r="2.5" /><circle cx="10" cy="18" r="2.5" /><path d="M8.3 7l7.4.8M7 8.3l2.2 7.3M16.5 10.1l-4.8 6" /></>,
};
function TabIcon({ id }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {TAB_ICON_PATHS[id]}
    </svg>
  );
}

// 같은 프로젝트·분야의 다른 작업. 이 작업을 시작할 때 지시문에 참고로 넣은 작업은 '참고함', 지금 고친 파일과 겹치면 '겹침' 표시
function SimilarTab({ session, similar, changedFiles, onSelectSession }) {
  const [overlapFirst, setOverlapFirst] = useStoredState('workPanelSimilarOverlap', false);
  const { data, errorMessage, reload } = similar;
  const sessionId = session?.kind === 'single' ? session.id : null;
  const overlapOf = (task) => task.files.filter((file) => changedFiles.some((changed) => samePath(changed.path, file)));
  const tasks = useMemo(() => {
    const list = (data?.tasks ?? []).map((task) => ({ task, overlap: overlapOf(task) }));
    return overlapFirst ? [...list].sort((a, b) => b.overlap.length - a.overlap.length) : list;
  }, [data, changedFiles, overlapFirst]);
  if (!sessionId) return <EmptyState icon="≈" title="작업을 고르면 비슷한 작업이 나옵니다" hint="같은 프로젝트·분야의 지난 작업 결과와 고친 파일을 참고할 수 있습니다." />;
  // 작업 메모(묶음·분야)는 참고 작업 유무와 상관없이 맨 위에
  const notes = <NotesBox session={session} />;
  if (errorMessage) return <>{notes}<ErrorState message={errorMessage} onRetry={reload} /></>;
  if (!data) return <>{notes}<Skeleton rows={3} /></>;
  if (!data.tasks.length) return <>{notes}<EmptyState icon="≈" title="같은 분야의 다른 작업이 없습니다" hint="완료 처리한 작업이 쌓이면 다음 작업의 참고 자료로 쓰입니다." /></>;
  return (
    <>
      {notes}
      <div className="work-panel-head">
        <span className="form-hint">같은 분야 작업 {data.tasks.length}개</span>
        <label className="wp-inline-check" title="지금 이 작업이 고친 파일과 같은 파일을 고친 작업을 위로 올립니다 (목록에 보이는 파일 기준)">
          <input type="checkbox" checked={overlapFirst} onChange={(event) => setOverlapFirst(event.target.checked)} /> 겹침 우선
        </label>
      </div>
      <ul className="similar-list">
        {tasks.map(({ task, overlap }) => (
          <li key={task.id}>
            <button type="button" className="similar-item" onClick={() => onSelectSession(task.id)} title="이 작업 열기">
              <span className="similar-title">
                {task.referenced && <span className="similar-referenced" title="이 작업을 시작할 때 참고 자료로 전달함">참고함</span>}
                {overlap.length > 0 && <span className="similar-overlap" title={`지금 이 작업이 고친 파일과 겹침\n${overlap.join('\n')}`}>겹침 {overlap.length}</span>}
                {task.title}
              </span>
              <span className="session-meta">
                {purposeLabel(task.purpose)} · {STATUS_LABELS[task.status]}{task.closed ? ' · 완료 처리' : ''} · {formatRelative(task.updatedAt)}
              </span>
              {task.result && <span className="similar-result">{task.result}</span>}
              {task.files.length > 0 && (
                <span className="similar-files" title={task.files.join('\n')}>
                  → {task.files.map((file, index) => (
                    <React.Fragment key={file}>{index > 0 && ', '}<span className={overlap.includes(file) ? 'similar-file-overlap' : ''}>{file}</span></React.Fragment>
                  ))}{task.fileCount > task.files.length ? ` 외 ${task.fileCount - task.files.length}개` : ''}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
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
    <details className="commit-box restore-box">
      <summary className="form-hint">되돌리기 · 저장점 {points.length}개 · 원본 보관 {files?.length ?? 0}개</summary>
      {error && <p className="error-inline" role="alert">{error}</p>}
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
                : <button type="button" disabled={busy} onClick={() => restore({ point })}>이 상태로</button>}
            </div>
          ))}
        </div>
      )}
      <p className="form-hint">파일별 작업 전 원본</p>
      {files?.map((file) => (
        <div key={file.key} className="restore-row">
          <span title={file.path}>{file.existed ? '' : '(새 파일) '}{file.relativePath}</span>
          {file.restoredAt && <span className="form-hint">되돌림 {new Date(file.restoredAt).toLocaleTimeString()}</span>}
          <button type="button" disabled={busy} onClick={() => restore({ targets: [file] })}>되돌리기</button>
        </div>
      ))}
      {files?.length > 0 && (
        <div className="commit-box-actions">
          <button className="danger-button" disabled={busy} onClick={() => restore()}>{busy ? '되돌리는 중…' : '모두 작업 전으로'}</button>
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
  if (part.loading) return <p className="form-hint partial-picker">바뀐 부분을 불러오는 중…</p>;
  if (part.error) {
    return (
      <p className="error-inline partial-picker">
        {part.error} <button type="button" className="link-button" onClick={onClose}>파일 전체로</button>
      </p>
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
        {part.mine && <button type="button" onClick={() => onPreset('mine')} title="왼쪽 띠가 있는 줄(이 작업이 바꾼 것으로 보이는 줄)만 고름">이 작업만</button>}
        <button type="button" onClick={() => onPreset('all')}>전부</button>
        <button type="button" onClick={() => onPreset('none')}>해제</button>
        <button type="button" onClick={onClose} title="줄 고르기를 닫고 파일 전체를 커밋">파일 전체로</button>
      </div>
      {part.hunks.map((hunk, hunkIndex) => {
        const keys = changedKeys(hunk, hunkIndex);
        const on = keys.filter((key) => part.picked.has(key)).length;
        return (
          <div key={hunk.id} className="partial-hunk">
            <label className="partial-hunk-head">
              <input
                type="checkbox"
                checked={on === keys.length}
                ref={(element) => { if (element) element.indeterminate = on > 0 && on < keys.length; }}
                onChange={() => onToggle(keys, on !== keys.length)}
              />
              <code>{hunk.head}</code>
            </label>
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

function ChangedFilesTab({ session, data, plan, selectedPath, onSelectFile }) {
  const { changes, errorMessage, loading, loadedAt, freshAt, canReview, load } = data;
  const [query, setQuery] = useState('');
  const [sortId, setSortId] = useStoredState('workPanelFileSort', 'order');
  const [grouped, setGrouped] = useStoredState('workPanelFileGroup', false);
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

  const visibleFiles = useMemo(() => {
    let list = allFiles;
    if (terms.length) list = list.filter((file) => terms.every((term) => file.path.toLowerCase().includes(term)));
    return sortFiles(list, sortId);
  }, [allFiles, query, sortId]);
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
          <input
            type="checkbox"
            className="diff-file-check"
            checked={checked.has(file.path)}
            disabled={!committable.includes(file)}
            onChange={() => toggleChecked(file.path)}
            aria-label={`${file.path} 커밋 대상으로 선택`}
            title={file.gitState === 'clean' ? '변경 없음 (이미 커밋했거나 원래대로 되돌림)' : file.gitState === 'outside' ? '이 저장소 밖의 파일' : '커밋 대상으로 선택'}
          />
        )}
        <button
          data-path={file.path}
          className="wp-file-main"
          onClick={() => onSelectFile(file.path === selectedPath ? null : file)}
          aria-current={file.path === selectedPath ? 'true' : undefined}
          title={`${file.path}\n누르면 가운데에서 수정 내용·의도를 봅니다 (다시 누르면 작업 로그로)`}
        >
          <FileKindBadge path={file.path} />
          <span className="wp-file-text">
            <span className="wp-file-name">
              <span className={`file-status file-status-${file.status}`}>{fileStatusLabel(file)}</span> {fileNameOfPath(file.path)}
              {fresh && <span className="wp-file-new">방금 수정</span>}
            </span>
            {!grouped && dir && <span className="wp-file-dir">{dir}</span>}
          </span>
        </button>
        <span className="wp-file-side">
          {gitInfo && file.gitState === 'changed' && (
            <button
              type="button"
              className="link-button"
              onClick={() => (parts[file.path] ? closePartial(file.path) : openPartial(file))}
              title={parts[file.path] ? '줄 고르기를 닫고 파일 전체를 커밋' : '이 파일에서 커밋할 줄만 고름 (이 작업이 바꾼 줄을 미리 골라 둠)'}
            >
              {parts[file.path] ? '줄 고르기 닫기' : '줄 고르기'}
            </button>
          )}
          {file.gitState === 'clean' && <span className="git-clean-badge" title="git 에 바뀐 내용이 없음 (이미 커밋했거나 원래대로 되돌림)">커밋됨</span>}
          {outOfScopeLabel(file) && <span className="review-badge review-badge-unplanned" title={outOfScopeLabel(file).title}>{outOfScopeLabel(file).text}</span>}
          {planned.length > 0 && (
            <span className="plan-chip" title={`계획 항목\n${planned.map((item) => `${item.number}. ${item.label}`).join('\n')}`}>
              계획 {planned.map((item) => item.number).join('·')}
            </span>
          )}
          <LineStats file={file} />
          {size > 0 && (
            <span className="wp-change-bar" aria-hidden="true">
              <span className="added" style={{ width: `${((file.added ?? 0) / maxChange) * 100}%` }} />
              <span className="removed" style={{ width: `${((file.removed ?? 0) / maxChange) * 100}%` }} />
            </span>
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
  const filtering = terms.length > 0;
  const clearFilters = () => setQuery('');

  return (
    <>
      <div className="work-panel-head">
        <span className="form-hint">
          이 작업에서 고친 파일 {allFiles.length}개 <span className="line-added">+{totalAdded}</span> <span className="line-removed">−{totalRemoved}</span>
        </span>
        <button onClick={load} disabled={loading} title="변경 파일 목록 다시 받기">{loading ? '…' : '새로고침'}</button>
      </div>
      <p className="form-hint wp-refresh-note">
        {loadedAt ? `${shortSeconds(now - loadedAt)} 갱신` : '확인 중…'}
        {session.status === 'running' ? ' · 실행 중이라 자동 갱신' : ''}      </p>
      {errorMessage && <ErrorState message={errorMessage} onRetry={load} />}
      {allFiles.length > 0 && (
        <div className="wp-file-tools">
          <input
            type="search"
            className="wp-file-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="경로 검색 (띄어쓰기로 여러 단어)"
            aria-label="변경 파일 경로 검색"
          />
          <div className="wp-file-tools-row">
            <select value={sortId} onChange={(event) => setSortId(event.target.value)} aria-label="정렬 기준">
              {FILE_SORTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
            <label className="wp-inline-check"><input type="checkbox" checked={grouped} onChange={(event) => setGrouped(event.target.checked)} /> 폴더별</label>
            <CopyButton text={visibleFiles.map((file) => file.path).join('\n')} label="경로 복사" />
          </div>
        </div>
      )}
      {gitInfo && committable.length > 0 && (
        <div className="commit-box" aria-label="커밋">
          <div className="commit-box-head">
            <span className="form-hint">커밋 · 브랜치 <strong>{gitInfo.branch}</strong></span>
            <button
              onClick={() => setChecked(checkedFiles.length === committable.length ? new Set() : new Set(committable.map((file) => file.path)))}
              title="커밋할 수 있는 파일을 모두 선택하거나 해제"
            >
              {checkedFiles.length === committable.length ? '선택 해제' : '전체 선택'}
            </button>
          </div>
          <textarea
            value={commitMessage}
            onChange={(event) => {
              commitEditedRef.current = true;
              setCommitMessage(event.target.value);
            }}
            rows={2}
            placeholder="커밋 메시지"
            aria-label="커밋 메시지"
          />
          <p className="form-hint review-points-basis" title={commitStyle ? `최근 커밋 예: ${commitStyle.example}` : undefined}>
            커밋 메시지는 항상 {COMMIT_PREFIX} 로 시작 (지워도 커밋할 때 붙음){commitStyle?.period ? ' · 최근 커밋처럼 마침표' : ''}
            {commitMessage !== commitDraft && (
              <>
                {' '}
                <button type="button" className="link-button" onClick={() => { commitEditedRef.current = false; setCommitMessage(commitDraft); }}>초안으로</button>
              </>
            )}
          </p>
          <div className="commit-box-actions">
            <button className="primary-button" disabled={committing || !commitMessage.trim() || !checkedFiles.length || partialBlocked} onClick={() => commit(checkedFiles)}>
              {committing ? '커밋 중…' : `선택 ${checkedFiles.length}개 커밋${partialCount ? ` (줄 골라 ${partialCount}개)` : ''}`}
            </button>
          </div>
          <p className="form-hint review-points-basis">
            이 작업이 고친 파일만 커밋합니다 (다른 파일의 변경·스테이징은 그대로). 같은 파일에 작업 전 변경이나 다른 작업의 변경이 섞였으면 '줄 고르기' 로 이 작업의 줄만 골라 커밋하세요 (수정된 파일만). Unity .meta 는 자동 포함.
          </p>
        </div>
      )}
      {session.kind === 'single' && session.status !== 'running' && <RestoreBox key={`restore:${session.id}:${session.turnCount ?? 0}`} sessionId={session.id} onChanged={load} />}
      {commitNotice && <p className="form-hint commit-notice" role="status">{commitNotice}</p>}
      {actionError && <p className="error-inline" role="alert">{actionError}</p>}
      {changes.commits?.length > 0 && (
        <details className="commit-history">
          <summary className="form-hint">이 작업의 커밋 {changes.commits.length}건</summary>
          {changes.commits.slice().reverse().map((entry) => (
            <p key={`${entry.hash}-${entry.at}`} className="form-hint" title={entry.files.join('\n')}>
              {entry.hash} · {formatRelative(entry.at)} · {entry.files.length}개 · {entry.message.split('\n')[0]}
            </p>
          ))}
        </details>
      )}
      {allFiles.length === 0 && (
        session.status === 'running'
          ? <EmptyState icon="🔍" title="AI 가 아직 파일을 고치지 않았습니다" hint="분석·조사 단계일 수 있습니다. 파일이 바뀌면 자동으로 나타납니다." />
          : <EmptyState icon="∅" title="AI 가 고친 파일이 없습니다" hint="조사·질문 작업이거나, 셸 명령으로 바꾼 파일은 기록에 남지 않아 빠집니다.">
            <button type="button" onClick={load} disabled={loading}>다시 확인</button>
          </EmptyState>
      )}
      {allFiles.length > 0 && visibleFiles.length === 0 && (
        <EmptyState icon="🔎" title="조건에 맞는 파일이 없습니다">
          {filtering && <button type="button" onClick={clearFilters}>조건 해제</button>}
        </EmptyState>
      )}
      {outOfScopeFiles(allFiles).length > 0 && (
        <p className="out-of-scope-warning" role="status" title={outOfScopeFiles(allFiles).map((file) => file.path).join('\n')}>
          요청 범위 밖 수정 {outOfScopeFiles(allFiles).length}개 — {changes.review?.scope?.length ? `수정 범위(${changes.review.scope.join(', ')})` : '체크리스트 계획'}에 없는 파일입니다. 의도한 수정인지 확인하세요
        </p>
      )}
      <nav className="work-panel-files" aria-label="변경 파일 목록" onKeyDown={handleKeyDown}>
        {groups.map((group) => (
          <React.Fragment key={group.dir ?? '*'}>
            {group.dir !== null && <div className="wp-group-head" title={group.dir}>{group.dir || '(작업 폴더 바로 아래)'} <span className="count">{group.files.length}</span></div>}
            {group.files.map(renderFile)}
          </React.Fragment>
        ))}
      </nav>
    </>
  );
}

function ChecklistTab({ session, fileLinks, onMakeSubtask }) {
  const [onlyOpen, setOnlyOpen] = useStoredState('workPanelChecklistOpen', false);
  // 기본은 큰 항목 제목만 표시. 켜면 모든 항목 상세를 펼친 채로 보여줌
  const [expandDetails, setExpandDetails] = useStoredState('workPanelChecklistExpand', false);
  const rootRef = useRef(null);
  if (!session) return <EmptyState icon="☑" title="작업을 고르면 진행 체크리스트가 나옵니다" hint="왼쪽 목록에서 작업을 고르세요." />;
  // 비어 있는 이유를 구분해 안내 (미보고·보고 거부·빠른 답·허브 대화·이전 기록, checklist-model emptyReason)
  if (!hasChecklist(session)) {
    return <EmptyState icon="☑" title="이 작업에는 진행 체크리스트가 없습니다" hint={emptyReason(session) ?? '작업이 시작되면 요청에 맞는 항목을 준비합니다.'} />;
  }
  const items = session.checklist ?? [];
  const hasCurrent = items.some((item) => item.status === 'in_progress' || item.status === 'blocked');
  // 완료 보고됐지만 이 작업에서 수정 기록이 없는 계획 파일 수 (확인만 한 파일일 수 있음)
  const untouched = items.flatMap((item) => [item, ...(item.steps ?? [])]).filter((item) => item.status === 'done')
    .flatMap((item) => item.files ?? []).filter((file, index, list) => list.indexOf(file) === index && !fileLinks?.find(file)).length;
  const jumpToCurrent = () => {
    const target = rootRef.current?.querySelector('.checklist-item.checklist-in_progress, .checklist-item.checklist-blocked');
    target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  return (
    <div ref={rootRef}>
      {items.length > 0 && (
        <div className="wp-checklist-tools">
          <label className="wp-inline-check" title="완료한 항목을 숨기고 남은 항목만 봅니다"><input type="checkbox" checked={onlyOpen} onChange={(event) => setOnlyOpen(event.target.checked)} /> 남은 항목만</label>
          <label className="wp-inline-check" title="모든 항목의 대상 파일·완료 조건·세부 작업·확인 근거를 펼쳐 봅니다"><input type="checkbox" checked={expandDetails} onChange={(event) => setExpandDetails(event.target.checked)} /> 모두 펼치기</label>
          <button type="button" className="link-button" onClick={jumpToCurrent} disabled={!hasCurrent} title="진행 중이거나 막힌 첫 항목으로 이동">현재 항목으로 ↓</button>
          {fileLinks && untouched > 0 && <span className="form-hint" title="완료 보고된 항목의 대상 파일 중 이 작업에서 수정 기록이 없는 파일 (확인만 한 파일이면 정상). 항목을 펼치면 '수정 없음' 으로 표시됩니다">계획 파일 중 수정 없음 {untouched}개</span>}
        </div>
      )}
      <TaskChecklist key={session.id} session={session} expandAll onlyOpen={onlyOpen} detailsOpen={expandDetails} fileLinks={fileLinks} onMakeSubtask={onMakeSubtask} />
    </div>
  );
}

// ── 가운데: 고른 파일의 변경 의도와 변경 내용(코드 보기) ──
export function FileChangeView({ session, file, onClose, onSelectSession = null, onOpenHub = null }) {
  // 수정 조각 대신 지금 파일 전체를 줄마다 마지막으로 바꾼 작업과 함께 보기 (BlameView)
  const [blameOn, setBlameOn] = useStoredState('fileBlameOn', false);
  // 목록에서 받은 파일(수정 기록 포함)을 먼저 보여주고, 새로고침하면 최신 기록으로 교체
  const [current, setCurrent] = useState(file);
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [wrap, setWrap] = useStoredState('codeViewWrap', false);
  const [layout, setLayout] = useStoredState('diffLayout', 'unified');
  const [intentOpen, setIntentOpen] = useStoredState('fileIntentOpen', true);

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

  return (
    <section className="file-change-view" aria-label={`${file.path} 변경 내용`}>
      <header className="file-change-header">
        <FileKindBadge path={file.path} />
        <span className={`file-status file-status-${current.status}`}>{fileStatusLabel(current)}</span>
        <span className="file-change-path" title={file.path}>{file.path}</span>
        <LineStats file={current} />
        {!(blameOn && current.status !== 'D') && <DiffLayoutToggle layout={layout} onChange={setLayout} />}
        <label className="file-change-wrap"><input type="checkbox" checked={wrap} onChange={(event) => setWrap(event.target.checked)} /> 줄바꿈</label>
        <button onClick={() => setRevision((previous) => previous + 1)} title="변경 내용·의도 다시 받기">새로고침</button>
        {current.status !== 'D' && (
          <button onClick={() => setBlameOn(!blameOn)} aria-pressed={blameOn} title="지금 파일의 줄마다 마지막으로 바꾼 허브 작업과 요청 (작업 기록으로 추정)">
            {blameOn ? '수정 조각 보기' : '작업 기준 blame'}
          </button>
        )}
        <button onClick={onClose} title="작업 로그로 돌아가기 (Esc)">← 작업 로그</button>
      </header>
      <div className="file-intent">
        <button className="group-toggle" onClick={() => setIntentOpen(!intentOpen)} aria-expanded={intentOpen}>
          {intentOpen ? '▾' : '▸'} 변경 의도 {notes.length > 0 && <span className="form-hint">· 수정 기록 {notes.reduce((sum, note) => sum + note.count, 0)}건</span>}
        </button>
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
      {loadError && <p className="error-inline" role="alert">불러오기 실패: {loadError}</p>}
      {blameOn && current.status !== 'D'
        ? <BlameView key={revision} session={session} filePath={file.path} onSelectSession={onSelectSession} onOpenHub={onOpenHub} />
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
      {isLong && <button className="link-button" onClick={() => setExpanded(!expanded)}>{expanded ? '접기' : '전문 보기'}</button>}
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
      <button className="sidebar-toggle" onClick={onExpand} title="작업 패널 펼치기 (변경 파일·프로젝트)" aria-label="작업 패널 펼치기" aria-expanded={false}>«</button>
    </aside>
  );
}
