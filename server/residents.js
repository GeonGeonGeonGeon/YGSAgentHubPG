// 상주 에이전트 프로필 (A1 1단계, docs/personal/agent-hub-ideas.md): 허브 폴더 docs/residents/<id>.md 한 장이 작업 분야 소분류 하나
// - 머리말: id·name(<소분류> 담당)·team(대분류)·project·order(목록 순서)·keywords·paths(코드 출발점)·checks(점검 항목)·test(테스트 레시피)·models·template·shared
// - 본문: ## 소개(전문가 설명) · ## 핵심(메인 첫 턴 지시문, 1000자) · ## 기억(domain-expert 가 받음, 10000자)
// - 설정 categories 목록은 이 파일들로 만듦. data/settings.json categories 는 폴더가 비었을 때 처음 만드는 데만 씀 (seed)
// - 지난 허브 대화(hub-legacy)는 상주가 아니라 파일 없이 목록에만 들어감 (yulgang.sanitizeCategories 가 덧붙임)
import fs from 'node:fs';
import path from 'node:path';
import { CATEGORY_ID_PATTERN, HUB_CATEGORY_PREFIX, HUB_LEGACY_CATEGORY, HUB_OTHER_CATEGORY, OTHER_CATEGORY, sanitizeCategories } from './yulgang.js';

export const CORE_MAX = 1000;
export const MEMORY_MAX = 10000;
const INTRO_MAX = 2000;
const NAME_SUFFIX = ' 담당';
const HUB_PROJECT = '허브';
// 허브 밖 분야의 project 기본값 (공용 툴 연결용, 비우면 project '*' 공용 툴만 보임)
const DEFAULT_PROJECT = '';
const SHARED_IDS = new Set([OTHER_CATEGORY, HUB_OTHER_CATEGORY]);
// 머리말 필드 순서 (쓰기 순서이자 읽는 필드 목록). 최대 글자 수는 설정 분야 항목과 같음 (yulgang.sanitizeCategories)
const FIELD_MAX = { id: 32, name: 40, team: 30, project: 60, keywords: 300, paths: 1000, checks: 1000, test: 500, template: 4000 };
const SECTIONS = { intro: '소개', core: '핵심', memory: '기억' };

export const residentsDir = (hubDir) => path.join(hubDir, 'docs', 'residents');
export const labelOf = (name) => (name.endsWith(NAME_SUFFIX) ? name.slice(0, -NAME_SUFFIX.length) : name);
const clip = (value, maxChars) => String(value ?? '').trim().slice(0, maxChars);

// 파일 글 → { resident, errors, warnings }. fileId: 파일 이름의 id (머리말 id 와 같아야 함). errors 가 있으면 resident 는 null
export function parseResident(text, fileId) {
  const match = String(text).replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) return { resident: null, errors: ['머리말(--- 사이) 없음'], warnings: [] };
  const meta = {};
  const lines = match[1].split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const field = lines[index].match(/^([\w-]+):\s*(.*)$/);
    if (!field) continue;
    let value = field[2].trim();
    // `key: |` 아래 두 칸 들여 쓴 줄(빈 줄 포함)이 여러 줄 값
    if (value === '|') {
      const block = [];
      while (index + 1 < lines.length && (lines[index + 1].startsWith('  ') || lines[index + 1] === '')) block.push(lines[(index += 1)].slice(2));
      value = block.join('\n').replace(/\n+$/, '');
    }
    meta[field[1]] = value;
  }
  // 소개·핵심·기억 제목만 절을 나눔. 그 밖의 ## 줄은 그 절 본문으로 남김 (기억 안의 ## 소제목을 잃지 않게)
  const known = new Set(Object.values(SECTIONS));
  const sections = {};
  let current = null;
  for (const line of match[2].split('\n')) {
    const heading = line.match(/^## (.+?)\s*$/);
    if (heading && known.has(heading[1])) sections[(current = heading[1])] ??= [];
    else if (current) sections[current].push(line);
  }
  const section = (name) => (sections[name] ?? []).join('\n').trim();
  return checkResident({ ...meta, intro: section(SECTIONS.intro), core: section(SECTIONS.core), memory: section(SECTIONS.memory) }, fileId);
}

// 형식 검사 + 정리. 길이 상한을 넘는 글은 잘라 warnings 에 남김. models 는 JSON 글이나 객체
export function checkResident(raw, fileId) {
  const errors = [];
  const warnings = [];
  const id = String(raw.id ?? '').trim();
  if (!CATEGORY_ID_PATTERN.test(id)) errors.push(`id 형식이 틀림 (영문 소문자·숫자·하이픈 32자): ${id || '(없음)'}`);
  if (fileId !== undefined && id !== fileId) errors.push(`머리말 id(${id})와 파일 이름(${fileId}.md)이 다름`);
  const name = clip(raw.name, FIELD_MAX.name);
  if (!name) errors.push('name 없음');
  let models = raw.models ?? {};
  if (typeof models === 'string') {
    try {
      models = models.trim() ? JSON.parse(models) : {};
    } catch {
      errors.push(`models 가 JSON 이 아님: ${models}`);
    }
  }
  if (!models || typeof models !== 'object' || Array.isArray(models)) {
    if (!errors.some((error) => error.startsWith('models'))) errors.push('models 는 { "main": …, "review": … } 객체여야 함');
    models = {};
  }
  const limited = (key, maxChars, label) => {
    const value = String(raw[key] ?? '').trim();
    if (value.length > maxChars) warnings.push(`${label} ${value.length}자 → ${maxChars}자로 자름`);
    return value.slice(0, maxChars);
  };
  // 본문 글에 절 제목 줄이 있으면 다시 읽을 때 절이 갈라지므로 거부
  for (const [key, heading] of Object.entries(SECTIONS)) {
    const clash = String(raw[key] ?? '').split(/\r?\n/).find((line) => /^## (소개|핵심|기억)\s*$/.test(line));
    if (clash) errors.push(`${heading} 글 안에 절 제목 줄(${clash.trim()})이 있음 — ### 로 바꾸세요`);
  }
  if (errors.length) return { resident: null, errors, warnings };
  const order = Number(raw.order);
  return {
    resident: {
      id,
      name,
      team: clip(raw.team, FIELD_MAX.team),
      project: clip(raw.project, FIELD_MAX.project),
      order: Number.isFinite(order) ? order : 0,
      keywords: clip(raw.keywords, FIELD_MAX.keywords),
      paths: clip(raw.paths, FIELD_MAX.paths),
      checks: clip(raw.checks, FIELD_MAX.checks),
      // 테스트 레시피: 허브 자동 확인이 프로젝트 테스트 명령 뒤에 붙이는 인자 (예: --edit SkillTests). 파일에서만 고침
      test: clip(raw.test, FIELD_MAX.test),
      models,
      template: clip(raw.template, FIELD_MAX.template),
      shared: raw.shared === true || raw.shared === 'true',
      intro: limited('intro', INTRO_MAX, '소개'),
      core: limited('core', CORE_MAX, '핵심'),
      memory: limited('memory', MEMORY_MAX, '기억'),
    },
    errors,
    warnings,
  };
}

// 정리된 프로필 → 파일 글. 여러 줄이거나 '|' 로 읽힐 값은 `key: |` 블록
export function formatResident(resident) {
  const field = (key, value) => {
    const textValue = String(value ?? '');
    if (!textValue.includes('\n') && textValue.trim() !== '|') return `${key}: ${textValue}`;
    return [`${key}: |`, ...textValue.split('\n').map((line) => (line ? `  ${line}` : ''))].join('\n');
  };
  const meta = [
    field('id', resident.id), field('name', resident.name), field('team', resident.team), field('project', resident.project),
    field('order', resident.order ?? 0), field('keywords', resident.keywords), field('paths', resident.paths), field('checks', resident.checks), field('test', resident.test),
    field('models', JSON.stringify(resident.models ?? {})), field('template', resident.template), field('shared', resident.shared ? 'true' : 'false'),
  ];
  const body = Object.entries(SECTIONS).map(([key, heading]) => `## ${heading}\n${resident[key] ? `${resident[key]}\n` : ''}`);
  return `---\n${meta.join('\n')}\n---\n${body.join('\n')}`;
}

// 프로필 → 설정 분야 항목 (기존 모양 + core·memory·shared·models·project)
export function residentToCategory(resident) {
  return {
    id: resident.id, label: labelOf(resident.name), group: resident.team, keywords: resident.keywords, hint: resident.paths,
    template: resident.template, checklistHints: resident.checks, expertPrompt: resident.intro,
    core: resident.core, memory: resident.memory, shared: resident.shared, models: resident.models, project: resident.project, test: resident.test,
  };
}

// 설정 분야 항목 → 프로필. existing: 같은 id 의 기존 프로필 (핵심·기억·models·project·shared·test 는 설정 화면이 고치지 않으므로 그대로)
export function categoryToResident(category, existing = null, order = 0) {
  const keepName = existing && labelOf(existing.name) === category.label;
  return {
    id: category.id,
    name: keepName ? existing.name : `${category.label}${NAME_SUFFIX}`,
    team: category.group ?? '',
    project: existing?.project ?? (category.id.startsWith(HUB_CATEGORY_PREFIX) ? HUB_PROJECT : DEFAULT_PROJECT),
    order,
    keywords: category.keywords ?? '',
    paths: category.hint ?? '',
    checks: category.checklistHints ?? '',
    test: existing?.test ?? '',
    models: existing?.models ?? {},
    template: category.template ?? '',
    shared: existing?.shared ?? SHARED_IDS.has(category.id),
    intro: category.expertPrompt ?? '',
    core: existing?.core ?? '',
    memory: existing?.memory ?? '',
  };
}

// 설정 화면(GET /api/settings)에 줄 분야 항목: 기존 모양만
export const toSettingsCategory = ({ core, memory, shared, models, project, test, ...category }) => category;

export function createResidentsStore(dir, { log = console } = {}) {
  const fileOf = (id) => path.join(dir, `${id}.md`);
  const listIds = () => {
    try {
      return fs.readdirSync(dir).filter((file) => file.endsWith('.md') && file !== 'README.md').map((file) => file.slice(0, -3));
    } catch {
      return [];
    }
  };
  const readText = (id) => {
    try {
      return fs.readFileSync(fileOf(id), 'utf8');
    } catch {
      return null;
    }
  };

  // 형식이 틀린 파일은 경고만 남기고 뺌 (서버는 계속). 순서: order → id
  function list() {
    const result = [];
    for (const id of listIds()) {
      const { resident, errors, warnings } = parseResident(readText(id) ?? '', id);
      if (!resident) {
        log.warn?.(`[상주 프로필] ${id}.md 형식 오류로 뺌: ${errors.join(' / ')}`);
        continue;
      }
      if (warnings.length) log.warn?.(`[상주 프로필] ${id}.md: ${warnings.join(' / ')}`);
      result.push(resident);
    }
    return result.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  }

  const get = (id) => {
    const text = readText(id);
    return text === null ? null : parseResident(text, id).resident;
  };

  // 검사를 통과한 프로필만 씀 (tmp 에 쓰고 바꿔 끼움). { errors, warnings, written }
  function write(raw) {
    const { resident, errors, warnings } = checkResident(raw);
    if (!resident) return { errors, warnings, written: false };
    const text = formatResident(resident);
    if (readText(resident.id) === text) return { errors, warnings, written: false };
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${fileOf(resident.id)}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, fileOf(resident.id));
    return { errors, warnings, written: true };
  }

  const remove = (id) => {
    if (!CATEGORY_ID_PATTERN.test(id)) return false;
    try {
      fs.unlinkSync(fileOf(id));
      return true;
    } catch {
      return false;
    }
  };

  // 프로필이 하나도 없을 때만 설정 분야 목록(정리된 값)으로 처음 만듦. 기억은 비워 둠. 만든 개수
  function seed(categories) {
    if (listIds().length) return 0;
    return syncCategories(categories).written;
  }

  // 설정 화면이 저장한 분야 목록을 파일에 반영: 바뀐 파일만 쓰고, 목록에 없는 프로필은 지움 (git 이력으로 되돌릴 수 있음)
  // 형식이 틀린 파일은 화면 목록에 없으므로 덮어쓰거나 지우지 않고 그대로 둠 (손으로 고친 기억을 잃지 않게)
  function syncCategories(categories) {
    const broken = new Set(listIds().filter((id) => !parseResident(readText(id) ?? '', id).resident));
    const keep = new Set(broken);
    let written = 0;
    let removed = 0;
    categories.filter((category) => category.id !== HUB_LEGACY_CATEGORY).forEach((category, index) => {
      keep.add(category.id);
      if (broken.has(category.id)) return log.warn?.(`[상주 프로필] ${category.id}.md 형식 오류라 설정 저장을 반영하지 않음`);
      const result = write(categoryToResident(category, get(category.id), index + 1));
      if (result.errors.length) log.warn?.(`[상주 프로필] ${category.id} 저장 실패: ${result.errors.join(' / ')}`);
      if (result.written) written += 1;
    });
    for (const id of listIds()) if (!keep.has(id) && remove(id)) removed += 1;
    return { written, removed };
  }

  // 작업이 쓰는 분야 목록: 프로필 → 분야 항목. 기타·허브 기타·지난 허브 대화가 빠졌으면 코드 기본값으로 채움(지운 다른 허브 담당은 채우지 않음), 프로필이 없으면 코드 기본 목록
  function categories() {
    const residents = list();
    const extras = new Map(residents.map((resident) => [resident.id, residentToCategory(resident)]));
    const base = residents.length ? sanitizeCategories(residents.map(residentToCategory), { allHub: false }) : sanitizeCategories();
    return base.map((category) => {
      const extra = extras.get(category.id);
      // sanitizeCategories 가 모르는 프로필 전용 칸(core·memory·shared·models·project·test)을 되붙임
      return extra ? { ...category, core: extra.core, memory: extra.memory, shared: extra.shared, models: extra.models, project: extra.project, test: extra.test } : category;
    });
  }

  return { dir, list, get, write, remove, seed, syncCategories, categories };
}
