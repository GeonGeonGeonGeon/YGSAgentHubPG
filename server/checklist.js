import { isNoneReport, reportSection } from '../shared/workflow.js';

// 에이전트의 명시적인 진행 보고만 반영한다. 실행 종료 자체는 항목 완료를 뜻하지 않는다.
const REPORT = /<agenthub-checklist>\s*([\s\S]*?)\s*<\/agenthub-checklist>/g;
// Codex 검증의 항목별 판정 (검증 요청에 체크리스트를 붙이고 답 끝에 받음)
const REVIEW_REPORT = /<agenthub-checklist-review>\s*([\s\S]*?)\s*<\/agenthub-checklist-review>/g;
export const OPEN_TAG = '<agenthub-checklist>';
export const CLOSE_TAG = '</agenthub-checklist>';
const STATUSES = new Set(['pending', 'in_progress', 'done', 'blocked', 'cancelled']);
export const LIMITS = { items: 20, steps: 12, files: 16, dependsOn: 8 };
const STATUS_TEXT = { pending: '대기', in_progress: '진행', done: '완료', blocked: '막힘', cancelled: '제외' };
const ID = /^[\w-]{1,40}$/;
const MAX_REJECTS = 20;
const MAX_LOG = 60;
// 같은 보고를 다시 받아도 바뀐 것으로 보지 않도록 비교에서 빼는 필드
const VOLATILE_FIELDS = ['startedAt', 'doneAt', 'updatedAt', 'owner'];
// 결과 보고에서 체크리스트를 추정할 때 읽는 소제목
const CHANGE_HEADINGS = ['변경 사항', '바꾼 점', '변경 내용', '수정 사항', 'Changes'];

export function checklistInstructions(items = [], { hints = '' } = {}) {
  return [
    '## 작업 진행 체크리스트',
    '실제 요청과 관련 코드를 확인하고 이 작업만의 구체적인 작업 항목 3~8개를 먼저 준비하세요. 조사·수정·검증이라는 추상적인 이름만 나열하지 마세요.',
    '체크리스트는 사용자가 진행도를 판단하는 화면입니다. label 만 읽어도 무엇을 어떻게 하는지 알 수 있게 "대상 + 구체적인 동작"으로 쓰세요. 예: "이펙트 재생 실패 시 예외 처리 추가", "만료 토큰 401 응답 시 로그인 화면 이동". "예외 처리", "코드 수정", "검증" 처럼 대상 없는 이름은 쓰지 마세요.',
    '각 항목에 acceptance(확인 가능한 완료 조건), files(바꾸거나 확인할 파일 경로), steps(구체적인 세부 작업 2~8개)를 구성하세요. 파일을 바꾸는 항목·세부 작업에는 반드시 files를 넣으세요(세부 작업에도 files 사용 가능). 화면에는 "label → 파일" 형태로 표시됩니다. 작은 항목은 세부 작업 없이 표현해도 됩니다.',
    `작업 규모에 맞게 나누고 불필요하게 항목 수를 채우지 마세요(최대 상위 ${LIMITS.items}개, 세부 작업 ${LIMITS.steps}개, files ${LIMITS.files}개). 버그 수정은 재현 조건·원인·수정 지점·회귀 검증, 기능 추가는 동작·예외·통합·검증을 요청에 맞게 구체화하세요.`,
    hints && `이 작업 분야에서 자주 필요한 점검 항목입니다. 이번 요청에 해당하는 것만 항목에 반영하세요: ${hints}`,
    '진행 보고는 도구 호출이 아니라 일반 답변으로 아래 태그 안에 JSON을 출력하세요. 코드 블록으로 감싸지 마세요.',
    '<agenthub-checklist>{"items":[{"id":"1","label":"로그인 만료 시 오류 처리 수정","status":"in_progress","acceptance":"만료된 세션에서 로그인 화면으로 이동하고 오류가 남지 않는다","files":["src/auth.js"],"steps":[{"id":"1-1","label":"fetchJson 의 401 응답 분기에서 세션 만료 감지","status":"in_progress","acceptance":"401 응답 처리 위치를 확인한다","files":["src/api.js"]},{"id":"1-2","label":"만료 감지 시 로그인 화면으로 이동하고 토큰 삭제","status":"pending","acceptance":"만료 후 로그인 화면이 열린다","files":["src/auth.js"]},{"id":"1-3","label":"만료·정상 로그인 시나리오 테스트 실행","status":"pending","acceptance":"두 시나리오 모두 통과"}]}]}</agenthub-checklist>',
    '완료 보고에는 evidence로 확인한 코드 위치·실행 명령과 결과 등 근거를 적으세요. 실행하지 않은 테스트를 통과했다고 적지 마세요.',
    '갱신 예: <agenthub-checklist>{"items":[{"id":"1","steps":[{"id":"1-1","status":"done","evidence":"src/auth.js의 401 처리 분기 확인"}]}]}</agenthub-checklist>',
    '예시는 실제 요청에 맞게 바꾸세요. 각 항목을 시작하거나 마칠 때, 막혔을 때 같은 id로 변경 항목을 보고하세요.',
    '보고는 화면에 실시간으로 반영됩니다. 마지막에 몰아서 보고하지 말고, 항목을 시작하거나 마칠 때(마친 세부 작업도 함께 done 으로)와 막혔을 때 변경분만 짧게 보고하세요. 세부 작업마다 따로 보고할 필요는 없습니다.',
    '상태: pending(대기), in_progress(진행), done(완료), blocked(막힘), cancelled(제외). 완료한 항목만 done으로 보고하세요. 실행 불가·검증 실패는 blocked 와 detail(막힌 이유·사용자에게 필요한 것)로, 사용자가 범위를 바꿔 하지 않게 된 항목만 cancelled 와 reason 으로 보고하세요.',
    '먼저 끝나야 하는 상위 항목이 있으면 dependsOn 에 그 항목 id 목록을 적으세요(상위 항목끼리만, 순환 금지). 제외(cancelled)한 선행 항목은 끝난 것으로 봅니다.',
    '부모 항목 상태는 세부 작업 상태로 계산됩니다. 부모를 다시 열려면 다시 할 세부 작업을 pending 또는 in_progress 로 보고하세요.',
    '기존 항목의 id를 유지하세요. label 은 고칠 수 있지만 의미가 다른 일은 새 id로 추가하세요. 추가 지시·실패 재작업으로 다시 확인해야 하는 항목은 in_progress 또는 pending으로 되돌리세요.',
    '새 요청을 받아도 기존 항목은 지워지지 않습니다. 이번 요청에 필요한 항목은 새 id로 추가하고, 사용자가 명시적으로 범위에서 뺀 항목만 cancelled 로 바꾸세요.',
    'source 가 "report" 인 항목은 허브가 지난 결과 보고에서 추정한 것입니다. 맞으면 같은 id로 상태와 evidence 를 보고하고, 틀리면 cancelled 로 보고하세요.',
    '부모 항목은 모든 세부 작업이 완료돼야 완료입니다. 변경 없는 완료 조건·파일·세부 작업은 다시 출력할 필요가 없습니다.',
    items.length ? `현재 체크리스트: ${JSON.stringify(items)}` : '아직 체크리스트가 없습니다. 작업을 시작하기 전에 먼저 보고하세요.',
    '파일을 바꾸지 않는 간단한 질문·확인 요청은 체크리스트 없이 바로 답해도 됩니다. 이미 반영돼 있어 바꿀 것이 없는 작업 요청은 확인한 내용을 항목으로 보고하고 근거와 함께 done으로 보고하세요.',
    '체크리스트 외의 최종 보고 형식 지시도 그대로 따르세요.',
  ].filter(Boolean).join('\n');
}

// 매 턴 요청 끝에 붙일 체크리스트 안내. 같은 대화에서 전문을 이미 받았으면 짧은 안내와 바뀐 항목만 보냄
// sent: 이 대화에 마지막으로 보낸 항목별 JSON { id: json }. 반환한 sent 를 저장해 다음 턴 비교에 씀
// missed: 지난 턴에 보고가 없었음 · newRequest: 사용자의 새 지시(기존 항목은 남아 있음) · hints: 분야별 점검 항목
export function checklistPrompt(items = [], { briefed = false, sent = {}, missed = false, newRequest = false, hints = '' } = {}) {
  const nextSent = Object.fromEntries(items.map((item) => [item.id, JSON.stringify(item)]));
  const notes = [
    missed && '지난 턴에는 체크리스트 보고가 없었습니다. 이번에는 작업을 시작하기 전에 먼저 보고하세요.',
    newRequest && items.length > 0 && '새 요청입니다. 기존 항목은 그대로 남아 있으니 이번 요청에 필요한 항목을 새 id로 추가하고, 다시 해야 하는 기존 항목만 상태를 되돌리세요.',
  ].filter(Boolean);
  if (!briefed) return { text: [checklistInstructions(items, { hints }), ...notes].join('\n'), sent: nextSent };
  const changed = items.filter((item) => sent[item.id] !== nextSent[item.id]);
  const byUser = changed.some((item) => item.owner === 'user');
  const lines = [
    '## 작업 진행 체크리스트',
    '앞서 안내한 형식(<agenthub-checklist>{"items":[…]}</agenthub-checklist>, 변경분만)으로 계속 보고하세요.',
    ...notes,
    !items.length ? '아직 체크리스트가 없습니다. 이번 요청이 작업 요청이면 먼저 새로 준비해 보고하세요.'
      : changed.length ? `지난번 이후 바뀐 항목${byUser ? '(owner "user" 는 사용자가 화면에서 고친 것)' : ''}: ${JSON.stringify(changed)}`
        : '체크리스트는 지난번과 같습니다.',
  ];
  return { text: lines.join('\n'), sent: nextSent };
}

// 보고 태그를 읽어 반영. 블록 단위가 아니라 항목 단위로 검사해 틀린 항목만 건너뛰고 사유를 rejects 로 돌려줌
// 반환: { text(태그 제거), items, changed, rejects: [{ id?, reason }] }
export function readChecklistReport(text, previous = [], owner = '', { now = new Date().toISOString(), round } = {}) {
  let items = previous;
  const rejects = [];
  const cleanText = text.replace(REPORT, (block, json) => {
    let report;
    try { report = JSON.parse(json); } catch { rejects.push({ reason: '보고 JSON 형식 오류' }); return ''; }
    if (!report || typeof report !== 'object' || !Array.isArray(report.items) || !report.items.length) {
      rejects.push({ reason: '보고에 items 배열이 없거나 비어 있음' });
      return '';
    }
    const merged = mergeItems(items, report.items, { owner, now, round });
    items = merged.items;
    rejects.push(...merged.rejects);
    return '';
  }).trim();
  return { text: cleanText, items, changed: JSON.stringify(previous) !== JSON.stringify(items), rejects };
}

function mergeItems(previous, updates, ctx, depth = 0) {
  const limit = depth ? LIMITS.steps : LIMITS.items;
  const next = previous.map((item) => ({ ...item }));
  const rejects = [];
  const seen = new Set();
  for (const update of updates.slice(0, limit * 2)) {
    const id = typeof update?.id === 'string' ? update.id : '';
    try {
      if (!ID.test(id)) throw new Error('id 형식 오류 (영문·숫자·_- 1~40자 문자열)');
      if (seen.has(id)) throw new Error('같은 보고 안에 중복된 id');
      seen.add(id);
      const index = next.findIndex((item) => item.id === id);
      if (index < 0 && next.length >= limit) throw new Error(`${depth ? '세부 작업' : '상위 항목'}은 최대 ${limit}개`);
      const applied = applyUpdate(index >= 0 ? next[index] : null, update, ctx, depth);
      rejects.push(...applied.rejects);
      if (index >= 0) next[index] = applied.item;
      else next.push(applied.item);
    } catch (error) {
      rejects.push({ ...(id && { id }), reason: error.message });
    }
  }
  if (!depth) rejects.push(...checkDependencies(next));
  return { items: next, rejects };
}

function applyUpdate(old, update, { owner, now, round }, depth) {
  if (!old && update.label === undefined) throw new Error('새 항목에 label 이 없음 (기존 항목을 갱신하려던 것이면 id 를 확인하세요)');
  if (update.label !== undefined && (typeof update.label !== 'string' || !update.label.trim() || update.label.length > 160)) throw new Error('label 은 1~160자 문자열');
  if (update.status !== undefined && !STATUSES.has(update.status)) throw new Error(`알 수 없는 상태 "${String(update.status).slice(0, 20)}"`);
  const item = { ...old, id: update.id, label: update.label?.trim() ?? old.label, status: update.status ?? old?.status ?? 'pending' };
  if (!old && round !== undefined) item.round = round;
  let direct = !old || update.status !== undefined || update.label !== undefined;
  for (const [field, max] of [['detail', 300], ['acceptance', 500], ['evidence', 1000], ['reason', 300]]) {
    if (update[field] === undefined) continue;
    if (typeof update[field] !== 'string' || update[field].length > max) throw new Error(`${field} 는 ${max}자 이내 문자열`);
    item[field] = update[field].trim();
    direct = true;
  }
  if (update.files !== undefined) {
    if (!Array.isArray(update.files) || update.files.length > LIMITS.files || update.files.some((file) => typeof file !== 'string' || !file.trim() || file.length > 240)) throw new Error(`files 는 ${LIMITS.files}개 이내 경로 문자열 목록`);
    item.files = [...new Set(update.files.map((file) => file.trim()))];
    direct = true;
  }
  if (update.dependsOn !== undefined) {
    if (depth) throw new Error('dependsOn 은 상위 항목에만 쓸 수 있음');
    if (!Array.isArray(update.dependsOn) || update.dependsOn.length > LIMITS.dependsOn || update.dependsOn.some((dep) => typeof dep !== 'string' || !ID.test(dep))) throw new Error(`dependsOn 은 ${LIMITS.dependsOn}개 이내 id 목록`);
    const deps = [...new Set(update.dependsOn)].filter((dep) => dep !== item.id);
    if (deps.length) item.dependsOn = deps;
    else delete item.dependsOn;
    direct = true;
  }
  const rejects = [];
  if (update.steps !== undefined) {
    if (depth > 0) throw new Error('세부 작업 아래로는 더 나눌 수 없음');
    if (!Array.isArray(update.steps) || !update.steps.length) throw new Error('steps 는 비어 있지 않은 배열');
    const merged = mergeItems(old?.steps ?? [], update.steps, { owner, now, round }, 1);
    item.steps = merged.items;
    rejects.push(...merged.rejects.map((reject) => ({ ...reject, id: reject.id ? `${update.id} › ${reject.id}` : update.id })));
  }
  // 부모를 제외하면 끝나지 않은 세부 작업도 함께 제외
  if (update.status === 'cancelled' && item.steps?.length) {
    item.steps = item.steps.map((step) => (['done', 'cancelled'].includes(step.status) ? step : { ...step, status: 'cancelled', updatedAt: now }));
  }
  // 완료한 항목의 완료 조건·대상 파일만 바뀌면(상태 보고 없이) 다시 확인할 대상으로 되돌림
  const scopeChanged = old?.status === 'done' && update.status === undefined
    && ((update.acceptance !== undefined && item.acceptance !== old.acceptance) || (update.files !== undefined && JSON.stringify(item.files) !== JSON.stringify(old.files)));
  if (scopeChanged) {
    item.recheck = true;
    if (!item.steps?.length) item.status = 'in_progress';
  }
  // 부모를 직접 제외하면 세부 상태와 관계없이 제외
  if (item.steps?.length && update.status !== 'cancelled') {
    const derived = deriveStatus(item.steps);
    if (update.status === 'done' && derived !== 'done') rejects.push({ id: update.id, reason: '세부 작업이 남아 있어 부모를 완료로 바꾸지 않음' });
    if (['pending', 'in_progress'].includes(update.status) && derived === 'done') rejects.push({ id: update.id, reason: '부모를 다시 열려면 다시 할 세부 작업을 pending/in_progress 로 보고하세요' });
    // 세부 작업이 모두 대기여도 부모를 시작했다고 보고했으면 진행으로 둠
    item.status = derived === 'pending' && (update.status === 'in_progress' || (update.status === undefined && old?.status === 'in_progress')) ? 'in_progress' : derived;
  }
  if (old?.status === 'done' && item.status !== 'done') {
    if (update.evidence === undefined) delete item.evidence;
    delete item.verified;
  }
  if (item.status === 'done' && old?.status !== 'done') {
    delete item.recheck;
    delete item.verified;
  }
  if (item.status !== 'cancelled' && update.reason === undefined && old?.status === 'cancelled') delete item.reason;
  // 에이전트·사용자가 직접 보고하면 허브 추정 표시를 뗌
  if (direct && owner !== 'hub') delete item.source;
  if (direct) item.owner = owner;
  if (old && sameItem(old, item)) return { item: old, rejects };
  item.updatedAt = now;
  if (item.status === 'in_progress' && !item.startedAt) item.startedAt = now;
  if (item.status === 'done') item.doneAt = old?.status === 'done' ? old.doneAt ?? now : now;
  else delete item.doneAt;
  return { item, rejects };
}

function deriveStatus(steps) {
  const active = steps.filter((step) => step.status !== 'cancelled');
  if (!active.length) return 'cancelled';
  if (active.some((step) => step.status === 'blocked')) return 'blocked';
  if (active.every((step) => step.status === 'done')) return 'done';
  return active.some((step) => step.status !== 'pending') ? 'in_progress' : 'pending';
}

const comparable = (item) => JSON.stringify(Object.fromEntries(Object.entries(item).filter(([key]) => !VOLATILE_FIELDS.includes(key))));
const sameItem = (a, b) => comparable(a) === comparable(b);

// dependsOn 의 없는 id·순환을 찾아 그 항목의 dependsOn 을 지우고 사유를 돌려줌 (items 를 제자리에서 고침)
function checkDependencies(items) {
  const rejects = [];
  const ids = new Set(items.map((item) => item.id));
  const drop = (index) => {
    const { dependsOn, ...rest } = items[index];
    items[index] = rest;
  };
  for (const [index, item] of items.entries()) {
    const unknown = item.dependsOn?.filter((dep) => !ids.has(dep)) ?? [];
    if (!unknown.length) continue;
    drop(index);
    rejects.push({ id: item.id, reason: `dependsOn 에 없는 id: ${unknown.join(', ')}` });
  }
  const depsOf = (id) => items.find((item) => item.id === id)?.dependsOn ?? [];
  const reaches = (from, target, seen) => depsOf(from).some((dep) => dep === target || (!seen.has(dep) && seen.add(dep) && reaches(dep, target, seen)));
  for (const [index, item] of items.entries()) {
    if (!item.dependsOn || !reaches(item.id, item.id, new Set())) continue;
    drop(index);
    rejects.push({ id: item.id, reason: 'dependsOn 순환 참조라 선행 관계를 지움' });
  }
  return rejects;
}

// 선행 항목이 모두 끝났는지 (제외한 선행 항목은 끝난 것으로 봄)
export function depsMet(item, items) {
  return (item.dependsOn ?? []).every((dep) => ['done', 'cancelled'].includes(items.find((candidate) => candidate.id === dep)?.status));
}

// 남은 일로 셀 항목: 완료·제외가 아니고, 허브가 결과 보고에서 추정한 항목도 아님
export const isOpenItem = (item) => !['done', 'cancelled'].includes(item.status) && item.source !== 'report';

// Codex 검증 답의 항목별 판정을 verified 로 기록. 판정이 없거나 형식이 틀린 항목은 그대로(미검증) 둠
export function readChecklistReview(text, items = [], { by = 'codex', now = new Date().toISOString() } = {}) {
  let next = items;
  const cleanText = text.replace(REVIEW_REPORT, (block, json) => {
    let report;
    try { report = JSON.parse(json); } catch { return ''; }
    if (!Array.isArray(report?.items)) return '';
    for (const entry of report.items.slice(0, LIMITS.items * 2)) {
      if (typeof entry?.id !== 'string' || !['pass', 'fail'].includes(entry.verdict)) continue;
      const note = typeof entry.note === 'string' ? entry.note.trim().slice(0, 300) : '';
      const verified = { state: entry.verdict === 'pass' ? 'passed' : 'failed', by, at: now, ...(note && { note }) };
      next = next.map((item) => (item.id === entry.id ? { ...item, verified }
        : item.steps?.some((step) => step.id === entry.id) ? { ...item, steps: item.steps.map((step) => (step.id === entry.id ? { ...step, verified } : step)) } : item));
    }
    return '';
  }).trim();
  return { text: cleanText, items: next, changed: next !== items };
}

// 검증 요청에 붙일 체크리스트 요약과 판정 형식 안내 (항목이 없으면 빈 문자열)
export function checklistReviewRequest(items = []) {
  if (!items.length) return '';
  const line = (item, prefix = '') => `- ${prefix}[${item.id}] ${item.label} (${STATUS_TEXT[item.status] ?? item.status})${item.acceptance ? ` · 완료 조건: ${item.acceptance}` : ''}${item.evidence ? ` · 근거: ${item.evidence.slice(0, 200)}` : ''}`;
  const lines = items.filter((item) => item.status !== 'cancelled' && item.source !== 'report')
    .flatMap((item) => [line(item), ...(item.steps ?? []).filter((step) => step.status !== 'cancelled').map((step) => line(step, '  '))]);
  return [
    `작업 AI 가 보고한 체크리스트:\n${lines.join('\n')}`,
    '완료(done)로 보고된 항목 중 실제로 확인한 항목만 답 맨 끝에 <agenthub-checklist-review>{"items":[{"id":"1","verdict":"pass","note":"확인한 근거 한 줄"},{"id":"2","verdict":"fail","note":"맞지 않는 이유"}]}</agenthub-checklist-review> 로 판정하세요(verdict 는 pass 또는 fail). 확인하지 않은 항목은 넣지 마세요.',
  ].join('\n');
}

// 사용자가 화면에서 고친 내용 반영. ops: [{ op: 'add'|'edit'|'status'|'move'|'remove', id?, parentId?, ... }]
// add·edit·status 는 에이전트 보고와 같은 검사(mergeItems)를 거침. 하나라도 틀리면 전체를 거부(오류)
export function applyUserOps(items = [], ops, { now = new Date().toISOString(), round } = {}) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 20) throw new Error('ops 는 1~20개 배열');
  let next = items;
  for (const op of ops) {
    if (!op || typeof op !== 'object') throw new Error('잘못된 op');
    if (op.op === 'move') { next = moveItem(next, op.id, op.delta); continue; }
    if (op.op === 'remove') { next = removeItem(next, op.id, op.parentId, now); continue; }
    const merged = mergeItems(next, userUpdate(next, op), { owner: 'user', now, round }, 0);
    if (merged.rejects.length) throw new Error(merged.rejects.map((reject) => reject.reason).join(', '));
    next = merged.items;
  }
  return next;
}

function userUpdate(items, op) {
  const parent = op.parentId !== undefined ? items.find((item) => item.id === op.parentId) : null;
  if (op.parentId !== undefined && !parent) throw new Error('없는 상위 항목');
  const siblings = parent ? parent.steps ?? [] : items;
  const wrap = (update) => (parent ? [{ id: parent.id, steps: [update] }] : [update]);
  if (op.op === 'add') {
    let n = siblings.length + 1;
    const prefix = parent ? `${parent.id}-u` : 'u';
    while (siblings.some((item) => item.id === `${prefix}${n}`)) n += 1;
    return wrap({ id: `${prefix}${n}`, label: op.label, status: 'pending', ...(typeof op.acceptance === 'string' && op.acceptance.trim() && { acceptance: op.acceptance }) });
  }
  if (!siblings.some((item) => item.id === op.id)) throw new Error('없는 항목');
  if (op.op === 'edit') {
    const fields = Object.fromEntries(['label', 'acceptance', 'detail'].filter((field) => op[field] !== undefined).map((field) => [field, op[field]]));
    if (!Object.keys(fields).length) throw new Error('고칠 내용 없음');
    return wrap({ id: op.id, ...fields });
  }
  if (op.op === 'status') return wrap({ id: op.id, status: op.status, ...(typeof op.reason === 'string' && op.reason.trim() && { reason: op.reason }) });
  throw new Error(`알 수 없는 op "${String(op.op).slice(0, 20)}"`);
}

function moveItem(items, id, delta) {
  const index = items.findIndex((item) => item.id === id);
  const target = index + (delta < 0 ? -1 : 1);
  if (index < 0) throw new Error('없는 항목');
  if (target < 0 || target >= items.length) return items;
  const next = [...items];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

function removeItem(items, id, parentId, now) {
  if (parentId !== undefined) {
    return items.map((item) => {
      if (item.id !== parentId) return item;
      if (!item.steps?.some((step) => step.id === id)) throw new Error('없는 세부 작업');
      const steps = item.steps.filter((step) => step.id !== id);
      const { steps: removed, ...rest } = item;
      return steps.length ? { ...item, steps, status: deriveStatus(steps), owner: 'user', updatedAt: now } : { ...rest, owner: 'user', updatedAt: now };
    });
  }
  if (!items.some((item) => item.id === id)) throw new Error('없는 항목');
  return items.filter((item) => item.id !== id).map((item) => {
    if (!item.dependsOn?.includes(id)) return item;
    const deps = item.dependsOn.filter((dep) => dep !== id);
    const { dependsOn, ...rest } = item;
    return deps.length ? { ...item, dependsOn: deps } : rest;
  });
}

// 두 목록의 차이를 사람이 읽을 줄로 (변경 이력용, 최대 12줄)
export function describeChanges(previous = [], next = []) {
  const lines = [];
  const walk = (before, after, prefix) => {
    for (const item of after) {
      const old = before.find((candidate) => candidate.id === item.id);
      if (!old) lines.push(`+ ${prefix}${item.label} (${STATUS_TEXT[item.status] ?? item.status})`);
      else if (old.status !== item.status) lines.push(`${prefix}${item.label}: ${STATUS_TEXT[old.status] ?? old.status} → ${STATUS_TEXT[item.status] ?? item.status}`);
      else if (old.label !== item.label) lines.push(`${prefix}이름 변경: ${old.label} → ${item.label}`);
      if (item.steps?.length) walk(old?.steps ?? [], item.steps, `${prefix}${item.label} › `);
    }
    for (const old of before) if (!after.some((candidate) => candidate.id === old.id)) lines.push(`− ${prefix}${old.label}`);
  };
  walk(previous, next, '');
  return lines.length > 12 ? [...lines.slice(0, 11), `외 ${lines.length - 11}건`] : lines;
}

// 이력·거부 기록을 최근 것만 남겨 붙임
export const appendChecklistLog = (log = [], entry) => [...log, entry].slice(-MAX_LOG);
export const appendRejects = (list = [], rejects, at) => [...list, ...rejects.map((reject) => ({ ...reject, at }))].slice(-MAX_REJECTS);

// 에이전트가 끝까지 보고하지 않은 턴: 결과 보고의 변경 사항 줄로 항목을 추정해 채움 (source 'report', 완료·검증으로 세지 않음)
export function fallbackItems(resultText, { round, now = new Date().toISOString() } = {}) {
  const section = reportSection(resultText ?? '', CHANGE_HEADINGS);
  if (!section || isNoneReport(section)) return [];
  return section.split('\n')
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/\*\*/g, '').trim())
    .filter((line) => line && !line.startsWith('```'))
    .slice(0, 8)
    .map((line, index) => ({ id: `report-${index + 1}`, label: line.length > 160 ? `${line.slice(0, 159)}…` : line, status: 'pending', source: 'report', owner: 'hub', ...(round !== undefined && { round }), updatedAt: now }));
}

// 이벤트 사이에 걸쳐 닫히지 않은 보고 태그를 다음 이벤트와 이어 붙이기 위해 잘라 냄
// 반환: { text(이번에 처리할 부분), carry(다음 이벤트 앞에 붙일 부분) }
export function splitOpenReport(text) {
  const open = text.lastIndexOf(OPEN_TAG);
  if (open < 0 || text.indexOf(CLOSE_TAG, open) >= 0) return { text, carry: '' };
  return { text: text.slice(0, open), carry: text.slice(open) };
}
