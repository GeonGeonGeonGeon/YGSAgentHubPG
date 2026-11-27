import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createNotesStore, parseNoteBlock } from './notes.js';
import { parseClarifyOutput } from './clarify.js';
import { buildDiagnostics, diagnosticsMarkdown, errorSignature } from './diagnostics.js';
import { extractNoteBlocks } from './sessions.js';

const tempFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'notes-')), 'notes.json');

test('parseNoteBlock: JSON 배열·한 줄씩 쓴 글 모두, 최대 5개·200자', () => {
  assert.deepEqual(parseNoteBlock('["a", " b  c "]'), ['a', 'b c']);
  assert.deepEqual(parseNoteBlock('- 첫째\n- 둘째'), ['첫째', '둘째']);
  assert.equal(parseNoteBlock(JSON.stringify(Array(9).fill('x').map((x, i) => x + i))).length, 5);
  assert.equal(parseNoteBlock(JSON.stringify(['y'.repeat(500)]))[0].length, 200);
  assert.deepEqual(extractNoteBlocks('본문 <agenthub-note>["n"]</agenthub-note> 끝'), { text: '본문  끝', blocks: ['["n"]'] });
});

test('작업 메모: 형제에게 한 번만, 자기 메모는 안 받음, 분야로 새 작업에 전달, 중복·삭제', () => {
  const store = createNotesStore(tempFile());
  const parent = { id: 'p', title: '부모', project: 'C:/proj', category: 'ui' };
  const childA = { id: 'a', parentId: 'p', title: 'A', project: 'C:/proj', category: 'ui' };
  const childB = { id: 'b', parentId: 'p', title: 'B', project: 'C:/proj', category: 'ui' };
  const [note] = store.addNotes(childA, ['["UI 진입점은 UIManager.cs"]']);
  assert.ok(note);
  assert.equal(store.addNotes(childB, ['["ui 진입점은  UIManager.cs"]']).length, 0, '대소문자·공백만 다른 같은 메모는 건너뜀');
  assert.equal(store.contextFor(childA).text, '', '자기가 쓴 메모는 받지 않음');
  assert.match(store.contextFor(childB).text, /UIManager\.cs/);
  const delivered = store.contextFor(childB);
  assert.match(delivered.text, /UIManager\.cs/, '실행이 끝나 commit 하기 전에는 다시 보냄');
  delivered.commit();
  assert.equal(store.contextFor(childB).text, '', '받은(commit 한) 메모는 다시 보내지 않음');
  assert.match(store.contextFor(parent).text, /하위 작업/);
  const stranger = { id: 's', title: 'S', project: 'C:/proj', category: 'ui' };
  assert.match(store.contextFor(stranger).text, /같은 분야/);
  assert.equal(store.contextFor({ id: 'o', project: 'C:/proj', category: 'net' }).text, '', '다른 분야에는 안 감');
});

test('removeCategoryNotes: 그 프로젝트·분야 노트에서 고른 id 만 지움 (묶음 메모는 그대로)', () => {
  const store = createNotesStore(tempFile());
  const session = { id: 'w', title: 'W', project: 'C:/proj', category: 'ui' };
  const [first, second] = store.addNotes(session, ['["첫 사실", "둘째 사실"]']);
  assert.equal(store.removeCategoryNotes({ id: 'x', project: 'C:/proj', category: 'net' }, [first.id]), 0, '다른 분야 키에서는 못 지움');
  assert.equal(store.removeCategoryNotes(session, [first.id, 'none']), 1);
  assert.deepEqual(store.notesOf(session).category.map((note) => note.id), [second.id]);
  assert.equal(store.notesOf(session).family.length, 2, '묶음 메모는 남음');
  assert.equal(store.removeCategoryNotes(session, []), 0);
});

test('parseClarifyOutput: 형식 검사, 선택지 2~4개, 질문 최대 3개', () => {
  const output = '설명\n{"questions":[{"question":"범위?","options":["A","B","A","C","D","E"]},{"question":"x","options":["only"]},{"question":"q2","options":["1","2"]},{"question":"q3","options":["1","2"]},{"question":"q4","options":["1","2"]}]}';
  const questions = parseClarifyOutput(output);
  assert.deepEqual(questions.map((item) => item.question), ['범위?', 'q2', 'q3']);
  assert.deepEqual(questions[0].options, ['A', 'B', 'C', 'D']);
  assert.equal(parseClarifyOutput('질문 없음'), null);
  assert.deepEqual(parseClarifyOutput('{"questions":[]}'), []);
});

test('buildDiagnostics: 실패 유형·도구 실패·반복 읽기 집계', () => {
  const now = Date.UTC(2026, 9, 23);
  const at = (minute) => new Date(now - 3600_000 + minute * 60_000).toISOString();
  const read = (id) => ({ kind: 'tool', text: 'Read {"file_path":"C:/x/big.js"}', toolUseId: id, at: at(1) });
  const sessions = [
    { id: 'f1', kind: 'single', title: '실패1', status: 'failed', createdAt: at(0), updatedAt: at(5), events: [{ kind: 'user', at: at(0) }, { kind: 'error', text: 'spawn claude ENOENT 123', at: at(1) }] },
    { id: 'f2', kind: 'single', title: '실패2', status: 'failed', createdAt: at(0), updatedAt: at(5), events: [{ kind: 'user', at: at(0) }, { kind: 'error', text: 'spawn claude ENOENT 456', at: at(2) }] },
    { id: 'ok', kind: 'single', title: '성공', status: 'completed', createdAt: at(0), updatedAt: at(9), codexReview: { verdict: 'pass' },
      events: [{ kind: 'user', at: at(0) }, read('r1'), { kind: 'tool_result', text: 'x', toolUseId: 'r1', at: at(2) }, read('r2'), { kind: 'tool_result', text: 'not found', isError: true, toolUseId: 'r2', at: at(3) }, { kind: 'result', text: 'done', at: at(9) }] },
  ];
  const report = buildDiagnostics(sessions, { days: 7, now, errors: [{ level: 'error', text: 'boom 1' }, { level: 'error', text: 'boom 2' }] });
  assert.equal(report.failureReasons[0].count, 2);
  assert.equal(report.failureReasons[0].key, errorSignature('spawn claude ENOENT 999'));
  assert.deepEqual([report.toolFailureRate.failures, report.toolFailureRate.calls], [1, 2]);
  assert.equal(report.toolFailures[0].key, 'Read: not found');
  assert.deepEqual(report.repeatedReads, [{ file: 'C:/x/big.js', count: 2 }]);
  assert.deepEqual(report.verdicts, { pass: 1 });
  assert.equal(report.serverErrors[0].count, 2);
  assert.match(diagnosticsMarkdown(report), /실패한 작업의 마지막 오류/);
});
