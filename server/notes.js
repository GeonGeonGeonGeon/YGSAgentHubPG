// 작업 메모: 작업 AI 가 <agenthub-note> 로 남긴 "코드로 확인한 사실" 을 두 곳에 쌓아 다른 작업이 다시 조사하지 않게 함
// - 묶음 메모(families): 부모 작업과 그 하위 작업들(형제)이 공유. 동시에 도는 형제의 다음 턴에 바로 전달
// - 분야 노트(categories): 같은 프로젝트·분야의 작업이 공유. 새 작업의 첫 턴과 진행 중 작업의 다음 턴에 전달
// 세션별로 이미 받은(또는 자기가 쓴) 메모 id 를 session.notesSeen 에 남겨 같은 메모를 두 번 보내지 않음
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const DEFAULT_FILE = path.resolve(fileURLToPath(new URL('../data/notes.json', import.meta.url)));
export const NOTE_MAX_CHARS = 200;
const NOTES_PER_BLOCK_MAX = 5;
const FAMILY_NOTES_MAX = 60;
const CATEGORY_NOTES_MAX = 40;
// 한 턴에 붙이는 메모 글 상한 (넘으면 최신 것부터)
const CONTEXT_MAX_CHARS = 3000;
const SEEN_MAX = 300;

export const familyKeyOf = (session) => session.parentId || session.id;
export const categoryKeyOf = (session) => `${session.project ?? session.cwd}::${session.category ?? 'other'}`;
const normalize = (text) => text.replace(/\s+/g, ' ').trim().toLowerCase();

// 태그 원문 → 메모 글 목록. JSON 문자열 배열이 원칙이지만 한 줄씩 쓴 글도 받음
export function parseNoteBlock(raw) {
  let items;
  try {
    const parsed = JSON.parse(raw);
    items = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    items = String(raw ?? '').split('\n').map((line) => line.replace(/^\s*[-*•]\s*/, ''));
  }
  return items
    .map((item) => (typeof item === 'string' ? item.replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX_CHARS) : ''))
    .filter(Boolean)
    .slice(0, NOTES_PER_BLOCK_MAX);
}

export function createNotesStore(file = DEFAULT_FILE) {
  let data = null;
  const load = () => {
    if (data) return data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      data = {};
    }
    data.families ??= {};
    data.categories ??= {};
    return data;
  };
  let saveTimer = null;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data, null, 2));
    }, 300);
  };
  const flush = () => {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
  };
  const markSeen = (session, ids) => {
    if (!ids.length) return;
    session.notesSeen = [...new Set([...(session.notesSeen ?? []), ...ids])].slice(-SEEN_MAX);
  };

  // 작업 AI 가 보고한 메모 저장. 같은 글(대소문자·공백 무시)이 묶음·분야에 이미 있으면 건너뜀. 새로 저장한 메모 목록을 돌려줌
  function addNotes(session, blocks) {
    const store = load();
    const familyKey = familyKeyOf(session);
    const categoryKey = categoryKeyOf(session);
    const family = store.families[familyKey] ?? [];
    const category = store.categories[categoryKey] ?? [];
    const known = new Set([...family, ...category].map((note) => normalize(note.text)));
    const added = [];
    for (const text of blocks.flatMap(parseNoteBlock)) {
      if (known.has(normalize(text))) continue;
      known.add(normalize(text));
      added.push({ id: randomUUID(), text, from: session.id, fromTitle: session.title, at: new Date().toISOString() });
    }
    if (!added.length) return [];
    store.families[familyKey] = [...family, ...added].slice(-FAMILY_NOTES_MAX);
    store.categories[categoryKey] = [...category, ...added].slice(-CATEGORY_NOTES_MAX);
    // 자기가 쓴 메모는 자기에게 다시 보내지 않음
    markSeen(session, added.map((note) => note.id));
    save();
    return added;
  }

  // 이번 턴에 붙일 메모 { text, commit } (못 본 것만, 최신 우선으로 상한까지). commit() 해야 본 것으로 기록
  // 실행이 시작되지 않거나 실패한 턴의 메모는 commit 하지 않아 다음 턴에 다시 보냄 (sessions.js runTurn 의 onExit)
  function contextFor(session) {
    const store = load();
    const seen = new Set(session.notesSeen ?? []);
    const pick = (notes, label) => notes.filter((note) => !seen.has(note.id) && note.from !== session.id).map((note) => ({ note, label }));
    const candidates = [
      ...pick(store.families[familyKeyOf(session)] ?? [], session.parentId ? '같은 묶음' : '하위 작업'),
      ...pick(store.categories[categoryKeyOf(session)] ?? [], '같은 분야'),
    ];
    const lines = [];
    const used = [];
    let total = 0;
    // 묶음 메모 먼저, 그 안에서는 최신 우선. 같은 메모가 묶음·분야 둘 다에 있으면 한 번만
    for (const { note, label } of [...candidates].reverse().sort((a, b) => (a.label === '같은 분야') - (b.label === '같은 분야'))) {
      if (used.includes(note.id)) continue;
      const line = `- (${label} "${note.fromTitle ?? ''}", ${note.at.slice(5, 10)}) ${note.text}`;
      if (total + line.length > CONTEXT_MAX_CHARS) break;
      total += line.length;
      lines.push(line);
      used.push(note.id);
    }
    if (!lines.length) return { text: '', commit: () => {} };
    return {
      text: `[공용 작업 메모] 다른 작업이 코드로 확인해 남긴 사실입니다. 같은 조사를 반복하지 말고 활용하되, 코드와 다르면 코드를 믿으세요.\n${lines.join('\n')}`,
      commit: () => markSeen(session, used),
    };
  }

  // 화면용: 이 세션의 묶음 메모·분야 노트
  function notesOf(session) {
    const store = load();
    return {
      family: store.families[familyKeyOf(session)] ?? [],
      category: store.categories[categoryKeyOf(session)] ?? [],
    };
  }

  // 상주 기억에 반영된 분야 노트 지우기 (server/memory-proposals.js 수정안 승인). 지운 개수
  function removeCategoryNotes(session, ids) {
    if (!ids?.length) return 0;
    const store = load();
    const key = categoryKeyOf(session);
    const list = store.categories[key] ?? [];
    const drop = new Set(ids);
    const next = list.filter((note) => !drop.has(note.id));
    if (next.length === list.length) return 0;
    store.categories[key] = next;
    save();
    return list.length - next.length;
  }

  // 상주 기억 점검(server/memory-review.js)용: 이 담당(분야 id)의 분야 노트 전부, 프로젝트 구분 없이
  const residentKeys = (residentId) => Object.keys(load().categories).filter((key) => key.endsWith(`::${residentId}`));
  const residentNotes = (residentId) => residentKeys(residentId).flatMap((key) => data.categories[key]);

  // 점검 승인으로 기억에 넣었거나 버린 분야 노트 지우기. 지운 개수
  function removeResidentNotes(residentId, ids) {
    if (!ids?.length) return 0;
    const drop = new Set(ids);
    let removed = 0;
    for (const key of residentKeys(residentId)) {
      const list = data.categories[key];
      const next = list.filter((note) => !drop.has(note.id));
      removed += list.length - next.length;
      data.categories[key] = next;
    }
    if (removed) save();
    return removed;
  }

  return { addNotes, contextFor, notesOf, removeCategoryNotes, residentNotes, removeResidentNotes, flush };
}
