// Claude Code PreToolUse 훅 (Edit·Write·MultiEdit·NotebookEdit 직전). 작업이 파일을 처음 고치기 전 원본을 보관해
// 허브의 '작업 전으로 되돌리기'(server/snapshots.js)가 쓸 수 있게 함. 허브가 --settings 로 붙이고 AGENTHUB_SNAPSHOT_DIR 로 보관 폴더를 알려 줌
// 어떤 경우에도 도구 실행을 막지 않음 (오류도 조용히 종료 코드 0)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const dir = process.env.AGENTHUB_SNAPSHOT_DIR;
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { raw += chunk; });
process.stdin.on('end', () => {
  try {
    if (!dir) return;
    const payload = JSON.parse(raw);
    const input = payload.tool_input ?? {};
    const target = input.file_path ?? input.notebook_path;
    if (typeof target !== 'string' || !target) return;
    const filePath = path.resolve(payload.cwd ?? process.cwd(), target);
    const key = crypto.createHash('sha1').update(filePath.toLowerCase()).digest('hex');
    fs.mkdirSync(dir, { recursive: true });
    // 같은 파일은 처음 한 번만 (동시에 여러 훅이 돌아도 기록 파일을 먼저 만든 쪽만 보관)
    let fd;
    try {
      fd = fs.openSync(path.join(dir, `${key}.json`), 'wx');
    } catch {
      return;
    }
    const existed = fs.existsSync(filePath) && fs.statSync(filePath).isFile();
    if (existed) fs.copyFileSync(filePath, path.join(dir, `${key}.bak`));
    fs.writeSync(fd, JSON.stringify({ path: filePath, existed, tool: payload.tool_name, at: new Date().toISOString() }));
    fs.closeSync(fd);
  } catch {
    // 보관 실패는 도구 실행에 영향을 주지 않음
  }
});
