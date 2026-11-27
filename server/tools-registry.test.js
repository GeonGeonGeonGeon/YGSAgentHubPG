import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as tools from './tools-registry.js';

const tool = (name, extra = {}) => tools.sanitizeTool({ name, purpose: `${name} 용도`, command: `node tools/${name}/run.js <파일>`, input: '파일', category: 'combat-skill', verifiedAt: '2026-11-14', ...extra });

test('지시문: 이 소분류의 활성 툴만, 명령은 허브 절대 경로, 없으면 빈 글', () => {
  const list = [tool('a'), tool('b', { status: 'inactive' }), tool('c', { category: 'ui' })];
  const text = tools.toolsGuideText(list, 'combat-skill', { hubDir: 'C:\\hub', label: '전투 / 스킬' });
  assert.match(text, /`a`/);
  assert.doesNotMatch(text, /`b`|`c`/);
  assert.match(text, /node C:\/hub\/tools\/a\/run\.js/);
  assert.match(text, /툴 미사용: 이름 — 이유/);
  assert.equal(tools.toolsGuideText(list, 'packet', { hubDir: 'C:\\hub' }), '');
  assert.equal(tools.sanitizeTool({ name: 'Bad Name', command: 'x' }), null);
});

test('실행 기록: Bash·Codex shell 의 툴 실행을 결과와 짝지어 세고, 연속 2회 실패하면 비활성', () => {
  const list = [tool('a'), tool('b')];
  const events = [
    { kind: 'tool', text: `Bash ${JSON.stringify({ command: 'node C:/hub/tools/a/run.js x.csv' })}`, toolUseId: '1' },
    { kind: 'tool_result', toolUseId: '1', isError: true },
    { kind: 'tool', text: 'shell node tools/b/run.js y' },
    { kind: 'tool_result', isError: false },
    { kind: 'tool', text: 'shell cat README.md' },
    { kind: 'tool_result', isError: true },
    { kind: 'tool', text: `Bash ${JSON.stringify({ command: 'node tools/a/run.js z' })}`, toolUseId: '2', source: 'Codex 검증' },
    { kind: 'tool_result', toolUseId: '2', isError: true, source: 'Codex 검증' },
  ];
  const runs = tools.toolRunsOf(events, list);
  assert.deepEqual(runs, [{ name: 'a', ok: false }, { name: 'b', ok: true }]);
  const once = tools.applyToolRuns(list, runs);
  assert.equal(once.tools[0].failCount, 1);
  assert.deepEqual(once.deactivated, []);
  const twice = tools.applyToolRuns(once.tools, [{ name: 'a', ok: false }]);
  assert.equal(twice.tools[0].status, 'inactive');
  assert.deepEqual(twice.deactivated, ['a']);
  // 성공하면 연속 실패 수가 0 으로
  assert.equal(tools.applyToolRuns(once.tools, [{ name: 'a', ok: true }]).tools[0].failCount, 0);
});

test('툴 후보: JSON 태그만 받고 같은 일은 한 번만 저장', () => {
  const session = {};
  const block = JSON.stringify({ task: 'CSV 열 비교', evidence: '이번 작업 4회', io: 'CSV 두 개 → 다른 열 목록' });
  const first = tools.storeToolCandidates(session, [block, block, 'not json']);
  assert.equal(first.added.length, 1);
  assert.equal(first.invalid, 1);
  assert.equal(session.toolCandidates[0].status, 'pending');
  assert.equal(tools.storeToolCandidates(session, [block]).added.length, 0);
  const prompt = tools.toolBuildPrompt(session.toolCandidates[0], { sourceTitle: '원래', sourceId: '12345678abcd', category: 'combat-skill', categoryLabel: '전투 / 스킬' });
  assert.match(prompt, /tools\/registry\.json` 은 고치지 마세요/);
  assert.match(prompt, /"category":"combat-skill"/);
});

test('등록: tool.json 을 읽어 test 가 있어야 하고, 등록하면 활성·검증일', () => {
  const hub = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-'));
  fs.mkdirSync(path.join(hub, 'tools', 'csv-diff'), { recursive: true });
  fs.writeFileSync(path.join(hub, 'tools', 'csv-diff', 'tool.json'), JSON.stringify({ purpose: 'p', command: 'node tools/csv-diff/run.js', category: 'ui' }));
  assert.match(tools.readManifest(hub, 'csv-diff').error, /test/);
  fs.writeFileSync(path.join(hub, 'tools', 'csv-diff', 'tool.json'), JSON.stringify({ purpose: 'p', command: 'node tools/csv-diff/run.js', category: 'ui', test: 'node tools/csv-diff/test.js' }));
  const { manifest } = tools.readManifest(hub, 'csv-diff');
  tools.writeRegistry(hub, tools.registerTool([tool('csv-diff', { status: 'inactive', failCount: 2 })], manifest, '2026-11-14'));
  assert.deepEqual(tools.readRegistry(hub).map(({ name, status, failCount, verifiedAt }) => ({ name, status, failCount, verifiedAt })), [{ name: 'csv-diff', status: 'active', failCount: 0, verifiedAt: '2026-11-14' }]);
  assert.deepEqual(tools.builtToolNames(['tools/csv-diff/tool.json', 'C:/hub/tools/x/tool.json', 'tools/y/run.js']), ['csv-diff', 'x']);
  fs.rmSync(hub, { recursive: true, force: true });
});

test('실행 판별: 결과 없는 Codex file_change 는 짝짓기에서 빼고, 실행기 없이 경로만 든 조회는 실행으로 세지 않음', () => {
  const list = [tool('demo')];
  const fail = (command) => [{ kind: 'tool', text: `shell ${command}` }, { kind: 'tool_result', isError: true }];
  const runs = tools.toolRunsOf([{ kind: 'tool', text: 'file_change add note.txt' }, ...fail('node tools/demo/run.js a'), ...fail('node "C:/hub/tools/demo/run.js" b')], list);
  assert.deepEqual(runs, [{ name: 'demo', ok: false }, { name: 'demo', ok: false }]);
  assert.equal(tools.applyToolRuns(list, runs).tools[0].status, 'inactive');
  assert.deepEqual(tools.toolRunsOf([...fail('Get-Content tools/demo/run.js; exit 1'), ...fail('cat C:/hub/tools/demo/run.js'), ...fail('echo node tools/demo/run.js; exit 1')], list), []);
  assert.equal(tools.toolRunsOf(fail('cd C:/hub && node tools/demo/run.js x'), list).length, 1);
  // 따옴표 안 문자열·다른 파일(run.js.bak)·이름이 겹치는 폴더(mytools/)는 실행이 아님
  assert.deepEqual(tools.toolRunsOf([...fail('node tools/demo/run.js.bak'), ...fail('echo "hello; node tools/demo/run.js"'), ...fail('node mytools/demo/run.js')], list), []);
  // 실행기 없는 툴은 명령 구간 첫머리에 올 때만
  const bat = [tools.sanitizeTool({ name: 'b', command: 'tools/b/run.bat <x>' })];
  assert.equal(tools.toolRunsOf([...fail('cd C:/hub && tools/b/run.bat x'), ...fail('type tools/b/run.bat')], bat).length, 1);
});

test('공용 툴: category * + project 는 그 프로젝트 담당 모두에게, project 없거나 다르면 안 보임. noFailCount 는 실패를 세지 않음', () => {
  const list = [tool('shared', { category: '*', project: 'YulGangS', noFailCount: true }), tool('noproject', { category: '*' })];
  assert.match(tools.toolsGuideText(list, 'combat-skill', { hubDir: 'C:\hub', project: 'YulGangS' }), /`shared`/);
  assert.match(tools.toolsGuideText(list, 'content-party', { hubDir: 'C:\hub', project: 'YulGangS' }), /`shared`/);
  assert.equal(tools.toolsGuideText(list, 'hub-other', { hubDir: 'C:\hub', project: '허브' }), '');
  assert.equal(tools.toolsGuideText(list, 'combat-skill', { hubDir: 'C:\hub' }), '');
  const failed = tools.applyToolRuns(list, [{ name: 'shared', ok: false }, { name: 'shared', ok: false }]);
  assert.equal(failed.tools[0].status, 'active');
  assert.equal(failed.tools[0].failCount, 0);
  assert.deepEqual(failed.deactivated, []);
  const everywhere = [tool('all', { category: '*', project: '*' })];
  for (const project of ['YulGangS', '허브', '']) assert.match(tools.toolsGuideText(everywhere, 'hub-other', { hubDir: 'C:\hub', project }), /`all`/);
  assert.equal(tools.sanitizeTool({ name: 'x', command: 'c', noFailCount: 'yes' }).noFailCount, undefined);
});
