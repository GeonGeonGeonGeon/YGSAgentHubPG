// 상주 기억 수정안 (A1 3단계, docs/personal/agent-hub-ideas.md): 사용자가 작업을 완료 처리하면 sonnet 을 한 번 불러
// 그 작업의 요청·최종 보고·검증 지적과 분야 노트·현재 기억으로 기억 수정안(추가·삭제·고칠 줄)을 만듦. 승인해야 프로필 파일에 씀
// - 빠른 답·하위 작업·완료 아닌 작업·프로필 없는 담당은 건너뜀. 바꿀 것이 없으면 수정안 없이 조용히 넘어감
// - 기타(shared) 상주는 기억을 쌓지 않으므로 수정안 대신 "새 상주 만들기" 제안만 함 (같은 종류 작업이 3개 이상일 때)
// 저장·승인은 server/index.js (session.memoryProposal, POST /api/sessions/:id/memory-proposal/approve|reject)
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import os from 'node:os';
import { MEMORY_MAX } from './residents.js';

export const MEMORY_SECTIONS = ['핵심 파일', '관례', '함정', '검증 방법'];
const PROPOSAL_TIMEOUT_MS = 120_000;
const CHANGES_MAX = 12;
const LINE_MAX = 300;
const SUMMARY_MAX = 200;
const REQUEST_MAX = 2500;
const FOLLOW_UP_MAX = 300;
const FOLLOW_UPS_MAX = 3;
const REPORT_MAX = 3000;
const REVIEW_MAX = 1500;
const REVIEWS_MAX = 2;
const RECENT_MAX = 20;
const NAME_SUFFIX = ' 담당';

const flat = (text, max) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cut = (text, max) => {
  const value = String(text ?? '').trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
};
export const memoryHash = (memory) => createHash('sha1').update(String(memory ?? '')).digest('hex').slice(0, 12);

// 수정안을 만들 작업인지: 'memory'(기억 수정안) | 'resident'(새 상주 제안, shared 상주) | null
export function proposalTarget(session, resident) {
  if (!session || !resident || session.kind !== 'single' || session.status !== 'completed') return null;
  if (session.options?.quick || session.parentId) return null;
  return resident.shared ? 'resident' : 'memory';
}

// 작업 기록 → 요청(첫 지시)·이어진 지시·최종 보고(작업 AI 마지막 결과)·검증 지적(검증 AI 결과)
export function proposalInput(events = []) {
  const instructions = events.filter((event) => event.kind === 'user' && !event.relay && !event.injected && typeof event.text === 'string');
  const results = events.filter((event) => event.kind === 'result' && typeof event.text === 'string' && !event.isError);
  return {
    request: cut(instructions[0]?.text, REQUEST_MAX),
    followUps: instructions.slice(1).slice(-FOLLOW_UPS_MAX).map((event) => flat(event.text, FOLLOW_UP_MAX)),
    report: cut(results.filter((event) => !event.source).at(-1)?.text, REPORT_MAX),
    reviews: results.filter((event) => event.source).slice(-REVIEWS_MAX).map((event) => `[${event.source}] ${cut(event.text, REVIEW_MAX)}`),
  };
}

const taskBlock = (title, input) => [
  `<task title="${flat(title, 100)}">`,
  '## 요청',
  input.request || '(없음)',
  ...(input.followUps.length ? ['## 이어진 지시', ...input.followUps.map((text) => `- ${text}`)] : []),
  '## 최종 보고',
  input.report || '(없음)',
  ...(input.reviews.length ? ['## 검증 지적', ...input.reviews] : []),
  '</task>',
];

export function memoryProposalPrompt({ resident, title, input, notes = [], memoryMax = MEMORY_MAX }) {
  const memory = resident.memory ?? '';
  return [
    `당신은 '${resident.name}' 상주 에이전트의 기억을 관리합니다. 기억은 이 담당의 다음 작업이 같은 조사를 반복하지 않도록 코드로 확인된 사실을 ${MEMORY_SECTIONS.join('·')} 절(### 제목)로 모은 문서입니다.`,
    '방금 사용자가 완료 처리한 작업의 기록과 이 담당의 분야 노트를 보고, 현재 기억에 더하거나 지우거나 고칠 줄을 제안하세요.',
    '규칙:',
    '- 다음 작업에도 쓸모 있고 기록에서 확인되는 사실만. 이번 작업에만 해당하는 일·진행 상황·추측은 넣지 않음',
    `- 한 줄은 "- " 로 시작하는 한 문장, ${LINE_MAX}자 이내. 파일 경로·심볼 이름을 넣으면 좋음`,
    `- add: section 은 ${MEMORY_SECTIONS.join('·')} 중 하나. 이미 기억에 있는 내용은 넣지 않음`,
    '- remove·edit: line 에 현재 기억의 줄을 한 글자도 바꾸지 말고 그대로 적음 (틀렸거나 낡았거나 겹치는 줄)',
    `- 기억 상한은 ${memoryMax}자, 지금 ${memory.length}자. 넘을 것 같으면 덜 중요한 줄을 지우거나 합치세요`,
    '- usedNotes: 이번 변경으로 기억에 들어갔거나 이미 기억에 있는 분야 노트 번호 (승인하면 노트에서 지움). 기억에 넣을 가치가 없는 노트는 적지 않음',
    `- 변경은 최대 ${CHANGES_MAX}개. 바꿀 것이 없으면 changes 를 빈 배열로`,
    '출력은 JSON 한 개만, 설명·코드펜스 없이:',
    '{"summary":"무엇을 왜 바꾸는지 한 줄","changes":[{"op":"add","section":"함정","text":"- ..."},{"op":"remove","line":"- ..."},{"op":"edit","line":"- ...","text":"- ..."}],"usedNotes":[1]}',
    '',
    '<memory>',
    memory || '(비어 있음)',
    '</memory>',
    '',
    '<notes>',
    ...(notes.length ? notes.map((note, index) => `[${index + 1}] ${flat(note.text, 300)}`) : ['(없음)']),
    '</notes>',
    '',
    ...taskBlock(title, input),
  ].join('\n');
}

export function newResidentPrompt({ resident, title, input, recent = [], residents = [] }) {
  return [
    `'${resident.name}' 은 어느 담당에도 맞지 않는 작업을 받는 공용 접수 담당입니다. 같은 종류의 일이 반복되면 그 일을 맡을 새 상주(담당)를 만들자고 제안합니다.`,
    '방금 사용자가 완료 처리한 작업과 이 접수 담당이 최근 맡은 작업 제목을 보고 판단하세요.',
    '규칙:',
    '- 이번 작업과 같은 종류(같은 기능·코드 영역)의 작업이 이번 작업 포함 3개 이상일 때만 제안',
    '- 기존 상주가 이미 맡을 만한 일이면 제안하지 않음',
    '출력은 JSON 한 개만, 설명·코드펜스 없이. 제안하면',
    '{"newResident":{"label":"담당 이름 (\'담당\' 은 빼고 20자 이내)","team":"팀 (기존 팀 이름 중 하나를 권장)","keywords":"추정 단어 쉼표 구분","reason":"근거 한 줄 (비슷한 작업 제목 포함)"}}',
    '아니면 {"newResident":null}',
    '',
    '<residents>',
    ...residents.map((item) => `- ${item.team ? `${item.team} / ` : ''}${item.name}`),
    '</residents>',
    '',
    '<recent>',
    ...(recent.length ? recent.slice(0, RECENT_MAX).map((item) => `- ${flat(item.title, 100)} (${String(item.at ?? '').slice(0, 10)})`) : ['(없음)']),
    '</recent>',
    '',
    ...taskBlock(title, input),
  ].join('\n');
}

function parseJsonObject(output) {
  const text = String(output ?? '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

const asLine = (text) => {
  const value = flat(text, LINE_MAX);
  if (!value) return '';
  return value.startsWith('- ') ? value : `- ${value.replace(/^[-*•]\s*/, '')}`;
};

// sonnet 응답 → { summary, changes, usedNotes(번호 → notes 의 항목) } 또는 null (형식 오류·바꿀 것 없음)
// 지우거나 고칠 줄이 지금 기억에 없으면 그 변경은 버림. 이미 있는 줄을 더하는 변경도 버림
export function parseMemoryProposal(output, memory = '', notes = []) {
  const parsed = parseJsonObject(output);
  if (!parsed || !Array.isArray(parsed.changes)) return null;
  const existing = new Set(String(memory).split('\n').map((line) => line.trim()).filter(Boolean));
  const changes = [];
  const seen = new Set();
  for (const raw of parsed.changes) {
    if (changes.length >= CHANGES_MAX) break;
    const op = raw?.op;
    if (op === 'add') {
      const text = asLine(raw.text);
      if (!text || !MEMORY_SECTIONS.includes(raw.section) || existing.has(text) || seen.has(text)) continue;
      seen.add(text);
      changes.push({ op, section: raw.section, text });
    } else if (op === 'remove' || op === 'edit') {
      const line = String(raw.line ?? '').trim();
      if (!existing.has(line) || seen.has(`line:${line}`)) continue;
      if (op === 'edit') {
        const text = asLine(raw.text);
        if (!text || text === line) continue;
        changes.push({ op, line, text });
      } else changes.push({ op, line });
      seen.add(`line:${line}`);
    }
  }
  if (!changes.length) return null;
  const usedNotes = [...new Set((Array.isArray(parsed.usedNotes) ? parsed.usedNotes : []).map(Number))]
    .filter((number) => Number.isInteger(number) && number >= 1 && number <= notes.length)
    .map((number) => notes[number - 1]);
  return { summary: flat(parsed.summary, SUMMARY_MAX), changes, usedNotes };
}

// 기억 글에 변경 적용 → { memory, skipped }. remove·edit 는 같은 줄(앞뒤 공백 무시)을 찾고, 없으면 skipped 로 셈
// add 는 그 절(### 제목)의 마지막 줄 뒤에 넣고, 절이 없으면 끝에 절을 만듦
export function applyMemoryChanges(memory, changes) {
  const lines = String(memory ?? '').replace(/\r\n/g, '\n').split('\n');
  let skipped = 0;
  for (const change of changes) {
    if (change.op === 'remove' || change.op === 'edit') {
      const index = lines.findIndex((line) => line.trim() === change.line.trim());
      if (index < 0) { skipped += 1; continue; }
      if (change.op === 'remove') lines.splice(index, 1);
      else lines[index] = change.text;
      continue;
    }
    if (change.op !== 'add') continue;
    if (lines.some((line) => line.trim() === change.text)) { skipped += 1; continue; }
    const heading = lines.findIndex((line) => line.trim() === `### ${change.section}`);
    if (heading < 0) {
      while (lines.length && !lines.at(-1).trim()) lines.pop();
      lines.push(...(lines.length ? [''] : []), `### ${change.section}`, change.text);
      continue;
    }
    let end = heading + 1;
    while (end < lines.length && !/^#{1,3} /.test(lines[end])) end += 1;
    while (end > heading + 1 && !lines[end - 1].trim()) end -= 1;
    lines.splice(end, 0, change.text);
  }
  return { memory: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), skipped };
}

// sonnet 응답 → 새 상주 제안 { label, team, keywords, reason } 또는 null. 기존 상주와 이름이 같으면 버림
export function parseNewResident(output, residents = []) {
  const parsed = parseJsonObject(output);
  const raw = parsed?.newResident;
  if (!raw || typeof raw !== 'object') return null;
  let label = flat(raw.label, 30);
  if (label.endsWith(NAME_SUFFIX)) label = label.slice(0, -NAME_SUFFIX.length).trim();
  if (!label || residents.some((item) => item.name === `${label}${NAME_SUFFIX}` || item.name === label)) return null;
  return { label, team: flat(raw.team, 30), keywords: flat(raw.keywords, 300), reason: flat(raw.reason, 300) };
}

// 도구·MCP·세션 기록 없이 sonnet 한 번 (failure-diagnosis.js 와 같은 방식). { output } 또는 { error }
export function askSonnet(prompt, timeoutMs = PROPOSAL_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const args = ['-p', '--model', 'sonnet', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--disable-slash-commands'];
    const child = spawn(process.env.CLAUDE_CMD || 'claude', args, { cwd: os.tmpdir(), windowsHide: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.on('error', (error) => { clearTimeout(timer); resolve({ error: `실행 실패: ${error.message}` }); });
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      if (timedOut) return resolve({ error: '시간 초과' });
      resolve(exitCode === 0 ? { output } : { error: `종료 코드 ${exitCode}` });
    });
  });
}

// 수정안 만들기 → { proposal } (바꿀 것 없으면 proposal null) 또는 { error }
// notes: 이 작업 프로젝트·담당의 분야 노트 [{ id, text }], recent: shared 상주의 최근 작업 [{ title, at }], residents: 상주 목록
export async function generateProposal({ session, resident, notes = [], recent = [], residents = [], memoryMax = MEMORY_MAX, ask = askSonnet, now = new Date().toISOString() }) {
  const target = proposalTarget(session, resident);
  if (!target) return { proposal: null };
  const input = proposalInput(session.events);
  const base = { id: randomUUID().slice(0, 8), kind: target, status: 'pending', residentId: resident.id, residentName: resident.name, eventCount: session.events?.length ?? 0, createdAt: now, decidedAt: null };
  if (target === 'resident') {
    const result = await ask(newResidentPrompt({ resident, title: session.title, input, recent, residents }));
    if (result.error) return { error: result.error };
    const newResident = parseNewResident(result.output, residents);
    if (!newResident) return { proposal: null };
    return { proposal: { ...base, newResident: { ...newResident, team: newResident.team || resident.team } } };
  }
  const result = await ask(memoryProposalPrompt({ resident, title: session.title, input, notes, memoryMax }));
  if (result.error) return { error: result.error };
  const parsed = parseMemoryProposal(result.output, resident.memory, notes);
  if (!parsed) return { proposal: null };
  const preview = applyMemoryChanges(resident.memory, parsed.changes).memory;
  return {
    proposal: {
      ...base,
      summary: parsed.summary,
      changes: parsed.changes,
      notes: parsed.usedNotes.map((note) => ({ id: note.id, text: note.text })),
      baseHash: memoryHash(resident.memory),
      preview,
      overLimit: preview.length > memoryMax,
    },
  };
}
