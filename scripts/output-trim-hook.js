// 긴 명령 출력 줄이기 (작업 Claude, 승인 없이 모두 사용일 때만 붙음)
// 1) 훅 모드(인자 없음): Claude Code PreToolUse 훅(Bash 직전). 출력이 길기 쉬운 빌드·테스트·린트 명령이면
//    명령을 `{ 원래 명령 } 2>&1 | node 이 파일 --filter` 로 감싸 바꿈(updatedInput). 종료 코드는 원래 명령 것을 그대로 돌려줌
// 2) 거르개 모드(--filter): 출력이 OUTPUT_KEEP_CHARS 이하면 그대로, 넘으면 앞 HEAD_LINES 줄 · 오류로 보이는 줄 · 끝 TAIL_LINES 줄만 남기고
//    전체 출력은 임시 파일에 저장해 경로를 알려 줌 (필요하면 그 파일을 범위로 읽게)
// 감싸지 않는 경우: 백그라운드 실행(출력을 실시간으로 읽어야 함) · cd/pushd 가 든 명령(감싼 묶음이 하위 셸이라 폴더 이동이 안 남음) · 이미 감싼 명령
// 어떤 오류든 명령을 막지 않음 (출력 없이 종료 → 원래 명령 그대로 실행)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUTPUT_KEEP_CHARS = 6000;
const HEAD_LINES = 15;
const TAIL_LINES = 60;
const ERROR_LINES_MAX = 80;
const LINE_MAX_CHARS = 400;
// 출력이 길기 쉬운 빌드·테스트·린트·설치 명령
const NOISY_COMMAND = /\b(?:(?:npm|pnpm|yarn)(?:\.cmd)?\s+(?:run\s+)?(?:build|test|lint|check|typecheck|ci|install)\b|npx\s+(?:vite|tsc|eslint|jest|vitest|playwright)\b|node\s+--test\b|vite\s+build\b|tsc\b|eslint\b|vitest\b|jest\b|pytest\b|dotnet\s+(?:build|test|restore)\b|msbuild\b|cargo\s+(?:build|test|check)\b|gradlew?\s|mvn\s|-batchmode\b)/i;
const CHANGES_DIRECTORY = /(^|[\s;&|(])(cd|pushd|popd)(\s|$|;)/;
const ERROR_LINE = /\b(error|errors|failed|failure|fail|exception|traceback|panic|fatal|cannot|unable|not found|denied|warning)\b|ERR!|✗|✖|×|\bE\d{3,}\b|\bCS\d{4}\b|\bTS\d{4}\b/i;
const FILTER_FLAG = '--filter';

const selfPath = fileURLToPath(import.meta.url);
const toShellPath = (value) => value.replace(/\\/g, '/');

function hookMode(raw) {
  const payload = JSON.parse(raw);
  if (payload.tool_name !== 'Bash') return;
  const input = payload.tool_input ?? {};
  const command = input.command;
  if (typeof command !== 'string' || !command.trim() || input.run_in_background) return;
  if (!NOISY_COMMAND.test(command) || CHANGES_DIRECTORY.test(command) || command.includes(FILTER_FLAG)) return;
  // 줄바꿈으로 감싸 here-doc·주석(#)으로 끝나는 명령도 안전하게. 원래 명령의 종료 코드를 $? 로 남김(exit 는 하위 셸에서만)
  const wrapped = `{\n${command}\n} 2>&1 | "${toShellPath(process.execPath)}" "${toShellPath(selfPath)}" ${FILTER_FLAG}; ( exit \${PIPESTATUS[0]} )`;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: '긴 출력 줄이기(허브)', updatedInput: { ...input, command: wrapped } },
  }));
}

function clipLine(line) {
  return line.length > LINE_MAX_CHARS ? `${line.slice(0, LINE_MAX_CHARS)}…` : line;
}

function filterMode(buffer) {
  if (buffer.length <= OUTPUT_KEEP_CHARS) {
    process.stdout.write(buffer);
    return;
  }
  const text = buffer.toString('utf8');
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (text.length <= OUTPUT_KEEP_CHARS) {
    process.stdout.write(buffer);
    return;
  }
  const savedNote = () => {
    try {
      const savedPath = path.join(os.tmpdir(), `agenthub-output-${Date.now()}-${process.pid}.log`);
      fs.writeFileSync(savedPath, buffer);
      return `. 전체 출력: ${toShellPath(savedPath)} (필요한 줄 범위만 읽으세요)`;
    } catch {
      return '';
    }
  };
  // 줄 수가 적으면 줄은 다 남기고 긴 줄만 자름 (자를 줄이 없으면 그대로)
  if (lines.length <= HEAD_LINES + TAIL_LINES) {
    const clipped = lines.filter((line) => line.length > LINE_MAX_CHARS).length;
    if (!clipped) {
      process.stdout.write(buffer);
      return;
    }
    process.stdout.write([
      `… [허브: 출력 ${lines.length}줄(${text.length}자)이 길어 ${LINE_MAX_CHARS}자를 넘는 줄 ${clipped}개를 잘랐습니다${savedNote()}]`,
      ...lines.map(clipLine),
    ].join('\n') + '\n');
    return;
  }
  const saved = savedNote();
  const tailStart = lines.length - TAIL_LINES;
  const seen = new Set();
  const errorLines = [];
  for (let index = HEAD_LINES; index < tailStart && errorLines.length < ERROR_LINES_MAX; index += 1) {
    const line = lines[index];
    if (!ERROR_LINE.test(line) || seen.has(line.trim())) continue;
    seen.add(line.trim());
    errorLines.push(`  ${index + 1}: ${clipLine(line)}`);
  }
  const omitted = tailStart - HEAD_LINES - errorLines.length;
  process.stdout.write([
    ...lines.slice(0, HEAD_LINES).map(clipLine),
    `… [허브: 출력 ${lines.length}줄(${text.length}자)이 길어 앞 ${HEAD_LINES}줄·오류로 보이는 줄 ${errorLines.length}개·끝 ${TAIL_LINES}줄만 남기고 ${omitted}줄 생략${saved}]`,
    ...(errorLines.length ? ['… [중간의 오류로 보이는 줄 (줄 번호: 내용)]', ...errorLines, '… [끝부분]'] : []),
    ...lines.slice(tailStart).map(clipLine),
  ].join('\n') + '\n');
}

const chunks = [];
process.stdin.on('data', (chunk) => chunks.push(chunk));
process.stdin.on('end', () => {
  const buffer = Buffer.concat(chunks);
  if (process.argv.includes(FILTER_FLAG)) {
    try {
      filterMode(buffer);
    } catch {
      process.stdout.write(buffer);
    }
    return;
  }
  try {
    hookMode(buffer.toString('utf8'));
  } catch {
    // 판정 실패는 명령을 바꾸지 않음
  }
});
