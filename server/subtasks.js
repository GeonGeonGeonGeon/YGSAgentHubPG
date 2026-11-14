import * as sessions from './sessions.js';
import { normalizeScopePaths, scopesOverlap } from '../shared/scope-paths.js';
import { normalizeRoleModels } from '../shared/role-models.js';

// 하위 작업: 자식 세션에 parentId 만 저장하고 부모의 자식 목록은 역산
// 깊이 1(자식은 자식을 못 만듦), 부모당 개수 제한 없음

// worktree 병합·폐기(await) 중인 부모 id. 그 사이 새 자식이 사라질 폴더를 받지 않도록 생성을 막음 (메모리에만 둠)
const closingWorktrees = new Set();

// 정리를 시작할 수 있으면 표시하고 true, 이미 정리 중이면 false. 끝나면 반드시 endWorktreeClose
export function beginWorktreeClose(sessionId) {
  if (closingWorktrees.has(sessionId)) return false;
  closingWorktrees.add(sessionId);
  return true;
}

export function endWorktreeClose(sessionId) {
  closingWorktrees.delete(sessionId);
}

// 이 작업이 속한 부모·하위 작업 묶음의 worktree 를 정리하는 중인지 (정리 중에는 묶음 전체 실행 보류)
export function isWorktreeClosing(session) {
  return closingWorktrees.has(session.parentId || session.id);
}

export function childrenOf(parentId) {
  return sessions.listSessions().filter((candidate) => candidate.parentId === parentId);
}

// 부모 작업 공간을 쓰고 있거나 쓸 예정인 자식 (부모 worktree 병합·폐기를 막는 대상)
export function activeChildrenOf(parentId) {
  return childrenOf(parentId).filter((child) => ['queued', 'running'].includes(child.status));
}

// 자식을 만들 수 있는 부모인지 검사. 막히면 { status, error }, 괜찮으면 { parent }
export function validateParent(parentId) {
  const parent = typeof parentId === 'string' ? sessions.getSession(parentId) : null;
  if (!parent) return { status: 400, error: '부모 작업을 찾을 수 없음' };
  if (parent.kind !== 'single') return { status: 400, error: '일반 작업에만 하위 작업을 만들 수 있음' };
  if (parent.parentId) return { status: 400, error: '하위 작업에는 하위 작업을 만들 수 없음' };
  if (parent.status === 'preparing') return { status: 409, error: '부모 작업이 작업 공간을 준비 중입니다. 준비가 끝난 뒤 만드세요' };
  if (closingWorktrees.has(parent.id)) return { status: 409, error: '부모 작업의 독립 작업 공간을 정리하는 중이라 하위 작업을 만들 수 없음' };
  if (parent.worktree && parent.worktree.state !== 'active') return { status: 409, error: '부모 작업의 독립 작업 공간이 이미 정리되어 하위 작업을 만들 수 없음' };
  return { parent };
}

// 부모에서 물려받는 값 (허용 목록). startNow·dependsOn·worktree 소유권·budgetUsd 는 물려받지 않음
// cwd: 부모가 실제로 작업하는 폴더(worktree 면 그 경로), project: 설정·지침·참고 작업을 찾는 원래 프로젝트 폴더
export function inheritFromParent(parent) {
  const options = parent.options ?? {};
  return {
    cwd: parent.cwd,
    project: parent.project ?? parent.cwd,
    isolated: Boolean(parent.worktree),
    category: parent.category,
    purpose: parent.purpose,
    models: normalizeRoleModels(options.models, parent.provider),
    noMcp: Boolean(options.noMcp),
    noSubagents: Boolean(options.noSubagents),
  };
}

// 이 작업이 쓰는 독립 작업 공간 정보: 직접 소유한 worktree, 없으면 부모 worktree 폴더에서 작업하는 하위 작업의 부모 것
// 원래 프로젝트 설정 찾기처럼 "어느 폴더인가" 판단용. 병합·폐기 권한과는 별개 (부모만 가능)
export function workspaceWorktreeOf(session) {
  if (session.worktree) return session.worktree;
  const parentWorktree = session.parentId ? sessions.getSession(session.parentId)?.worktree : null;
  return parentWorktree && parentWorktree.cwd === session.cwd ? parentWorktree : null;
}

// 같은 작업 공간을 쓰는 부모·자식 묶음의 잠금 키. 부모 포함 한 번에 하나만 실행
export function workspaceKey(session) {
  return `${session.parentId || session.id}\u0000${session.cwd}`;
}

// 읽기 전용 하위 작업 (options.readOnly): 파일 수정 도구·Bash 를 막고 실행해, 같은 작업 공간 잠금·같은 폴더 하나씩 규칙 없이 병렬 실행
export const isReadOnlyTask = (session) => Boolean(session.parentId && session.options?.readOnly);

// 계획 단계 하위 작업: 계획 먼저(planPending) 작업의 읽기 전용 계획 턴(첫 실행·계획 다시 세우기·재시도)을 돌리거나 기다리는 중
// 계획 승인으로 구현을 기다리는 대기 지시(launch.approvePlan)는 구현이라 제외
export const isPlanningTask = (session) => Boolean(session.parentId && session.planPending && !session.launch?.approvePlan);

// 파일을 고치지 않는 실행: 같은 작업 공간 잠금·같은 폴더 하나씩 규칙을 잡지도 기다리지도 않음 (scheduler.js)
export const holdsNoWorkspace = (session) => isReadOnlyTask(session) || isPlanningTask(session);

// 하위 작업 수정 범위 (options.paths, 작업 폴더 기준 상대 경로). 빈 배열이면 작업 공간 전체 (부모·범위 없는 자식)
export const scopeOf = (session) => (session.parentId && Array.isArray(session.options?.paths) ? session.options.paths : []);

// 같은 작업 공간에서 동시에 돌 수 없는 사이인지: 읽기 전용·계획 단계가 아니고 범위가 겹침 (범위 없음은 전체라 항상 겹침)
// 범위가 겹치지 않는 하위 작업끼리는 같은 폴더에서도 병렬 실행 (scheduler.js)
export function workspaceConflict(first, second) {
  if (holdsNoWorkspace(first) || holdsNoWorkspace(second)) return false;
  return workspaceKey(first) === workspaceKey(second) && scopesOverlap(scopeOf(first), scopeOf(second));
}

// ── 작업 AI 의 하위 작업 제안 ─────────────────────────────────────
// 부모 session.subtaskProposals: [{ key, title, prompt, dependsOnKey, readOnly?(참일 때만), paths?(수정 범위, 있을 때만), status: pending|approved|rejected, childId, createdAt, decidedAt }]
// key 는 부모 안에서 유일(이미 받은 key 는 다시 와도 건너뜀). 사용자가 승인해야 자식 작업이 만들어짐
const PROPOSAL_KEY = /^[A-Za-z0-9][\w-]{0,39}$/;
const PROPOSAL_TITLE_MAX = 60;
const PROPOSAL_PROMPT_MAX = 8000;

// 태그 원문(JSON 배열)을 묶음 단위로 검사. 하나라도 틀리면 전부 버림. 성공하면 { items(새 항목), skipped }
export function parseProposalBatch(raw, existing = []) {
  let list;
  try { list = JSON.parse(raw); } catch { return { error: 'JSON 배열 형식이 아님' }; }
  if (!Array.isArray(list) || !list.length) return { error: '제안 목록이 비어 있거나 배열이 아님' };
  const batch = new Map();
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') return { error: '항목이 객체가 아님' };
    const { key, title, prompt, dependsOnKey, readOnly, paths: rawPaths } = entry;
    if (typeof key !== 'string' || !PROPOSAL_KEY.test(key)) return { error: `key 형식 오류: ${String(key).slice(0, 40)} (영문·숫자·-·_ 40자 이내)` };
    if (batch.has(key)) return { error: `key 중복: ${key}` };
    if (typeof title !== 'string' || !title.trim()) return { error: `${key}: 제목 없음` };
    if (typeof prompt !== 'string' || !prompt.trim()) return { error: `${key}: 요청 내용 없음` };
    if (prompt.length > PROPOSAL_PROMPT_MAX) return { error: `${key}: 요청 내용이 ${PROPOSAL_PROMPT_MAX}자를 넘음` };
    if (dependsOnKey !== undefined && dependsOnKey !== null && typeof dependsOnKey !== 'string') return { error: `${key}: dependsOnKey 는 문자열` };
    if (dependsOnKey === key) return { error: `${key}: 자기 자신에 의존` };
    if (readOnly !== undefined && readOnly !== null && typeof readOnly !== 'boolean') return { error: `${key}: readOnly 는 true/false` };
    const scope = normalizeScopePaths(rawPaths);
    if (scope.error) return { error: `${key}: ${scope.error}` };
    // 읽기 전용은 아무것도 고치지 않으므로 범위가 필요 없음
    const paths = readOnly ? [] : scope.paths;
    batch.set(key, { key, title: title.trim().slice(0, PROPOSAL_TITLE_MAX), prompt: prompt.trim(), dependsOnKey: dependsOnKey || null, ...(readOnly && { readOnly: true }), ...(paths.length && { paths }) });
  }
  const known = new Map(existing.map((proposal) => [proposal.key, proposal]));
  // 이미 받은 key 는 새 항목이 건너뛰어지므로 실제로 남는 기존 제안(상태·선행 포함)으로 판단
  const effective = (key) => known.get(key) ?? batch.get(key);
  for (const item of batch.values()) {
    if (!item.dependsOnKey || known.has(item.key)) continue;
    const target = effective(item.dependsOnKey);
    if (!target || target.status === 'rejected') return { error: `${item.key}: 없는 선행 작업 ${item.dependsOnKey}` };
  }
  // 의존은 항목당 하나라 사슬을 따라가며 순환 확인 (이미 받은 제안은 새 항목에 의존할 수 없어 새 항목 사이에서만 생김)
  for (const start of batch.keys()) {
    if (known.has(start)) continue;
    const seen = new Set([start]);
    for (let next = batch.get(start).dependsOnKey; next && effective(next); next = effective(next).dependsOnKey) {
      if (seen.has(next)) return { error: `순환 의존: ${start}` };
      seen.add(next);
    }
  }
  const items = [...batch.values()].filter((item) => !known.has(item.key));
  return { items, skipped: batch.size - items.length };
}

// 검증 루프가 끝난 작업의 태그 원문을 부모 제안 목록에 저장. 성공하면 { added, skipped }, 실패하면 { error }
export function storeSubtaskProposals(parent, raw, now = new Date().toISOString()) {
  // 하위 작업이 보낸 제안(깊이 1 초과)·정리된 작업 공간 등은 묶음째 거부
  const checked = validateParent(parent.id);
  if (checked.error) return { error: checked.error };
  const existing = parent.subtaskProposals ?? [];
  const parsed = parseProposalBatch(raw, existing);
  if (parsed.error) return parsed;
  parent.subtaskProposals = [...existing, ...parsed.items.map((item) => ({ ...item, status: 'pending', childId: null, createdAt: now, decidedAt: null }))];
  return { added: parsed.items.length, skipped: parsed.skipped };
}

// 승인 처리 중인 `부모id\0key` (같은 제안을 두 번 눌러 자식이 둘 생기지 않게)
const approving = new Set();

function findProposal(parent, key) {
  const proposal = (parent.subtaskProposals ?? []).find((candidate) => candidate.key === key);
  if (!proposal) return { status: 404, error: '하위 작업 제안 없음' };
  if (proposal.status !== 'pending') return { status: 409, error: proposal.status === 'approved' ? '이미 승인한 제안' : '이미 거절한 제안' };
  return { proposal };
}

// 제안 승인: create(POST /api/sessions 본문) 로 대기열(queued) 자식을 만들고, dependsOnKey 는 승인된 형제의 작업 id 로 바꿈
// 성공하면 { child }, 실패하면 { status, error }
export async function approveProposal(parent, key, create) {
  if (parent.status === 'stopped') return { status: 409, error: '중단된 작업의 제안은 승인할 수 없음' };
  const found = findProposal(parent, key);
  if (found.error) return found;
  const { proposal } = found;
  let dependsOn = null;
  if (proposal.dependsOnKey) {
    const sibling = parent.subtaskProposals.find((candidate) => candidate.key === proposal.dependsOnKey);
    if (sibling?.status !== 'approved' || !sessions.getSession(sibling.childId)) return { status: 409, error: `선행 하위 작업(${proposal.dependsOnKey})을 먼저 승인하세요` };
    dependsOn = sibling.childId;
  }
  const lock = `${parent.id}\u0000${key}`;
  if (approving.has(lock)) return { status: 409, error: '승인 처리 중' };
  approving.add(lock);
  try {
    // 부모의 '하위 작업마다 독립 작업 공간' 옵션이면 제안으로 만드는 자식도 각자 작업 공간에서 (읽기 전용 제안은 작업 공간 없이 병렬)
    const readOnly = Boolean(proposal.readOnly);
    const isolate = Boolean(parent.options?.subtaskIsolate) && !readOnly;
    // 수정 범위는 같은 폴더에서 일할 때만 의미 있음 (독립 작업 공간이면 폴더가 따로라 범위 없이 병렬)
    const paths = !isolate && !readOnly && proposal.paths?.length ? proposal.paths : null;
    const result = await create({ prompt: proposal.prompt, title: proposal.title, options: { parentId: parent.id, dependsOn, ...(isolate && { isolate }), ...(readOnly && { readOnly }), ...(paths && { paths }) } });
    if (result.error) return result;
    // 기다리는 사이 삭제됐으면 기록할 곳이 없음 (자식은 이미 만들어짐)
    if (!sessions.getSession(parent.id)) return { child: result.session };
    Object.assign(proposal, { status: 'approved', childId: result.session.id, decidedAt: new Date().toISOString() });
    return { child: result.session };
  } finally {
    approving.delete(lock);
  }
}

// 대기 제안을 선행 순서대로 모두 승인 (선행 제안이 같은 묶음에서 승인되면 이어서 승인). 막힌 제안·생성 실패는 건너뛰고 사유를 모음
// 성공하면 { approved: [자식], failed: [{ key, title, error }] }, 부모가 중단됐으면 { status, error }
export async function approveAllProposals(parent, create) {
  if (parent.status === 'stopped') return { status: 409, error: '중단된 작업의 제안은 승인할 수 없음' };
  const approved = [];
  const failed = new Map();
  for (let progressed = true; progressed && sessions.getSession(parent.id);) {
    progressed = false;
    for (const proposal of parent.subtaskProposals ?? []) {
      if (proposal.status !== 'pending' || failed.has(proposal.key)) continue;
      const sibling = proposal.dependsOnKey && parent.subtaskProposals.find((candidate) => candidate.key === proposal.dependsOnKey);
      // 선행 제안이 아직 대기면 이번 바퀴에서 승인될 수 있어 다음 바퀴로 미룸
      if (sibling?.status === 'pending' && !failed.has(sibling.key)) continue;
      const result = await approveProposal(parent, proposal.key, create);
      if (result.error) {
        failed.set(proposal.key, result.error);
        continue;
      }
      approved.push(result.child);
      progressed = true;
    }
  }
  for (const proposal of parent.subtaskProposals ?? []) {
    if (proposal.status === 'pending' && !failed.has(proposal.key)) failed.set(proposal.key, `선행 하위 작업(${proposal.dependsOnKey})을 승인하지 못함`);
  }
  const titleOf = (key) => parent.subtaskProposals?.find((proposal) => proposal.key === key)?.title ?? key;
  return { approved, failed: [...failed].map(([key, error]) => ({ key, title: titleOf(key), error })) };
}

export function rejectProposal(parent, key) {
  const found = findProposal(parent, key);
  if (found.error) return found;
  if (approving.has(`${parent.id}\u0000${key}`)) return { status: 409, error: '승인 처리 중' };
  Object.assign(found.proposal, { status: 'rejected', decidedAt: new Date().toISOString() });
  return { proposal: found.proposal };
}
