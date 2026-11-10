// 같은 범위 재읽기 대체: 이번 대화에서 이미 읽었고 그 뒤 바뀌지 않은 파일 범위를 다시 Read 하면 내용 대신 "앞서 읽음" 안내로 바꿈
// (scripts/reread-hook.js 가 쓰는 판정. 상태는 허브 작업마다 파일 하나, docs/guide/05-permissions.md `같은 범위 재읽기 대체`)
// 안내를 받고도 같은 범위를 한 번 더 읽으면(맥락 압축으로 앞 내용이 사라졌거나 서브에이전트처럼 앞 기록이 없는 경우) 그대로 읽게 함

export const READ_DEFAULT_LIMIT = 2000;
// 안내 문구의 첫머리 (헛돌기 감지 server/stall.js 가 이 안내로 막힌 Read 를 오류 반복으로 세지 않게)
export const REREAD_MARKER = '앞서 읽음:';

// Read 입력 → 읽을 줄 범위 [start, end). pages(PDF) 는 범위 대신 그 값으로 구분
export function readRange(input) {
  const start = Math.max(1, Number(input?.offset) || 1);
  const limit = Number(input?.limit) > 0 ? Number(input.limit) : READ_DEFAULT_LIMIT;
  return { start, end: start + limit, pages: input?.pages ? String(input.pages) : '' };
}

const sameFile = (record, stat) => record.mtimeMs === stat.mtimeMs && record.size === stat.size;
const covers = (record, range) => record.pages === range.pages && record.start <= range.start && record.end >= range.end;
const rangeKey = (filePath, range) => `${filePath}|${range.start}|${range.end}|${range.pages}`;

// state: { conversation, reads: { 경로: [기록] }, warned: { 범위 키: true }, replaced }
// conversation: CLI 대화 id + 에이전트 id (새 대화·서브에이전트는 앞 기록이 없으므로 따로 셈)
// stat: 지금 파일의 { mtimeMs, size } (없으면 null → 판정 없이 읽게 함)
// → { deny: 안내로 바꿀지, state: 새 상태, previous: 겹친 앞 기록 }
export function decideRead(state, { conversation, filePath, range, stat, now = Date.now() }) {
  let next = state && state.conversation === conversation ? state : { conversation, reads: {}, warned: {}, replaced: state?.replaced ?? 0 };
  if (!stat) return { deny: false, state: next };
  const key = rangeKey(filePath, range);
  const records = (next.reads[filePath] ?? []).filter((record) => sameFile(record, stat));
  const previous = records.find((record) => covers(record, range));
  if (previous && !next.warned[key]) {
    return { deny: true, previous, state: { ...next, warned: { ...next.warned, [key]: true }, replaced: (next.replaced ?? 0) + 1 } };
  }
  // 읽게 함: 기록을 남기고(바뀐 파일의 옛 기록은 버림) 이 범위의 안내 표시를 지움
  const { [key]: _drop, ...warned } = next.warned;
  next = { ...next, warned, reads: { ...next.reads, [filePath]: [...records.filter((record) => !covers(range, record)), { ...range, mtimeMs: stat.mtimeMs, size: stat.size, at: now }].slice(-20) } };
  return { deny: false, state: next };
}

export function rereadReason(filePath, previous, range) {
  const lines = previous.pages ? `페이지 ${previous.pages}` : `${previous.start}~${previous.end - 1}줄`;
  return `${REREAD_MARKER} ${filePath} 의 이 범위(${range.pages ? `페이지 ${range.pages}` : `${range.start}~${range.end - 1}줄`})는 이번 대화에서 이미 읽은 범위(${lines})에 들어 있고 그 뒤 파일이 바뀌지 않았습니다. 앞의 읽기 결과를 그대로 참고하세요. 앞 내용이 맥락에 없어 정말 다시 필요하면 같은 Read 를 한 번 더 호출하면 읽힙니다.`;
}
