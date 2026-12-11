// 상주 기억 종합 점검: 사용자가 요청하거나 그 상주의 기억 수정안이 REVIEW_EVERY 번 승인될 때마다 sonnet 을 한 번 불러
// 기억 전체와 아직 기억에 안 들어간 분야 노트를 다시 판단해, 필요 없는 줄은 버리고 필요한 줄만 정확하게 요약한 새 기억을 제안함
// 승인해야 프로필 파일(docs/residents/<id>.md)의 ## 기억 을 바꿈. 저장(data/memory-reviews.json)은 상주별 { addCount, review }
// 요청·승인·거절 API 와 자동 점검은 server/index.js (startMemoryReview, /api/memory-reviews, /api/residents/:id/memory-review)
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MEMORY_SECTIONS, askSonnet, memoryHash } from './memory-proposals.js';
import { MEMORY_MAX } from './residents.js';

export const REVIEW_EVERY = 3;
const REVIEW_TIMEOUT_MS = 300_000;
const SUMMARY_MAX = 300;
const REMOVED_MAX = 30;
const REMOVED_LINE_MAX = 300;
const NOTE_MAX = 300;

export function memoryReviewPrompt({ resident, notes = [], memoryMax = MEMORY_MAX }) {
  const memory = resident.memory ?? '';
  return [
    `당신은 '${resident.name}' 상주 에이전트의 기억을 종합 점검합니다. 기억은 이 담당의 다음 작업이 같은 조사를 반복하지 않도록 코드로 확인된 사실을 ${MEMORY_SECTIONS.join('·')} 절(### 제목)로 모은 문서입니다.`,
    '지금 기억 전체와 아직 기억에 넣지 않은 분야 노트를 다시 판단해, 다음 작업에 필요한 내용만 정확하게 요약한 새 기억 전체를 쓰세요.',
    '규칙:',
    '- 버림: 낡았거나 틀린 줄, 한 작업에만 해당하는 일·진행 상황·추측, 소개·핵심에 이미 있는 내용, 다른 줄과 겹치는 내용',
    '- 남길 줄은 뜻·파일 경로·심볼 이름·숫자를 바꾸지 말고 짧게 요약. 겹치는 줄은 하나로 합침. 기억·노트에 없는 사실을 지어내지 않음',
    '- 노트는 다음 작업에 쓸모 있는 것만 알맞은 절에 넣음',
    `- 절은 ### ${MEMORY_SECTIONS.join('·')} 중에서 (내용 없는 절은 뺌), 줄은 "- " 로 시작하는 한 문장`,
    `- 새 기억은 ${memoryMax}자 이내 (지금 ${memory.length}자). 노트를 넣느라 늘어나는 만큼 말고는 지금보다 길게 쓰지 않음`,
    `- removed: 버리거나 합친 내용을 한 줄씩 "원래 줄 요지 — 이유" 로 (최대 ${REMOVED_MAX}개)`,
    '- usedNotes: 새 기억에 넣었거나 버려도 되는 노트 번호 (승인하면 노트에서 지움). 판단이 서지 않는 노트는 적지 않음',
    '- 바꿀 것이 없으면 memory 에 지금 기억을 그대로 적고 removed·usedNotes 를 빈 배열로',
    '출력은 JSON 한 개만, 설명·코드펜스 없이:',
    '{"summary":"무엇을 버리고 어떻게 줄였는지 한 줄","memory":"### 핵심 파일\\n- ...","removed":["... — 이유"],"usedNotes":[1]}',
    '',
    '<intro>',
    resident.intro || '(없음)',
    '</intro>',
    '',
    '<core>',
    resident.core || '(없음)',
    '</core>',
    '',
    '<memory>',
    memory || '(비어 있음)',
    '</memory>',
    '',
    '<notes>',
    ...(notes.length ? notes.map((note, index) => `[${index + 1}] ${String(note.text ?? '').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX)}`) : ['(없음)']),
    '</notes>',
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

const cleanMemory = (text) => String(text ?? '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// sonnet 응답 → { summary, memory, removed, usedNotes(번호 → notes 항목) } 또는 null (형식 오류·기억이 비어 버림)
export function parseMemoryReview(output, notes = []) {
  const parsed = parseJsonObject(output);
  if (!parsed || typeof parsed.memory !== 'string') return null;
  const memory = cleanMemory(parsed.memory);
  if (!memory) return null;
  const removed = (Array.isArray(parsed.removed) ? parsed.removed : [])
    .map((line) => String(line ?? '').replace(/\s+/g, ' ').trim().slice(0, REMOVED_LINE_MAX))
    .filter(Boolean)
    .slice(0, REMOVED_MAX);
  const usedNotes = [...new Set((Array.isArray(parsed.usedNotes) ? parsed.usedNotes : []).map(Number))]
    .filter((number) => Number.isInteger(number) && number >= 1 && number <= notes.length)
    .map((number) => notes[number - 1]);
  return { summary: String(parsed.summary ?? '').replace(/\s+/g, ' ').trim().slice(0, SUMMARY_MAX), memory, removed, usedNotes };
}

// 점검안 만들기 → { review } 또는 { error }. 바뀐 것이 없으면 status 'nochange'
export async function generateReview({ resident, notes = [], memoryMax = MEMORY_MAX, trigger = 'manual', ask = askSonnet, now = new Date().toISOString() }) {
  const before = cleanMemory(resident.memory);
  if (!before && !notes.length) return { error: '점검할 기억과 분야 노트가 없습니다' };
  const result = await ask(memoryReviewPrompt({ resident, notes, memoryMax }), REVIEW_TIMEOUT_MS);
  if (result.error) return { error: result.error };
  const parsed = parseMemoryReview(result.output, notes);
  if (!parsed) return { error: '점검 결과 형식이 틀렸습니다' };
  const unchanged = parsed.memory === before && !parsed.usedNotes.length;
  return {
    review: {
      id: randomUUID().slice(0, 8),
      status: unchanged ? 'nochange' : 'pending',
      trigger,
      residentId: resident.id,
      residentName: resident.name,
      summary: parsed.summary,
      beforeLength: before.length,
      memory: parsed.memory,
      removed: parsed.removed,
      notes: parsed.usedNotes.map((note) => ({ id: note.id, text: note.text })),
      baseHash: memoryHash(resident.memory),
      overLimit: parsed.memory.length > memoryMax,
      createdAt: now,
      decidedAt: null,
    },
  };
}

// data/memory-reviews.json: { [residentId]: { addCount, review } }
export function createMemoryReviewStore(file) {
  const read = () => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return {};
    }
  };
  const get = (id) => ({ addCount: 0, review: null, ...read()[id] });
  const update = (id, change) => {
    const data = read();
    data[id] = change(get(id));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
    return data[id];
  };
  // 기억 수정안 승인 1회 → 추가 횟수 +1. 새 횟수
  const countAdd = (id) => update(id, (entry) => ({ ...entry, addCount: entry.addCount + 1 })).addCount;
  return { get, update, countAdd };
}
