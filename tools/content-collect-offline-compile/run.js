#!/usr/bin/env node
// 컨텐츠/수집(content-collect) 분야용 Unity 오프라인 컴파일. 허브 툴 content-party-offline-compile 에 인자를 넘기는 진입점
// (등록부 항목은 소분류 하나만 가지므로, 같은 툴을 이 분야 지시문에도 보이게 함.
//  csproj→rsp 생성·csc 실행·error CS 요약·AINode.cs CS0507 무관 에러 제외·임시 폴더 정리는 대상 툴이 함)
//   - csproj 파일 경로(…/YulGangS/Assembly-CSharp-Editor.csproj)를 주면 그 폴더 + csproj 이름으로 나눠 넘김
//   - csproj 를 안 주면 Assembly-CSharp
//   - --include-known: AINode CS0507 도 에러로 셈 (제외 없이 unity-offline-compile 을 바로 실행, 임시 폴더·로그는 남음)
// 사용: node tools/content-collect-offline-compile/run.js <Unity 프로젝트 경로 | csproj 경로> [csproj...] [--include-known] [--exclude 패턴]... [--add 경로]... [--warnings 패턴] [--keep]
// 종료 코드: 0 새 에러 없음, 1 새 컴파일 에러·csc 실패(--include-known 이면 에러가 하나라도 있으면 1), 2 입력·환경 오류
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VALUE_OPTIONS = new Set(['--exclude', '--add', '--warnings']);
const tools = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const includeKnown = args.includes('--include-known');
const options = [];
const positional = [];
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--include-known') continue;
  if (VALUE_OPTIONS.has(arg)) {
    options.push(arg);
    if (i + 1 < args.length) options.push(args[++i]);
  } else if (arg.startsWith('--')) options.push(arg);
  else positional.push(arg);
}

const isCsprojFile = (p) => p.toLowerCase().endsWith('.csproj') && fs.existsSync(p) && fs.statSync(p).isFile();
let [root, ...names] = positional;
if (root && isCsprojFile(root)) {
  names.unshift(path.basename(root));
  root = path.dirname(path.resolve(root));
}
names = names.map((n) => (isCsprojFile(n) ? path.basename(n) : n));
if (root && !names.length) names.push('Assembly-CSharp');

const name = includeKnown ? 'unity-offline-compile' : 'content-party-offline-compile';
const target = path.join(tools, name, 'run.js');
const forwarded = root ? [root, ...names, ...options] : options;
const run = spawnSync(process.execPath, [target, ...forwarded], { stdio: 'inherit' });
if (run.error) {
  console.error(`${name} 실행 실패: ${run.error.message}`);
  process.exit(2);
}
process.exit(run.status ?? 2);
