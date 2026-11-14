// 헛돌기 감지: 실행 중인 작업이 같은 도구 호출·같은 오류를 되풀이하거나, 오래 진척(파일 수정·체크리스트 변화·추가 지시)이 없는지 판정
// 판정만 하는 순수 함수. 주기 점검·표시·알림은 server/index.js (checkStalls)
import { REREAD_MARKER } from '../shared/reread.js';

export const REPEAT_TOOL_MIN = 4;
export const REPEAT_ERROR_MIN = 3;
// 반복을 셀 최근 도구 호출·오류 수
const RECENT_WINDOW = 12;
const PREVIEW_CHARS = 120;

const preview = (text) => {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS)}…` : flat;
};

// 가장 많이 나온 값과 횟수
function mostFrequent(values) {
  const counts = new Map();
  let best = null;
  for (const value of values) {
    const count = (counts.get(value) ?? 0) + 1;
    counts.set(value, count);
    if (!best || count > best.count) best = { value, count };
  }
  return best;
}

// 오류 문구의 숫자·경로 줄번호 차이는 같은 오류로 봄
const errorKey = (text) => String(text ?? '').slice(0, 300).replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();

// events: 이번 턴(마지막 사용자 지시 뒤)의 기록. progressAt: 마지막 진척 시각(ms). idleMs: 0 이면 시간 기준 끔
// 반환: { kind: 'repeat-tool'|'repeat-error'|'no-progress', text, signature } 또는 null
export function detectStall(events, { now = Date.now(), progressAt = now, idleMs = 0 } = {}) {
  const own = events.filter((event) => !event.source);
  const tools = own.filter((event) => event.kind === 'tool' && typeof event.text === 'string').slice(-RECENT_WINDOW);
  const topTool = mostFrequent(tools.map((event) => event.text));
  if (topTool && topTool.count >= REPEAT_TOOL_MIN) {
    return { kind: 'repeat-tool', text: `같은 도구 호출을 최근 ${tools.length}번 중 ${topTool.count}번 반복했습니다: ${preview(topTool.value)}`, signature: `tool:${topTool.value}:${Math.floor(topTool.count / REPEAT_TOOL_MIN)}` };
  }
  // 같은 범위 재읽기 대체(scripts/reread-hook.js)가 막은 Read 는 오류로 오지만 헛돌기가 아님
  const errors = own.filter((event) => ((event.kind === 'tool_result' && event.isError) || event.kind === 'error') && !String(event.text ?? '').includes(REREAD_MARKER)).slice(-RECENT_WINDOW);
  const topError = mostFrequent(errors.map((event) => errorKey(event.text)));
  if (topError && topError.count >= REPEAT_ERROR_MIN) {
    return { kind: 'repeat-error', text: `같은 오류가 ${topError.count}번 반복됐습니다: ${preview(topError.value)}`, signature: `error:${topError.value}:${Math.floor(topError.count / REPEAT_ERROR_MIN)}` };
  }
  if (idleMs > 0 && now - progressAt >= idleMs) {
    const minutes = Math.round((now - progressAt) / 60_000);
    return { kind: 'no-progress', text: `${minutes}분째 파일 수정·체크리스트 진척이 없습니다`, signature: `idle:${progressAt}` };
  }
  return null;
}
