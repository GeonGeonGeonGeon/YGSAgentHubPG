// ygs-classgen-apply 테스트: node tools/ygs-classgen-apply/test.js (종료 코드 0 이면 통과)
// 가짜 YulGangS 프로젝트와 가짜 생성기(YGS_CLASSGEN_FAKE_JS)로 실행. 실제 YulGangS 는 건드리지 않음
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ygs-classgen-test-'));
const fakeGen = path.join(base, 'fake-gen.js');
// 가짜 생성기: 표 .cs·enum 갱신, 무관한 enum 변경, ../Assets 에 무관 파일 씀 (실제 생성기처럼). Broken 은 실패, NoOutput 은 아무것도 안 씀
fs.writeFileSync(fakeGen, `
const fs = require('fs');
const table = process.argv[3];
if (table === 'Broken') { console.log('[ERROR] 헤더 불일치'); process.exit(1); }
if (table === 'NoOutput') process.exit(0);
fs.writeFileSync('Output/CS/' + table + '.cs', 'class ' + table + ' { v2 }\\n');
fs.writeFileSync('Output/CS/Enum/EnumA.cs', 'enum EnumA { X = 1, Y = 2 }\\n');
fs.writeFileSync('Output/CS/Enum/Other.cs', 'enum Other { changed }\\n');
fs.writeFileSync('../Assets/Scripts/Share/CSVScript/Junk.cs', 'junk\\n');
console.log('[GENERATE] ' + table);
`.replace(/^\n/, ''));

let project;
const P = (rel) => path.join(project, rel);
function makeProject() {
  project = fs.mkdtempSync(path.join(base, 'proj-'));
  const files = {
    'YGSTable/.git': 'gitdir: ../.git/modules/YGSTable\n',
    'YGSTable/Generator/ClassGenerator.exe': '',
    'YGSTable/Excel/03_Data/T1.csv': 'Index,Name\n1,a\n2,b\n',
    'YGSTable/Excel/Config/T1.yaml': 'ClassName: T1\n',
    'YGSTable/Excel/03_Data/T2.csv': 'Index\n1\n',
    'YGSTable/Excel/Config/T2.yaml': 'ClassName: T2\n',
    'YGSTable/Excel/03_Data/Broken.csv': 'Index\n',
    'YGSTable/Excel/Config/Broken.yaml': 'ClassName: Broken\n',
    'YGSTable/Excel/03_Data/NoOutput.csv': 'Index\n',
    'YGSTable/Excel/Config/NoOutput.yaml': 'ClassName: NoOutput\n',
    'YGSTable/Output/CS/NoOutput.cs': 'class NoOutput { old }\n',
    'YGSTable/Excel/03_Data/OnlyCsv.csv': 'Index\n',
    'YGSTable/Output/CS/T1.cs': 'class T1 { v1 }\n',
    'YGSTable/Output/CSV/T1.csv': 'Index,Name\n1,a\n',
    'YGSTable/Output/CS/Enum/EnumA.cs': 'enum EnumA { X = 1 }\n',
    'YGSTable/Output/CS/Enum/Marshaler/EnumA_marshaler.cs': 'marshal EnumA\n',
    'YGSTable/Output/CS/Enum/Other.cs': 'enum Other { old }\n',
    'Assets/Scripts/Share/CSVScript/T1.cs': 'class T1 { v1 }\n',
    'Assets/DataTable/CSV/T1.csv': 'Index,Name\n1,a\n',
    'Assets/Scripts/_AutoGen/Enum/EnumA.cs': 'enum EnumA { X = 1 }\n',
    'Assets/Scripts/_AutoGen/Enum/Marshaler/EnumA_marshaler.cs': 'marshal EnumA\n',
    'Assets/Scripts/_AutoGen/Enum/Other.cs': 'enum Other { old }\n',
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(P(rel)), { recursive: true });
    fs.writeFileSync(P(rel), text);
  }
}
function snapshot() {
  const out = {};
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else out[path.relative(project, full)] = fs.readFileSync(full, 'utf8');
    }
  })(project);
  return out;
}
const read = (rel) => fs.readFileSync(P(rel), 'utf8');
function run(argv, root = project) {
  const r = spawnSync(process.execPath, [RUN, root, ...argv], { encoding: 'utf8', env: { ...process.env, YGS_CLASSGEN_FAKE_JS: fakeGen } });
  const out = `${r.stdout}${r.stderr}`;
  const kept = out.match(/임시 사본 남김: (.+)/);
  if (kept) fs.rmSync(kept[1].trim(), { recursive: true, force: true });
  return { code: r.status, out };
}
const tmpOf = (out) => out.match(/임시 사본: (.+) \(복사/)?.[1];

const tests = {
  '미리보기: 실제 파일은 그대로, diff·무관 변경 목록 출력, 임시 사본 삭제'() {
    const before = snapshot();
    const r = run(['T1']);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(snapshot(), before);
    assert.match(r.out, /YGSTable\/Output\/CS\/T1\.cs: 다름 \+1 -1/);
    assert.match(r.out, /-class T1 \{ v1 \}/);
    assert.match(r.out, /\+class T1 \{ v2 \}/);
    assert.match(r.out, /Assets\/Scripts\/Share\/CSVScript\/T1\.cs: 다름 \+1 -1 \(YGSTable\/Output\/CS\/T1\.cs 와 같은 diff\)/);
    assert.match(r.out, /Output\/CS\/Enum\/Other\.cs \(다름\)/);
    assert.match(r.out, /Output\/CS\/Enum\/EnumA\.cs \(다름\)/);
    assert.match(r.out, /미리보기만 함 \(복사할 파일 4개\)/);
    assert.equal(fs.existsSync(tmpOf(r.out)), false);
  },
  '--apply --enum: 대상 표 .cs·CSV·지정 enum 만 복사, 무관 파일은 그대로'() {
    const r = run(['T1', 'T2', '--apply', '--enum', 'EnumA']);
    assert.equal(r.code, 0, r.out);
    for (const rel of ['YGSTable/Output/CS/T1.cs', 'Assets/Scripts/Share/CSVScript/T1.cs']) assert.equal(read(rel), 'class T1 { v2 }\n');
    for (const rel of ['YGSTable/Output/CS/T2.cs', 'Assets/Scripts/Share/CSVScript/T2.cs']) assert.equal(read(rel), 'class T2 { v2 }\n');
    for (const rel of ['YGSTable/Output/CSV/T1.csv', 'Assets/DataTable/CSV/T1.csv']) assert.equal(read(rel), 'Index,Name\n1,a\n2,b\n');
    for (const rel of ['YGSTable/Output/CSV/T2.csv', 'Assets/DataTable/CSV/T2.csv']) assert.equal(read(rel), 'Index\n1\n');
    for (const rel of ['YGSTable/Output/CS/Enum/EnumA.cs', 'Assets/Scripts/_AutoGen/Enum/EnumA.cs']) assert.equal(read(rel), 'enum EnumA { X = 1, Y = 2 }\n');
    assert.equal(read('YGSTable/Output/CS/Enum/Other.cs'), 'enum Other { old }\n');
    assert.equal(read('Assets/Scripts/_AutoGen/Enum/Other.cs'), 'enum Other { old }\n');
    assert.equal(fs.existsSync(P('Assets/Scripts/Share/CSVScript/Junk.cs')), false);
    assert.match(r.out, /EnumA_marshaler\.cs: 같음/);
    assert.match(r.out, /결과: 복사 10개, 같거나 줄끝만 달라 건너뜀 2개/);
    assert.equal(run(['T1', '--apply', '--enum', 'EnumA']).out.includes('결과: 복사 0개'), true);
  },
  '생성 실패 표가 있으면 --apply 여도 아무것도 복사 안 함 (종료 1)'() {
    const before = snapshot();
    const r = run(['T1', 'Broken', '--apply']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /\| \[ERROR\] 헤더 불일치/);
    assert.match(r.out, /아무 파일도 복사하지 않음/);
    assert.deepEqual(snapshot(), before);
  },
  '종료 0 이어도 표 .cs 가 새로 생성되지 않으면 실패 (기존 .cs 가 있어도)'() {
    const r = run(['NoOutput', '--apply']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /Output\/CS\/NoOutput\.cs 가 새로 생성되지 않음/);
  },
  '없는 --enum 은 복사 없이 실패'() {
    const before = snapshot();
    const r = run(['T1', '--apply', '--enum', 'Missing']);
    assert.equal(r.code, 1, r.out);
    assert.deepEqual(snapshot(), before);
  },
  '입력 오류는 종료 2 (경로·표 이름·yaml 없는 표·인자 없음)'() {
    assert.equal(run(['T1'], path.join(base, 'nowhere')).code, 2);
    assert.equal(run(['../T1']).code, 2);
    assert.equal(run(['OnlyCsv']).code, 2);
    assert.equal(run(['Missing']).code, 2);
    assert.equal(run([]).code, 2);
    assert.equal(run(['T1', '--diff-lines', '-1']).code, 2);
  },
  '바깥 폴더나 YGSTable 폴더를 경로로 줘도 찾음'() {
    const outer = fs.mkdtempSync(path.join(base, 'outer-'));
    fs.renameSync(project, path.join(outer, 'YulGangS'));
    project = path.join(outer, 'YulGangS');
    assert.equal(run(['T1'], outer).code, 0);
    assert.equal(run(['T1'], P('YGSTable')).code, 0);
  },
  '줄끝(CRLF/LF)만 다른 대상은 복사 안 함'() {
    fs.writeFileSync(P('YGSTable/Output/CS/T1.cs'), 'class T1 { v2 }\r\n');
    const r = run(['T1', '--apply']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /YGSTable\/Output\/CS\/T1\.cs: 줄끝\(CRLF\/LF\)만 다름 - 복사 안 함/);
    assert.equal(read('YGSTable/Output/CS/T1.cs'), 'class T1 { v2 }\r\n');
    assert.equal(read('Assets/Scripts/Share/CSVScript/T1.cs'), 'class T1 { v2 }\n');
  },
  '--diff-lines 로 diff 줄 수 제한'() {
    fs.writeFileSync(P('YGSTable/Output/CS/T1.cs'), Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n'));
    const r = run(['T1', '--diff-lines', '3']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /… \d+줄 더/);
  },
};

let failed = 0;
for (const [name, test] of Object.entries(tests)) {
  makeProject();
  try {
    test();
    console.log(`통과 ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`실패 ${name}\n${error.message}`);
  }
}
fs.rmSync(base, { recursive: true, force: true });
console.log(failed ? `실패 ${failed}건` : '모두 통과');
process.exit(failed ? 1 : 0);
