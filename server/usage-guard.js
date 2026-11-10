// 사용량 한도와 연동한 실행 제어 (README 4장 `대기열과 동시 실행`)
// - usageHold: Claude 5시간·주간 사용률이 기준(설정 usageHoldPercent, 0 이면 끔) 이상이면 대기 작업 시작을 리셋 시각까지 보류
// - limitFailure: 실패한 턴이 사용량 한도 때문인지 판별하고, 다시 시도할 시각을 정함 (index.js 가 자동 재시도 예약)
const WINDOWS = [['fiveHour', '5시간'], ['sevenDay', '주간']];
// 사용률은 리셋 전까지 줄지 않으므로 오래된 측정값도 리셋 시각 전이면 유효한 하한값
export function usageHold(claudeUsage, percent, now = Date.now()) {
  if (!percent || !claudeUsage) return null;
  let hold = null;
  for (const [key, label] of WINDOWS) {
    const usageWindow = claudeUsage[key];
    const resetsAt = Date.parse(usageWindow?.resetsAt ?? '');
    if (!(resetsAt > now) || !(usageWindow.usedPercent >= percent)) continue;
    // 두 한도가 모두 찼으면 늦게 풀리는 쪽까지 보류
    if (!hold || resetsAt > Date.parse(hold.resetsAt)) {
      hold = { provider: 'claude', window: label, usedPercent: Math.round(Math.min(100, usageWindow.usedPercent)), resetsAt: usageWindow.resetsAt };
    }
  }
  return hold;
}

export const holdText = (hold) => `Claude ${hold.window} 사용량 ${hold.usedPercent}% (기준 이상)라 한도가 풀리는 ${new Date(hold.resetsAt).toLocaleString('ko-KR', { hour12: false })} 까지 대기 작업 시작을 보류합니다`;

// CLI 버전마다 문구가 달라 넓게 봄: "Claude AI usage limit reached|<epoch>", "You've hit your limit · resets 3pm", "5-hour limit reached" 등
const LIMIT_TEXT = /usage limit|limit reached|hit your (?:usage )?limit|limit (?:will )?resets?|(?:5-hour|weekly|session) limit|rate[_ ]limit(?:ed)?|사용량 한도/i;
// 한도에 걸렸을 때 다시 시도하는 최대 횟수 (같은 지시 기준)
export const LIMIT_RETRY_MAX = 3;
// 리셋 시각을 모를 때 다시 시도할 간격, 리셋 직후 여유
const UNKNOWN_RESET_DELAY_MS = 30 * 60_000;
const AFTER_RESET_MS = 2 * 60_000;

// events: 실패한 턴의 기록. 한도 실패면 { resetsAt(다시 시도할 시각 ISO), reason }, 아니면 null
// claudeUsage: 최근 사용량 (실행 중 rate_limit_event 로 갱신된 값). 다 쓴 한도의 리셋 시각을 우선 사용
export function limitFailure(events, claudeUsage, now = Date.now()) {
  const failure = events.findLast((event) => (event.kind === 'error' || (event.kind === 'result' && event.isError))
    && typeof event.text === 'string' && LIMIT_TEXT.test(event.text));
  if (!failure) return null;
  const epoch = /limit reached\|(\d{10})/i.exec(failure.text);
  const fromUsage = WINDOWS
    .map(([key]) => claudeUsage?.[key])
    .filter((usageWindow) => usageWindow?.usedPercent >= 95 && Date.parse(usageWindow.resetsAt) > now)
    .map((usageWindow) => Date.parse(usageWindow.resetsAt));
  const resetAt = epoch ? Number(epoch[1]) * 1000 : fromUsage.length ? Math.max(...fromUsage) : null;
  const at = resetAt && resetAt > now ? resetAt + AFTER_RESET_MS : now + UNKNOWN_RESET_DELAY_MS;
  return { resetsAt: new Date(at).toISOString(), reason: failure.text.split('\n')[0].slice(0, 200) };
}
