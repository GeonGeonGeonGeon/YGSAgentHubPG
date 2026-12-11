#!/usr/bin/env node
// 전투/스킬툴(combat-skilltool) 분야용 Unity 오프라인 컴파일. 허브 툴 content-musang-offline-compile 에 인자를 넘기는 진입점
// (등록부 항목은 소분류 하나만 가지므로, 같은 툴을 이 분야 지시문에도 보이게 함.
//  csproj→rsp 생성·Unity 번들 Roslyn csc 실행·error CS 요약·기준선 무관 에러(AINode.cs CS0507) 제외·임시 폴더 정리는 대상 툴이 함)
//   - 스킬툴은 Editor 코드라 csproj 를 안 주면 Assembly-CSharp → Assembly-CSharp-Editor 순서로 컴파일
//     (Editor 는 이번에 만든 Assembly-CSharp dll 을 참조하므로 런타임 쪽 새 멤버도 반영됨)
//   - csproj 이름이나 csproj 파일 경로를 주면 그것만 컴파일
// 사용: node tools/combat-skilltool-offline-compile/run.js <Unity 프로젝트 경로 | csproj 경로> [csproj 이름...] [--include-known] [--exclude 패턴]... [--add 경로]... [--warnings 패턴] [--keep]
//   예: node tools/combat-skilltool-offline-compile/run.js C:/Users/Admin/Documents/YulGangS/YulGangS --warnings SkillTool
// 종료 코드: 0 새 에러 없음, 1 새 컴파일 에러·csc 실패, 2 입력·환경 오류
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VALUE_OPTIONS = new Set(['--exclude', '--add', '--warnings']);
const args = process.argv.slice(2);
const positional = args.filter((arg, i) => !arg.startsWith('--') && !VALUE_OPTIONS.has(args[i - 1]));
if (positional.length === 1 && !positional[0].toLowerCase().endsWith('.csproj')) {
  args.splice(args.indexOf(positional[0]) + 1, 0, 'Assembly-CSharp', 'Assembly-CSharp-Editor');
}

const name = 'content-musang-offline-compile';
const target = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', name, 'run.js');
const run = spawnSync(process.execPath, [target, ...args], { stdio: 'inherit' });
if (run.error) {
  console.error(`${name} 실행 실패: ${run.error.message}`);
  process.exit(2);
}
process.exit(run.status ?? 2);
