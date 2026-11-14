// 검증 요청에 붙이는 변경 조각을 줄임 (Codex 작업 검증·허브 자동 검토, server/index.js editSnippets)
// - 같은 파일을 이어서 고친 수정은 순수 변화(처음 → 마지막) 하나로 합침 (되돌린 수정은 빠짐)
// - 수정 앞뒤에서 같은 줄은 빼고 주변 한 줄만 남김 (Edit 의 old_string 에 딸려 온 문맥 줄)
// - 들여쓰기·줄 끝 공백·빈 줄만 바뀐 수정, 줄 순서만 바뀐 수정, 자동 생성·직렬화 파일은 내용 없이 이름만 접어 둠
// - CSV·TSV 는 줄 diff 대신 행 키(첫 열)·열 이름·전후 값 요약 (키가 겹치거나 비면 줄 diff)

const GENERATED_PATTERNS = [
  /\.meta$/i,
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock|composer\.lock|packages\.lock\.json)$/i,
  /\.min\.(js|css)$/i,
  /\.map$/i,
  /(^|\/)(dist|build|obj|bin|Library|Temp|node_modules)\//i,
  /\.(designer|g|generated)\.cs$/i,
  /\.(prefab|unity|asset|mat|anim|controller|overrideController|physicMaterial|lighting|spriteatlas)$/i,
];
export const isGeneratedPath = (filePath) => GENERATED_PATTERNS.some((pattern) => pattern.test(String(filePath).replace(/\\/g, '/')));

const CONTEXT_LINES = 1;
const PIECE_MAX_CHARS = 2500;

// edits: [{ path, before, after }] 시각순. 같은 파일의 앞선 수정 결과 안을 다시 고친 수정은 앞 수정에 합침
export function mergeEditChains(edits) {
  const merged = [];
  for (const edit of edits) {
    const last = merged.findLast((candidate) => candidate.path === edit.path);
    const base = last?.after;
    // 고친 부분이 앞 수정 결과 안에 한 번만 있을 때만 (어디를 고쳤는지 확실할 때)
    if (typeof base === 'string' && edit.before && edit.after !== undefined && base.indexOf(edit.before) !== -1 && base.indexOf(edit.before) === base.lastIndexOf(edit.before)) {
      last.after = base.replace(edit.before, () => edit.after);
      continue;
    }
    merged.push({ ...edit });
  }
  return merged.filter((edit) => edit.before !== edit.after);
}

// 들여쓰기가 뜻을 바꾸는 파일은 줄 끝 공백·빈 줄만 무시 (그 밖은 줄 앞 들여쓰기도 무시). 줄 안의 공백(문자열 값 등)은 항상 비교
const INDENT_SENSITIVE = /(\.(py|ya?ml|mk|haml|pug|coffee)|(^|\/)Makefile)$/i;
const lineKeys = (text, filePath) => text.split('\n')
  .map((line) => (INDENT_SENSITIVE.test(String(filePath).replace(/\\/g, '/')) ? line.trimEnd() : line.trim()))
  .filter(Boolean);
const sameIgnoringLayout = (before, after, filePath) => lineKeys(before, filePath).join('\n') === lineKeys(after, filePath).join('\n');
const sameLinesReordered = (before, after, filePath) => lineKeys(before, filePath).sort().join('\n') === lineKeys(after, filePath).sort().join('\n');

// 공통 앞뒤 줄을 빼고 주변 CONTEXT_LINES 줄만 남긴 −/+ 본문
export function trimmedDiff(before = '', after = '') {
  const a = before ? before.split('\n') : [];
  const b = after ? after.split('\n') : [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
  const from = Math.max(0, start - CONTEXT_LINES);
  const tail = b.slice(endB, Math.min(b.length, endB + CONTEXT_LINES));
  return [
    ...(from > 0 ? ['  …'] : []),
    ...a.slice(from, start).map((line) => `  ${line}`),
    ...a.slice(start, endA).map((line) => `- ${line}`),
    ...b.slice(start, endB).map((line) => `+ ${line}`),
    ...tail.map((line) => `  ${line}`),
    ...(endB + CONTEXT_LINES < b.length ? ['  …'] : []),
  ].join('\n');
}

// ── CSV 표 변경: 줄 diff 대신 행 키(첫 열)·열 이름·전후 값으로 요약 ──
const CSV_PATH = /\.(csv|tsv)$/i;
const CSV_ROWS_MAX = 40;
const CSV_CELLS_PER_ROW = 6;
const CSV_VALUE_MAX = 60;

// 따옴표("..", "" 는 따옴표 한 글자)를 지키며 한 줄을 칸으로 나눔. 칸 안 줄바꿈은 다루지 않음
export function splitCsvLine(line, separator = ',') {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') { cell += '"'; i += 1; } else if (char === '"') quoted = false; else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === separator) { cells.push(cell); cell = ''; } else cell += char;
  }
  cells.push(cell);
  return cells;
}

// 키(첫 열)가 겹치거나 비면 행을 맞출 수 없어 null (호출 쪽이 줄 diff 로 대신함)
function csvRows(text, separator) {
  const rows = new Map();
  for (const line of String(text).split('\n').map((row) => row.replace(/\r$/, '')).filter((row) => row.trim())) {
    const cells = splitCsvLine(line, separator);
    if (!cells[0] || rows.has(cells[0])) return null;
    rows.set(cells[0], cells);
  }
  return rows;
}

// header: 열 이름 배열(파일 첫 줄, 모르면 null → "열 N"). 반환: 요약 본문 또는 null(요약 불가)
export function csvChangeSummary(before = '', after = '', { separator = ',', header = null } = {}) {
  const a = csvRows(before, separator);
  const b = csvRows(after, separator);
  if (!a || !b) return null;
  const clip = (value) => (value.length > CSV_VALUE_MAX ? `${value.slice(0, CSV_VALUE_MAX)}…` : value);
  const columnName = (index) => header?.[index] || `열 ${index + 1}`;
  const lines = [];
  for (const [key, cells] of b) {
    const old = a.get(key);
    if (!old) {
      const values = cells.slice(1, 1 + CSV_CELLS_PER_ROW).map((value, index) => `${columnName(index + 1)}=${clip(value)}`);
      lines.push(`+ ${clip(key)}: ${values.join(' | ')}${cells.length > 1 + CSV_CELLS_PER_ROW ? ' | …' : ''}`);
      continue;
    }
    const changed = [];
    for (let i = 1; i < Math.max(old.length, cells.length); i += 1) {
      if ((old[i] ?? '') !== (cells[i] ?? '')) changed.push(`${columnName(i)}: ${clip(old[i] ?? '')} → ${clip(cells[i] ?? '')}`);
    }
    if (changed.length) lines.push(`~ ${clip(key)}: ${changed.slice(0, CSV_CELLS_PER_ROW).join(', ')}${changed.length > CSV_CELLS_PER_ROW ? `, …외 ${changed.length - CSV_CELLS_PER_ROW}칸` : ''}`);
  }
  for (const key of a.keys()) if (!b.has(key)) lines.push(`- ${clip(key)}`);
  if (!lines.length) return null;
  const shown = lines.slice(0, CSV_ROWS_MAX);
  if (lines.length > shown.length) shown.push(`…외 ${lines.length - shown.length}행`);
  return `(표 행 요약: 키=첫 열, + 추가(열=값) · ~ 바뀐 칸 이전 → 이후 · - 삭제)\n${shown.join('\n')}`;
}

// 반환: 검증 요청에 넣을 본문 (없으면 ''). heading: 첫 줄 제목
// csvHeader(path): CSV 의 열 이름 배열을 돌려주는 함수(선택). 수정 조각에는 머리 줄이 없을 수 있어 파일에서 읽음
export function compactEditSnippets(edits, maxChars, { heading = '변경 조각', csvHeader } = {}) {
  const folded = { whitespace: new Set(), moved: new Set(), generated: new Set(), omitted: new Set() };
  let body = '';
  for (const edit of mergeEditChains(edits.filter((edit) => edit.before !== undefined || edit.after !== undefined))) {
    if (isGeneratedPath(edit.path)) { folded.generated.add(edit.path); continue; }
    const before = edit.before ?? '';
    const after = edit.after ?? '';
    if (before && after && sameIgnoringLayout(before, after, edit.path)) { folded.whitespace.add(edit.path); continue; }
    if (before && after && sameLinesReordered(before, after, edit.path)) { folded.moved.add(edit.path); continue; }
    const separator = /\.tsv$/i.test(edit.path) ? '\t' : ',';
    let diff = (CSV_PATH.test(edit.path) && csvChangeSummary(before, after, { separator, header: csvHeader?.(edit.path, separator) ?? null })) || trimmedDiff(before, after);
    if (diff.length > PIECE_MAX_CHARS) diff = `${diff.slice(0, PIECE_MAX_CHARS)}\n  …(이 조각 이하 생략)`;
    const piece = `### ${edit.path}\n${diff}\n`;
    if (body.length + piece.length > maxChars) { folded.omitted.add(edit.path); continue; }
    body += piece;
  }
  const list = (set) => [...set].join(', ');
  const notes = [
    folded.whitespace.size && `공백·줄바꿈만 바뀜: ${list(folded.whitespace)}`,
    folded.moved.size && `줄 순서만 바뀜: ${list(folded.moved)}`,
    folded.generated.size && `자동 생성·직렬화 파일(내용 생략): ${list(folded.generated)}`,
    folded.omitted.size && `길이 상한으로 조각 생략(파일에서 확인): ${list(folded.omitted)}`,
  ].filter(Boolean);
  if (!body && !notes.length) return '';
  return [
    body && `${heading} (- 지운 줄, + 넣은 줄, 앞 공백 두 칸은 주변 줄):\n${body}`,
    notes.length && `접은 변경:\n${notes.map((note) => `- ${note}`).join('\n')}`,
  ].filter(Boolean).join('\n');
}
