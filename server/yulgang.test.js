import assert from 'node:assert/strict';
import test from 'node:test';
import * as yulgang from './yulgang.js';

const categories = yulgang.sanitizeCategories();

test('분야 자동 추정: 단어가 가장 많이 맞은 분야, 없으면 기타', () => {
  assert.equal(yulgang.resolveCategory('auto', '스킬 이벤트 오류 수정', categories), 'combat-skill');
  assert.equal(yulgang.resolveCategory('auto', '서버 전투 패킷 동기화', categories), 'packet');
  assert.equal(yulgang.resolveCategory('auto', '문서 정리', categories), 'other');
  assert.equal(yulgang.resolveCategory('ui', '스킬', categories), 'ui');
});

test('분야 정리: 기타는 항상 남고 id 가 없으면 새로 만듦', () => {
  const sanitized = yulgang.sanitizeCategories([{ id: '', label: '새 분야' }, { id: 'ui', label: 'UI' }, { id: 'ui', label: '중복' }]);
  assert.equal(sanitized.length, 4);
  assert.match(sanitized[0].id, /^c-/);
  assert.notEqual(sanitized[2].id, 'ui');
  assert.equal(sanitized.at(-1).id, 'other');
});

test('Claude: 목적별 서브에이전트·Unity MCP, 조사 담당은 읽기 전용', () => {
  const options = yulgang.guideRunOptions({ purpose: 'bug', unity: true, categoryInfo: categories[0], similarText: '' }, 'claude');
  assert.deepEqual(Object.keys(options.agents), ['bug-symptom', 'bug-cause-tracer', 'bug-minimal-fix', 'regression-checker', 'unity-tester']);
  for (const agent of Object.values(options.agents)) assert.ok(!agent.tools.some((tool) => ['Edit', 'Write', 'Bash'].includes(tool)));
  assert.ok(options.agents['bug-symptom'].tools.includes('mcp__yulgang_unity__unity_exec'));
  assert.ok(options.mcpConfig.mcpServers.yulgang_unity);
  assert.match(options.text, /bug-cause-tracer/);
});

test('Codex·서브에이전트 끔: 에이전트 없이 단계만, Unity 는 셸 안내', () => {
  const codex = yulgang.guideRunOptions({ purpose: 'feature', unity: true, categoryInfo: categories[1] }, 'codex');
  assert.equal(codex.agents, undefined);
  assert.equal(codex.mcpConfig, undefined);
  assert.doesNotMatch(codex.text, /impact-mapper/);
  assert.match(codex.text, /scripts[\\/]unity\.js/);
  const noAgents = yulgang.guideRunOptions({ purpose: 'bug', categoryInfo: categories[0] }, 'claude', { noSubagents: true });
  assert.equal(noAgents.agents, undefined);
  assert.doesNotMatch(noAgents.text, /false/);
});

test('같은 분야 참고 작업: 같은 프로젝트·분야의 완료 처리한 최상위 작업만', () => {
  const base = { kind: 'single', project: 'P', category: 'ui', closed: true, status: 'completed', updatedAt: '2026-10-01T00:00:00Z', title: 't' };
  const all = [
    { ...base, id: 'a1234567' },
    { ...base, id: 'b', category: 'packet' },
    { ...base, id: 'c', closed: false },
    { ...base, id: 'd', kind: 'hub' },
    { ...base, id: 'e', project: 'Q' },
    { ...base, id: 'f', status: 'failed' },
  ];
  const tasks = yulgang.similarTasks(all, { project: 'P', category: 'ui' });
  assert.deepEqual(tasks.map((task) => task.id), ['a1234567']);
  const text = yulgang.similarTasksText(tasks, {
    getFull: () => ({ ...tasks[0], cwd: 'P', events: [{ kind: 'tool', text: 'Edit {"file_path":"P/a.cs","old_string":"x","new_string":"y"}' }, { kind: 'result', text: '고쳤음' }] }),
  });
  assert.match(text, /고쳤음/);
  assert.match(text, /a\.cs/);
});

test('서브에이전트는 모델을 명시하고(단순 조사는 haiku, 나머지 sonnet), 기본 effort 는 목적별', () => {
  const agents = yulgang.purposeAgents('bug');
  assert.equal(agents['bug-symptom'].model, 'haiku');
  assert.equal(agents['bug-cause-tracer'].model, 'sonnet');
  assert.equal(yulgang.defaultEffortForPurpose('investigate'), 'low');
  assert.equal(yulgang.defaultEffortForPurpose('bug'), 'medium');
});

test('코드그래프가 붙는 Claude 실행은 조사 담당 서브에이전트에 codegraph 도구를 더함 (unity-tester 제외)', () => {
  const hasCodegraph = (agent) => agent.tools.some((tool) => tool.startsWith('mcp__codegraph__'));
  const options = yulgang.guideRunOptions({ purpose: 'bug', unity: true, categoryInfo: categories[0] }, 'claude', { codegraph: true });
  assert.ok(options.agents['bug-cause-tracer'].tools.includes('mcp__codegraph__codegraph_explore'));
  assert.ok(!hasCodegraph(options.agents['unity-tester']));
  const plain = yulgang.guideRunOptions({ purpose: 'bug', categoryInfo: categories[0] }, 'claude');
  assert.ok(!hasCodegraph(plain.agents['bug-cause-tracer']));
});

test('같은 분야 참고 작업: 요청과 제목이 겹치는 작업만 (흔한 단어 제외)', () => {
  const base = { kind: 'single', project: 'P', category: 'ui', closed: true, status: 'completed', updatedAt: '2026-10-01T00:00:00Z' };
  const all = [
    { ...base, id: 'a', title: '인벤토리 슬롯 버그 수정' },
    { ...base, id: 'b', title: '채팅창 버그 수정' },
  ];
  const ids = (prompt) => yulgang.similarTasks(all, { project: 'P', category: 'ui', prompt }).map((task) => task.id);
  assert.deepEqual(ids('인벤토리 슬롯이 안 보임'), ['a']);
  assert.deepEqual(ids('버그 수정해줘'), []);
});
