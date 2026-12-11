import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CORE_MAX, MEMORY_MAX, categoryToResident, checkResident, createResidentsStore, formatResident, parseResident, residentToCategory, toSettingsCategory } from './residents.js';
import { HUB_LEGACY_CATEGORY, sanitizeCategories } from './yulgang.js';

// 프로젝트 분야 예시 (코드 기본 분야는 기타뿐)
const SAMPLE_CATEGORIES = [
  { id: 'combat-skill', label: '스킬', group: '전투', keywords: '스킬', hint: 'Assets/Scripts/Skill' },
  { id: 'combat-pet', label: '펫', group: '전투', keywords: '펫', hint: '' },
  { id: 'other', label: '기타', keywords: '', hint: '' },
];

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'residents-'));
const quiet = { warn: () => {} };
const sample = {
  id: 'combat-skill', name: '스킬 담당', team: '전투', project: 'MyGame', order: 3, keywords: '스킬,skill', paths: 'Assets/Scripts/Skill',
  checks: '쿨타임 확인\n버프 중첩 확인', test: '--edit SkillTests --play !Slow', models: { main: { provider: 'claude', model: 'sonnet' } }, template: '## 현상\n\n## 기대', shared: false,
  intro: '스킬 이벤트 순서를 잘 압니다.', core: 'SkillManager 가 시작점', memory: '### 함정\n- 쿨타임은 서버 기준',
};

test('형식: 쓰고 읽으면 같은 값 (여러 줄 머리말·빈 줄·models JSON)', () => {
  const text = formatResident(sample);
  assert.match(text, /^---\nid: combat-skill\n/);
  assert.match(text, /template: \|\n {2}## 현상\n\n {2}## 기대\n/);
  const { resident, errors } = parseResident(text, 'combat-skill');
  assert.deepEqual(errors, []);
  assert.deepEqual(resident, sample);
  // CRLF 로 저장된 파일도 읽음
  assert.deepEqual(parseResident(text.replace(/\n/g, '\r\n'), 'combat-skill').resident, sample);
});

test('검사: id 형식·파일 이름 불일치·name 없음·models 오류는 거부', () => {
  assert.match(parseResident('본문만', 'x').errors[0], /머리말/);
  assert.match(checkResident({ id: 'Bad Id', name: 'x' }).errors[0], /id 형식/);
  assert.match(parseResident(formatResident(sample), 'other-id').errors.join(), /파일 이름/);
  assert.match(checkResident({ id: 'a', name: '' }).errors.join(), /name 없음/);
  assert.match(parseResident('---\nid: a\nname: a\nmodels: {틀림\n---\n', 'a').errors.join(), /models/);
});

test('검사: 핵심 1000자·기억 10000자를 넘으면 잘라 경고', () => {
  const { resident, warnings } = checkResident({ ...sample, core: '가'.repeat(CORE_MAX + 50), memory: '나'.repeat(MEMORY_MAX + 1) });
  assert.equal(resident.core.length, CORE_MAX);
  assert.equal(resident.memory.length, MEMORY_MAX);
  assert.equal(warnings.length, 2);
});

test('분야 항목 변환: 이름은 <소분류> 담당, 설정이 고치지 않는 핵심·기억·models 는 유지', () => {
  const category = residentToCategory(sample);
  assert.equal(category.label, '스킬');
  assert.equal(category.hint, 'Assets/Scripts/Skill');
  assert.equal(category.checklistHints, sample.checks);
  assert.equal(category.expertPrompt, sample.intro);
  const back = categoryToResident({ ...category, keywords: '스킬' }, sample, 3);
  assert.deepEqual(back, { ...sample, keywords: '스킬' });
  // 테스트 레시피는 설정 화면에 보내지 않고, 설정 저장 때 기존 값 유지
  assert.equal('test' in toSettingsCategory(category), false);
  assert.equal(categoryToResident(toSettingsCategory(category), sample, 3).test, sample.test);
  // 손으로 바꾼 이름은 소분류 이름이 그대로면 유지
  assert.equal(categoryToResident(residentToCategory({ ...sample, name: '스킬 전담' }), { ...sample, name: '스킬 전담' }).name, '스킬 전담');
  assert.equal(categoryToResident({ id: 'hub-web', label: '화면', group: '허브' }).project, '허브');
  assert.equal(categoryToResident({ id: 'other', label: '기타' }).shared, true);
});

test('저장소: 폴더가 비었을 때만 설정 분야로 처음 만들고, 목록 순서·지난 허브 대화를 유지', () => {
  const dir = tempDir();
  const store = createResidentsStore(dir, { log: quiet });
  // 프로필이 없으면 코드 기본 목록
  assert.deepEqual(store.categories().map((category) => category.id), sanitizeCategories().map((category) => category.id));
  const settings = sanitizeCategories(SAMPLE_CATEGORIES);
  const made = store.seed(settings);
  assert.equal(made, settings.length - 1, 'hub-legacy 는 파일을 만들지 않음');
  assert.equal(fs.existsSync(path.join(dir, `${HUB_LEGACY_CATEGORY}.md`)), false);
  assert.deepEqual(store.categories().map((category) => category.id), settings.map((category) => category.id));
  assert.equal(store.get('other').shared, true);
  assert.equal(store.seed([{ id: 'x', label: 'x' }]), 0, '이미 있으면 다시 만들지 않음');
});

test('저장소: 지운 허브 담당은 되살아나지 않고, 허브 기타·지난 허브 대화는 남음', () => {
  const dir = tempDir();
  const store = createResidentsStore(dir, { log: quiet });
  store.seed(sanitizeCategories(SAMPLE_CATEGORIES));
  const edited = store.categories().filter((category) => category.id !== 'hub-web' && category.id !== 'hub-other');
  store.syncCategories(sanitizeCategories(edited, { allHub: false }));
  assert.equal(store.get('hub-web'), null, 'hub-web 프로필 삭제');
  const ids = store.categories().map((category) => category.id);
  assert.equal(ids.includes('hub-web'), false, '목록에도 다시 나타나지 않음');
  assert.ok(ids.includes('hub-other') && ids.includes(HUB_LEGACY_CATEGORY));
  assert.ok(store.get('hub-other'), '허브 기타는 기본값으로 다시 만들어짐');
});

test('저장소: 설정 저장은 바뀐 파일만 쓰고 기억은 지키며, 빠진 프로필은 지우고 형식 오류 파일은 그대로', () => {
  const dir = tempDir();
  const store = createResidentsStore(dir, { log: quiet });
  store.seed(sanitizeCategories(SAMPLE_CATEGORIES));
  store.write({ ...store.get('combat-skill'), memory: '정리된 기억', core: '핵심 한 줄' });
  const categories = store.categories();
  const skill = categories.find((category) => category.id === 'combat-skill');
  assert.equal(skill.core, '핵심 한 줄');
  assert.equal(skill.memory, '정리된 기억');
  fs.writeFileSync(path.join(dir, 'broken.md'), '---\nid: broken\nname: 깨짐\nmodels: {\n---\n## 기억\n지키기');
  const edited = categories.filter((category) => category.id !== 'combat-pet')
    .map((category) => (category.id === 'combat-skill' ? { ...category, label: '스킬2', core: '화면이 보낸 값', memory: '' } : category));
  const result = store.syncCategories(sanitizeCategories(edited));
  assert.equal(result.removed, 1);
  assert.ok(result.written >= 1);
  assert.deepEqual(store.syncCategories(sanitizeCategories(edited)), { written: 0, removed: 0 }, '같은 목록을 다시 저장하면 쓰지 않음');
  const saved = store.get('combat-skill');
  assert.equal(saved.name, '스킬2 담당');
  assert.equal(saved.memory, '정리된 기억');
  assert.equal(saved.core, '핵심 한 줄');
  assert.equal(store.get('combat-pet'), null);
  assert.match(fs.readFileSync(path.join(dir, 'broken.md'), 'utf8'), /지키기/);
  assert.equal(store.categories().some((category) => category.id === 'broken'), false);
});

test('본문: 소개·핵심·기억 밖의 ## 줄은 그 절 본문으로 남고, 절 제목 줄이 든 글은 거부', () => {
  const memory = 'first\n## Pitfalls\nKEEP';
  const { resident } = checkResident({ ...sample, memory });
  assert.equal(parseResident(formatResident(resident), sample.id).resident.memory, memory);
  assert.match(checkResident({ ...sample, memory: 'a\n## 핵심\nb' }).errors.join(), /절 제목 줄/);
});

test('저장소: 작업이 쓰는 분야 목록(categories)에 테스트 레시피가 남음', () => {
  const store = createResidentsStore(tempDir(), { log: quiet });
  store.write({ ...sample, id: 'audit', name: '감사 담당', test: '--edit SkillTests' });
  assert.equal(store.get('audit').test, '--edit SkillTests');
  assert.equal(store.categories().find((category) => category.id === 'audit').test, '--edit SkillTests');
});
