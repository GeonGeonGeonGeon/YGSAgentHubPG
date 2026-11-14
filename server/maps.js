// 분야별 시스템 지도 자동 첨부: 프로젝트의 docs/maps/*.md 중 이번 요청과 관련된 지도만 내용째 작업 지시문에 붙이고 나머지는 이름·설명만
// 관련도는 지도 머리말(name·keywords·paths·description) 낱말이 요청·분야·목적 글에 나오는지로 셈 (모델 호출 없음)
import fs from 'node:fs';
import path from 'node:path';

export const MAP_FULL_MAX = 2;
const MAP_TEXT_MAX_CHARS = 14_000;
const MIN_SCORE = 3;
const DESCRIPTION_MAX_CHARS = 90;

// --- 사이 머리말의 key: value 줄
export function readFrontmatter(text) {
  const match = String(text).match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  return Object.fromEntries(match[1].split(/\r?\n/).map((line) => line.match(/^([\w-]+):\s*(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim()]));
}

const splitList = (value) => String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean);

export function readMaps(projectDir) {
  const dir = path.join(projectDir, 'docs', 'maps');
  let names;
  try {
    names = fs.readdirSync(dir).filter((file) => file.endsWith('.md')).sort();
  } catch {
    return [];
  }
  return names.map((file) => {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    const meta = readFrontmatter(text);
    return { name: file.replace(/\.md$/, ''), description: meta.description ?? '', keywords: splitList(meta.keywords), paths: splitList(meta.paths), text };
  });
}

// 요청 글에 나오는 낱말마다 가중치를 더함. keywords 3 · 지도 이름 조각·파일 이름 2 · 설명의 긴 낱말 1
export function scoreMap(map, text) {
  const haystack = String(text).toLowerCase();
  const terms = new Map();
  const add = (term, weight) => {
    const key = term.toLowerCase();
    if (key.length >= 2 && (terms.get(key) ?? 0) < weight) terms.set(key, weight);
  };
  for (const keyword of map.keywords) add(keyword, 3);
  for (const piece of map.name.split(/[-_]/)) if (piece.length >= 3) add(piece, 2);
  for (const filePath of map.paths) {
    const base = path.basename(filePath).replace(/\.\w+$/, '');
    if (base.length >= 4 && base !== 'index') add(base, 2);
  }
  for (const word of map.description.split(/[^A-Za-z]+/)) if (word.length >= 6) add(word, 1);
  // 영문 낱말은 3자 이상 + 낱말 경계로만 (ui 가 build 에 걸리지 않게). 한글은 조사가 붙으므로 부분 일치
  const appears = (term) => (/^[\x20-\x7e]+$/.test(term)
    ? term.length >= 3 && new RegExp(`(^|[^a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(haystack)
    : haystack.includes(term));
  let score = 0;
  for (const [term, weight] of terms) if (appears(term)) score += weight;
  return score;
}

export function selectMaps(maps, text, max = MAP_FULL_MAX) {
  const ranked = maps.map((map) => ({ map, score: scoreMap(map, text) })).sort((a, b) => b.score - a.score);
  const attached = ranked.filter((item) => item.score >= MIN_SCORE).slice(0, max).map((item) => item.map);
  return { attached, listed: maps.filter((map) => !attached.includes(map)) };
}

// 첨부용 요약: 파일별 설명(## Files)·흐름(## Flow) 절을 빼고 머리말·시작 지점(Entry points)·함정(Pitfalls)·그 밖의 절만 남김
// 뺀 절은 지도 파일에서 필요할 때 읽게 함 (매 실행 첨부량을 줄임)
const BRIEF_SKIPPED_SECTIONS = /^(files|flow)\b/i;
export function briefMap(text) {
  const parts = String(text).split(/^(?=## )/m);
  const skipped = parts.filter((part) => part.startsWith('## ') && BRIEF_SKIPPED_SECTIONS.test(part.slice(3)));
  if (!skipped.length) return String(text);
  const names = skipped.map((part) => part.slice(3).split('\n')[0].trim());
  return `${parts.filter((part) => !skipped.includes(part)).join('').trimEnd()}\n\n(생략한 절: ${names.join('·')} — 필요하면 지도 파일에서 그 절만 읽으세요)`;
}

// names 를 주면 고르지 않고 그 지도를 붙임 (시작 때 고른 지도를 지시문을 다시 만들 때도 그대로 쓰기 위해)
// 반환: { text, names } 또는 지도가 없으면 null
export function mapsGuide(projectDir, { text = '', names } = {}) {
  const maps = readMaps(projectDir);
  if (!maps.length) return null;
  const { attached, listed } = names
    ? { attached: maps.filter((map) => names.includes(map.name)), listed: maps.filter((map) => !names.includes(map.name)) }
    : selectMaps(maps, text);
  let budget = MAP_TEXT_MAX_CHARS;
  const bodies = attached.map((map) => {
    const brief = briefMap(map.text);
    const body = brief.length > budget ? `${brief.slice(0, Math.max(0, budget))}\n...(이하 생략, 파일에서 확인)` : brief;
    budget -= body.length;
    return `<system-map name="${map.name}" file="docs/maps/${map.name}.md">\n${body}\n</system-map>`;
  });
  const list = listed.map((map) => `- ${map.name}: ${map.description.slice(0, DESCRIPTION_MAX_CHARS)}`).join('\n');
  return {
    names: attached.map((map) => map.name),
    text: [
      `시스템 지도(docs/maps, 시스템별 구조 요약): ${attached.length ? '이번 요청과 관련 있어 보이는 지도를 아래에 붙였습니다. 코드를 찾기 전에 먼저 보고, 지도가 코드와 다르면 코드를 믿으세요.' : '이번 요청과 뚜렷이 맞는 지도가 없어 이름만 적습니다.'}`,
      ...bodies,
      list && `${attached.length ? '그 밖의 지도(필요하면 docs/maps/<이름>.md 를 읽으세요)' : '지도 목록(필요하면 docs/maps/<이름>.md 를 읽으세요)'}:\n${list}`,
    ].filter(Boolean).join('\n\n'),
  };
}
