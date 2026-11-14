import { endsWithQuestion } from './questions.js';

// 진행단계는 모두 자동 표시: 대기(시작 전·사용자 응답/결과 확인 대기) → AI 보고로 분석·계획·구현·검증. 수동 수정 없음
export const STAGES = [
  { id: 'queued', label: '대기', hint: '시작 전이거나, 사용자의 응답·결과 확인(최종 완료 처리)을 기다림' },
  { id: 'analysis', label: '분석', hint: '요청·현상·관련 코드 파악' },
  { id: 'planning', label: '계획', hint: '수정 방향·범위 결정' },
  { id: 'implementation', label: '구현', hint: '파일 수정' },
  { id: 'verification', label: '검증', hint: '테스트·빌드·회귀 확인, 결과 보고 작성' },
];
export const DONE_STAGE = { id: 'done', label: '완료', hint: '사용자가 완료 처리함' };
const ACTIVE = ['running', 'queued', 'preparing'];
// 예전 기록의 정리(reporting)·확인(review) 값은 검증·대기로 읽음
const normalizeStage = stage => stage === 'reporting' ? 'verification' : stage === 'review' ? 'queued' : stage;
export function stageOf(session) {
  if (session.closed && !ACTIVE.includes(session.status)) return 'done';
  if (['queued', 'preparing'].includes(session.status)) return 'queued';
  const last = normalizeStage(session.workflowStage ?? 'analysis');
  if (session.status === 'running') return last;
  if (['completed', 'waiting'].includes(session.status)) return 'queued';
  return last;
}
// 작업이 지금까지 도달한 작업 단계(분석~검증). 끝나서 대기로 표시되는 작업도 마지막으로 보고한 단계를 돌려줌. 아직 시작 전이면 null
export function progressStageOf(session) {
  const reached = normalizeStage(session.workflowStage ?? (session.status === 'running' ? 'analysis' : ''));
  return STAGES.some(stage => stage.id === reached && stage.id !== 'queued') ? reached : null;
}
// 끝난 작업의 대기를 무엇을 기다리는지로 나눔: 승인 대기(AI 가 질문·모호한 점 확인·계획 승인 요청으로 끝나 사용자 답이 필요함,
// completed + 요약의 awaitingAnswer 또는 옛 waiting) · 완료 대기(작업을 마쳐 완료 처리를 기다림, completed)
// 하위 작업이 진행 중이거나 보관한 작업은 그냥 대기. stageOf 는 둘 다 'queued' 그대로(정렬·필터 기준 유지)
export const WAIT_LABELS = { reply: '승인 대기', finish: '완료 대기', held: '보류' };
// 보류: 끝난 작업을 나중에 순서대로 이어서 하려고 검토 목록에서 빼 둠. held = 보류한 시각(순서 기준)
// 다시 실행(runTurn)·완료 처리하면 풀림. 실행·대기 중이면 held 가 남아 있어도 보류로 보지 않음
export const HOLDABLE_STATUSES = ['completed', 'waiting', 'failed', 'stopped', 'blocked'];
export const isHeld = (session) => Boolean(session.held) && session.kind === 'single' && HOLDABLE_STATUSES.includes(session.status) && !session.closed && !session.archived;
export const canHold = (session) => session.kind === 'single' && HOLDABLE_STATUSES.includes(session.status) && !session.held && !session.closed && !session.archived;
// 보류한 작업을 보류한 순서(먼저 보류한 것 먼저)로
export const heldQueue = (sessions) => sessions.filter(isHeld).sort((a, b) => a.held.localeCompare(b.held));
export function waitKindOf(session) {
  if (session.closed || session.archived || session.subtasksActive) return null;
  if (isHeld(session)) return 'held';
  if (session.status === 'waiting' || (session.status === 'completed' && session.awaitingAnswer)) return 'reply';
  return session.status === 'completed' ? 'finish' : null;
}
export const waitLabel = session => WAIT_LABELS[waitKindOf(session)];
export const stageLabel = session => waitLabel(session) ??[...STAGES, DONE_STAGE].find(s => s.id === stageOf(session))?.label ?? '분석';
export function categoryPath(category) {
  const parts = (category?.label ?? '삭제된 분야').split(/[-/]/).map(s => s.trim()).filter(Boolean);
  return { parent: category?.group || parts[0], child: category?.group ? category.label : parts.slice(1).join(' / ') };
}
// 분류 목록을 대분류 순서대로 묶음: [{ title, items: [{ id, label(소분류 이름, 없으면 분야 이름) }] }]
export function categoryGroups(categories) {
  const groups = [];
  for (const category of categories ?? []) {
    const path = categoryPath(category);
    let group = groups.find(item => item.title === path.parent);
    if (!group) { group = { title: path.parent, items: [] }; groups.push(group); }
    group.items.push({ id: category.id, label: path.child || category.label });
  }
  return groups;
}
export function needsAttention(session, unseen = false) {
  if (awaitsApproval(session)) return true;
  if (session.subtasksActive) return false;
  return !session.closed && !session.archived && !isHeld(session) && (unseen || ['waiting', 'failed', 'stopped', 'blocked', 'completed'].includes(session.status));
}
// 실행 중이지만 도구 사용 승인(위험 명령 확인 포함)을 기다리는 작업: 목록에서는 진행 중이 아니라 검토 필요로 보임
export const awaitsApproval = (session) => session.status === 'running' && session.pendingPermissions?.length > 0;
// 검토 필요 목록 기준: 실행 중이 아닌 needsAttention 작업 + 승인 요청을 기다리는 작업
export const isReviewNeeded = (session, unseen = false) => awaitsApproval(session) || (session.status !== 'running' && needsAttention(session, unseen));
// 진행 중(실행 중) 목록 기준: 승인 요청을 기다리는 작업은 검토 필요로 옮겨 뺌
export const isRunningNow = (session) => session.status === 'running' && !awaitsApproval(session);
// 하위 작업 대기: 실행 종료·확인 대기인 부모에 대기·실행 중 하위 작업이 있으면 검토 대상이 아니라 대기로 보이게 subtasksActive(개수)를 붙임
// 실패·중단 부모와 완료 처리·보관한 부모는 그대로. 화면 목록(요약)용이며 저장값은 바꾸지 않음
export function markSubtaskWait(sessions) {
  const active = new Map();
  for (const session of sessions) {
    if (session.parentId && ACTIVE.includes(session.status)) active.set(session.parentId, (active.get(session.parentId) ?? 0) + 1);
  }
  if (!active.size) return sessions;
  return sessions.map((session) => (active.has(session.id) && ['completed', 'waiting'].includes(session.status) && !session.closed && !session.archived
    ? { ...session, subtasksActive: active.get(session.id) } : session));
}
export function readStageReport(text) {
  return [...text.matchAll(/^WORK_STAGE:\s*(analysis|planning|implementation|verification|reporting)\s*$/gm)].at(-1)?.[1];
}
// 서버가 읽지 못하고 남긴 체크리스트 보고 태그(형식 오류·닫는 태그 없음) 제거. 닫는 태그가 없으면 그 줄과
// 바로 뒤에 붙은 닫는 태그만 있는 줄(</parameter>·</invoke> 처럼 도구 호출 형식과 섞인 경우)까지 지움
export function stripChecklistLeftovers(text) {
  return text.replace(/<agenthub-checklist>[\s\S]*?<\/agenthub-checklist>/g, '')
    .replace(/<agenthub-checklist>[^\n]*(?:\r?\n[ \t]*<\/[\w:-]+>[ \t]*)*/g, '');
}
// 화면·기록용 결과 글 정리: WORK_STAGE 줄과 남은 체크리스트 태그를 지움
export function stripStageReport(text) {
  return stripChecklistLeftovers(text).replace(/^[ \t]*WORK_STAGE:[ \t]*\w*[ \t]*(?:\r?\n|$)/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}
export function reportSection(text, names) {
  const lines = text.split('\n'); let collecting = false; const result = [];
  for (const line of lines) {
    const heading = line.match(/^\s*(?:#{1,6}\s+|\*\*)(.+?)(?:\*\*)?\s*$/);
    if (heading) { if (collecting) break; collecting = names.some(name => heading[1].includes(name)); continue; }
    if (collecting) result.push(line);
  }
  return result.join('\n').trim().slice(0, 1600);
}
// 결과 보고의 결론 한 줄: 첫 소제목 앞의 첫 문장 줄 (없으면 빈 문자열)
export function reportHeadline(text) {
  for (const line of text.split('\n')) {
    if (/^\s*(?:#{1,6}\s+|\*\*.+\*\*\s*$)/.test(line)) return '';
    const plain = line.replace(/^\s*(?:[-*>]\s+|\d+\.\s+)?/, '').replace(/\*\*/g, '').trim();
    if (plain) return plain.length > 200 ? `${plain.slice(0, 200)}…` : plain;
  }
  return '';
}
// 작업 보고: 마지막 사용자 지시 턴의 보고(main)와 그 뒤 Codex 지적을 반영한 턴의 보고(followUps).
// 반영 요청에 reportRewrite 가 붙은 턴(2026-11-14~)은 처음 보고를 고쳐 다시 쓴 전체 보고라 그 보고가 main 을 대신함
// (질문·오류로 끝난 답은 제외). 그 전 기록의 반영 보고는 반영분만 담아, 결과 요약은 처음 보고를 앞세우고 덧붙임
export function taskReports(events) {
  const list = events ?? [];
  // 실행 중 끼워 넣은 메시지(injected)는 같은 지시 턴의 일부
  const start = list.findLastIndex(event => event.kind === 'user' && !event.relay && !event.injected);
  let main = null; let inFollowUp = false; let rewrite = false; const followUps = [];
  for (const event of list.slice(start + 1)) {
    if (event.kind === 'user') { if (!event.injected) { inFollowUp = true; rewrite = Boolean(event.reportRewrite); } continue; }
    if (event.kind !== 'result' || event.source) continue;
    if (rewrite && !event.isError && !endsWithQuestion(event.text)) { main = event; followUps.length = 0; }
    else if (!inFollowUp && !main) main = event; else followUps.push(event);
  }
  if (!main) main = followUps.shift() ?? null;
  return { main, followUps, latest: followUps.at(-1) ?? main };
}
// "없음"·"- 없음." 처럼 보고할 내용이 없다는 한 줄
export function isNoneReport(text) {
  return /^[-*\s]*(없음|없습니다|해당 없음|none)[.。]?\s*$/i.test(text.trim());
}
