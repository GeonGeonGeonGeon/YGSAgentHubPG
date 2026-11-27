import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { migrateHubCategories } from './migrate-hub-categories.js';
import { createResidentsStore, residentsDir } from '../server/residents.js';
import { sanitizeCategories } from '../server/yulgang.js';

const write = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
};
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
// F8 만 하는 작은 계획 (기존 테스트용)
const F8 = { merges: { 'hub-ui': 'hub-web', 'c-9yepej': 'hub-other' }, mergeKeywords: ['hub-ui', 'c-9yepej'] };

function fixture() {
  const hubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'migrate-hub-'));
  const data = path.join(hubDir, 'data');
  write(path.join(data, 'sessions', 'a.json'), { id: 'a', category: 'hub-ui', guide: { category: 'hub-ui' }, events: [] });
  write(path.join(data, 'sessions', 'b.json'), { id: 'b', category: 'combat-skill', events: [] });
  write(path.join(data, 'sessions', 'c.json'), { id: 'c', category: 'c-9yepej', events: [] });
  write(path.join(data, 'notes.json'), { families: {}, categories: {
    'H::hub-ui': [{ text: '같은 글', at: '2026-01-02' }, { text: 'ui 메모', at: '2026-01-03' }],
    'H::hub-web': [{ text: '같은 글', at: '2026-01-01' }],
  } });
  const categories = sanitizeCategories([{ id: 'hub-ui', label: '화면(UI)', group: '허브', keywords: 'UI,jsx' }, { id: 'c-9yepej', label: '일반', group: '허브' }]);
  write(path.join(data, 'settings.json'), { categories });
  write(path.join(hubDir, 'tools', 'registry.json'), { tools: [{ name: 't', category: 'c-9yepej' }, { name: 'u', category: 'c-pd4vj0' }] });
  write(path.join(hubDir, 'tools', 't', 'tool.json'), { name: 't', category: 'c-9yepej' });
  const store = createResidentsStore(residentsDir(hubDir), { log: { warn: () => {} } });
  store.seed(categories);
  store.write({ ...store.get('hub-ui'), memory: 'UI 기억' });
  return { hubDir, data, store };
}

test('미리보기는 아무것도 쓰지 않고 바뀔 곳만 알려 줌', () => {
  const { hubDir, data } = fixture();
  const before = fs.readFileSync(path.join(data, 'notes.json'), 'utf8');
  const report = migrateHubCategories({ hubDir, plan: F8 });
  assert.equal(report.sessions.length, 2);
  assert.equal(report.notes.length, 2); // 원래 키 삭제 + 행선지 키
  assert.equal(report.tools.length, 2);
  assert.equal(report.deletes.length, 2);
  assert.equal(report.backupDir, null);
  assert.equal(fs.readFileSync(path.join(data, 'notes.json'), 'utf8'), before);
  assert.ok(fs.existsSync(path.join(hubDir, 'docs', 'residents', 'hub-ui.md')));
});

test('적용: 백업 뒤 세션·노트·설정·툴·프로필의 분야 id 를 합침', () => {
  const { hubDir, data, store } = fixture();
  const report = migrateHubCategories({ hubDir, apply: true, now: new Date('2026-11-16T00:00:00Z'), plan: F8 });
  assert.equal(read(path.join(data, 'sessions', 'a.json')).category, 'hub-web');
  assert.equal(read(path.join(data, 'sessions', 'a.json')).guide.category, 'hub-web');
  assert.equal(read(path.join(data, 'sessions', 'c.json')).category, 'hub-other');
  assert.equal(read(path.join(data, 'sessions', 'b.json')).category, 'combat-skill');
  const notes = read(path.join(data, 'notes.json')).categories;
  assert.deepEqual(Object.keys(notes), ['H::hub-web']);
  assert.deepEqual(notes['H::hub-web'].map((note) => note.text), ['같은 글', 'ui 메모']);
  assert.deepEqual(read(path.join(data, 'settings.json')).categories.map((category) => category.id).filter((id) => id === 'hub-ui' || id === 'c-9yepej'), []);
  assert.deepEqual(read(path.join(hubDir, 'tools', 'registry.json')).tools.map((tool) => tool.category), ['hub-other', 'c-pd4vj0']);
  assert.equal(read(path.join(hubDir, 'tools', 't', 'tool.json')).category, 'hub-other');
  assert.equal(store.get('hub-ui'), null);
  assert.equal(store.get('c-9yepej'), null);
  const web = store.get('hub-web');
  assert.match(web.keywords, /UI/);
  assert.equal(web.memory, 'UI 기억');
  // 백업에는 바꾸기 전 값
  assert.ok(report.backupDir.startsWith(path.join(data, 'backups')));
  assert.equal(read(path.join(report.backupDir, 'sessions', 'a.json')).category, 'hub-ui');
  assert.ok(read(path.join(report.backupDir, 'notes.json')).categories['H::hub-ui']);
  // 다시 돌려도 바뀔 것이 없음
  const again = migrateHubCategories({ hubDir, plan: F8 });
  assert.equal(again.sessions.length + again.notes.length + again.tools.length + again.residents.length + again.deletes.length + again.settings.length, 0);
});

test('대상·원본 프로필이 형식 오류면 아무것도 쓰지 않고 오류를 돌려줌', () => {
  const { hubDir, data, store } = fixture();
  const webFile = path.join(store.dir, 'hub-web.md');
  const broken = fs.readFileSync(webFile, 'utf8').replace('models: {}', 'models: {').replace('## 기억\n', '## 기억\n지킬 기억\n');
  fs.writeFileSync(webFile, broken);
  const report = migrateHubCategories({ hubDir, apply: true, plan: F8 });
  assert.match(report.errors.join(), /hub-web\.md 형식 오류/);
  assert.equal(report.backupDir, null);
  assert.equal(fs.readFileSync(webFile, 'utf8'), broken);
  assert.ok(fs.existsSync(path.join(store.dir, 'hub-ui.md')));
  assert.equal(read(path.join(data, 'sessions', 'a.json')).category, 'hub-ui');
});

test('작업 단위 이동: 세션은 표대로, 노트는 from 세션 따라, 허브 키 노트는 실제 프로젝트 키로, 40개 넘으면 잘리고 백업에 남음', () => {
  const hubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'migrate-reorg-'));
  const data = path.join(hubDir, 'data');
  const ygs = path.join(os.tmpdir(), 'YGS-project');
  write(path.join(data, 'sessions', 's1.json'), { id: 's1', cwd: ygs, category: 'ui', guide: { category: 'ui' }, events: [] });
  write(path.join(data, 'sessions', 's2.json'), { id: 's2', cwd: ygs, category: 'ui', guide: { category: 'ui' }, events: [] });
  write(path.join(data, 'sessions', 's3.json'), { id: 's3', cwd: ygs, category: 'c-e4ozck', guide: { category: 'ui' }, events: [] });
  const old = Array.from({ length: 40 }, (_, index) => ({ text: `기존 ${index}`, at: `2026-01-${String(index % 28 + 1).padStart(2, '0')}T00:${String(index).padStart(2, '0')}` }));
  write(path.join(data, 'notes.json'), { families: {}, categories: {
    [`${ygs}::ui`]: [{ text: 's1 노트', from: 's1', at: '2026-12-01' }, { text: 's3 노트', from: 's3', at: '2026-12-02' }],
    [`${hubDir}::ui`]: [{ text: '허브에 잘못 붙은 노트', from: 'gone', at: '2026-12-03' }],
    [`${ygs}::content-party`]: old,
  } });
  const store = createResidentsStore(residentsDir(hubDir), { log: { warn: () => {} } });
  store.seed(sanitizeCategories([{ id: 'ui', label: 'UI', group: '전투', keywords: 'UI,팝업' }, { id: 'content-party', label: '일반', group: '파티', keywords: '파티' },
    { id: 'combat-skill', label: '스킬', group: '전투', keywords: '스킬,SkillTool', hint: 'A, Tools/SkillTool, B' }]));
  const plan = {
    merges: { ui: 'content-party' },
    moves: { 'combat-skill': ['s2'] },
    noteKeyMoves: [{ from: 'ui', to: 'content-party' }],
    profiles: [
      { id: 'content-party', set: { name: '파티 담당', team: '컨텐츠' } },
      { id: 'combat-skill', set: { name: '일반스킬 담당' }, drop: { keywords: ['SkillTool'], paths: ['Tools/SkillTool'] } },
      { id: 'unity-general', create: true, set: { name: '일반 담당', team: '유니티', project: 'YulGangS', keywords: '에디터' } },
    ],
  };
  const preview = migrateHubCategories({ hubDir, plan });
  assert.equal(preview.sessions.filter((item) => item.startsWith('[작업 단위]')).length, 1);
  assert.equal(preview.noteCuts, 3);
  assert.deepEqual(preview.deletes.length, 1);
  assert.ok(store.get('ui'));
  const report = migrateHubCategories({ hubDir, plan, apply: true, now: new Date('2026-11-17T00:00:00Z') });
  assert.deepEqual(report.errors, []);
  assert.equal(read(path.join(data, 'sessions', 's1.json')).guide.category, 'content-party');
  assert.equal(read(path.join(data, 'sessions', 's2.json')).category, 'combat-skill');
  assert.equal(read(path.join(data, 'sessions', 's2.json')).guide.category, 'combat-skill');
  const s3 = read(path.join(data, 'sessions', 's3.json'));
  assert.deepEqual([s3.category, s3.guide.category], ['c-e4ozck', 'content-party']);
  const notes = read(path.join(data, 'notes.json')).categories;
  assert.deepEqual(Object.keys(notes).sort(), [`${ygs}::content-party`]);
  const party = notes[`${ygs}::content-party`];
  assert.equal(party.length, 40);
  assert.ok(['s1 노트', 's3 노트', '허브에 잘못 붙은 노트'].every((text) => party.some((note) => note.text === text)));
  // 잘린 기존 노트는 백업 사본에 남음
  const backup = read(path.join(report.backupDir, 'notes.json')).categories;
  assert.equal(backup[`${ygs}::content-party`].length, 40);
  assert.ok(backup[`${hubDir}::ui`]);
  assert.equal(store.get('ui'), null);
  const partyProfile = store.get('content-party');
  assert.deepEqual([partyProfile.name, partyProfile.team, partyProfile.keywords, partyProfile.order], ['파티 담당', '컨텐츠', '파티', 1]);
  const skill = store.get('combat-skill');
  assert.deepEqual([skill.name, skill.keywords, skill.paths], ['일반스킬 담당', '스킬', 'A, B']);
  assert.deepEqual([store.get('unity-general').team, store.get('unity-general').order], ['유니티', 3]);
});

test('id 바꾸기: 세션·노트 키·설정·툴·프로필 파일이 새 id 로, 이동·합치기 행선지도 새 id 로', () => {
  const hubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'migrate-rename-'));
  const data = path.join(hubDir, 'data');
  const ygs = path.join(os.tmpdir(), 'YGS-project');
  write(path.join(data, 'sessions', 'p.json'), { id: 'p', cwd: ygs, category: 'c-2y34a0', guide: { category: 'c-2y34a0' }, events: [] });
  write(path.join(data, 'sessions', 'm.json'), { id: 'm', cwd: ygs, category: 'ui', guide: { category: 'ui' }, events: [] });
  write(path.join(data, 'notes.json'), { families: {}, categories: {
    [`${ygs}::c-2y34a0`]: [{ text: '패시브', from: 'p', at: '2026-01-01' }],
    [`${ygs}::ui`]: [{ text: '이동', from: 'm', at: '2026-01-02' }],
  } });
  const categories = sanitizeCategories([{ id: 'c-2y34a0', label: '패시브스킬', group: '전투', keywords: '패시브' }, { id: 'ui', label: 'UI', group: '전투' }]);
  write(path.join(data, 'settings.json'), { categories });
  write(path.join(hubDir, 'tools', 'registry.json'), { tools: [{ name: 't', category: 'c-2y34a0' }] });
  const store = createResidentsStore(residentsDir(hubDir), { log: { warn: () => {} } });
  store.seed(categories);
  store.write({ ...store.get('c-2y34a0'), memory: '패시브 기억' });
  const plan = { merges: { ui: 'c-2y34a0' }, moves: { 'c-2y34a0': ['m'] }, renames: { 'c-2y34a0': 'combat-passive' }, profiles: [{ id: 'c-2y34a0' }] };
  const report = migrateHubCategories({ hubDir, plan, apply: true });
  assert.deepEqual(report.errors, []);
  for (const file of ['p.json', 'm.json']) {
    const session = read(path.join(data, 'sessions', file));
    assert.deepEqual([session.category, session.guide.category], ['combat-passive', 'combat-passive']);
  }
  const notes = read(path.join(data, 'notes.json')).categories;
  assert.deepEqual(Object.keys(notes), [`${ygs}::combat-passive`]);
  assert.deepEqual(notes[`${ygs}::combat-passive`].map((note) => note.text), ['패시브', '이동']);
  const ids = read(path.join(data, 'settings.json')).categories.map((category) => category.id);
  assert.ok(ids.includes('combat-passive') && !ids.includes('c-2y34a0') && !ids.includes('ui'));
  assert.equal(read(path.join(hubDir, 'tools', 'registry.json')).tools[0].category, 'combat-passive');
  assert.equal(store.get('c-2y34a0'), null);
  assert.equal(store.get('ui'), null);
  const passive = store.get('combat-passive');
  assert.deepEqual([passive.name, passive.keywords, passive.memory, passive.order], ['패시브스킬 담당', '패시브', '패시브 기억', 1]);
  // 다시 돌려도 바뀔 것이 없음
  const again = migrateHubCategories({ hubDir, plan });
  assert.equal(again.sessions.length + again.notes.length + again.tools.length + again.residents.length + again.deletes.length + again.settings.length, 0);
});
