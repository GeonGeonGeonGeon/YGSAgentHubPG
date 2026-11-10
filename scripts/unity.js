// 셸에서 YulGangS Unity 에디터 조회·즉석 실행 (Codex 실행·사람이 직접 확인할 때). MCP 와 같은 목록만 허용
// 사용: node scripts/unity.js <action> ['{"매개변수":"값"}']   예: node scripts/unity.js console_get
// 즉석 실행: node scripts/unity.js run 코드.cs [timeoutSeconds] 또는 run '{"file":"코드.cs"}' (또는 "code", 선택 "usings"·"timeoutSeconds"). 도우미 목록은 server/unity-scratch.js
// 백그라운드 에디터(에디터가 꺼져 있을 때 화면 없이 띄움): batch-start [씬 경로] · batch-stop · batch-status
// 종료 코드: 0 성공, 1 연결·HTTP 오류 또는 브리지가 돌려준 status: error·busy, 2 잘못된 인자
import fs from 'node:fs';
import { READY_WAIT_MS, batchStatus, startBatch, stopBatch } from '../server/unity-batch.js';
import { READ_ACTIONS, callUnity, isBridgeFailure } from '../server/unity-bridge.js';
import { runScratch } from '../server/unity-scratch.js';

const [action = 'status', paramsText = '{}'] = process.argv.slice(2);
const BATCH_ACTIONS = {
  'batch-start': () => startBatch({ scene: process.argv[3], wait: READY_WAIT_MS }),
  'batch-stop': stopBatch,
  'batch-status': () => batchStatus(),
};
if (BATCH_ACTIONS[action]) {
  const result = await BATCH_ACTIONS[action]();
  console.log(JSON.stringify(result, null, 1));
  process.exit(isBridgeFailure(result) ? 1 : 0);
}
if (!READ_ACTIONS.includes(action) && action !== 'run') {
  console.error(`지원하지 않는 action: ${action}\n가능: ${READ_ACTIONS.join(', ')}, run, ${Object.keys(BATCH_ACTIONS).join(', ')}`);
  process.exit(2);
}
let params;
try {
  // run 은 JSON 대신 파일 경로만 줘도 됨 (PowerShell 은 JSON 따옴표를 깨뜨림): run 코드.cs [timeoutSeconds]
  params = action === 'run' && !paramsText.trim().startsWith('{')
    ? { file: paramsText, ...(process.argv[4] && { timeoutSeconds: Number(process.argv[4]) }) }
    : JSON.parse(paramsText);
} catch {
  console.error(`매개변수 JSON 을 읽지 못했습니다: ${paramsText}`);
  process.exit(2);
}
try {
  if (action === 'run' && params.file) params.code = fs.readFileSync(params.file, 'utf8');
  const result = action === 'run'
    ? await runScratch(params)
    : await callUnity(action, params, { timeoutMs: action === 'screenshot' ? 20_000 : 10_000 });
  console.log(JSON.stringify(result, null, 1).slice(0, 20_000));
  if (isBridgeFailure(result)) process.exit(1);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
