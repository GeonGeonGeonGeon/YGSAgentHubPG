import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const CLAUDE_USAGE_CACHE_FILE = fileURLToPath(new URL('../data/claude-usage.json', import.meta.url));
const CODEX_SESSIONS_DIR = path.join(os.homedir(), '.codex', 'sessions');
const CODEX_ROLLOUT_FILES_TO_SCAN = 5;
const FIVE_HOUR_WINDOW_MINUTES = 300;
const SEVEN_DAY_WINDOW_MINUTES = 10080;

// 반환 형태: { fiveHour: { usedPercent, resetsAt }, sevenDay: { usedPercent, resetsAt }, observedAt }

// Claude 사용량을 캐시 파일에 저장. 실행 중 실시간 값과 수동 갱신(↻) 값 모두 이 함수로 저장
// 서버 메모리에만 두면 재시작 시 사라지고, 파일만 읽을 수 있는 AI(허브 대화)가 최신 사용량을 확인할 수 없음
// 임시 파일에 쓴 뒤 교체해, 쓰는 도중 읽거나 종료돼도 깨진 JSON 이 남지 않게 함. 실패해도 예외를 던지지 않음
export function saveClaudeUsage(usage) {
  const temporaryFile = `${CLAUDE_USAGE_CACHE_FILE}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(CLAUDE_USAGE_CACHE_FILE), { recursive: true });
    fs.writeFileSync(temporaryFile, JSON.stringify(usage, null, 2));
    fs.renameSync(temporaryFile, CLAUDE_USAGE_CACHE_FILE);
    return true;
  } catch (error) {
    console.warn(`Claude 사용량 저장 실패: ${error.message}`);
    // force 는 없는 파일만 무시하고 권한·잠금 오류는 던지므로 정리 실패도 따로 삼킴 (호출 측으로 예외가 새면 서버가 종료될 수 있음)
    try {
      fs.rmSync(temporaryFile, { force: true });
    } catch (cleanupError) {
      console.warn(`Claude 사용량 임시 파일 정리 실패: ${cleanupError.message}`);
    }
    return false;
  }
}

export function readClaudeUsage() {
  try {
    return JSON.parse(fs.readFileSync(CLAUDE_USAGE_CACHE_FILE, 'utf8'));
  } catch {
    return null;
  }
}

// 자격증명 파일을 읽지 않고 claude -p 출력의 rate_limit_event 로 조회. haiku 1회 호출 비용 발생
export function refreshClaudeUsage() {
  return new Promise((resolve, reject) => {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--model', 'haiku', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--disable-slash-commands'];
    const child = spawn(process.env.CLAUDE_CMD || 'claude', args, { cwd: os.tmpdir(), windowsHide: true });
    child.stdin.end('Reply with: ok');

    let usage = null;
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      const windows = message.type === 'rate_limit_event' && message.rate_limit_info?.unifiedWindows;
      if (!windows) return;
      // utilization 은 0~1 비율
      const toWindow = (window) => window && {
        usedPercent: window.utilization * 100,
        resetsAt: new Date(window.resetsAt * 1000).toISOString(),
      };
      usage = {
        fiveHour: toWindow(windows.five_hour),
        sevenDay: toWindow(windows.seven_day),
        observedAt: new Date().toISOString(),
      };
    });

    child.on('error', reject);
    child.on('close', () => {
      if (!usage) return reject(new Error('claude 출력에 rate_limit_event 없음'));
      // 저장 실패는 화면에 보여줄 값이 있으므로 응답은 성공으로 처리 (close 콜백에서 예외를 던지면 서버가 종료됨)
      saveClaudeUsage(usage);
      resolve(usage);
    });
  });
}

// Codex 가 rollout 로그에 남기는 token_count 이벤트의 rate_limits 사용. 파일명이 시각순이라 이름 정렬로 최신 판별
export function readCodexUsage() {
  if (!fs.existsSync(CODEX_SESSIONS_DIR)) return null;
  const rolloutFiles = fs.readdirSync(CODEX_SESSIONS_DIR, { recursive: true })
    .filter((relativePath) => relativePath.endsWith('.jsonl'))
    .sort((a, b) => path.basename(a).localeCompare(path.basename(b)))
    .slice(-CODEX_ROLLOUT_FILES_TO_SCAN)
    .reverse();

  for (const relativePath of rolloutFiles) {
    let lines;
    try {
      lines = fs.readFileSync(path.join(CODEX_SESSIONS_DIR, relativePath), 'utf8').split('\n');
    } catch {
      // 목록을 읽은 뒤 지워졌거나 잠긴 파일은 건너뜀
      continue;
    }
    for (let index = lines.length - 1; index >= 0; index--) {
      if (!lines[index].includes('"rate_limits"')) continue;
      // 기록 중인 마지막 줄이 잘렸거나 손상된 줄은 건너뛰고 앞선 유효 기록을 찾음
      let entry;
      try {
        entry = JSON.parse(lines[index]);
      } catch {
        continue;
      }
      const rateLimits = entry.payload?.rate_limits;
      if (!rateLimits) continue;
      const windows = [rateLimits.primary, rateLimits.secondary].filter(Boolean);
      const toWindow = (windowMinutes) => {
        const window = windows.find((candidate) => candidate.window_minutes === windowMinutes);
        return window && { usedPercent: window.used_percent, resetsAt: new Date(window.resets_at * 1000).toISOString() };
      };
      return {
        fiveHour: toWindow(FIVE_HOUR_WINDOW_MINUTES),
        sevenDay: toWindow(SEVEN_DAY_WINDOW_MINUTES),
        observedAt: entry.timestamp,
      };
    }
  }
  return null;
}
