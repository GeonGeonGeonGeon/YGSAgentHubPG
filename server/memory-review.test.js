import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMemoryReviewStore, generateReview, memoryReviewPrompt, parseMemoryReview } from './memory-review.js';
import { memoryHash } from './memory-proposals.js';

const resident = { id: 'skill', name: '스킬 담당', intro: '소개', core: '핵심', memory: '### 함정\n- 낡은 줄\n- 남길 줄' };
const notes = [{ id: 'n1', text: '노트 하나' }, { id: 'n2', text: '노트 둘' }];

test('프롬프트: 소개·핵심·기억·번호 붙은 노트와 상한을 담음', () => {
  const prompt = memoryReviewPrompt({ resident, notes, memoryMax: 10000 });
  assert.match(prompt, /10000자 이내 \(지금 \d+자\)/);
  assert.match(prompt, /<core>\n핵심\n<\/core>/);
  assert.match(prompt, /\[2\] 노트 둘/);
});

test('파싱: 새 기억·버린 줄·노트 번호(범위 밖 무시), 형식 오류·빈 기억은 null', () => {
  const parsed = parseMemoryReview('앞말 {"summary":"정리","memory":"### 함정\\r\\n- 남길 줄","removed":["낡은 줄 — 낡음"],"usedNotes":[2,5,2]}', notes);
  assert.equal(parsed.memory, '### 함정\n- 남길 줄');
  assert.deepEqual(parsed.removed, ['낡은 줄 — 낡음']);
  assert.deepEqual(parsed.usedNotes.map((note) => note.id), ['n2']);
  assert.equal(parseMemoryReview('{"memory":"  "}', notes), null);
  assert.equal(parseMemoryReview('틀림', notes), null);
});

test('점검안: 바뀌면 pending(해시·길이·노트), 그대로면 nochange, 기억·노트 없으면 오류', async () => {
  const ask = async () => ({ output: '{"summary":"s","memory":"### 함정\\n- 남길 줄","removed":["낡은 줄"],"usedNotes":[1]}' });
  const { review } = await generateReview({ resident, notes, ask, trigger: 'auto', now: 't' });
  assert.equal(review.status, 'pending');
  assert.equal(review.trigger, 'auto');
  assert.equal(review.baseHash, memoryHash(resident.memory));
  assert.equal(review.beforeLength, resident.memory.length);
  assert.deepEqual(review.notes, [notes[0]]);
  const same = await generateReview({ resident, ask: async () => ({ output: JSON.stringify({ memory: resident.memory }) }) });
  assert.equal(same.review.status, 'nochange');
  assert.match((await generateReview({ resident: { ...resident, memory: '' }, ask })).error, /없습니다/);
  assert.equal((await generateReview({ resident, ask: async () => ({ error: '시간 초과' }) })).error, '시간 초과');
});

test('저장: 추가 횟수 누적·초기화와 점검안 보관', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'memory-review-')), 'memory-reviews.json');
  const store = createMemoryReviewStore(file);
  assert.deepEqual(store.get('skill'), { addCount: 0, review: null });
  store.countAdd('skill');
  assert.equal(store.countAdd('skill'), 2);
  store.update('skill', (entry) => ({ ...entry, addCount: 0, review: { id: 'r' } }));
  assert.deepEqual(createMemoryReviewStore(file).get('skill'), { addCount: 0, review: { id: 'r' } });
});
