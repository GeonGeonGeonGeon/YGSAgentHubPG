// 수정 직후 문법 검사 (작업·허브 Claude, 설정 syntaxCheck)
// Claude Code PostToolUse 훅(Edit·Write·MultiEdit 직후). 고친 파일이 .js·.mjs·.cjs 면 `node --check` 로 구문만 검사하고(실행하지 않음),
// 오류면 decision:block 으로 오류 내용을 Claude 에게 바로 돌려줘 다음 단계로 넘어가기 전에 고치게 함
// .jsx·.ts 는 node 가 읽지 못해 건너뜀. 어떤 오류든 작업을 막지 않음 (출력 없이 종료)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const CHECKED_EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);
const CHECK_TIMEOUT_MS = 15_000;
const ERROR_MAX_CHARS = 1500;

function check(raw) {
  const payload = JSON.parse(raw);
  const filePath = payload.tool_input?.file_path;
  if (typeof filePath !== 'string' || !CHECKED_EXTENSIONS.has(path.extname(filePath).toLowerCase())) return;
  const absolute = path.resolve(payload.cwd ?? process.cwd(), filePath);
  if (!fs.existsSync(absolute)) return;
  const result = spawnSync(process.execPath, ['--check', absolute], { encoding: 'utf8', timeout: CHECK_TIMEOUT_MS, windowsHide: true });
  if (result.status === 0 || result.error) return;
  const output = `${result.stderr ?? ''}${result.stdout ?? ''}`.trim();
  const clipped = output.length > ERROR_MAX_CHARS ? `${output.slice(0, ERROR_MAX_CHARS)}…` : output;
  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason: `[허브 문법 검사] node --check 가 ${filePath} 에서 문법 오류를 찾았습니다. 다음으로 넘어가기 전에 고치세요.\n${clipped}`,
  }));
}

const chunks = [];
process.stdin.on('data', (chunk) => chunks.push(chunk));
process.stdin.on('end', () => {
  try {
    check(Buffer.concat(chunks).toString('utf8'));
  } catch {
    // 판정 실패는 알리지 않음
  }
});
