// 수정 조각(before/after) 줄 맞춤·단어 단위 대비·들여쓰기 안내선 (DiffViewer 의 EditList 가 씀)

// 두 줄 목록의 최장 공통 부분으로 같은 줄·지운 줄·추가한 줄을 순서대로 나열
// 반환: [{ type: 'same'|'del'|'add', before?: 줄 번호(0부터), after?: 줄 번호 }]
// 너무 큰 조각(칸 수 상한 초과)은 맞추지 않고 지운 줄 전체 → 추가한 줄 전체
const ALIGN_MAX_CELLS = 400_000;
export function alignLines(before, after) {
  const n = before.length;
  const m = after.length;
  if (!n || !m || n * m > ALIGN_MAX_CELLS) {
    return [...before.map((_, index) => ({ type: 'del', before: index })), ...after.map((_, index) => ({ type: 'add', after: index }))];
  }
  // lengths[i][j]: before[i..]·after[j..] 의 공통 줄 수
  const lengths = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lengths[i][j] = before[i] === after[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  // 바뀐 구간은 지운 줄을 먼저, 추가한 줄을 뒤에 모음
  let dels = [];
  let adds = [];
  const flush = () => { ops.push(...dels, ...adds); dels = []; adds = []; };
  while (i < n || j < m) {
    if (i < n && j < m && before[i] === after[j]) { flush(); ops.push({ type: 'same', before: i++, after: j++ }); }
    else if (j < m && (i === n || lengths[i][j + 1] >= lengths[i + 1][j])) adds.push({ type: 'add', after: j++ });
    else dels.push({ type: 'del', before: i++ });
  }
  flush();
  return ops;
}

// 바뀐 구간 안에서 지운 줄과 추가한 줄을 순서대로 짝지음 (단어 대비·좌우 보기 한 행)
// 반환: [{ type: 'same'|'change', before?: 줄 번호, after?: 줄 번호 }] — change 는 한쪽만 있을 수 있음
export function pairRows(ops) {
  const rows = [];
  let dels = [];
  let adds = [];
  const flush = () => {
    for (let index = 0; index < Math.max(dels.length, adds.length); index++) rows.push({ type: 'change', before: dels[index]?.before, after: adds[index]?.after });
    dels = []; adds = [];
  };
  for (const op of ops) {
    if (op.type === 'same') { flush(); rows.push(op); }
    else if (op.type === 'del') { if (adds.length) flush(); dels.push(op); }
    else adds.push(op);
  }
  flush();
  return rows;
}

// 단어 단위 대비: 두 줄의 앞뒤 공통 토큰을 빼고 남은 가운데만 바뀐 부분으로 표시
// 반환: { before: [{ text, changed }], after: [...] } 또는 줄 전체가 바뀌어 강조할 의미가 없으면 null
const TOKEN = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;
export function wordDiff(beforeLine, afterLine) {
  const a = beforeLine.match(TOKEN) ?? [];
  const b = afterLine.match(TOKEN) ?? [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  // 공통 부분이 공백뿐이면 줄 전체가 바뀐 것과 같음
  const common = [...a.slice(0, start), ...a.slice(endA)].join('');
  if (!common.trim()) return null;
  const split = (tokens, end) => [
    { text: tokens.slice(0, start).join(''), changed: false },
    { text: tokens.slice(start, end).join(''), changed: true },
    { text: tokens.slice(end).join(''), changed: false },
  ].filter((part) => part.text);
  return { before: split(a, endA), after: split(b, endB) };
}

// 들여쓰기 안내선: 조각 안 줄들의 들여쓰기 단위(탭 1개 또는 가장 작은 공백 수, 2~8칸)
export function indentUnitOf(lines) {
  let unit = 0;
  for (const line of lines) {
    const spaces = line.match(/^ +/)?.[0].length ?? 0;
    if (spaces >= 2 && (!unit || spaces < unit)) unit = spaces;
  }
  return Math.min(Math.max(unit || 4, 2), 8);
}
// 줄 앞 공백을 단위별 조각으로 나눔: { guides: ['    ', ...], rest }
export function splitIndent(line, unit) {
  const lead = line.match(/^[ \t]*/)[0];
  const guides = [];
  let index = 0;
  while (index < lead.length) {
    if (lead[index] === '\t') { guides.push('\t'); index++; continue; }
    const run = lead.slice(index).match(/^ +/)[0];
    if (run.length < unit) { guides.push(run); index += run.length; break; }
    guides.push(run.slice(0, unit));
    index += unit;
  }
  // 단위보다 짧게 남은 공백(정렬용)은 안내선 없이 본문 앞에 붙임
  const partial = guides.length && guides.at(-1) !== '\t' && guides.at(-1).length < unit ? guides.pop() : '';
  return { guides, rest: partial + lead.slice(index) + line.slice(lead.length) };
}

// Codex 지적 위치: 지적 제목이 이 파일 이름을 언급하고 `코드` 조각을 인용하면, 그 조각이 들어 있는 줄
// lines: [{ key, text }] → [{ key, title }]
export function findingLines(findings, filePath, lines) {
  const name = filePath.split('/').at(-1);
  const marks = [];
  for (const finding of findings ?? []) {
    if (!finding.title.includes(name)) continue;
    const snippets = [...finding.title.matchAll(/`([^`]{3,})`/g)].map((match) => match[1].trim()).filter((snippet) => snippet && !snippet.includes(name));
    for (const snippet of snippets) {
      const hit = lines.find((line) => line.text.includes(snippet));
      if (hit) { marks.push({ key: hit.key, title: finding.title }); break; }
    }
  }
  return marks;
}
