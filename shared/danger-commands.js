// 위험 명령 판별 (scripts/danger-hook.js 가 사용). 되돌리기 어려운 삭제·강제 덮어쓰기 명령이면 이유(한국어)를, 아니면 null
// 승인 없이 모두 사용(bypassPermissions) 모드에서도 이 명령들은 실행 전에 화면에서 확인받음
// 따옴표를 아는 간단한 토큰 분해 뒤, 구간마다 맨 앞 명령(sudo·env·xargs 등 앞부분을 건너뛴 것)만 판별. 셸 감싸기는 안쪽을 다시 판별
// 한계: 변수·별칭·$(...)·스크립트 파일 안의 명령은 보지 못함
// 역슬래시는 이스케이프로 보지 않음: Windows 경로(C:\tmp\ 끝 포함)와 CMD(\& 가 이스케이프 아님)를 놓치지 않으려는 것.
// 대신 Bash 의 echo ok\; rm -rf x 같은 글은 위험으로 잘못 봄 (확인을 한 번 더 묻는 쪽이 놓치는 쪽보다 나음)

// 위험 명령 승인 요청의 도구 이름 앞부분 (scripts/danger-hook.js). 이 요청은 '이 작업에서 계속 허용' 없이 매번 확인 (server/permissions.js)
export const DANGER_TOOL_PREFIX = '위험 명령(';
export const isDangerTool = (toolName) => String(toolName ?? '').startsWith(DANGER_TOOL_PREFIX);

const MAX_DEPTH = 3;
// 값을 하나 더 받는 옵션 (그 값까지 건너뜀)
const SUDO_VALUE_OPTIONS = ['-u', '-g', '-C', '-h', '-p', '-U', '-r', '-t', '-D', '-T', '--user', '--group'];
const ENV_VALUE_OPTIONS = ['-u', '--unset', '-C', '--chdir', '-S'];
const XARGS_VALUE_OPTIONS = ['-I', '-n', '-P', '-L', '-d', '-E', '-s', '-a'];
const GIT_VALUE_OPTIONS = ['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path'];

// 명령 글 → 구간 목록(각 구간은 따옴표를 벗긴 토큰 목록). ; & && || | 줄바꿈으로 나누되 따옴표 안은 나누지 않음
export function tokenize(command) {
  const text = String(command ?? '');
  const segments = [[]];
  let token = null;
  let quote = null;
  const pushToken = () => {
    if (token !== null) segments.at(-1).push(token);
    token = null;
  };
  const split = () => {
    pushToken();
    if (segments.at(-1).length) segments.push([]);
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = null;
      else token = (token ?? '') + ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      token = token ?? '';
    } else if (ch === '\n' || ch === ';' || ch === '&' || ch === '|') {
      if ((ch === '&' || ch === '|') && text[i + 1] === ch) i += 1;
      split();
    } else if (/\s/.test(ch)) {
      pushToken();
    } else {
      token = (token ?? '') + ch;
    }
  }
  pushToken();
  return segments.filter((segment) => segment.length);
}

// 감싼 셸의 안쪽 명령을 다시 판별할 글로 되돌림. 토큰 하나(통째로 따옴표)면 그대로, 여럿이면 공백·구분자가 든 토큰을 다시 따옴표로 감쌈
// (cmd /c echo "a & rd /s x" 의 따옴표 안 & 를 구분자로 보지 않게)
const innerCommand = (tokens) => (tokens.length === 1 ? tokens[0] : tokens.map((token) => (/[\s;&|"']/.test(token) ? `"${token.replace(/"/g, '')}"` : token)).join(' '));

const commandName = (token) => String(token ?? '').replace(/\\/g, '/').split('/').pop().toLowerCase().replace(/\.(exe|cmd|bat)$/, '');

function skipOptions(tokens, index, valueOptions) {
  let i = index;
  while (tokens[i]?.startsWith('-')) i += valueOptions.includes(tokens[i]) ? 2 : 1;
  return i;
}

// 짧은 옵션 묶음(-rf, -fdx)에 그 글자가 있는지 (PowerShell 의 -Recurse 같은 긴 낱말은 제외)
const bundleHas = (args, letter) => args.some((arg) => /^-[a-zA-Z]{1,5}$/.test(arg) && arg.slice(1).includes(letter));

function gitReason(args) {
  let j = 0;
  while (j < args.length && args[j].startsWith('-')) j += GIT_VALUE_OPTIONS.includes(args[j]) ? 2 : 1;
  const sub = args[j];
  const rest = args.slice(j + 1);
  if (sub === 'push' && (rest.some((arg) => arg.startsWith('--force')) || bundleHas(rest, 'f') || rest.some((arg) => arg.startsWith('+')))) return 'git push --force (원격 기록 덮어쓰기)';
  if (sub === 'reset' && rest.includes('--hard')) return 'git reset --hard (작업 중인 변경 버림)';
  if (sub === 'clean' && (bundleHas(rest, 'f') || rest.includes('--force'))) return 'git clean -f (추적 안 하는 파일 삭제)';
  if (sub === 'checkout' && rest.includes('.')) return 'git checkout . (변경 버림)';
  // --staged 만이면 스테이징만 푸는 것이라 안전
  const unstageOnly = (rest.includes('--staged') || rest.includes('-S')) && !(rest.includes('--worktree') || rest.includes('-W'));
  if (sub === 'restore' && rest.includes('.') && !unstageOnly) return 'git restore . (변경 버림)';
  if (sub === 'branch' && (rest.includes('-D') || (rest.includes('--delete') && rest.includes('--force')))) return 'git branch -D (브랜치 강제 삭제)';
  if (sub === 'stash' && ['drop', 'clear'].includes(rest[0])) return 'git stash drop/clear (보관한 변경 삭제)';
  return null;
}

// 감사 전용(실행 전에 막지는 않음): 위 판별보다 넓게 기록·파일을 지우거나 되돌리는 git 명령
function gitAuditReason(args) {
  let j = 0;
  while (j < args.length && args[j].startsWith('-')) j += GIT_VALUE_OPTIONS.includes(args[j]) ? 2 : 1;
  const sub = args[j];
  const rest = args.slice(j + 1);
  if (sub === 'reset') return 'git reset (커밋·스테이징 되돌림)';
  if (sub === 'rebase') return 'git rebase (커밋 기록 다시 씀)';
  if (sub === 'commit' && rest.includes('--amend')) return 'git commit --amend (직전 커밋 고침)';
  if (sub === 'restore' && !((rest.includes('--staged') || rest.includes('-S')) && !(rest.includes('--worktree') || rest.includes('-W')))) return 'git restore (파일 변경 버림)';
  if (sub === 'checkout' && rest.includes('--')) return 'git checkout -- (파일 변경 버림)';
  if (sub === 'branch' && (rest.includes('-d') || rest.includes('--delete'))) return 'git branch -d (브랜치 삭제)';
  if (sub === 'push' && (rest.includes('--delete') || rest.includes('-d') || rest.some((arg) => arg.startsWith(':')))) return 'git push --delete (원격 브랜치 삭제)';
  if (sub === 'tag' && (rest.includes('-d') || rest.includes('--delete'))) return 'git tag -d (태그 삭제)';
  if (sub && (rest.includes('--force') || bundleHas(rest, 'f'))) return `git ${sub} --force (강제 실행)`;
  return null;
}

function auditReason(name, args) {
  if (name === 'git') return gitAuditReason(args);
  if (['rm', 'del', 'erase', 'rd', 'rmdir', 'remove-item', 'ri', 'unlink'].includes(name)) return `${name} (파일·폴더 삭제)`;
  if (name === 'find' && args.includes('-delete')) return 'find -delete (찾은 파일 삭제)';
  if (args.some((arg) => arg === '--force' || /^-force$/i.test(arg))) return `${name} --force (강제 실행)`;
  return null;
}

function segmentReason(tokens, depth, audit) {
  let i = 0;
  for (;;) {
    const token = tokens[i];
    if (token === undefined) return null;
    const name = commandName(token);
    if (/^[A-Za-z_]\w*=/.test(token)) i += 1;
    else if (name === 'sudo' || name === 'doas') i = skipOptions(tokens, i + 1, SUDO_VALUE_OPTIONS);
    else if (name === 'env') i = skipOptions(tokens, i + 1, ENV_VALUE_OPTIONS);
    else if (name === 'xargs') i = skipOptions(tokens, i + 1, XARGS_VALUE_OPTIONS);
    else if (name === 'nice') i = skipOptions(tokens, i + 1, ['-n']);
    else if (['command', 'nohup', 'time', 'exec'].includes(name)) i += 1;
    else break;
  }
  const name = commandName(tokens[i]);
  const args = tokens.slice(i + 1);
  // 셸 감싸기: 안쪽 명령을 다시 판별
  if (['bash', 'sh', 'zsh', 'dash'].includes(name)) {
    // -c 또는 -lc·-ec 같은 묶음
    const index = args.findIndex((arg) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(arg));
    return index >= 0 && args[index + 1] ? dangerReason(args[index + 1], depth + 1, audit) : null;
  }
  if (name === 'cmd') {
    const index = args.findIndex((arg) => /^\/[ck]$/i.test(arg));
    return index >= 0 && args[index + 1] ? dangerReason(innerCommand(args.slice(index + 1)), depth + 1, audit) : null;
  }
  if (name === 'powershell' || name === 'pwsh') {
    const index = args.findIndex((arg) => /^-(c|command)$/i.test(arg));
    const inner = index >= 0 ? args.slice(index + 1) : args.filter((arg) => !arg.startsWith('-'));
    return inner.length ? dangerReason(innerCommand(inner), depth + 1, audit) : null;
  }
  return strictReason(name, args) ?? (audit ? auditReason(name, args) : null);
}

function strictReason(name, args) {
  if (name === 'git') return gitReason(args);
  if (name === 'rm' && (bundleHas(args, 'r') || bundleHas(args, 'R') || args.includes('--recursive')) && (bundleHas(args, 'f') || args.includes('--force'))) return 'rm -rf (재귀 강제 삭제)';
  if (['remove-item', 'rm', 'ri', 'del', 'erase', 'rd', 'rmdir'].includes(name) && args.some((arg) => /^-recurse$/i.test(arg)) && args.some((arg) => /^-force$/i.test(arg))) return 'Remove-Item -Recurse -Force (재귀 강제 삭제)';
  if (['rd', 'rmdir'].includes(name) && args.some((arg) => /^\/s$/i.test(arg))) return 'rd/rmdir /s (폴더 통째 삭제)';
  if (['del', 'erase'].includes(name) && args.some((arg) => /^\/s$/i.test(arg))) return 'del /s (하위 폴더 파일 일괄 삭제)';
  if ((name === 'format' && args.some((arg) => /^[a-z]:$/i.test(arg))) || name === 'format-volume' || name.startsWith('mkfs') || (name === 'dd' && args.some((arg) => arg.startsWith('of=/dev/')))) return '디스크 포맷·덮어쓰기';
  return null;
}

// audit: 실행 뒤 감사용 넓은 판별(auditReason)까지. 실행 전 확인 훅은 audit 없이 씀
export function dangerReason(command, depth = 0, audit = false) {
  if (depth > MAX_DEPTH) return null;
  for (const tokens of tokenize(command)) {
    const reason = segmentReason(tokens, depth, audit);
    if (reason) return reason;
  }
  return null;
}

// ── 위험 셸 명령 감사: 작업 기록에서 AI 가 실행한 삭제·reset·force 계열 명령을 모음 (결과 탭 상단에 강조) ──
// danger: 실행 전 확인 대상(dangerReason)과 같은 명령. 그 밖은 감사 전용의 넓은 판별
// failed: 결과가 오류(거부·실패 포함)라 실제로 실행되지 않았을 수 있음. 결과 짝짓기는 server/changes.js successfulToolEvents 와 같음
const SHELL_TOOLS = new Set(['Bash', 'PowerShell', 'shell']);

export function shellCommandOfEvent(event) {
  if (event?.kind !== 'tool' || typeof event.text !== 'string') return null;
  const space = event.text.indexOf(' ');
  const name = space === -1 ? event.text : event.text.slice(0, space);
  if (!SHELL_TOOLS.has(name)) return null;
  const rest = space === -1 ? '' : event.text.slice(space + 1);
  if (name === 'shell') return rest || null;
  try {
    return JSON.parse(rest).command || null;
  } catch {
    return null;
  }
}

// id 없는 호출 중 결과 기록이 오는 것만 차례 짝짓기 대기열에 넣음: Codex 는 shell 만 결과가 있고(mcp·file_change·web_search 없음),
// 서버가 만든 shell_change 도 결과가 없음. id 없는 옛 Claude 기록(대문자 도구·mcp__)은 결과가 옴 (넣으면 다음 셸 결과가 엉뚱한 호출에 붙음)
const hasResultRecord = (text) => {
  const name = String(text ?? '').split(' ')[0];
  return name === 'shell' || /^[A-Z]/.test(name) || name.startsWith('mcp__');
};

export function auditShellCommands(events) {
  const failed = new Set();
  const byId = new Map();
  const waiting = [];
  for (const event of events ?? []) {
    if (event.kind === 'tool') {
      if (event.toolUseId) byId.set(event.toolUseId, event);
      else if (hasResultRecord(event.text)) waiting.push(event);
    } else if (event.kind === 'tool_result') {
      const call = event.toolUseId ? byId.get(event.toolUseId) : waiting.shift();
      if (call && event.isError) failed.add(call);
    }
  }
  const found = [];
  for (const event of events ?? []) {
    const command = shellCommandOfEvent(event);
    if (!command) continue;
    const reason = dangerReason(command, 0, true);
    if (!reason) continue;
    found.push({ reason, command, at: event.at, source: event.source ?? null, danger: Boolean(dangerReason(command)), failed: failed.has(event) });
  }
  return found;
}
