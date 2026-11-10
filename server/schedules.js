// 예약·반복 작업: 설정 schedules 의 요일·시각이 되면 새 작업을 대기열에 넣음 (README 4장 `예약 작업`)
// 마지막 실행 날짜는 설정과 따로 data/schedule-state.json 에 둠 (화면이 옛 설정을 통째로 저장해도 같은 날 다시 돌지 않게)
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const STATE_FILE = fileURLToPath(new URL('../data/schedule-state.json', import.meta.url));
const CHECK_INTERVAL_MS = 30_000;
// 서버가 꺼져 있다 늦게 켜졌을 때 이만큼 지난 예약까지만 실행 (그 뒤는 다음 날)
const LATE_LIMIT_MINUTES = 60;
const SCHEDULES_MAX = 30;

export function sanitizeSchedules(schedules) {
  return (Array.isArray(schedules) ? schedules : [])
    .filter((item) => typeof item?.prompt === 'string' && item.prompt.trim() && typeof item.cwd === 'string' && item.cwd.trim())
    .slice(0, SCHEDULES_MAX)
    .map((item) => ({
      id: /^[\w-]{1,40}$/.test(item.id ?? '') ? item.id : crypto.randomBytes(6).toString('hex'),
      title: String(item.title ?? '').trim().slice(0, 60),
      cwd: item.cwd.trim(),
      prompt: item.prompt.slice(0, 20_000),
      time: /^([01]\d|2[0-3]):[0-5]\d$/.test(item.time ?? '') ? item.time : '09:00',
      // 0=일 … 6=토. 비면 매일
      days: [...new Set((Array.isArray(item.days) ? item.days : []).map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort(),
      enabled: item.enabled !== false,
    }));
}

const readState = () => {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return { lastRun: {} };
  }
};
const writeState = (state) => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
const localDate = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export const lastRunDates = () => readState().lastRun ?? {};

// 지금 실행할 예약 목록 (오늘 아직 안 돌았고, 예약 시각이 지난 지 LATE_LIMIT_MINUTES 안)
export function dueSchedules(schedules, now = new Date()) {
  const today = localDate(now);
  const lastRun = lastRunDates();
  const minutesNow = now.getHours() * 60 + now.getMinutes();
  return schedules.filter((item) => {
    if (!item.enabled || lastRun[item.id] === today) return false;
    if (item.days.length && !item.days.includes(now.getDay())) return false;
    const [hours, minutes] = item.time.split(':').map(Number);
    const late = minutesNow - (hours * 60 + minutes);
    return late >= 0 && late <= LATE_LIMIT_MINUTES;
  });
}

export function markRun(id, now = new Date()) {
  const state = readState();
  state.lastRun = { ...(state.lastRun ?? {}), [id]: localDate(now) };
  writeState(state);
}

// run(schedule): 작업을 만드는 함수 (index.js 의 createTaskSession). 실패해도 그날은 다시 시도하지 않음 (오류는 콘솔)
export function startScheduleLoop({ readSchedules, run }) {
  const check = () => {
    for (const item of dueSchedules(readSchedules())) {
      markRun(item.id);
      Promise.resolve(run(item)).catch((error) => console.error(`예약 작업 "${item.title || item.prompt.slice(0, 20)}" 시작 실패: ${error.message}`));
    }
  };
  check();
  return setInterval(check, CHECK_INTERVAL_MS);
}
