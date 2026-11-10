// 커밋 메시지: 앞머리는 항상 `[개발]` 로 고정 (사용자 요청 2026-11-03). 화면 초안(WorkPanel.jsx)과 서버 커밋(server/commit.js·작업 공간 병합) 모두 적용
// 저장소의 최근 커밋 제목(server/commit.js gitStates 의 subjects)에서는 마침표·영문 첫 글자 대소문자만 다수를 따름. AI 를 부르지 않는 규칙 기반
// 한계: 제목 언어는 바꾸지 않음(작업 제목 그대로), 본문 형식·티켓 번호는 보지 않음

export const COMMIT_PREFIX = '[개발]';

const CONVENTIONAL = /^(\w+)(?:\(([^)]+)\))?!?:\s+(.+)$/;
const CONVENTIONAL_TYPES = new Set(['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert']);
const BRACKET = /^\[([^\]]+)\]\s*(.+)$/;
const HANGUL = /[가-힣]/;
const MIN_SAMPLES = 3;

function frequency(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count }));
}

// subjects: 최근 커밋 제목(새 것부터). 표본이 적으면 null (형식 판단 안 함)
export function commitStyleOf(subjects) {
  const list = (subjects ?? []).map((subject) => String(subject).trim()).filter((subject) => subject && !/^(Merge |Revert ")/.test(subject));
  if (list.length < MIN_SAMPLES) return null;
  const half = list.length / 2;
  const conventional = list.map((subject) => subject.match(CONVENTIONAL)).filter((match) => match && CONVENTIONAL_TYPES.has(match[1].toLowerCase()));
  const brackets = list.map((subject) => subject.match(BRACKET)).filter(Boolean);
  const kind = conventional.length >= half ? 'conventional' : brackets.length >= half ? 'bracket' : 'plain';
  const descriptions = kind === 'conventional' ? conventional.map((match) => match[3]) : kind === 'bracket' ? brackets.map((match) => match[2]) : list;
  const latin = descriptions.filter((text) => /^[A-Za-z]/.test(text));
  return {
    kind,
    samples: list.length,
    korean: list.filter((subject) => HANGUL.test(subject)).length >= half,
    period: descriptions.filter((text) => /[.。]$/.test(text)).length > descriptions.length / 2,
    // 영문으로 시작하는 제목이 있을 때만 대소문자를 맞춤 (null 이면 그대로)
    lowerFirst: latin.length ? latin.filter((text) => /^[a-z]/.test(text)).length > latin.length / 2 : null,
    types: frequency(conventional.map((match) => match[1].toLowerCase())),
    scoped: conventional.length > 0 && conventional.filter((match) => match[2]).length >= conventional.length / 2,
    scopes: frequency(conventional.map((match) => match[2]).filter(Boolean)),
    tags: frequency(brackets.map((match) => match[1])),
    example: list[0],
  };
}

// 앞머리가 `[개발]` 이 아니면 붙임 (직접 고친 메시지에서 지웠어도 커밋할 때 다시 붙음)
export function withCommitPrefix(message) {
  const text = String(message ?? '').trim();
  return text.startsWith(COMMIT_PREFIX) ? text : `${COMMIT_PREFIX} ${text}`;
}

// title: 작업 제목. 결과는 `[개발] 제목` (style 이 있으면 마침표·대소문자만 맞춤)
export function draftCommitMessage({ title }, style) {
  const original = String(title ?? '').trim();
  if (!original) return '';
  let text = original;
  if (style) {
    text = text.replace(/[.。]+$/, '');
    if (style.lowerFirst === true && /^[A-Z][a-z]/.test(text)) text = text[0].toLowerCase() + text.slice(1);
    else if (style.lowerFirst === false && /^[a-z]/.test(text)) text = text[0].toUpperCase() + text.slice(1);
    if (style.period) text += '.';
  }
  return withCommitPrefix(text);
}
