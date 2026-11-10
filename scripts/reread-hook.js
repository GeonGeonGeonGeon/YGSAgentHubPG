// Claude Code PreToolUse 훅 (Read 직전). 이번 대화에서 이미 읽었고 그 뒤 바뀌지 않은 범위를 다시 읽으면 도구를 막고
// 이유(permissionDecisionReason)로 "앞서 읽음" 안내를 돌려줌. 판정은 shared/reread.js, 상태 파일은 AGENTHUB_REREAD_STATE
// 어떤 오류든 막지 않고 그대로 읽게 함 (종료 코드 0, 출력 없음)
import fs from 'node:fs';
import path from 'node:path';
import { decideRead, readRange, rereadReason } from '../shared/reread.js';

const stateFile = process.env.AGENTHUB_REREAD_STATE;
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { raw += chunk; });
process.stdin.on('end', () => {
  try {
    if (!stateFile) return;
    const payload = JSON.parse(raw);
    if (payload.tool_name !== 'Read') return;
    const input = payload.tool_input ?? {};
    if (typeof input.file_path !== 'string' || !input.file_path) return;
    const filePath = path.resolve(payload.cwd ?? process.cwd(), input.file_path);
    let stat = null;
    try {
      const info = fs.statSync(filePath);
      if (info.isFile()) stat = { mtimeMs: info.mtimeMs, size: info.size };
    } catch {
      stat = null;
    }
    let state = null;
    try {
      state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    } catch {
      state = null;
    }
    const range = readRange(input);
    const conversation = `${payload.session_id ?? ''}:${payload.agent_id ?? 'main'}`;
    const decision = decideRead(state, { conversation, filePath: filePath.toLowerCase(), range, stat });
    // 동시에 도는 훅끼리 반쯤 쓴 파일을 읽지 않게 임시 파일에 쓰고 바꿈
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    const temp = `${stateFile}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(decision.state));
    fs.renameSync(temp, stateFile);
    if (decision.deny) {
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: rereadReason(input.file_path, decision.previous, range) },
      }));
    }
  } catch {
    // 판정 실패는 읽기를 막지 않음
  }
});
