// 작업 신호 (통계 화면 `작업 신호`, docs/guide/03-screens.md): 최근 작업 기록에서 모델 호출 없이 셋을 집계
// 1) 코드그래프 활용도: 작업별 Grep·Read(셸 검색·읽기 포함) 대비 codegraph 호출 비율 → CLAUDE.md "codegraph 먼저" 지침 효과 확인
// 2) 반복 지적: Codex·Claude 검토 피드백의 지적을 유형별로 세어 자주 나오는 유형은 정적 검사(린트) 규칙 작업을 제안
// 3) 지도 빈틈: 자주 고쳐지는데 어느 시스템 지도(docs/maps)에도 안 나오는 파일을 폴더별로 모아 지도 초안 작업을 제안
// 제안 작업은 /api/work-signals/task 가 일반 작업으로 만듦 (바로 실행)
import fs from 'node:fs';
import path from 'node:path';
import { findingBlocks } from '../shared/review-findings.js';
import { editsOfEvent, successfulToolEvents } from './changes.js';
import { readMaps } from './maps.js';

const DAY_MS = 24 * 3600 * 1000;
const SESSIONS_SHOWN = 10;
const EXAMPLES_MAX = 4;
const FINDING_MIN_COUNT = 3;
const FINDING_MIN_SESSIONS = 2;
const MAP_GAP_MIN_SESSIONS = 3;
const MAP_GAPS_SHOWN = 8;
const FILES_PER_GAP_MAX = 15;

const ms = (iso) => new Date(iso ?? 0).getTime();
const toSlash = (value) => String(value).replace(/\\/g, '/');

// ── 1) 코드그래프 활용도 ──
const SHELL_CODEGRAPH = /\bcodegraph(?:\.cmd)?\s+(?:query|search|explore|node|callers|callees|impact|context)\b/;
const SHELL_SEARCH = /(?:^|[\s"'|;&(])(?:rg|grep|egrep|findstr|Select-String|sls|ag|ack|git\s+grep)(?=\s)/i;
const SHELL_READ = /(?:^|[\s"'|;&(])(?:cat|type|Get-Content|gc|head|tail|less|more|sed\s+-n|nl)(?=\s)/i;

function shellCommandOf(name, rest) {
  if (name === 'shell') return rest;
  try {
    return JSON.parse(rest).command ?? '';
  } catch {
    return '';
  }
}

// 도구 기록 글 → 'codegraph' | 'search' | 'read' | null
export function classifyToolCall(text) {
  const source = String(text ?? '');
  const space = source.indexOf(' ');
  const name = space === -1 ? source : source.slice(0, space);
  const rest = space === -1 ? '' : source.slice(space + 1);
  if (name.startsWith('mcp__codegraph__') || (name === 'mcp' && /^codegraph[.:]/.test(rest))) return 'codegraph';
  if (name === 'Grep' || name === 'Glob') return 'search';
  if (name === 'Read') return 'read';
  if (name === 'Bash' || name === 'shell' || name === 'PowerShell') {
    const command = shellCommandOf(name, rest);
    if (SHELL_CODEGRAPH.test(command)) return 'codegraph';
    if (SHELL_SEARCH.test(command)) return 'search';
    if (SHELL_READ.test(command)) return 'read';
  }
  return null;
}

const emptyCounts = () => ({ codegraph: 0, search: 0, read: 0 });
export const codegraphRatio = (counts) => {
  const total = counts.codegraph + counts.search + counts.read;
  return total ? counts.codegraph / total : null;
};

export function codegraphUsage(sessions, { from, hasIndex }) {
  const totals = { claude: { ...emptyCounts(), sessions: 0 }, codex: { ...emptyCounts(), sessions: 0 } };
  const byDay = new Map();
  const rows = [];
  for (const session of sessions) {
    const counts = { claude: emptyCounts(), codex: emptyCounts() };
    for (const event of session.events ?? []) {
      if (event.kind !== 'tool' || ms(event.at) < from) continue;
      const kind = classifyToolCall(event.text);
      if (!kind) continue;
      // 검증 AI 기록(source: 'Codex 검증' 등)은 그 AI 몫으로 셈
      const provider = event.source ? (/^claude/i.test(event.source) ? 'claude' : 'codex') : session.provider;
      if (!counts[provider]) continue;
      counts[provider][kind] += 1;
      const day = String(event.at).slice(0, 10);
      const dayCounts = byDay.get(day) ?? emptyCounts();
      dayCounts[kind] += 1;
      byDay.set(day, dayCounts);
    }
    const indexed = hasIndex(session.project ?? session.cwd);
    for (const provider of ['claude', 'codex']) {
      const own = counts[provider];
      if (!own.codegraph && !own.search && !own.read) continue;
      Object.keys(own).forEach((key) => { totals[provider][key] += own[key]; });
      totals[provider].sessions += 1;
      rows.push({ id: session.id, title: session.title, kind: session.kind, provider, indexed, ...own, ratio: codegraphRatio(own) });
    }
  }
  // 색인이 있는 프로젝트에서 검색·읽기를 많이 하고 codegraph 를 적게 쓴 작업부터 (지침이 안 먹힌 곳)
  const lowUse = rows
    .filter((row) => row.indexed && row.search + row.read >= 5)
    .sort((a, b) => (a.ratio ?? 0) - (b.ratio ?? 0) || (b.search + b.read) - (a.search + a.read))
    .slice(0, SESSIONS_SHOWN);
  return {
    totals: Object.fromEntries(Object.entries(totals).map(([provider, value]) => [provider, { ...value, ratio: codegraphRatio(value) }])),
    byDay: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, value]) => ({ day, ...value, ratio: codegraphRatio(value) })),
    lowUse,
    indexedSessions: rows.filter((row) => row.indexed).length,
  };
}

// ── 2) 반복 지적 → 린트 규칙 ──
// 앞쪽이 더 구체적인 유형. 지적 하나는 처음 맞은 유형 하나로만 셈
export const FINDING_CATEGORIES = [
  { id: 'unity-reference', label: 'Unity 참조 미할당·GetComponent 결과 미확인', pattern: /SerializeField|GetComponent|인스펙터|미할당|Missing (?:Script|Reference)/i },
  { id: 'null-check', label: 'null·undefined 미확인', pattern: /\bnull\b|\bundefined\b|NullReference|널 ?체크|null 체크|옵셔널 체이닝|\?\./i },
  { id: 'async', label: 'await 누락·비동기 순서·경쟁 상태', pattern: /\bawait\b|Promise|비동기|경쟁 상태|race condition|순서가 (?:보장|바뀌)|동시에 (?:실행|호출|쓰)/i },
  { id: 'cleanup', label: '구독·타이머·리소스 해제 누락', pattern: /해제|구독 해지|unsubscribe|removeEventListener|clearTimeout|clearInterval|Dispose|OnDestroy|누수|\bleak/i },
  { id: 'error-handling', label: '예외·실패 처리 누락', pattern: /예외|try\s*\/?\s*catch|\bcatch\b|오류 처리|에러 처리|실패(?:를| 시| 때| 처리)|\bthrow/i },
  { id: 'boundary', label: '경계값·빈 값·범위 처리', pattern: /경계|off-by-one|빈 배열|빈 문자열|빈 값|빈 목록|0 ?일 때|음수|범위(?:를|가)? (?:넘|벗어)|인덱스/i },
  { id: 'path', label: '경로 구분자·대소문자·절대 경로', pattern: /경로 구분|역슬래시|백슬래시|path\.sep|대소문자|절대 경로|상대 경로|Windows 경로/i },
  { id: 'hardcode', label: '하드코딩·매직 넘버', pattern: /하드코딩|하드 코딩|매직 넘버|magic number|상수로 (?:빼|분리)/i },
  { id: 'unused', label: '안 쓰는 코드·import·변수', pattern: /사용하지 않는|쓰이지 않는|안 쓰는|미사용|\bunused\b|죽은 코드|dead code/i },
  { id: 'type', label: '타입·형변환·숫자 변환', pattern: /타입|형변환|형 변환|parseInt|Number\(|\bNaN\b|문자열로 비교/i },
  { id: 'duplicate', label: '중복 코드·중복 처리', pattern: /중복/ },
  { id: 'docs', label: '안내서·문서·지도·주석 미갱신', pattern: /안내서|README|docs\/|문서|지도|주석/i },
];

export const categorizeFinding = (text) => FINDING_CATEGORIES.find((category) => category.pattern.test(text)) ?? null;

// 검토 피드백 글: 앞에 붙은 "[Codex 의 검토 피드백]" 줄을 떼고 지적만
const reviewBody = (text) => String(text ?? '').replace(/^\s*\[[^\]\n]*(?:검토 피드백|답변)\]\s*\n/, '');

export function repeatedFindings(sessions, { from }) {
  const groups = new Map();
  let total = 0;
  let uncategorized = 0;
  for (const session of sessions) {
    for (const event of session.events ?? []) {
      if (event.kind !== 'user' || event.relay !== 'answer' || event.relayKind !== 'review' || ms(event.at) < from) continue;
      for (const block of findingBlocks(reviewBody(event.text))) {
        total += 1;
        const category = categorizeFinding(block.text);
        if (!category) {
          uncategorized += 1;
          continue;
        }
        const group = groups.get(category.id) ?? { id: category.id, label: category.label, count: 0, sessionIds: new Set(), projects: new Map(), examples: [] };
        group.count += 1;
        group.sessionIds.add(session.id);
        const project = session.project ?? session.cwd;
        group.projects.set(project, (group.projects.get(project) ?? 0) + 1);
        if (group.examples.length < EXAMPLES_MAX) group.examples.push({ title: block.title, sessionId: session.id, sessionTitle: session.title });
        groups.set(category.id, group);
      }
    }
  }
  const categories = [...groups.values()].sort((a, b) => b.count - a.count).map((group) => ({
    id: group.id,
    label: group.label,
    count: group.count,
    sessions: group.sessionIds.size,
    // 지적이 가장 많이 나온 프로젝트에 린트 규칙 작업을 만듦
    project: [...group.projects.entries()].sort((a, b) => b[1] - a[1])[0][0],
    examples: group.examples,
    suggested: group.count >= FINDING_MIN_COUNT && group.sessionIds.size >= FINDING_MIN_SESSIONS,
  }));
  return { total, uncategorized, categories };
}

export function lintTaskPrompt(category, days) {
  return [
    `허브 작업 신호에서 검토 지적 중 같은 유형이 반복됐습니다. 이 실수를 리뷰 대신 기계가 잡도록 정적 검사 규칙으로 바꾸려 합니다.`,
    `- 유형: ${category.label}`,
    `- 최근 ${days}일 지적 ${category.count}개 · 작업 ${category.sessions}개`,
    `- 지적 예:`,
    ...category.examples.map((example) => `  - ${example.title} (작업: ${example.sessionTitle})`),
    '',
    '1. 이 프로젝트에 이미 있는 검사 도구(ESLint·Roslyn 분석기·.editorconfig·scripts/ 의 검사 스크립트·Unity 에디터 검사·node --test 등)를 먼저 확인하고, 없으면 의존성을 늘리지 않는 가장 가벼운 방법을 고르세요.',
    '2. 위 예 같은 코드를 잡는 규칙을 만들고, 규칙이 실제로 그런 코드를 잡는지와 지금 코드에서 오탐이 얼마나 나는지 확인하세요. 오탐이 많으면 범위를 좁히세요.',
    '3. 규칙을 돌리는 명령과, 허브 작업 끝 자동 확인에 넣을지 여부를 보고하세요.',
    '정적 검사로 잡기 어려운 유형이면 억지로 만들지 말고 이유를 적은 뒤 대신 쓸 방법(테스트·체크리스트 항목·프로젝트 지침 한 줄)을 제안하세요.',
  ].join('\n');
}

// ── 3) 지도 빈틈 → 새 시스템 지도 초안 ──
// 지도에 안 적어도 되는 파일 (문서·테스트·설정·생성물·점으로 시작하는 설정 파일)
const IGNORED_FILE = /(?:^|\/)(?:docs|data|dist|node_modules|workspaces|\.codegraph|\.claude|\.git|Library|Temp|Logs|obj)\/|\.(?:md|txt|log|lock|meta|png|jpe?g|gif|csv)$|\.test\.[cm]?[jt]sx?$|(?:^|\/)package(?:-lock)?\.json$|(?:^|\/)\.[^/]+$/i;

export function mapGaps(sessions, { from, mapsOf }) {
  const projects = new Map();
  for (const session of sessions) {
    const root = session.project ?? session.cwd;
    const workDir = session.cwd ?? root;
    if (!root || !workDir) continue;
    const maps = mapsOf(root);
    // 지도를 쓰는 프로젝트(docs/maps 에 지도가 하나라도 있음)만. 지도가 없는 프로젝트는 전부 빈틈이라 제안이 의미 없음
    if (!maps.length) continue;
    const edited = new Set();
    for (const event of successfulToolEvents(session.events)) {
      if (ms(event.at) < from) continue;
      for (const edit of editsOfEvent(event)) {
        const rel = toSlash(path.relative(workDir, path.resolve(workDir, edit.path)));
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || IGNORED_FILE.test(rel)) continue;
        edited.add(rel);
      }
    }
    if (!edited.size) continue;
    const project = projects.get(root) ?? { root, maps, files: new Map() };
    for (const rel of edited) {
      if (!project.files.has(rel)) project.files.set(rel, new Set());
      project.files.get(rel).add(session.id);
    }
    projects.set(root, project);
  }
  const gaps = [];
  for (const project of projects.values()) {
    const mapText = project.maps.map((map) => toSlash(map.text)).join('\n');
    const listedPaths = new Set(project.maps.flatMap((map) => map.paths.map(toSlash)));
    const byDir = new Map();
    for (const [rel, sessionIds] of project.files) {
      // 지도 글에 경로가 나오거나 paths 에 파일로 적혀 있으면 지도에 있는 것으로 봄 (폴더만 적힌 paths 는 설명이 없어 빈틈)
      if (listedPaths.has(rel) || mapText.includes(rel)) continue;
      const dir = path.posix.dirname(rel);
      const entry = byDir.get(dir) ?? { project: project.root, dir, files: [], sessionIds: new Set() };
      entry.files.push({ file: rel, sessions: sessionIds.size });
      sessionIds.forEach((id) => entry.sessionIds.add(id));
      byDir.set(dir, entry);
    }
    for (const entry of byDir.values()) {
      entry.files.sort((a, b) => b.sessions - a.sessions || a.file.localeCompare(b.file));
      gaps.push({
        key: `${entry.project}::${entry.dir}`,
        project: entry.project,
        dir: entry.dir,
        sessions: entry.sessionIds.size,
        fileCount: entry.files.length,
        files: entry.files.slice(0, FILES_PER_GAP_MAX),
        maps: project.maps.map((map) => map.name),
        // 최상위 폴더는 설정·임시 스크립트가 섞여 시스템 하나로 보기 어려워 목록에만 보이고 제안하지 않음
        suggested: entry.dir !== '.' && entry.sessionIds.size >= MAP_GAP_MIN_SESSIONS,
      });
    }
  }
  return gaps.sort((a, b) => b.sessions - a.sessions || b.fileCount - a.fileCount).slice(0, MAP_GAPS_SHOWN);
}

export function mapTaskPrompt(gap, days) {
  return [
    `허브 작업 신호에서 시스템 지도(docs/maps) 빈틈을 찾았습니다. 아래 파일들은 최근 ${days}일 동안 작업 ${gap.sessions}개에서 고쳐졌지만 어느 지도에도 나오지 않습니다.`,
    `- 폴더: ${gap.dir === '.' ? '(프로젝트 최상위)' : gap.dir} · 파일 ${gap.fileCount}개${gap.fileCount > gap.files.length ? ` (아래는 자주 고친 ${gap.files.length}개)` : ''}`,
    ...gap.files.map((file) => `  - ${file.file} (작업 ${file.sessions}개)`),
    `- 지금 있는 지도: ${gap.maps.join(', ')}`,
    '',
    '1. 파일들을 읽고 역할별로 묶으세요. 기존 지도의 시스템에 속하는 파일은 그 지도의 Files·Flow·Pitfalls 에 넣고, 새 시스템이면 새 지도 초안을 만드세요.',
    '2. 새 지도는 기존 지도와 같은 형식(영어, 머리말 description·keywords·verified·paths, ## Entry points·## Files·## Flow·## Pitfalls)으로 docs/maps/<이름>.md 에 쓰고, 프로젝트 지침(CLAUDE.md)에 지도 목록이 있으면 한 줄 추가하세요. 지도는 .claude/ 에 두지 않습니다.',
    '3. 지도 내용은 코드로 확인한 것만 쓰고, 코드와 맞는 걸 확인한 지도만 `node scripts/map-check.js --stamp <이름>` 으로 기록하세요(스크립트가 있을 때).',
  ].join('\n');
}

// ── 묶음 ──
export function buildWorkSignals(allSessions, { days = 7, now = Date.now(), projectMaps = readMaps } = {}) {
  const from = now - days * DAY_MS;
  const sessions = allSessions.filter((session) => (session.kind === 'single' || session.kind === 'hub') && ms(session.updatedAt ?? session.createdAt) >= from);
  const indexCache = new Map();
  const hasIndex = (dir) => {
    if (!dir) return false;
    if (!indexCache.has(dir)) indexCache.set(dir, fs.existsSync(path.join(dir, '.codegraph')));
    return indexCache.get(dir);
  };
  const mapsCache = new Map();
  const mapsOf = (dir) => {
    if (!mapsCache.has(dir)) mapsCache.set(dir, projectMaps(dir));
    return mapsCache.get(dir);
  };
  return {
    days,
    generatedAt: new Date(now).toISOString(),
    codegraph: codegraphUsage(sessions, { from, hasIndex }),
    findings: repeatedFindings(sessions, { from }),
    mapGaps: mapGaps(sessions, { from, mapsOf }),
  };
}

// 제안 작업 만들기용: kind 'lint' (key = 유형 id) | 'map' (key = 프로젝트::폴더) → { project, title, prompt } 또는 null
export function suggestionTask(report, kind, key) {
  if (kind === 'lint') {
    // 화면 버튼과 같은 기준(suggested)을 넘은 항목만
    const category = report.findings.categories.find((item) => item.id === key && item.suggested);
    return category && { project: category.project, title: `반복 지적 → 린트 규칙: ${category.label}`, prompt: lintTaskPrompt(category, report.days) };
  }
  if (kind === 'map') {
    const gap = report.mapGaps.find((item) => item.key === key && item.suggested);
    return gap ? { project: gap.project, title: `시스템 지도 초안: ${gap.dir === '.' ? '최상위' : gap.dir}`, prompt: mapTaskPrompt(gap, report.days) } : null;
  }
  return null;
}
