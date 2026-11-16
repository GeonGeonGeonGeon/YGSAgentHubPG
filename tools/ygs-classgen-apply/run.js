#!/usr/bin/env node
// YGSTable ClassGenerator(client <표> unity)를 임시 사본에서 돌리고, 대상 표 산출물만 실제 YGSTable/Output·Unity 로 반영
// 사용: node tools/ygs-classgen-apply/run.js <YulGangS 경로> <표> [표...] [--enum 이름,...] [--apply] [--keep] [--diff-lines N]
//   <YulGangS 경로>: YGSTable·Assets 가 있는 Unity 프로젝트 폴더(…/YulGangS/YulGangS). 그 바깥 폴더나 YGSTable 폴더를 줘도 됨
//   기본은 미리보기(실제 파일을 쓰지 않음). --apply 면 모든 표 생성이 성공했을 때만 복사
//   복사 대상 (표 T)
//     Output/CS/T.cs (생성)           → YGSTable/Output/CS/, Assets/Scripts/Share/CSVScript/
//     Excel/03_Data/T.csv (원본 그대로) → YGSTable/Output/CSV/, Assets/DataTable/CSV/
//   --enum N: Output/CS/Enum/N.cs, Output/CS/Enum/Marshaler/N_marshaler.cs → YGSTable/Output/CS/Enum[/Marshaler], Assets/Scripts/_AutoGen/Enum[/Marshaler]
//   대상과 줄끝(CRLF/LF)만 다른 파일은 복사하지 않음. 그 밖에 생성기가 바꾼 Output 파일은 목록만 보여 주고 복사하지 않음
//   --keep: 임시 사본을 지우지 않음(실패하면 항상 남김). --diff-lines N: 파일당 diff 줄 수(기본 80, 0 이면 전부)
// 종료 코드: 0 미리보기·반영 완료, 1 생성 실패·복사 확인 실패, 2 입력 오류
// 테스트 전용: 환경 변수 YGS_CLASSGEN_FAKE_JS 가 있으면 ClassGenerator.exe 대신 그 .js 를 node 로 실행
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const USAGE = '사용: node tools/ygs-classgen-apply/run.js <YulGangS 경로> <표> [표...] [--enum 이름,...] [--apply] [--keep] [--diff-lines N]';
const NAME_RE = /^[A-Za-z0-9_]+$/;
const GEN_TIMEOUT_MS = 10 * 60 * 1000;
// 생성기가 ../Assets 아래에 쓰는 폴더 (임시 사본에서 받아 버릴 곳)
const UNITY_SINKS = ['Assets/DataTable/CSV', 'Assets/Scripts/Share/CSVScript', 'Assets/Scripts/_AutoGen/Enum/Marshaler', 'Assets/Scripts/Share/Constant', 'Assets/Scripts/Share/Struct'];

function fail(message) {
  console.error(`입력 오류: ${message}`);
  console.error(USAGE);
  process.exit(2);
}

// 인자 해석
const args = process.argv.slice(2);
const positional = [];
const enums = [];
let apply = false;
let keep = false;
let diffLines = 80;
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--apply') apply = true;
  else if (arg === '--keep') keep = true;
  else if (arg === '--enum') enums.push(...String(args[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  else if (arg === '--diff-lines') {
    diffLines = Number(args[++i]);
    if (!Number.isInteger(diffLines) || diffLines < 0) fail('--diff-lines 는 0 이상 정수');
  } else if (arg.startsWith('--')) fail(`모르는 옵션 ${arg}`);
  else positional.push(arg);
}
const [rootArg, ...tables] = positional;
if (!rootArg) fail('YulGangS 경로가 필요합니다');
if (!tables.length) fail('표 이름이 하나 이상 필요합니다');
for (const name of [...tables, ...enums]) if (!NAME_RE.test(name)) fail(`이름은 영문·숫자·_ 만: ${name}`);

// YGSTable 과 Assets 가 나란히 있는 폴더 찾기
function findProject(input) {
  const abs = path.resolve(input);
  const candidates = [abs, path.join(abs, 'YulGangS'), path.dirname(abs)];
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'YGSTable', 'Generator')) && fs.existsSync(path.join(dir, 'Assets')));
}
const project = findProject(rootArg);
if (!project) fail(`YGSTable/Generator 와 Assets 가 함께 있는 폴더를 찾지 못함: ${rootArg}`);
const ygs = path.join(project, 'YGSTable');
for (const table of tables) {
  for (const rel of [`Excel/03_Data/${table}.csv`, `Excel/Config/${table}.yaml`]) {
    if (!fs.existsSync(path.join(ygs, rel))) fail(`${table}: YGSTable/${rel} 이 없음 (새 표면 client all 로 yaml 부터 만드세요)`);
  }
}

const rel = (full) => path.relative(project, full).split(path.sep).join('/');
const sameBytes = (a, b) => {
  if (!fs.existsSync(a) || !fs.existsSync(b)) return false;
  if (fs.statSync(a).size !== fs.statSync(b).size) return false;
  return fs.readFileSync(a).equals(fs.readFileSync(b));
};

// 1. 임시 사본 (.git 제외) + 생성기 출력 받을 Assets 폴더
const started = Date.now();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ygs-classgen-'));
const tmpYgs = path.join(tmp, 'YGSTable');
fs.cpSync(ygs, tmpYgs, { recursive: true, filter: (src) => path.relative(ygs, src) !== '.git' });
for (const sink of UNITY_SINKS) fs.mkdirSync(path.join(tmp, sink), { recursive: true });
console.log(`프로젝트: ${project}`);
console.log(`임시 사본: ${tmp} (복사 ${((Date.now() - started) / 1000).toFixed(1)}초)`);

function finish(code) {
  if (keep || code !== 0) console.log(`임시 사본 남김: ${tmp}`);
  else fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(code);
}

// 2. 표마다 생성기 실행
const fakeJs = process.env.YGS_CLASSGEN_FAKE_JS;
let failed = false;
for (const table of tables) {
  const genStart = Date.now();
  // 임시 사본의 기존 .cs 를 지워 두고 생성 후 다시 생겼는지로 성공 판정 (복사본 수정 시각은 믿을 수 없음)
  const outCs = path.join(tmpYgs, 'Output', 'CS', `${table}.cs`);
  fs.rmSync(outCs, { force: true });
  const [cmd, cmdArgs] = fakeJs
    ? [process.execPath, [fakeJs, 'client', table, 'unity']]
    : [path.join(tmpYgs, 'Generator', 'ClassGenerator.exe'), ['client', table, 'unity']];
  const result = spawnSync(cmd, cmdArgs, { cwd: tmpYgs, stdio: ['ignore', 'pipe', 'pipe'], timeout: GEN_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  const log = `${result.stdout?.toString('utf8') ?? ''}${result.stderr?.toString('utf8') ?? ''}`;
  const logFile = path.join(tmp, `gen_${table}.log`);
  fs.writeFileSync(logFile, log);
  const regenerated = fs.existsSync(outCs);
  const code = result.error ? `실행 오류 ${result.error.message}` : result.status;
  console.log(`== 생성 ${table}: 종료 ${code}, ${((Date.now() - genStart) / 1000).toFixed(1)}초, 로그 ${logFile}`);
  if (result.status !== 0 || !regenerated) {
    failed = true;
    if (result.status === 0) console.log(`  실패: Output/CS/${table}.cs 가 새로 생성되지 않음`);
    const tail = log.split(/\r?\n/).filter((line) => line.trim() && !line.startsWith('[FILE_COPY]')).slice(-15);
    for (const line of tail) console.log(`  | ${line}`);
  }
}
if (failed) {
  console.log('결과: 생성 실패가 있어 아무 파일도 복사하지 않음');
  finish(1);
}

// 3. 복사 계획: [원본, [대상...]]
const plan = [];
for (const table of tables) {
  plan.push([path.join(tmpYgs, 'Output/CS', `${table}.cs`), [path.join(ygs, 'Output/CS', `${table}.cs`), path.join(project, 'Assets/Scripts/Share/CSVScript', `${table}.cs`)]]);
  plan.push([path.join(ygs, 'Excel/03_Data', `${table}.csv`), [path.join(ygs, 'Output/CSV', `${table}.csv`), path.join(project, 'Assets/DataTable/CSV', `${table}.csv`)]]);
}
for (const name of enums) {
  const enumCs = path.join(tmpYgs, 'Output/CS/Enum', `${name}.cs`);
  if (!fs.existsSync(enumCs)) {
    console.log(`결과: --enum ${name}: 생성된 Output/CS/Enum/${name}.cs 가 없어 아무 파일도 복사하지 않음`);
    finish(1);
  }
  plan.push([enumCs, [path.join(ygs, 'Output/CS/Enum', `${name}.cs`), path.join(project, 'Assets/Scripts/_AutoGen/Enum', `${name}.cs`)]]);
  const marshaler = path.join(tmpYgs, 'Output/CS/Enum/Marshaler', `${name}_marshaler.cs`);
  if (fs.existsSync(marshaler)) {
    plan.push([marshaler, [path.join(ygs, 'Output/CS/Enum/Marshaler', `${name}_marshaler.cs`), path.join(project, 'Assets/Scripts/_AutoGen/Enum/Marshaler', `${name}_marshaler.cs`)]]);
  }
}

// git diff --no-index 로 차이 (머리 4줄 빼고 N줄까지). 줄끝 CR 차이는 무시 → 본문이 비면 줄끝만 다른 것
function diffText(oldFile, newFile) {
  const r = spawnSync('git', ['-c', 'core.autocrlf=false', 'diff', '--no-index', '--no-color', '--ignore-cr-at-eol', '-U2', oldFile, newFile], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error || r.status > 1) return { added: '?', removed: '?', body: [] };
  const lines = r.stdout.split('\n');
  const start = lines.findIndex((line) => line.startsWith('@@'));
  const body = start < 0 ? [] : lines.slice(start).filter((line, i, all) => i < all.length - 1 || line);
  const added = body.filter((line) => line.startsWith('+')).length;
  const removed = body.filter((line) => line.startsWith('-')).length;
  return { added, removed, body };
}

// 4. 대상 파일 비교 출력
console.log('== 대상 파일 (원본 → 대상: 상태)');
const toCopy = [];
for (const [source, targets] of plan) {
  const sourceLabel = source.startsWith(tmp) ? `생성 ${path.relative(tmpYgs, source).split(path.sep).join('/')}` : `원본 ${rel(source)}`;
  console.log(`[${sourceLabel}]`);
  const shown = [];
  for (const target of targets) {
    if (!fs.existsSync(target)) {
      console.log(`  ${rel(target)}: 새 파일`);
      toCopy.push([source, target]);
      continue;
    }
    if (sameBytes(source, target)) {
      console.log(`  ${rel(target)}: 같음`);
      continue;
    }
    const diff = diffText(target, source);
    if (diff.added === 0 && diff.removed === 0) {
      console.log(`  ${rel(target)}: 줄끝(CRLF/LF)만 다름 - 복사 안 함`);
      continue;
    }
    toCopy.push([source, target]);
    const sameAsShown = shown.find((other) => sameBytes(other, target));
    console.log(`  ${rel(target)}: 다름 +${diff.added} -${diff.removed}${sameAsShown ? ` (${rel(sameAsShown)} 와 같은 diff)` : ''}`);
    if (sameAsShown) continue;
    shown.push(target);
    const limit = diffLines === 0 ? diff.body.length : diffLines;
    for (const line of diff.body.slice(0, limit)) console.log(`    ${line}`);
    if (diff.body.length > limit) console.log(`    … ${diff.body.length - limit}줄 더 (--diff-lines 0 이면 전부)`);
  }
}

// 5. 그 밖에 생성기가 바꾼 Output 파일 (복사 안 함)
const planned = new Set(plan.map(([source]) => source));
const others = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (!planned.has(full)) {
      const relOut = path.relative(tmpYgs, full);
      const real = path.join(ygs, relOut);
      if (!fs.existsSync(real)) others.push(`${relOut.split(path.sep).join('/')} (새 파일)`);
      else if (!sameBytes(full, real)) others.push(`${relOut.split(path.sep).join('/')} (다름)`);
    }
  }
})(path.join(tmpYgs, 'Output'));
if (others.length) {
  console.log('== 그 밖에 생성기가 바꾼 Output 파일 (복사 안 함. enum 은 --enum 이름 으로 포함)');
  for (const line of others) console.log(`  ${line}`);
}

// 6. 반영
if (!apply) {
  console.log(`결과: 미리보기만 함 (복사할 파일 ${toCopy.length}개). 반영하려면 같은 명령에 --apply`);
  finish(0);
}
let copyFailed = 0;
for (const [source, target] of toCopy) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
  const ok = sameBytes(source, target);
  if (!ok) copyFailed += 1;
  console.log(`  ${ok ? '복사함' : '복사 확인 실패'}: ${rel(target)}`);
}
console.log(`결과: 복사 ${toCopy.length - copyFailed}개, 같거나 줄끝만 달라 건너뜀 ${plan.reduce((n, [, t]) => n + t.length, 0) - toCopy.length}개${copyFailed ? `, 확인 실패 ${copyFailed}개` : ''}`);
finish(copyFailed ? 1 : 0);
