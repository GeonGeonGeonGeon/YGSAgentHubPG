// 체크리스트 계산 (화면 공용, 서버 테스트에서도 import)
// 진행 수는 모든 화면에서 같은 단위: 큰 항목(상위) 기준. 세부 작업 단위는 checklistStepProgress
// 제외(cancelled)·허브 추정(source 'report') 항목은 세지 않음

const counted = (item) => item.status !== 'cancelled' && item.source !== 'report';

export function checklistProgress(items) {
  const list = (items ?? []).filter(counted);
  return { total: list.length, done: list.filter((item) => item.status === 'done').length };
}

// 부모·세부 항목을 중복 집계하지 않고 실제 체크할 가장 작은 작업만 센다.
export function checklistStepProgress(items) {
  const tasks = (items ?? []).filter(counted).flatMap((item) => (item.steps?.length ? item.steps.filter(counted) : [item]));
  return { total: tasks.length, done: tasks.filter((item) => item.status === 'done').length };
}

// "항목 2/5 · 세부 7/12" (세부 작업이 없으면 항목만)
export function progressText(items) {
  const top = checklistProgress(items);
  const steps = checklistStepProgress(items);
  return steps.total !== top.total ? `항목 ${top.done}/${top.total} · 세부 ${steps.done}/${steps.total}` : `항목 ${top.done}/${top.total}`;
}

// 남은 일: 완료·제외가 아니고 허브 추정 항목도 아님
export const isOpenItem = (item) => !['done', 'cancelled'].includes(item.status) && item.source !== 'report';
export const openItems = (items) => (items ?? []).filter(isOpenItem);

// 완료 처리 전 경고 문구 (남은 항목이 없으면 빈 문자열). 작업 화면은 대화상자, 홈·패널·사이드바는 window.confirm
export function completeWarning(session) {
  const open = openItems(session?.checklist);
  if (!open.length) return '';
  const blocked = open.filter((item) => item.status === 'blocked').length;
  return `끝나지 않은 체크리스트 항목 ${open.length}개${blocked ? `(막힘 ${blocked}개)` : ''}: ${open.slice(0, 5).map((item) => item.label).join(', ')}${open.length > 5 ? ' 외' : ''}. 그래도 완료 처리할까요? 하지 않을 일이면 항목을 '제외' 로 바꿔 두면 다음에 묻지 않습니다.`;
}

// 정체: 실행 중인데 진행 항목이 이 시간 넘게 갱신되지 않음
export const STALE_MS = 10 * 60 * 1000;
export function staleMinutes(item, session, now = Date.now()) {
  if (session?.status !== 'running' || item.status !== 'in_progress' || !item.updatedAt) return 0;
  const age = now - Date.parse(item.updatedAt);
  return age > STALE_MS ? Math.floor(age / 60000) : 0;
}

// 품질 경고 (작업을 막지 않고 표시만). 끝난 항목·추정 항목은 검사하지 않음
const VAGUE = /^(조사|분석|수정|코드 ?수정|구현|검증|테스트|확인|정리|예외 ?처리|버그 ?수정|리팩터링|작업|마무리)$/;
export function lintItem(item, { step = false } = {}) {
  if (item.source === 'report' || ['done', 'cancelled'].includes(item.status)) return [];
  const label = item.label?.trim() ?? '';
  return [
    (VAGUE.test(label) || label.length < 6) && '대상이 없는 추상적인 이름',
    !step && !item.acceptance && '완료 조건 없음',
    !step && !item.files?.length && !item.steps?.some((child) => child.files?.length) && '대상 파일 없음',
  ].filter(Boolean);
}

// 확인 수준: Codex 판정 > 단계 실행 자동 확인 > AI 자기 보고
export function verificationOf(item, session) {
  if (item.verified?.state === 'passed') return { tone: 'passed', label: `${ownerLabel(item.verified.by)} 확인 통과`, note: item.verified.note };
  if (item.verified?.state === 'failed') return { tone: 'failed', label: `${ownerLabel(item.verified.by)} 지적`, note: item.verified.note };
  if (item.status !== 'done') return null;
  const step = session?.stepRun?.results?.find((result) => result.id === item.id);
  if (step?.state === 'passed' && step.checks?.startsWith('자동 확인 통과')) return { tone: 'passed', label: '자동 확인 통과' };
  return { tone: 'self', label: 'AI 자기 보고 · 미검증' };
}

const OWNERS = { claude: 'Claude', codex: 'Codex', user: '사용자', hub: '허브' };
export const ownerLabel = (owner) => OWNERS[owner] ?? owner ?? '';

// 걸린 시간 "12분" · "1시간 5분" · "40초"
export function durationText(from, to = new Date().toISOString()) {
  const ms = Date.parse(to) - Date.parse(from);
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 60000) return `${Math.round(ms / 1000)}초`;
  const minutes = Math.round(ms / 60000);
  return minutes < 60 ? `${minutes}분` : `${Math.floor(minutes / 60)}시간 ${minutes % 60}분`;
}

// 목록이 비어 있는 이유 (null 이면 실행 전·중이라 곧 채워짐)
export function emptyReason(session) {
  if (session?.kind !== 'single') return '허브 대화에는 체크리스트가 없습니다.';
  if (session.options?.quick) return '빠른 답 작업이라 체크리스트를 쓰지 않습니다.';
  const reject = session.checklistRejects?.at(-1);
  if (reject && reject.round === session.checklistRound) return `에이전트의 보고가 반영되지 않았습니다: ${reject.reason}`;
  if (['running', 'queued', 'preparing'].includes(session.status)) return null;
  if (session.checklistMissed) return '에이전트가 이번 턴에 체크리스트를 보고하지 않았습니다. 다음 지시에서 먼저 보고하도록 안내합니다.';
  if (session.checklistRound === undefined) return '체크리스트 기능 이전에 만든 작업이거나 아직 실행 기록이 없습니다.';
  return '파일을 바꾸지 않는 답이라 체크리스트 없이 끝났습니다.';
}

const MARKS = { done: '[x]', cancelled: '[-]', blocked: '[!]', in_progress: '[~]', pending: '[ ]' };
// 마크다운 복사·보고서 내보내기
export function checklistMarkdown(session) {
  const lines = [`## 체크리스트 — ${session.title ?? ''}`.trim(), '', progressText(session.checklist), ''];
  const write = (item, indent) => {
    const label = item.status === 'cancelled' ? `~~${item.label}~~ (제외${item.reason ? `: ${item.reason}` : ''})` : item.label;
    lines.push(`${indent}- ${MARKS[item.status] ?? '[ ]'} ${label}${item.source === 'report' ? ' (결과 보고에서 추정)' : ''}`);
    if (item.files?.length) lines.push(`${indent}  - 파일: ${item.files.map((file) => `\`${file}\``).join(', ')}`);
    if (item.acceptance) lines.push(`${indent}  - 완료 조건: ${item.acceptance}`);
    if (item.status === 'blocked' && item.detail) lines.push(`${indent}  - 막힌 이유: ${item.detail}`);
    if (item.evidence) lines.push(`${indent}  - 근거: ${item.evidence}`);
    if (item.verified) lines.push(`${indent}  - ${ownerLabel(item.verified.by)} 판정: ${item.verified.state === 'passed' ? '통과' : '지적'}${item.verified.note ? ` — ${item.verified.note}` : ''}`);
    for (const step of item.steps ?? []) write(step, `${indent}  `);
  };
  for (const item of session.checklist ?? []) write(item, '');
  return lines.join('\n');
}

// 통계 화면: 체크리스트 채택률·보고 실패·종료 시 미완료·검증 수준·안내문 비용
export function checklistStats(sessions) {
  const tasks = (sessions ?? []).filter((session) => session.kind === 'single' && !session.options?.quick);
  const withList = tasks.filter((session) => session.checklist?.length);
  const closed = tasks.filter((session) => session.closed);
  const done = withList.flatMap((session) => session.checklist.filter((item) => item.status === 'done'));
  return {
    tasks: tasks.length,
    withList: withList.length,
    rejected: tasks.filter((session) => session.checklistRejects?.length).length,
    rejects: tasks.reduce((sum, session) => sum + (session.checklistRejects?.length ?? 0), 0),
    missed: tasks.filter((session) => session.checklistMissed).length,
    closed: closed.length,
    closedWithOpen: closed.filter((session) => openItems(session.checklist).length).length,
    done: done.length,
    verified: done.filter((item) => item.verified?.state === 'passed').length,
    flagged: (withList.flatMap((session) => session.checklist)).filter((item) => item.verified?.state === 'failed').length,
    promptChars: tasks.reduce((sum, session) => sum + (session.checklistPromptChars ?? 0), 0),
  };
}
