import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkSignals, categorizeFinding, classifyToolCall, suggestionTask } from './work-signals.js';

const NOW = Date.parse('2026-10-23T12:00:00Z');
const at = (hours) => new Date(NOW - hours * 3600_000).toISOString();
const ROOT = 'C:\\proj';
const tool = (text, hours = 1, extra = {}) => ({ kind: 'tool', text, at: at(hours), ...extra });
const review = (text, hours = 1) => ({ kind: 'user', relay: 'answer', relayKind: 'review', text: `[Codex 의 검토 피드백]\n${text}`, at: at(hours) });
const session = (id, events, extra = {}) => ({ id, kind: 'single', provider: 'claude', title: `작업 ${id}`, cwd: ROOT, project: ROOT, createdAt: at(20), updatedAt: at(1), events, ...extra });
const MAPS = [{ name: 'core', description: '', keywords: [], paths: ['server'], text: '## Files\n- server/index.js: entry' }];

test('classifyToolCall: Claude·Codex 도구와 셸 명령을 codegraph·검색·읽기로 나눔', () => {
  assert.equal(classifyToolCall('mcp__codegraph__codegraph_explore {"query":"x"}'), 'codegraph');
  assert.equal(classifyToolCall('mcp codegraph.codegraph_explore'), 'codegraph');
  assert.equal(classifyToolCall('Grep {"pattern":"a"}'), 'search');
  assert.equal(classifyToolCall('Glob {"pattern":"*.js"}'), 'search');
  assert.equal(classifyToolCall('Read {"file_path":"a.js"}'), 'read');
  assert.equal(classifyToolCall('Bash {"command":"rg -n foo server"}'), 'search');
  assert.equal(classifyToolCall('shell "powershell.exe" -Command "Get-Content -Raw a.js"'), 'read');
  assert.equal(classifyToolCall('shell "powershell.exe" -Command "Select-String -Path a.js foo"'), 'search');
  assert.equal(classifyToolCall('Bash {"command":"node scripts/map-check.js hub-chat"}'), null);
  assert.equal(classifyToolCall('Edit {"file_path":"a.js"}'), null);
});

test('codegraph 활용도: AI 별 합계·날짜별·색인 있는 프로젝트의 적게 쓴 작업, 기간 밖 기록 제외', () => {
  const sessions = [
    session('a', [
      tool('mcp__codegraph__codegraph_explore {}'), tool('Read {"file_path":"x"}'), tool('Read {"file_path":"y"}'),
      tool('Grep {}', 500), // 기간(7일) 밖
      tool('shell rg foo', 1, { source: 'Codex 검증' }),
    ]),
    session('b', Array.from({ length: 6 }, () => tool('Grep {}'))),
  ];
  const report = buildWorkSignals(sessions, { days: 7, now: NOW, projectMaps: () => [] });
  assert.deepEqual(
    { codegraph: report.codegraph.totals.claude.codegraph, search: report.codegraph.totals.claude.search, read: report.codegraph.totals.claude.read },
    { codegraph: 1, search: 6, read: 2 },
  );
  assert.equal(report.codegraph.totals.codex.search, 1);
  assert.equal(report.codegraph.byDay.length, 1);
  // 테스트 폴더에는 .codegraph 가 없어 적게 쓴 작업 목록은 비어 있음
  assert.deepEqual(report.codegraph.lowUse, []);
});

test('categorizeFinding: 구체적인 유형이 먼저, 해당 없으면 null', () => {
  assert.equal(categorizeFinding('SerializeField 가 null 일 수 있음').id, 'unity-reference');
  assert.equal(categorizeFinding('결과가 undefined 이면 터짐').id, 'null-check');
  assert.equal(categorizeFinding('removeEventListener 가 빠져 누수').id, 'cleanup');
  assert.equal(categorizeFinding('색이 조금 어둡습니다'), null);
});

test('반복 지적: 검토 피드백만 세고 통과는 빼며, 3개·작업 2개 이상이면 린트 작업 제안', () => {
  const sessions = [
    session('a', [review('- `a.js` 에서 null 확인 누락\n- `b.js` 결과가 undefined 일 때 실패'), { kind: 'user', text: '- null 이야기 (사용자 메시지)', at: at(1) }]),
    session('b', [review('1. 응답이 null 이면 오류\n2. 색이 어둡습니다'), review('문제 없음')]),
  ];
  const report = buildWorkSignals(sessions, { days: 7, now: NOW, projectMaps: () => [] });
  assert.equal(report.findings.total, 4);
  assert.equal(report.findings.uncategorized, 1);
  const nullCheck = report.findings.categories.find((category) => category.id === 'null-check');
  assert.equal(nullCheck.count, 3);
  assert.equal(nullCheck.sessions, 2);
  assert.equal(nullCheck.suggested, true);
  const task = suggestionTask(report, 'lint', 'null-check');
  assert.equal(task.project, ROOT);
  assert.match(task.prompt, /null·undefined 미확인/);
});

test('지도 빈틈: 지도 글에 없는 고친 파일을 폴더별로, 문서·테스트·지도 있는 파일·기간 밖은 제외', () => {
  const edit = (file, hours = 1) => tool(`Edit ${JSON.stringify({ file_path: `${ROOT}\\${file}`, old_string: 'a', new_string: 'b' })}`, hours);
  const sessions = ['a', 'b', 'c'].map((id) => session(id, [
    edit('server\\index.js'), edit('server\\new-thing.js'), edit('docs\\guide.md'), edit('server\\new-thing.test.js'),
    ...(id === 'a' ? [edit('web\\src\\Other.jsx'), edit('server\\old.js', 500)] : []),
  ]));
  const report = buildWorkSignals(sessions, { days: 7, now: NOW, projectMaps: () => MAPS });
  const server = report.mapGaps.find((gap) => gap.dir === 'server');
  assert.deepEqual(server.files.map((file) => file.file), ['server/new-thing.js']);
  assert.equal(server.sessions, 3);
  assert.equal(server.suggested, true);
  const web = report.mapGaps.find((gap) => gap.dir === 'web/src');
  assert.equal(web.suggested, false);
  // 제안 기준 미달 항목은 키를 직접 보내도 작업을 만들지 않음
  assert.equal(suggestionTask(report, 'map', web.key), null);
  assert.match(suggestionTask(report, 'map', server.key).prompt, /server\/new-thing\.js/);
  // 지도가 없는 프로젝트는 세지 않음
  assert.deepEqual(buildWorkSignals(sessions, { days: 7, now: NOW, projectMaps: () => [] }).mapGaps, []);
});
