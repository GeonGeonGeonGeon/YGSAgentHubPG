import assert from 'node:assert/strict';
import test from 'node:test';
import * as yulgang from './yulgang.js';

const categories = yulgang.sanitizeCategories();
// 프로젝트 분야 예시 (기본 분야는 기타뿐이라 추정 시험용 목록을 따로 둠)
const SAMPLE = [
  { id: 'combat-skill', label: '스킬', group: '전투', keywords: '스킬,skill,버프', hint: '' },
  { id: 'packet', label: '일반', group: '패킷', keywords: '패킷,packet,동기화,서버', hint: '' },
  { id: 'ui', label: 'UI', group: '전투', keywords: 'UI,팝업', hint: '' },
];
const projectCategories = yulgang.categoriesFor(yulgang.sanitizeCategories(SAMPLE), false).list;

test('분야 자동 추정: 단어가 가장 많이 맞은 분야, 없으면 기타', () => {
  assert.equal(yulgang.resolveCategory('auto', '스킬 이벤트 오류 수정', projectCategories), 'combat-skill');
  assert.equal(yulgang.resolveCategory('auto', '서버 전투 패킷 동기화', projectCategories), 'packet');
  assert.equal(yulgang.resolveCategory('auto', '문서 정리', projectCategories), 'other');
  assert.equal(yulgang.resolveCategory('ui', '스킬', projectCategories), 'ui');
});

test('분야 정리: 기타·허브 분야는 항상 남고 id 가 없으면 새로 만듦', () => {
  const sanitized = yulgang.sanitizeCategories([{ id: '', label: '새 분야' }, { id: 'ui', label: 'UI' }, { id: 'ui', label: '중복' }]);
  assert.equal(sanitized.length, 4 + yulgang.HUB_CATEGORIES.length);
  assert.match(sanitized[0].id, /^c-/);
  assert.notEqual(sanitized[2].id, 'ui');
  assert.equal(sanitized[3].id, 'other');
  assert.deepEqual(sanitized.slice(4).map((category) => category.id), yulgang.HUB_CATEGORIES.map((category) => category.id));
});

test('허브 작업은 허브 분야 안에서만, 다른 프로젝트는 허브 분야 밖에서만 고름', () => {
  const hub = yulgang.categoriesFor(categories, true);
  assert.ok(hub.list.length > 0 && hub.list.every((category) => category.id.startsWith('hub-') && category.id !== yulgang.HUB_LEGACY_CATEGORY));
  assert.equal(yulgang.resolveCategory('auto', 'README 안내서 문서 갱신', hub.list, hub.fallback), 'hub-docs');
  assert.equal(yulgang.resolveCategory('combat-skill', '아무 말', hub.list, hub.fallback), yulgang.HUB_OTHER_CATEGORY);
  const project = yulgang.categoriesFor(categories, false);
  assert.ok(project.list.every((category) => !category.id.startsWith('hub-')));
  assert.equal(yulgang.resolveCategory('auto', 'README 안내서 문서 갱신', project.list, project.fallback), 'other');
});

test('Claude: 목적별 서브에이전트, 조사 담당은 읽기 전용', () => {
  const options = yulgang.guideRunOptions({ purpose: 'bug', categoryInfo: categories[0], similarText: '' }, 'claude');
  assert.deepEqual(Object.keys(options.agents), ['bug-symptom', 'bug-cause-tracer', 'bug-minimal-fix', 'regression-checker']);
  for (const agent of Object.values(options.agents)) assert.ok(!agent.tools.some((tool) => ['Edit', 'Write', 'Bash'].includes(tool)));
  assert.equal(options.mcpConfig, undefined);
  assert.match(options.text, /bug-cause-tracer/);
});

test('Codex·서브에이전트 끔: 에이전트 없이 단계만', () => {
  const codex = yulgang.guideRunOptions({ purpose: 'feature', categoryInfo: categories[1] }, 'codex');
  assert.equal(codex.agents, undefined);
  assert.equal(codex.mcpConfig, undefined);
  assert.doesNotMatch(codex.text, /impact-mapper/);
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

test('코드그래프가 붙는 Claude 실행은 조사 담당 서브에이전트에 codegraph 도구를 더함', () => {
  const hasCodegraph = (agent) => agent.tools.some((tool) => tool.startsWith('mcp__codegraph__'));
  const options = yulgang.guideRunOptions({ purpose: 'bug', categoryInfo: categories[0] }, 'claude', { codegraph: true });
  assert.ok(options.agents['bug-cause-tracer'].tools.includes('mcp__codegraph__codegraph_explore'));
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

test('분야 전문가: 소분류 설정·메모·지도로 읽기 전용 서브에이전트 하나, Codex 는 설명만 지시문으로', () => {
  const [skill] = yulgang.sanitizeCategories([{ id: 'combat-skill', label: '스킬', group: '전투', keywords: '스킬', hint: 'Assets/Scripts/Skill', checklistHints: '쿨타임 확인', expertPrompt: '스킬 이벤트 순서를 잘 압니다.' }]);
  assert.equal(skill.expertPrompt, '스킬 이벤트 순서를 잘 압니다.');
  const guide = { purpose: 'general', categoryInfo: { label: '전투 / 스킬', hint: skill.hint } };
  const expert = { category: skill, notes: ['SkillManager 는 Assets/Scripts/Skill/SkillManager.cs'], mapNames: ['session-runner'] };
  const claude = yulgang.guideRunOptions(guide, 'claude', { expert });
  const agent = claude.agents[yulgang.EXPERT_AGENT];
  assert.ok(claude.agents['code-explorer'], '목적별 서브에이전트는 그대로');
  assert.deepEqual(agent.tools, ['Read', 'Grep', 'Glob']);
  for (const part of ['스킬 이벤트 순서', 'Assets/Scripts/Skill', '쿨타임 확인', 'SkillManager.cs', 'docs/maps/session-runner.md', '전투 / 스킬']) assert.ok(agent.prompt.includes(part), part);
  assert.match(claude.text, /3개 이상이거나 따로 조사가 필요할 때만/);
  assert.match(claude.text, /domain-expert/);
  const codex = yulgang.guideRunOptions(guide, 'codex', { expert });
  assert.equal(codex.agents, undefined);
  assert.match(codex.text, /분야 전문가 관점[\s\S]*스킬 이벤트 순서/);
  // 재료가 모두 비면 붙이지 않음
  const [other] = yulgang.sanitizeCategories([{ id: 'other', label: '기타' }]);
  assert.equal(yulgang.guideRunOptions(guide, 'claude', { expert: { category: other } }).agents[yulgang.EXPERT_AGENT], undefined);
});

test('분야 전문가: 추정 단어·지도만 있어도 붙고, 허브 작업은 전문가만', () => {
  const [ui] = yulgang.sanitizeCategories([{ id: 'hub-web', label: '화면', group: '허브', keywords: '화면,jsx' }]);
  const guide = { purpose: 'feature', categoryInfo: { label: '허브 / 화면' } };
  assert.ok(yulgang.guideRunOptions(guide, 'claude', { expert: { category: { ...ui, hint: '' } } }).agents[yulgang.EXPERT_AGENT]);
  assert.ok(yulgang.guideRunOptions(guide, 'claude', { expert: { category: { id: 'x', label: 'x', keywords: '', hint: '' }, mapNames: ['web-shell'] } }).agents[yulgang.EXPERT_AGENT]);
  const hub = yulgang.expertRunOptions(guide, 'claude', { expert: { category: ui } });
  assert.deepEqual(Object.keys(hub.agents), [yulgang.EXPERT_AGENT]);
  assert.match(hub.text, /3개 이상이거나/);
  assert.equal(yulgang.expertRunOptions(guide, 'codex', { expert: { category: { ...ui, expertPrompt: '화면 관례' } } }).text.includes('화면 관례'), true);
});

test('담당 상주: 전문가는 소개·기억·점검 항목을, 메인 지시문은 ## 담당 상주 절에 핵심(1000자)을 받음', () => {
  const skill = { id: 'combat-skill', label: '스킬', group: '전투', keywords: '', hint: '', checklistHints: '쿨타임 확인', expertPrompt: '스킬 이벤트 순서를 잘 압니다.', memory: '### 함정\n- 쿨타임은 서버 기준', core: 'SkillManager 가 시작점' };
  const guide = { purpose: 'bug', categoryInfo: { label: '전투 / 스킬', hint: '', core: skill.core } };
  const claude = yulgang.guideRunOptions(guide, 'claude', { expert: { category: skill } });
  const agent = claude.agents[yulgang.EXPERT_AGENT];
  for (const part of ['스킬 이벤트 순서', '담당 상주 기억', '쿨타임은 서버 기준', '쿨타임 확인']) assert.ok(agent.prompt.includes(part), part);
  assert.match(claude.text, /## 담당 상주 \(전투 \/ 스킬 담당\)\n[^\n]*\nSkillManager 가 시작점/);
  assert.ok(claude.text.indexOf('## 담당 상주') < claude.text.indexOf('## 진행 순서'), '작업 분류 바로 뒤');
  // Codex 메인도 첫 턴 지시문으로 같은 절을 받음
  assert.match(yulgang.guideRunOptions(guide, 'codex', { expert: { category: skill } }).text, /## 담당 상주[\s\S]*SkillManager/);
  // 기억만 있어도 전문가가 붙음
  assert.ok(yulgang.expertAgent({ category: { id: 'x', keywords: '', hint: '', memory: '기억' }, label: 'x' }));
  // 핵심이 없으면 절이 없고, 길면 1000자로 자름
  assert.doesNotMatch(yulgang.guideRunOptions({ ...guide, categoryInfo: { label: 'x' } }, 'claude').text, /담당 상주/);
  assert.equal(yulgang.residentCoreText({ label: 'x', core: '가'.repeat(1500) }).split('\n').at(-1).length, 1000);
  // 허브 관리 작업(전문가만)도 핵심 절을 받음
  const hub = yulgang.expertRunOptions({ categoryInfo: { label: '허브 / 화면', core: '화면은 Astryx' } }, 'claude', { expert: { category: { id: 'hub-web', keywords: '화면', hint: '' } } });
  assert.match(hub.text, /## 담당 상주[\s\S]*화면은 Astryx[\s\S]*## 서브에이전트 사용/);
  assert.match(yulgang.expertRunOptions({ categoryInfo: { label: 'x', core: '핵심' } }, 'claude').text, /## 담당 상주/);
});

test('담당 상주 절: 핵심 없이 테스트 레시피만 있어도 레시피 안내를 넣음', () => {
  const text = yulgang.residentCoreText({ label: '스킬', test: '--edit SkillTests' });
  assert.match(text, /^## 담당 상주 \(스킬 담당\)\n테스트 레시피: .*`--edit SkillTests`/);
  assert.doesNotMatch(text, /핵심입니다/);
  assert.equal(yulgang.residentCoreText({ label: '스킬', core: '', test: '' }), '');
});
