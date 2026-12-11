#!/usr/bin/env node
// 전투 일반스킬(combat-skill) 분야용 Unity 오프라인 컴파일. 허브 툴 content-musang-offline-compile 에 인자를 그대로 넘기는 진입점
// (등록부 항목은 소분류 하나만 가지므로, 같은 툴을 이 분야 지시문에도 보이게 함.
//  csproj→rsp 생성·Unity 번들 Roslyn csc 실행·error CS 요약·기준선 무관 에러(AINode.cs CS0507) 제외·임시 폴더 정리는 대상 툴이 함.
//  예전엔 unity-offline-compile 로 바로 넘겨 기준선 에러 때문에 항상 종료 1 이었음)
// 사용: node tools/combat-skill-offline-compile/run.js <Unity 프로젝트 경로 | csproj 경로> [csproj 이름...] [--include-known] [--exclude 패턴]... [--add 경로]... [--warnings 패턴] [--keep]
//   예: node tools/combat-skill-offline-compile/run.js C:/Users/Admin/Documents/YulGangS/YulGangS --warnings SkillButtonUI
// 종료 코드: 0 새 에러 없음, 1 새 컴파일 에러·csc 실패, 2 입력·환경 오류
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const name = 'content-musang-offline-compile';
const target = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', name, 'run.js');
const run = spawnSync(process.execPath, [target, ...process.argv.slice(2)], { stdio: 'inherit' });
if (run.error) {
  console.error(`${name} 실행 실패: ${run.error.message}`);
  process.exit(2);
}
process.exit(run.status ?? 2);
