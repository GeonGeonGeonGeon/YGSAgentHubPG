#!/usr/bin/env node
// 전투 패시브스킬(combat-passive) 분야용 Unity 오프라인 컴파일. 허브 툴 unity-offline-compile 에 인자를 그대로 넘김
// (등록부 항목은 소분류 하나만 가지므로, 같은 툴을 이 분야 지시문에도 보이게 하는 얇은 진입점. rsp 생성·csc 실행·error CS 집계는 대상 툴이 함)
// 사용: node tools/combat-passive-offline-compile/run.js <Unity 프로젝트 경로> <csproj> [csproj...] [--exclude 패턴]... [--add 경로]... [--warnings 패턴] [--keep]
// 종료 코드: unity-offline-compile 과 같음 (0 에러 없음, 1 컴파일 에러, 2 입력·환경 오류)
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const target = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'unity-offline-compile', 'run.js');
const run = spawnSync(process.execPath, [target, ...process.argv.slice(2)], { stdio: 'inherit' });
if (run.error) {
  console.error(`unity-offline-compile 실행 실패: ${run.error.message}`);
  process.exit(2);
}
process.exit(run.status ?? 2);
