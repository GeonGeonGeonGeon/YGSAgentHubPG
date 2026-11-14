// 헛돌기 감지 · 실패 진단 파싱 · 검증 diff 압축 · 시스템 지도 선택 · 위험 명령 판별
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectStall } from './stall.js';
import { failureLog, parseDiagnosis } from './failure-diagnosis.js';
import { compactEditSnippets, isGeneratedPath, mergeEditChains, trimmedDiff } from './review-diff.js';
import { briefMap, mapsGuide, readFrontmatter, scoreMap, selectMaps } from './maps.js';
import { dangerReason } from '../shared/danger-commands.js';

const tool = (text, extra = {}) => ({ kind: 'tool', text, ...extra });

test('헛돌기: 같은 도구 호출 4번이면 repeat-tool, 검증 기록(source)은 세지 않음', () => {
  const same = 'Bash {"command":"npm test"}';
  assert.equal(detectStall([tool(same), tool(same), tool(same)]), null);
  assert.equal(detectStall([tool(same), tool(same), tool(same), tool(same)]).kind, 'repeat-tool');
  assert.equal(detectStall([tool(same, { source: 'Codex 검증' }), tool(same, { source: 'Codex 검증' }), tool(same, { source: 'Codex 검증' }), tool(same, { source: 'Codex 검증' })]), null);
});

test('헛돌기: 숫자만 다른 같은 오류 3번이면 repeat-error', () => {
  const errors = [1, 2, 3].map((n) => ({ kind: 'tool_result', isError: true, text: `error at line ${n * 10}: missing ;` }));
  assert.equal(detectStall(errors).kind, 'repeat-error');
});

test('헛돌기: 진척 없이 idleMs 가 지나면 no-progress, 0 이면 끔', () => {
  const now = 10 * 60_000;
  assert.equal(detectStall([], { now, progressAt: 0, idleMs: 5 * 60_000 }).kind, 'no-progress');
  assert.equal(detectStall([], { now, progressAt: 0, idleMs: 0 }), null);
  assert.equal(detectStall([], { now, progressAt: now - 60_000, idleMs: 5 * 60_000 }), null);
});

test('실패 진단: JSON 파싱·잘못된 action 은 retry·cause 없으면 null', () => {
  assert.deepEqual(parseDiagnosis('설명\n{"cause":"사용량 한도","action":"narrow","suggestion":"A 만 고쳐"}'), { cause: '사용량 한도', action: 'narrow', suggestion: 'A 만 고쳐' });
  assert.equal(parseDiagnosis('{"cause":"x","action":"weird"}').action, 'retry');
  assert.equal(parseDiagnosis('{"action":"retry"}'), null);
  assert.equal(parseDiagnosis('없음'), null);
});

test('실패 진단 기록: 마지막 지시부터, 성공한 도구 결과는 빼고 길면 가운데를 줄임', () => {
  const events = [
    { kind: 'user', text: '예전 지시' },
    { kind: 'user', text: '새 지시' },
    tool('Read {"file_path":"a.js"}'),
    { kind: 'tool_result', text: '파일 내용' },
    { kind: 'error', text: 'boom' },
  ];
  const log = failureLog(events);
  assert.ok(!log.includes('예전 지시') && log.includes('새 지시') && log.includes('오류: boom') && !log.includes('파일 내용'));
  const long = failureLog([{ kind: 'user', text: '요청' }, ...Array.from({ length: 200 }, (_, i) => tool(`Bash ${'x'.repeat(150)} ${i}`))], 3000);
  assert.ok(long.length < 3200 && long.includes('가운데 생략') && long.startsWith('사용자: 요청'));
});

test('검증 diff: 이어진 수정은 합치고 되돌린 수정은 빠짐', () => {
  const merged = mergeEditChains([
    { path: 'a.js', before: 'x = 1', after: 'x = 2' },
    { path: 'a.js', before: 'x = 2', after: 'x = 3' },
    { path: 'b.js', before: 'y', after: 'z' },
    { path: 'b.js', before: 'z', after: 'y' },
  ]);
  assert.deepEqual(merged, [{ path: 'a.js', before: 'x = 1', after: 'x = 3' }]);
});

test('검증 diff: 같은 앞뒤 줄은 주변 한 줄만 남김', () => {
  const diff = trimmedDiff('a\nb\nc\nd\ne', 'a\nb\nC\nd\ne');
  assert.equal(diff, '  …\n  b\n- c\n+ C\n  d\n  …');
});

test('검증 diff: 공백만·줄 순서만·자동 생성 파일은 이름만 접음', () => {
  const text = compactEditSnippets([
    { path: 'ws.js', before: 'if (a) {\n  b();\n}', after: 'if (a) {\n    b();\n}' },
    { path: 'move.js', before: 'import a;\nimport b;', after: 'import b;\nimport a;' },
    { path: 'Assets/X.prefab', before: 'm_Name: a', after: 'm_Name: b' },
    { path: 'real.js', before: 'return 1;', after: 'return 2;' },
  ], 8000);
  assert.ok(text.includes('### real.js') && !text.includes('### ws.js') && !text.includes('### move.js') && !text.includes('### Assets/X.prefab'));
  assert.ok(text.includes('공백·줄바꿈만 바뀜: ws.js') && text.includes('줄 순서만 바뀜: move.js') && text.includes('Assets/X.prefab'));
  assert.equal(compactEditSnippets([{ path: 'c.js' }], 8000), '');
  // 줄 안의 공백(문자열 값)·들여쓰기가 뜻인 파일의 들여쓰기 변경은 접지 않음
  assert.ok(compactEditSnippets([{ path: 's.js', before: 'const s = "a b";', after: 'const s = "ab";' }], 8000).includes('### s.js'));
  assert.ok(compactEditSnippets([{ path: 'p.py', before: 'if a:\n    b()\nc()', after: 'if a:\n    b()\n    c()' }], 8000).includes('### p.py'));
  assert.ok(isGeneratedPath('C:\\p\\package-lock.json') && !isGeneratedPath('src/build.js'));
});

test('검증 diff: 상한을 넘는 조각은 이름만 남김', () => {
  const text = compactEditSnippets([
    { path: 'a.js', before: '', after: 'x'.repeat(100) },
    { path: 'b.js', before: '', after: 'y'.repeat(100) },
  ], 150);
  assert.ok(text.includes('### a.js') && !text.includes('### b.js') && text.includes('길이 상한으로 조각 생략(파일에서 확인): b.js'));
});

test('검증 diff: CSV 는 행 키·열 이름·전후 값으로 요약, 키가 겹치면 줄 diff', () => {
  const text = compactEditSnippets([
    { path: 'Table/Item.csv', before: '100,Sword,10\n101,"Bow, long",5\n102,Axe,7', after: '100,Sword,12\n101,"Bow, long",5\n103,Spear,9' },
  ], 8000, { csvHeader: () => ['Index', 'Name', 'Atk'] });
  assert.ok(text.includes('~ 100: Atk: 10 → 12') && text.includes('+ 103: Name=Spear | Atk=9') && text.includes('- 102'), text);
  assert.ok(!text.includes('101'), text);
  assert.ok(compactEditSnippets([{ path: 'a.csv', before: '1,a\n1,b', after: '1,a\n1,c' }], 8000).includes('+ 1,c'));
  assert.ok(compactEditSnippets([{ path: 'b.tsv', before: 'k\tv1', after: 'k\tv2' }], 8000).includes('~ k: 열 2: v1 → v2'));
});

test('시스템 지도: 첨부 요약은 Files·Flow 절을 빼고 시작 지점·함정은 남김', () => {
  const brief = briefMap('---\ndescription: d\n---\n## Entry points\n- a\n## Files\n- f\n## Flow\n1. x\n## Pitfalls\n- p\n');
  assert.ok(brief.includes('## Entry points') && brief.includes('## Pitfalls') && !brief.includes('- f') && !brief.includes('1. x'), brief);
  assert.ok(brief.includes('생략한 절: Files·Flow'));
  assert.equal(briefMap('## Entry points\n- a'), '## Entry points\n- a');
});

test('시스템 지도: 머리말 읽기·한글 키워드·영문 낱말 경계로 고름', () => {
  assert.deepEqual(readFrontmatter('---\ndescription: d\nkeywords: 허브 대화, peer\n---\nbody'), { description: 'd', keywords: '허브 대화, peer' });
  const hub = { name: 'hub-chat', description: 'Hub management conversation', keywords: ['허브 대화', 'peer'], paths: ['web/src/HubPanes.jsx'], text: 'HUB' };
  const web = { name: 'web-shell', description: 'React shell', keywords: ['화면', 'ui'], paths: ['web/src/App.jsx'], text: 'WEB' };
  assert.ok(scoreMap(hub, '허브 대화에서 peer 블록이 안 됨') >= 3);
  // ui(2자 영문)는 build 같은 낱말 안에서 걸리지 않음
  assert.equal(scoreMap(web, 'npm run build 실패'), 0);
  const { attached, listed } = selectMaps([hub, web], '허브 대화의 peer 전달 고쳐줘');
  assert.deepEqual(attached.map((map) => map.name), ['hub-chat']);
  assert.deepEqual(listed.map((map) => map.name), ['web-shell']);
});

test('시스템 지도: mapsGuide 는 고른 지도만 내용째, 나머지는 이름만. names 로 다시 만들 수 있음', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maps-'));
  fs.mkdirSync(path.join(dir, 'docs', 'maps'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'maps', 'hub-chat.md'), '---\ndescription: Hub chat\nkeywords: 허브 대화\npaths: server/index.js\n---\nHUB BODY');
  fs.writeFileSync(path.join(dir, 'docs', 'maps', 'usage-cost.md'), '---\ndescription: Usage meters\nkeywords: 사용량\npaths: server/usage.js\n---\nUSAGE BODY');
  try {
    const guide = mapsGuide(dir, { text: '허브 대화 버그' });
    assert.deepEqual(guide.names, ['hub-chat']);
    assert.ok(guide.text.includes('HUB BODY') && !guide.text.includes('USAGE BODY') && guide.text.includes('- usage-cost: Usage meters'));
    assert.ok(mapsGuide(dir, { names: ['usage-cost'] }).text.includes('USAGE BODY'));
    assert.equal(mapsGuide(os.tmpdir(), { text: 'x' }), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('위험 명령: 삭제·강제 덮어쓰기만 잡고 평범한 명령은 통과', () => {
  for (const command of ['git -C C:\\tmp\\ reset --hard', 'cmd /c echo ok\\& rd /s /q x', 'cd C:\\tmp\\ && rm -rf x', 'bash -lc "git clean -fdx"', 'cmd /c "echo ok & rd /s /q x"', 'sudo -u root rm -rf x', 'env -i rm -rf x', 'bash -c "git clean -fdx"', 'git -C "my repo" reset --hard', 'cmd /c "rd /s /q build"', 'git -C repo reset --hard', 'git -c core.x=1 push --force', 'sudo rm -rf /tmp/x', 'find . | xargs rm -rf', 'powershell -Command "Remove-Item -Recurse -Force x"', 'rm -rf build', 'rm -r -f dist', 'cd a && rm -fr .', 'git push --force origin main', 'git push -f', 'git reset --hard HEAD~1',
    'git clean -fdx', 'git checkout -- .', 'git restore .', 'git branch -D old', 'git stash clear', 'Remove-Item -Recurse -Force C:\\tmp\\x', 'rmdir /s /q build', 'del /s /q *.log']) {
    assert.ok(dangerReason(command), command);
  }
  for (const command of ['cmd /c echo "ok & rd /s /q x"', 'echo "ok; rm -rf x"', 'git restore --staged .', 'git push --follow-tags', 'echo rm -rf x', 'git log --grep "reset --hard"', 'git commit -m "git push --force 금지"', 'rm file.txt', 'npm test', 'git push origin main', 'git reset HEAD a.js', 'git status', 'node scripts/map-check.js', 'git checkout -b feature', 'ls -rf']) {
    assert.equal(dangerReason(command), null, command);
  }
});
