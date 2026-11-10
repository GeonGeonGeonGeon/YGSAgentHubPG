import React, { useMemo, useState } from 'react';
import * as api from './api.js';
import { Markdown, CopyButton } from './markdown.jsx';
import { checklistProgress, completeWarning } from './checklist-model.js';
import { TokenFlow } from './TokenFlow.jsx';
import { TaskReceipt } from './TaskReceipt.jsx';
import { buildPanelReport, latestActivity, outOfScopeFiles, shortSeconds, useNow } from './panel-utils.js';
import { STATUS_LABELS, formatDuration, projectOf, providerLabel, purposeLabel } from './util.js';
import { canHold, isHeld, isNoneReport, reportSection, stageLabel, stripStageReport, waitLabel } from '../../shared/workflow.js';
import { auditShellCommands } from '../../shared/danger-commands.js';

const CLOSABLE_STATUSES = new Set(['completed', 'failed', 'stopped', 'blocked']);

// 작업 패널 공용 빈 화면: 아이콘 · 제목 · 다음 행동 안내 · (선택) 버튼
export function EmptyState({ icon = '·', title, hint, children }) {
  return (
    <div className="panel-empty" role="status">
      <span className="panel-empty-icon" aria-hidden="true">{icon}</span>
      <p className="panel-empty-title">{title}</p>
      {hint && <p className="panel-empty-hint">{hint}</p>}
      {children}
    </div>
  );
}

export function ErrorState({ message, onRetry }) {
  return (
    <div className="panel-empty panel-empty-error" role="alert">
      <span className="panel-empty-icon" aria-hidden="true">!</span>
      <p className="panel-empty-title">불러오지 못했습니다</p>
      <p className="panel-empty-hint">{message}</p>
      {onRetry && <button type="button" onClick={onRetry}>다시 시도</button>}
    </div>
  );
}

// 불러오는 동안 목록 모양의 뼈대를 보여줌
export function Skeleton({ rows = 4 }) {
  return (
    <div className="panel-skeleton" role="status" aria-label="불러오는 중">
      {Array.from({ length: rows }, (_, index) => <span key={index} className="panel-skeleton-row" style={{ width: `${88 - ((index * 17) % 40)}%` }} />)}
    </div>
  );
}

function Elapsed({ start, end }) {
  const now = useNow(1000, !end);
  const startMs = new Date(start).getTime();
  const endMs = end ? new Date(end).getTime() : now;
  return <>{formatDuration(endMs - startMs)}</>;
}

const costText = (session) => {
  const cost = session.totalCostUsd ?? 0;
  if (session.provider === 'codex') return session.hasEstimatedCost ? `추정 $${cost.toFixed(2)}` : '금액 기록 없음';
  return `$${cost.toFixed(2)}`;
};

const modelText = (session) => {
  const model = session.options?.models?.[session.provider];
  return typeof model === 'string' && model ? model : 'CLI 기본 모델';
};

// 탭과 상관없이 항상 보이는 요약: 상태 · 단계 · 경과/비용 · 체크리스트 · 변경 파일 · (실행 중) 지금 하는 일 + 접이식 실행 정보
export function PanelSummary({ session, stats, changes, onGoTab }) {
  const [infoOpen, setInfoOpen] = useState(false);
  const running = session.status === 'running';
  const activity = running ? latestActivity(session.events) : null;
  const now = useNow(5000, running);
  const items = session.checklist ?? [];
  const progress = checklistProgress(items);
  const files = changes?.files ?? [];
  const added = files.reduce((sum, file) => sum + (file.added ?? 0), 0);
  const removed = files.reduce((sum, file) => sum + (file.removed ?? 0), 0);
  const start = stats.firstAt ?? session.createdAt;
  const ended = !running && !['queued', 'preparing', 'blocked'].includes(session.status);
  const started = !['queued', 'preparing', 'blocked'].includes(session.status);
  const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const blocked = items.some((item) => item.status === 'blocked');

  return (
    <section className="panel-summary" aria-label="작업 요약">
      <div className="panel-summary-line">
        <span className={`panel-summary-status status-${session.status}`}>
          <span className={`panel-dot${running ? ' panel-dot-live' : ''}`} aria-hidden="true" />
          {waitLabel(session) ?? STATUS_LABELS[session.status] ?? session.status}
        </span>
        {!waitLabel(session) && <span className="panel-summary-stage" title="진행단계">{stageLabel(session)}</span>}
        {progress.total > 0 && (
          <button type="button" className="panel-summary-chip" onClick={() => onGoTab('checklist')} title="진행 체크리스트 보기">
            ☑ {progress.done}/{progress.total}
            <span className="panel-mini-bar"><span className={blocked ? 'blocked' : progress.done === progress.total ? 'done' : ''} style={{ width: `${percent}%` }} /></span>
          </button>
        )}
        <button type="button" className="panel-summary-chip" onClick={() => onGoTab('files')} title={files.length ? `변경 파일 보기 (+${added} −${removed})` : '변경 파일 보기'} disabled={!changes}>
          파일 {changes ? files.length : '…'}
        </button>
        <button type="button" className="link-button panel-info-toggle" onClick={() => setInfoOpen(!infoOpen)} aria-expanded={infoOpen} title="경과 시간·비용·AI·모델·작업 폴더 등">
          {infoOpen ? '▾' : '▸'} 정보
        </button>
      </div>
      {running && (
        <p className="panel-activity" title={activity?.detail ?? ''}>
          <span className="panel-activity-label">지금</span>
          {activity
            ? <><strong>{activity.caption}</strong> <span className="panel-activity-age">{shortSeconds(now - new Date(activity.at).getTime())}</span></>
            : <span className="panel-activity-target">응답을 준비하는 중…</span>}
        </p>
      )}
      {infoOpen && (
        <dl className="work-panel-facts panel-info">
          {started && <><dt>경과</dt><dd title={running ? '시작부터 지금까지' : '시작부터 마지막 기록까지'}><Elapsed start={start} end={ended ? session.updatedAt : null} /></dd></>}
          <dt>비용</dt><dd>{costText(session)}</dd>
          {files.length > 0 && <><dt>변경 줄</dt><dd><span className="line-added">+{added}</span> <span className="line-removed">−{removed}</span></dd></>}
          <dt>AI</dt><dd>{providerLabel(session.provider)} · {modelText(session)}</dd>
          <dt>목적</dt><dd>{purposeLabel(session.purpose)}</dd>
          <dt>응답 수</dt><dd>{session.turnCount ?? 0}번</dd>
          <dt>도구 호출</dt><dd>{stats.tools}건{stats.subagents > 0 ? ` (서브에이전트 ${stats.subagents}회)` : ''}{session.options?.noSubagents ? ' · 서브에이전트 사용 안 함' : ''}</dd>
          {session.contextTokens > 0 && <><dt>맥락 크기</dt><dd>{session.contextTokens.toLocaleString()} 토큰</dd></>}
          {session.lastInputTokens > 0 && <><dt>입력·캐시</dt><dd title="마지막 응답 한 턴의 입력 토큰 합계와 그중 캐시 입력 비율. 캐시 비율이 낮으면 같은 앞부분을 비싸게 다시 처리하는 중">{session.lastInputTokens.toLocaleString()} 토큰 (캐시 {Math.round(((session.lastCachedInputTokens ?? 0) / session.lastInputTokens) * 100)}%)</dd></>}
          <dt>Unity 연동</dt><dd>{session.options?.unity ? '켜짐' : '꺼짐'}</dd>
          {session.worktree && <><dt>작업 공간</dt><dd title={session.worktree.path}>독립 · ⑂ {session.worktree.branch}</dd></>}
          {session.options?.budgetUsd > 0 && <><dt>비용 한도</dt><dd>${session.options.budgetUsd}</dd></>}
          {session.options?.timeLimitMinutes > 0 && <><dt>시간 한도</dt><dd>{session.options.timeLimitMinutes}분</dd></>}
          <dt>작업 폴더</dt><dd title={projectOf(session)}>{projectOf(session)}</dd>
          <dt>만든 시각</dt><dd>{new Date(session.createdAt).toLocaleString()}</dd>
          <dt>마지막 기록</dt><dd>{new Date(session.updatedAt).toLocaleString()}</dd>
        </dl>
      )}
    </section>
  );
}

const MARKS = { ok: '✓', warn: '!', todo: '○' };

const DANGER_AUDIT_SHOWN = 20;
const DANGER_COMMAND_CHARS = 160;

// 결과 탭 맨 위: AI 가 실행한 삭제·되돌리기·강제 명령. 실행 전 확인 대상(위험 명령 훅과 같은 기준)은 더 강하게 표시
function DangerAudit({ commands }) {
  const strong = commands.filter((item) => item.danger && !item.failed).length;
  return (
    <section className={`danger-audit${strong ? ' danger-audit-strong' : ''}`} aria-label="위험 셸 명령 감사">
      <p className="danger-audit-title">
        ⚠ AI 가 실행한 삭제·되돌리기·강제 명령 {commands.length}건{strong ? ` (되돌리기 어려운 명령 ${strong}건)` : ''} — 의도한 명령인지 확인하세요
      </p>
      <ul className="danger-audit-list">
        {commands.slice(0, DANGER_AUDIT_SHOWN).map((item, index) => (
          <li key={index} className={`${item.danger ? 'danger' : ''}${item.failed ? ' failed' : ''}`}>
            <b>{item.reason}</b>
            {item.source && <span className="form-hint"> · {item.source}</span>}
            {item.failed && <span className="form-hint" title="도구 결과가 오류(거부·실패)라 실제로 실행되지 않았을 수 있습니다"> · 실패·거부됨</span>}
            {item.at && <span className="form-hint"> · {new Date(item.at).toLocaleTimeString()}</span>}
            <code title={item.command}>{item.command.length > DANGER_COMMAND_CHARS ? `${item.command.slice(0, DANGER_COMMAND_CHARS)}…` : item.command}</code>
          </li>
        ))}
      </ul>
      {commands.length > DANGER_AUDIT_SHOWN && <p className="form-hint">외 {commands.length - DANGER_AUDIT_SHOWN}건 (작업 로그 검색으로 확인)</p>}
    </section>
  );
}

// 결과·검증 탭: 결과 카드의 검증 결과/남은 문제를 모으고 완료 처리 전 점검 목록을 보여줌
export function ResultTab({ session, stats, changes, onGoTab }) {
  const [errorMessage, setErrorMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [showTokens, setShowTokens] = useState(false);
  const [showReceipt, setShowReceipt] = useState(false);
  // 검증·남은 문제는 최신 보고(Codex 지적 반영 보고) 우선, 없으면 사용자 지시에 대한 보고에서
  const { main, followUps } = stats.reports;
  const resultText = stats.lastResult ? stripStageReport(stats.lastResult.text ?? '') : '';
  const mainText = main ? stripStageReport(main.text ?? '') : '';
  const fullText = [mainText, ...followUps.map((event) => `## Codex 지적 반영\n${stripStageReport(event.text ?? '')}`)].filter(Boolean).join('\n\n');
  const latestSection = (names) => (resultText ? reportSection(resultText, names) || reportSection(mainText, names) : '');
  const verification = latestSection(['검증 결과', '확인']);
  const remaining = latestSection(['남은 문제', '남은 작업', '남은 확인']);
  const hasRemaining = Boolean(remaining) && !isNoneReport(remaining);
  const files = changes?.files ?? [];
  const outOfScope = outOfScopeFiles(files);
  const items = session.checklist ?? [];
  const progress = checklistProgress(items);
  const blockedCount = items.filter((item) => item.status === 'blocked').length;
  const running = session.status === 'running';
  const finished = CLOSABLE_STATUSES.has(session.status) || session.status === 'waiting';
  // 위험 셸 명령 감사: AI 가 실행한 삭제·reset·force 계열 명령 (shared/danger-commands.js). 기록 수가 바뀔 때만 다시 셈
  const eventCount = session.events?.length ?? 0;
  const dangerCommands = useMemo(() => auditShellCommands(session.events), [session.id, eventCount]);

  const checks = [
    {
      key: 'run',
      state: running ? 'todo' : session.status === 'completed' || session.status === 'waiting' ? 'ok' : 'warn',
      label: '실행',
      text: running ? '아직 실행 중입니다' : `실행 상태: ${STATUS_LABELS[session.status]}`,
    },
    progress.total > 0 && {
      key: 'checklist',
      state: blockedCount ? 'warn' : progress.done === progress.total ? 'ok' : 'todo',
      label: `체크 ${progress.done}/${progress.total}`,
      text: `체크리스트 ${progress.done}/${progress.total} 완료${blockedCount ? ` · 막힘 ${blockedCount}` : ''}`,
      tab: 'checklist',
    },
    {
      key: 'verification',
      state: verification ? 'ok' : 'todo',
      label: '검증',
      text: verification ? '검증 결과가 보고됨' : '검증 결과 보고 없음 — 통과로 간주하지 않습니다',
    },
    outOfScope.length > 0 && {
      key: 'scope',
      state: 'warn',
      label: `범위 밖 ${outOfScope.length}`,
      text: `요청 범위 밖 수정 ${outOfScope.length}개: ${outOfScope.slice(0, 3).map((file) => file.path).join(', ')}${outOfScope.length > 3 ? ' 외' : ''}`,
      tab: 'files',
    },
    // 허브가 턴 끝에 기록만으로 한 점검 (server/task-checks.js·citations.js)
    session.untestedLogic && {
      key: 'untested',
      state: 'warn',
      label: `테스트 근거 없음 ${session.untestedLogic.count}`,
      text: `테스트 파일 변경·테스트/빌드 실행·허브 자동 확인 통과 없이 로직 파일 ${session.untestedLogic.count}개가 바뀌었습니다: ${session.untestedLogic.files.slice(0, 5).join(', ')}`,
      tab: 'files',
    },
    session.docsGap && {
      key: 'docs',
      state: 'warn',
      label: '문서 갱신 누락',
      text: `허브 코드를 고쳤는데 ${[session.docsGap.guide && '안내서(README·docs/guide)', session.docsGap.maps?.length && `시스템 지도(${session.docsGap.maps.join(', ')})`].filter(Boolean).join('·')}가 그대로입니다`,
    },
    session.citationCheck?.suspects?.length > 0 && session.codexReview?.verdict === 'issues' && session.citationCheck.round === session.codexReview.round && {
      key: 'citations',
      state: 'warn',
      label: `헛지적 의심 ${session.citationCheck.suspects.length}`,
      text: `Codex 지적 ${session.citationCheck.findings}개 중 ${session.citationCheck.suspects.length}개가 없는 파일·줄·심볼을 가리킵니다: ${session.citationCheck.suspects.map((suspect) => suspect.title).join(' / ')}`,
    },
    session.reportLength && {
      key: 'report-length',
      state: 'warn',
      label: `보고 ${session.reportLength.chars}자`,
      text: `최종 보고 ${session.reportLength.chars}자 — 이 작업 목적의 상한 ${session.reportLength.limit}자를 넘었습니다`,
    },
    session.options?.readOnly && !session.parentId && {
      key: 'read-only',
      state: 'todo',
      label: '읽기 전용',
      text: '조사 작업이라 파일 수정·Bash 없이 실행합니다. 이어서 고치려면 아래 \'쓰기 허용\' 을 누르세요',
    },
    {
      key: 'remaining',
      state: !resultText ? 'todo' : hasRemaining ? 'warn' : 'ok',
      label: '남은 문제',
      text: !resultText ? '아직 결과 보고가 없습니다' : hasRemaining ? '남은 문제가 보고됨' : remaining ? '남은 문제 없음으로 보고됨' : '남은 문제 보고 없음 (미해결 사항이 없는지 직접 확인)',
    },
  ].filter(Boolean);

  const act = async (action) => {
    setBusy(true);
    setErrorMessage('');
    try {
      await action();
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setBusy(false);
    }
  };

  if (session.kind !== 'single') return <EmptyState icon="–" title="결과 요약이 없습니다" hint="허브 대화는 작업 결과를 따로 모으지 않습니다." />;
  if (!stats.lastResult && !finished && !running) {
    return <EmptyState icon="…" title="아직 시작하지 않은 작업입니다" hint="실행이 끝나면 검증 결과·남은 문제·완료 전 점검이 여기에 모입니다." />;
  }

  // 접힌 섹션: 제목 · 한 줄 미리보기, 눌러서 전문
  const foldSection = (title, preview, body, warn = false) => (
    <details className={`panel-fold${warn ? ' panel-fold-warn' : ''}`}>
      <summary><span className="panel-fold-title">{title}</span> <span className="panel-fold-preview">{preview}</span></summary>
      {body}
    </details>
  );
  const firstLine = (text) => text.trim().split('\n')[0].replace(/^[-*\s]+/, '');

  return (
    <div className="panel-result">
      {dangerCommands.length > 0 && <DangerAudit commands={dangerCommands} />}
      <ul className="panel-checks" aria-label="완료 전 점검 (에이전트 보고와 변경 기록을 모은 참고용이며 통과 판정이 아님)" title="완료 전 점검: 에이전트 보고와 변경 기록을 모은 참고용이며 통과 판정이 아닙니다">
        {checks.map((check) => (
          <li key={check.key} className={`panel-check panel-check-${check.state}`} title={check.text}>
            {check.tab
              ? <button type="button" className="link-button" onClick={() => onGoTab(check.tab)}><span className="panel-check-mark" aria-hidden="true">{MARKS[check.state]}</span>{check.label}</button>
              : <><span className="panel-check-mark" aria-hidden="true">{MARKS[check.state]}</span>{check.label}</>}
            <span className="sr-only">: {check.text}</span>
          </li>
        ))}
      </ul>
      {foldSection('검증 결과', verification ? firstLine(verification) : resultText ? '보고 없음' : '결과 대기',
        verification ? <Markdown text={verification} /> : <p className="form-hint">{resultText ? '별도 검증 보고 없음 · 결과 원문을 확인하세요.' : '결과가 나오면 표시됩니다.'}</p>)}
      {foldSection('남은 문제', hasRemaining ? firstLine(remaining) : remaining ? '없음' : resultText ? '보고 없음' : '결과 대기',
        remaining ? <Markdown text={remaining} /> : <p className="form-hint">{resultText ? '별도 보고 없음 · 미해결 사항이 없는지 확인하세요.' : '결과가 나오면 표시됩니다.'}</p>, hasRemaining)}
      {session.completionCriteria && foldSection('완료 조건', firstLine(session.completionCriteria), <p className="panel-text">{session.completionCriteria}</p>)}
      {session.nextAction && foldSection('이어할 일', firstLine(session.nextAction), <p className="panel-text">{session.nextAction}</p>)}
      {resultText && (
        <details className="panel-result-full">
          <summary>결과 원문 보기</summary>
          <Markdown text={fullText || resultText} />
        </details>
      )}
      {/* 펼쳤을 때만 계산 (기록이 길면 매 이벤트마다 다시 세지 않게) */}
      <details className="panel-result-full" onToggle={(event) => setShowTokens(event.currentTarget.open)}>
        <summary>토큰 행방 (응답별 토큰 · 맥락 구성 추정)</summary>
        {showTokens && <TokenFlow events={session.events} />}
      </details>
      <details className="panel-result-full" onToggle={(event) => setShowReceipt(event.currentTarget.open)}>
        <summary>작업 영수증 (응답별 토큰·도구·검증 비용)</summary>
        {showReceipt && <TaskReceipt session={session} />}
      </details>
      <div className="panel-result-actions">
        {finished && !session.closed && !session.archived && CLOSABLE_STATUSES.has(session.status) && (
          <button type="button" className="primary-button" disabled={busy} onClick={() => { const warning = completeWarning(session); if (!warning || window.confirm(warning)) act(() => api.completeSession(session.id)); }}>완료 처리</button>
        )}
        {session.closed && !session.archived && <button type="button" disabled={busy} onClick={() => act(() => api.reopenSession(session.id))}>완료 취소</button>}
        {finished && canHold(session) && <button type="button" disabled={busy} title="검토 목록에서 빼 두고 나중에 보류한 순서대로 이어서 합니다" onClick={() => act(() => api.holdSession(session.id))}>보류</button>}
        {isHeld(session) && <button type="button" disabled={busy} onClick={() => act(() => api.unholdSession(session.id))}>보류 해제</button>}
        {session.options?.readOnly && !session.parentId && !running && (
          <button type="button" disabled={busy} title="다음 지시부터 파일 수정 도구·Bash 를 쓸 수 있게 합니다 (조사 작업 읽기 전용 풀기)" onClick={() => act(() => api.updateSession(session.id, { readOnly: false }))}>쓰기 허용</button>
        )}
        <CopyButton text={buildPanelReport({ session, files, verification, remaining })} label="검토 요약 복사" />
      </div>
      {errorMessage && <p className="error-inline" role="alert">{errorMessage}</p>}
    </div>
  );
}
