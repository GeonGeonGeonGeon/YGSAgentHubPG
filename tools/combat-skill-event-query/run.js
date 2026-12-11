#!/usr/bin/env node
// 일반스킬 담당(combat-skill) 분야용 진입점. 허브 툴 skill-event-query 에 인자를 그대로 넘긴다
// (등록부 항목은 분야 하나만 가지므로, 같은 툴을 이 분야 지시문에도 보이게 함. 실제 동작은 대상 툴이 함)
// 사용: node tools/combat-skill-event-query/run.js <json>... [--skill a,b|a-b] [--type 타입|타입] [--where 조건]... [--over] [--mode events|skills|gaps|types] [--show 경로,경로] [--bucket N] [--limit N] [--json]
// 종료 코드: 대상 툴의 종료 코드를 그대로 돌려줌 (대상 실행 자체가 실패하면 2)
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const name = "skill-event-query";
const target = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', name, 'run.js');
const run = spawnSync(process.execPath, [target, ...process.argv.slice(2)], { stdio: 'inherit' });
if (run.error) {
  console.error(`${name} 실행 실패: ${run.error.message}`);
  process.exit(2);
}
process.exit(run.status ?? 2);
