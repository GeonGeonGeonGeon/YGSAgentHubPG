// 상주 에이전트 재구성 (YulGangS tasks/pending/resident_reorg_migration.md, F8 포함)
// - 담당 통째 합치기(PLAN.merges): 없어질 담당 → 기본 행선지. 프로필은 행선지에 합치고 삭제
// - 작업 단위 이동(PLAN.moves): 세션 id 별 새 담당. 노트는 from 세션이 이동 표에 있으면 그 담당, 없으면 기본 행선지
// - 프로필 최종 구성(PLAN.profiles): 이름·팀·칸 수정, 새 프로필(create), 목록 순서(order)
// - 담당 id 바꾸기(PLAN.renames): 위 단계를 옛 id 로 계산한 뒤 모든 곳의 id 를 새 id 로 (프로필 파일 이름도)
// 바꾸는 곳: data/sessions/*.json 의 category·guide.category, data/notes.json 의 '프로젝트::분야' 키(합친 뒤 최근 40개),
//            data/settings.json categories(처음 만들 때 쓰는 값), tools/registry.json·tools/*/tool.json 의 category, docs/residents
// 사용: node scripts/migrate-hub-categories.js            → 미리보기 (아무것도 쓰지 않고 바뀔 개수만)
//       node scripts/migrate-hub-categories.js --apply    → 서버(PORT, 기본 4317)를 멈춘 상태에서만 실행. data/ 의 바뀔 파일을 data/backups/ 에 먼저 복사
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createResidentsStore, formatResident, residentsDir } from '../server/residents.js';

export const PLAN = {
  merges: {
    'hub-ui': 'hub-web', 'hub-server': 'hub-docs', 'hub-scripts': 'hub-docs', 'c-9yepej': 'hub-other',
    ui: 'content-party', 'party-ui': 'content-party', packet: 'other', 'combat-hit': 'combat-skill',
  },
  // 추정 단어·코드 출발점까지 행선지에 합칠 담당 (나머지는 작업 단위로 흩어지므로 글 칸만 합침)
  mergeKeywords: ['hub-ui', 'hub-server', 'hub-scripts', 'c-9yepej'],
  moves: {
    'content-party': ['9e07884d-1c78-4649-a447-9a8a28580a8a', '225a243c-4f66-4f8e-a2d3-d45d5d6645f2', 'c5882736-ad69-48ad-8619-33a7b4c648b1',
      'a1771323-6d22-4e5c-a55d-57f778385e5c', '8aa6cb26-6382-430a-8419-ecbe4870265b', 'd8c626b0-944e-4ca9-9901-37ad3b62d261',
      '64c7bd1b-a335-48ad-8279-cd71bbad157b', '99e739d7-204d-4e12-8ffb-af5afd390a1b', '33d66e53-2beb-440f-bb36-9674fd59cdab',
      '39d9ff54-f116-4bb5-9717-2b6a077254e3', '3a0dc3b1-f8cf-4a18-9124-823dad5d5c15', 'eba0fc59-0067-4623-98d4-09cd3dc420aa',
      'f891ccd4-6796-42c6-ae79-a2ba9068467d', 'b2c54be1-c8d1-4212-8dbd-3dc334742b10', 'f81610e9-addc-43fb-81b1-7c76d0725218',
      'f729c7a1-499b-4bcb-a541-78fd45898cab', 'bc0ab0db-daab-4d84-b42f-d973f0fedb9d', '51f3829d-530b-4f69-a9a6-844a71277dc7',
      '0ad8a79c-6d6b-4840-b728-0d0d09f96f35', 'f225be0d-e5f8-415d-816a-32340bf1240f', '015b6fea-1b3c-474f-8809-487d5822f90a',
      'e07c40b7-db39-4ff7-afbc-1f6c5aa35850', 'cf4d21c6-66de-442b-aae0-3d118b96308a', 'b9c3a61e-14c8-4eed-80db-01ac0634444b',
      '77084c94-6290-4fc4-b38c-4a2a4aaee5dc'],
    'c-2y34a0': ['6591d8ec-40f6-428c-a1db-9398b0fedaaf', 'e6ac04e8-39b2-4e17-ba8e-6fb8e6365a57'],
    'combat-skill': ['289fad27-3efc-4030-b7e9-426dfce702e1', '863dabcd-9ac0-4e29-b29e-314adb61a053', 'ea9041c3-385b-4964-b698-ee94a501fea9'],
    'unity-general': ['b6d33caf-534a-43d0-adc6-112ccc17cc17'],
    other: ['71c339db-c5d8-4a38-a5b9-8714a745c4ac', '2afbcb28-0487-4b3c-9868-146c9234c227', '0c733e58-4e3e-4bfa-8f67-a04e1020ecb3',
      'ccc6b924-a1e3-4b83-9811-577f60af366d', '7906e01a-10e9-4c5e-b512-6df7731ea13c', '10e26cd0-62eb-442c-891c-a9a16dc1d44b',
      'eddf2722-99eb-4fb4-91ad-e4e1552610cd'],
  },
  // 의미 없는 id → 읽을 수 있는 id (합치기·이동·프로필 표는 옛 id 로 적음)
  renames: {
    'c-uvrieg': 'content-collect', 'combat-pet': 'content-pet', 'c-2y34a0': 'combat-passive', 'c-0uumrq': 'combat-skilltool',
    'c-e4ozck': 'combat-pvp', 'c-pd4vj0': 'table-gen', 'hub-docs': 'hub-general',
  },
  // 허브 폴더 키에 잘못 붙은 노트: 허브 폴더 '::from' 키 → 허브가 아닌 프로젝트의 '::to' 키 (실제 키에서 찾음)
  noteKeyMoves: [{ from: 'ui', to: 'content-party' }],
  // 최종 구성 (배열 순서 = order). set: 덮어쓸 칸, drop: 쉼표 목록에서 뺄 항목, create: 새 프로필
  profiles: [
    { id: 'content-party', set: { name: '파티 담당', team: '컨텐츠' } },
    { id: 'c-uvrieg' },
    { id: 'combat-pet', set: { team: '컨텐츠' } },
    { id: 'combat-skill', set: { name: '일반스킬 담당' }, drop: { keywords: ['SkillTool'], paths: ['YulGangS/Assets/Tools/SkillTool', 'YulGangS/Assets/Scripts/Formula/CombatCoreNative.cs'] } },
    { id: 'c-2y34a0' },
    { id: 'combat-formula', create: true, set: { name: '대미지계산공식 담당', team: '전투', project: 'YulGangS',
      paths: 'YulGangS/Assets/Scripts/Formula/CombatCoreNative.cs, docs/context/formula_stat_system_context.md', keywords: '대미지,데미지,공식,Formula,CombatCore,스탯' } },
    { id: 'c-0uumrq', set: { team: '전투', paths: 'YulGangS/Assets/Tools/SkillTool', keywords: '스킬툴,SkillTool,AnimationTool,타임라인' } },
    { id: 'c-e4ozck' },
    { id: 'unity-general', create: true, set: { name: '일반 담당', team: '유니티', project: 'YulGangS', keywords: '에디터,빌드,어드레서블,Addressable,에셋' } },
    { id: 'c-pd4vj0' },
    { id: 'other' },
    { id: 'hub-docs', set: { name: '일반 담당' } },
    { id: 'hub-web', set: { name: 'UI 담당' } },
    { id: 'hub-clone-test', create: true, set: { name: '클론테스터 담당', team: '허브', project: '허브', paths: 'tools/unity-clone-test',
      keywords: '클론,clone,ParrelSync,unity-clone-test,클론 테스트' } },
    { id: 'hub-other' },
  ],
};
const CATEGORY_NOTES_MAX = 40; // server/notes.js 와 같은 값

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, data) => {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2));
  fs.renameSync(`${file}.tmp`, file);
};
const exists = (file) => fs.existsSync(file);
const splitList = (value) => String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
// 추정 단어는 ',' 로, 코드 출발점은 ', ' 로 이어 씀 (기존 프로필 모양)
const SEPARATOR = { keywords: ',', paths: ', ' };
const unionList = (key, ...values) => [...new Set(values.flatMap(splitList))].join(SEPARATOR[key]);
const joinText = (...values) => [...new Set(values.map((value) => String(value ?? '').trim()).filter(Boolean))].join('\n');
const normalize = (text) => String(text).replace(/\s+/g, ' ').trim().toLowerCase();
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const emptyResident = (id) => ({ id, name: '', team: '', project: '', order: 0, keywords: '', paths: '', checks: '', test: '', models: {}, template: '', shared: false, intro: '', core: '', memory: '' });

// apply 가 false 면 읽기만 하고 바뀔 내용을 돌려줌. now: 백업 폴더 이름용 시각. plan 의 빠진 칸은 비어 있는 것으로 봄
export function migrateHubCategories({ hubDir, dataDir = path.join(hubDir, 'data'), apply = false, now = new Date(), plan = PLAN }) {
  const { merges = {}, mergeKeywords = [], moves = {}, noteKeyMoves = [], profiles = [], renames = {} } = plan;
  const report = { sessions: [], notes: [], noteCuts: 0, settings: [], tools: [], residents: [], deletes: [], warnings: [], errors: [], backupDir: null };
  const rename = (id) => renames[id] ?? id;
  // 옛 id 의 최종 행선지 (합치기 → id 바꾸기). 바뀌지 않으면 undefined
  const target = (id) => (merges[id] ? rename(merges[id]) : renames[id]);
  const moveOf = new Map(Object.entries(moves).flatMap(([to, ids]) => ids.map((id) => [id, rename(to)])));
  const writes = [];

  // 세션: 이동 표에 있으면 category·guide.category 둘 다 새 담당, 아니면 합쳐지는 담당 값만 기본 행선지로
  const sessionsDir = path.join(dataDir, 'sessions');
  const sessionFiles = exists(sessionsDir) ? fs.readdirSync(sessionsDir).filter((file) => file.endsWith('.json')) : [];
  const projectOf = new Map(); // 세션 id → 노트 키 앞부분 (server/notes.js categoryKeyOf 와 같음)
  const moved = new Set();
  for (const file of sessionFiles) {
    const full = path.join(sessionsDir, file);
    let session;
    try {
      session = readJson(full);
    } catch {
      report.warnings.push(`세션 파일을 읽지 못해 건너뜀: ${file}`);
      continue;
    }
    projectOf.set(session.id, session.project ?? session.cwd);
    const before = `${session.category}/${session.guide?.category ?? '-'}`;
    const to = moveOf.get(session.id);
    if (to) {
      moved.add(session.id);
      session.category = to;
      if (session.guide) session.guide.category = to;
    } else {
      if (target(session.category)) session.category = target(session.category);
      if (target(session.guide?.category)) session.guide.category = target(session.guide.category);
    }
    const after = `${session.category}/${session.guide?.category ?? '-'}`;
    if (before === after) continue;
    report.sessions.push(`${to ? '[작업 단위]' : '[기본]'} ${file} ${before} → ${after}`);
    writes.push({ file: full, backup: true, run: () => writeJson(full, session) });
  }
  for (const id of moveOf.keys()) if (!moved.has(id)) report.warnings.push(`이동 표의 세션이 없음: ${id}`);

  // 분야 노트: 합쳐지는 담당 키의 노트마다 행선지 키를 정하고, 행선지에서 같은 글은 하나만, 시각 순 최근 40개
  const notesFile = path.join(dataDir, 'notes.json');
  if (exists(notesFile)) {
    const notes = readJson(notesFile);
    const splitKey = (key) => [key.slice(0, key.lastIndexOf('::')), key.slice(key.lastIndexOf('::') + 2)];
    // id 만 바뀌는 키는 먼저 새 키로 옮겨 둠 (아래 합치기에서 '기존' 노트로 셈)
    let renamed = 0;
    for (const key of Object.keys(notes.categories ?? {})) {
      const [prefix, from] = splitKey(key);
      if (!key.includes('::') || merges[from] || !renames[from]) continue;
      const toKey = `${prefix}::${renames[from]}`;
      if (notes.categories[toKey]) {
        report.errors.push(`노트 키 ${toKey} 가 이미 있어 ${key} 를 옮기지 못함`);
        continue;
      }
      report.notes.push(`${key} (${notes.categories[key].length}개) → ::${renames[from]} 로 이름 바꿈`);
      notes.categories[toKey] = notes.categories[key];
      delete notes.categories[key];
      renamed += 1;
    }
    const keys = Object.keys(notes.categories ?? {});
    const incoming = new Map(); // 행선지 키 → 들어올 노트
    const sources = new Map(); // 행선지 키 → 출처 설명
    for (const key of keys) {
      const [prefix, from] = splitKey(key);
      if (!key.includes('::') || !merges[from]) continue;
      let fallback = `${prefix}::${target(from)}`;
      const keyMove = noteKeyMoves.find((rule) => rule.from === from && samePath(prefix, hubDir));
      if (keyMove) {
        const to = rename(keyMove.to);
        const found = keys.filter((other) => other.endsWith(`::${to}`) && !samePath(splitKey(other)[0], hubDir));
        if (found.length !== 1) report.errors.push(`${key} 를 옮길 '::${to}' 키를 하나로 정하지 못함 (${found.length}개)`);
        else fallback = found[0];
      }
      for (const note of notes.categories[key]) {
        const toKey = moveOf.has(note.from) ? `${projectOf.get(note.from) ?? prefix}::${moveOf.get(note.from)}` : fallback;
        if (!incoming.has(toKey)) incoming.set(toKey, []);
        incoming.get(toKey).push(note);
        sources.set(toKey, { ...sources.get(toKey), [key]: (sources.get(toKey)?.[key] ?? 0) + 1 });
      }
      report.notes.push(`${key} (${notes.categories[key].length}개) 키 삭제`);
      delete notes.categories[key];
    }
    for (const [toKey, list] of incoming) {
      const existing = notes.categories[toKey] ?? [];
      const seen = new Set();
      const merged = [...existing, ...list]
        .filter((note) => !seen.has(normalize(note.text)) && seen.add(normalize(note.text)))
        .sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')));
      const kept = merged.slice(-CATEGORY_NOTES_MAX);
      const cut = merged.length - kept.length;
      const cutExisting = merged.slice(0, cut).filter((note) => existing.includes(note)).length;
      report.noteCuts += cut;
      const from = Object.entries(sources.get(toKey)).map(([key, count]) => `${path.basename(key.slice(0, key.lastIndexOf('::')))}::${key.slice(key.lastIndexOf('::') + 2)} ${count}`).join(', ');
      report.notes.push(`${toKey}: 기존 ${existing.length} + 들어옴 ${list.length}(${from}) → ${kept.length}개${cut ? `, 잘림 ${cut}(기존 ${cutExisting}·들어옴 ${cut - cutExisting})` : ''}${merged.length < existing.length + list.length ? `, 중복 ${existing.length + list.length - merged.length}` : ''}`);
      notes.categories[toKey] = kept;
    }
    if (incoming.size || renamed) writes.push({ file: notesFile, backup: true, run: () => writeJson(notesFile, notes) });
  }

  // 설정 categories (프로필 폴더가 비었을 때 처음 만드는 데만 씀): 합쳐진 분야 항목을 빼고 id 를 바꿈
  const settingsFile = path.join(dataDir, 'settings.json');
  if (exists(settingsFile)) {
    const settings = readJson(settingsFile);
    const removed = (settings.categories ?? []).filter((category) => merges[category.id]);
    const renamedIds = (settings.categories ?? []).filter((category) => renames[category.id]);
    if (removed.length || renamedIds.length) {
      report.settings.push(...removed.map((category) => `settings.json categories 에서 ${category.id} 뺌`));
      report.settings.push(...renamedIds.map((category) => `settings.json categories ${category.id} → ${renames[category.id]}`));
      settings.categories = settings.categories.filter((category) => !merges[category.id]).map((category) => ({ ...category, id: rename(category.id) }));
      writes.push({ file: settingsFile, backup: true, run: () => writeJson(settingsFile, settings) });
    }
  }

  // 툴 등록부 (git 이력이 있어 백업하지 않음): 기본 행선지·새 id 로
  const registryFile = path.join(hubDir, 'tools', 'registry.json');
  if (exists(registryFile)) {
    const registry = readJson(registryFile);
    const movedTools = (registry.tools ?? []).filter((tool) => target(tool.category));
    if (movedTools.length) {
      report.tools.push(...movedTools.map((tool) => `registry.json ${tool.name} ${tool.category}→${target(tool.category)}`));
      for (const tool of movedTools) tool.category = target(tool.category);
      writes.push({ file: registryFile, run: () => writeJson(registryFile, registry) });
    }
  }
  const toolsDir = path.join(hubDir, 'tools');
  const toolDirs = exists(toolsDir) ? fs.readdirSync(toolsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()) : [];
  for (const entry of toolDirs) {
    const toolFile = path.join(toolsDir, entry.name, 'tool.json');
    if (!exists(toolFile)) continue;
    const tool = readJson(toolFile);
    if (!target(tool.category)) continue;
    report.tools.push(`${entry.name}/tool.json ${tool.category}→${target(tool.category)}`);
    tool.category = target(tool.category);
    writes.push({ file: toolFile, run: () => writeJson(toolFile, tool) });
  }

  // 상주 프로필: 메모리에서 합치기 → 최종 구성 수정 → 바뀐 파일만 쓰고 합쳐진 파일 삭제
  const residents = createResidentsStore(residentsDir(hubDir), { log: { warn: (text) => report.warnings.push(text) } });
  const involved = new Set([...Object.keys(merges), ...Object.values(merges), ...Object.keys(renames), ...Object.values(renames), ...profiles.map((profile) => profile.id)]);
  // 형식이 틀린 프로필은 get() 이 null 이라 없는 것과 구분되지 않음: 파일이 있는데 못 읽으면 덮어쓰거나 지우지 않고 전체 적용을 막음
  const broken = [...involved].filter((id) => exists(path.join(residents.dir, `${id}.md`)) && !residents.get(id));
  report.errors.push(...broken.map((id) => `docs/residents/${id}.md 형식 오류 — 고친 뒤 다시 실행하세요`));
  const original = new Map();
  const current = new Map();
  for (const id of involved) {
    const resident = residents.get(id);
    if (!resident) continue;
    original.set(id, resident);
    current.set(id, { ...resident });
  }
  const removes = [];
  for (const [from, to] of Object.entries(merges)) {
    const source = current.get(from);
    if (!source) continue;
    const existing = current.get(to);
    const withKeywords = mergeKeywords.includes(from);
    if (!existing) {
      if (!profiles.some((profile) => profile.id === to && profile.create)) report.warnings.push(`${from} 의 행선지 프로필 ${to} 가 없어 ${from} 내용으로 만듦`);
    }
    const base = existing ?? (withKeywords ? { ...source, id: to } : emptyResident(to));
    current.set(to, {
      ...base,
      keywords: withKeywords ? unionList('keywords', base.keywords, source.keywords) : base.keywords,
      paths: withKeywords ? unionList('paths', base.paths, source.paths) : base.paths,
      checks: joinText(base.checks, source.checks), intro: joinText(base.intro, source.intro), core: joinText(base.core, source.core), memory: joinText(base.memory, source.memory),
    });
    removes.push(from);
    current.delete(from);
    report.deletes.push(`docs/residents/${from}.md → ${rename(to)} (${withKeywords ? '추정 단어·코드 출발점·글 합침' : '글 칸만 합침'}, 기억 ${source.memory ? `${source.memory.length}자` : '비어 있음'})`);
  }
  profiles.forEach((profile, index) => {
    const base = current.get(profile.id);
    if (!base && !profile.create) return report.warnings.push(`최종 구성의 ${profile.id}.md 가 없음 (create 아님)`);
    if (base && profile.create && original.has(profile.id)) report.warnings.push(`새로 만들 ${profile.id}.md 가 이미 있어 수정으로 처리`);
    const next = { ...(base ?? emptyResident(profile.id)), ...profile.set, order: index + 1 };
    for (const [key, items] of Object.entries(profile.drop ?? {})) next[key] = splitList(next[key]).filter((item) => !items.includes(item)).join(SEPARATOR[key]);
    current.set(profile.id, next);
  });
  for (const resident of residents.list()) {
    if (!current.has(resident.id) && !removes.includes(resident.id)) report.warnings.push(`최종 구성에 없는 프로필 ${resident.id}.md (그대로 둠)`);
  }
  for (const [id, edited] of current) {
    const newId = rename(id);
    const resident = { ...edited, id: newId };
    if (newId !== id) {
      if (original.has(newId) && !removes.includes(newId)) {
        report.errors.push(`docs/residents/${newId}.md 가 이미 있어 ${id} 의 id 를 바꾸지 못함`);
        continue;
      }
      report.residents.push(`이름 바꿈 ${id}.md → ${newId}.md`);
      removes.push(id);
    }
    const before = original.get(id) && { ...original.get(id), id: newId };
    const same = before && formatResident(before) === formatResident(resident);
    if (same && newId === id) continue;
    const changed = before ? Object.keys(resident).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(resident[key])) : [];
    if (!same) report.residents.push(before ? `수정 ${newId}.md: ${changed.map((key) => (key === 'order' ? `order ${before.order}→${resident.order}` : `${key}=${resident[key]}`)).join(' | ')}` : `생성 ${newId}.md: ${resident.name} (${resident.team}/${resident.project})`);
    writes.push({ run: () => {
      const result = residents.write(resident);
      if (result.errors.length) throw new Error(`${newId}.md 저장 실패: ${result.errors.join(' / ')}`);
      report.warnings.push(...result.warnings.map((warning) => `${newId}.md: ${warning}`));
    } });
  }
  // 삭제(합쳐진 파일·id 를 바꾼 옛 파일)는 모든 쓰기 뒤 (새 파일 저장이 실패하면 원본이 남게)
  for (const id of removes) writes.push({ run: () => residents.remove(id) });

  // 오류가 있으면 아무것도 쓰지 않음 (세션만 옮겨지고 프로필이 남는 반쪽 적용을 막음)
  if (!apply || report.errors.length) return report;
  const backups = writes.filter((write) => write.backup);
  if (backups.length) {
    report.backupDir = path.join(dataDir, 'backups', `hub-categories-${now.toISOString().replace(/[:.]/g, '-')}`);
    for (const { file } of backups) {
      const copy = path.join(report.backupDir, path.relative(dataDir, file));
      fs.mkdirSync(path.dirname(copy), { recursive: true });
      fs.copyFileSync(file, copy);
    }
  }
  for (const write of writes) write.run();
  return report;
}

// 서버가 켜져 있으면 세션·노트를 메모리에서 다시 덮어쓰므로 멈춘 뒤에만 적용
const portOpen = (port) => new Promise((resolve) => {
  const socket = net.connect({ host: '127.0.0.1', port });
  socket.once('connect', () => { socket.destroy(); resolve(true); });
  socket.once('error', () => resolve(false));
});

async function main() {
  const apply = process.argv.includes('--apply');
  const port = Number(process.env.PORT) || 4317;
  if (apply && await portOpen(port)) {
    console.error(`허브 서버가 켜져 있습니다 (127.0.0.1:${port}). 서버를 멈춘 뒤 다시 실행하세요.`);
    process.exit(1);
  }
  const hubDir = fileURLToPath(new URL('..', import.meta.url));
  const report = migrateHubCategories({ hubDir, apply });
  if (report.errors.length) process.exitCode = 1;
  console.log(report.errors.length ? '오류가 있어 아무것도 쓰지 않았습니다.' : apply ? '적용했습니다.' : '미리보기입니다 (아무것도 쓰지 않음). 적용하려면 서버를 멈추고 --apply 를 붙이세요.');
  const byTable = report.sessions.filter((item) => item.startsWith('[작업 단위]')).length;
  console.log(`요약: 세션 ${report.sessions.length}개 (작업 단위 ${byTable}, 기본 행선지 ${report.sessions.length - byTable}) · 노트 잘림 ${report.noteCuts}개 · 프로필 생성/수정 ${report.residents.length}개 · 삭제 ${report.deletes.length}개 · id 바꿈 ${report.residents.filter((item) => item.startsWith('이름 바꿈')).length}개`);
  const sections = [['세션', report.sessions], ['분야 노트', report.notes], ['설정', report.settings], ['툴 등록부', report.tools], ['상주 프로필 생성·수정', report.residents], ['상주 프로필 삭제', report.deletes], ['경고', report.warnings], ['오류', report.errors]];
  const verbose = process.argv.includes('--all');
  for (const [title, items] of sections) {
    console.log(`\n${title}: ${items.length}건`);
    const limit = title === '세션' && !verbose ? 10 : 200;
    for (const item of items.slice(0, limit)) console.log(`  - ${item}`);
    if (items.length > limit) console.log(`  … 외 ${items.length - limit}건 (--all 로 전부)`);
  }
  if (report.noteCuts) console.log(`\n잘린 노트 ${report.noteCuts}개는 --apply 때 data/backups/ 의 notes.json 사본에 남습니다.`);
  if (report.backupDir) console.log(`\n백업: ${report.backupDir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
