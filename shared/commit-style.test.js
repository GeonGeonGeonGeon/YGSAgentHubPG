import test from 'node:test';
import assert from 'node:assert/strict';
import { commitStyleOf, draftCommitMessage, withCommitPrefix } from './commit-style.js';

test('커밋 형식: 표본이 3개 미만이면 판단하지 않고 [개발] + 제목 그대로', () => {
  assert.equal(commitStyleOf(['feat: a', 'fix: b']), null);
  assert.equal(draftCommitMessage({ title: '버튼 추가.' }, null), '[개발] 버튼 추가.');
  assert.equal(draftCommitMessage({ title: '' }, null), '');
});

test('커밋 형식: conventional·bracket 저장소여도 앞머리는 [개발] 고정', () => {
  const style = commitStyleOf(['feat(ui): 버튼 추가', 'fix(server): 저장 오류', 'fix(ui): 정렬', 'Merge branch x', 'chore: 정리']);
  assert.equal(style.kind, 'conventional');
  assert.equal(style.scoped, true);
  assert.equal(style.korean, true);
  assert.equal(draftCommitMessage({ title: '목록 정렬 고침', purpose: 'bug', files: ['web/ui/List.jsx'] }, style), '[개발] 목록 정렬 고침');
  const bracket = commitStyleOf(['[UI] 버튼.', '[Server] 저장.', '[UI] 정렬.']);
  assert.equal(bracket.kind, 'bracket');
  assert.equal(draftCommitMessage({ title: '서버 저장 수정', files: ['Server/Save.cs'] }, bracket), '[개발] 서버 저장 수정.');
});

test('커밋 형식: 마침표·영문 소문자 시작은 다수를 따름', () => {
  const lower = commitStyleOf(['feat: add list', 'fix: handle null', 'chore: bump deps']);
  assert.equal(lower.lowerFirst, true);
  assert.equal(draftCommitMessage({ title: 'Add sort.' }, lower), '[개발] add sort');
  const plain = commitStyleOf(['로그인 수정', '버튼 추가', '정리']);
  assert.equal(plain.kind, 'plain');
  assert.equal(draftCommitMessage({ title: '목록 고침' }, plain), '[개발] 목록 고침');
});

test('커밋 앞머리: 없으면 붙이고 있으면 그대로', () => {
  assert.equal(withCommitPrefix('저장 수정'), '[개발] 저장 수정');
  assert.equal(withCommitPrefix('  [개발] 저장 수정 '), '[개발] 저장 수정');
  assert.equal(withCommitPrefix('[개발]저장'), '[개발]저장');
});
