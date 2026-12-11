// combat-buff-offline-compile 테스트: node tools/combat-buff-offline-compile/test.js (종료 코드 0 이면 통과)
// 가짜 Unity 프로젝트와 가짜 csc(UNITY_CSC_FAKE_JS)로 기본 csproj(Assembly-CSharp)·csproj 파일 경로 입력·기준선 무관 에러(AINode CS0507) 제외·
// 새 에러 목록·종료 코드를 확인하고, 전달 대상 툴의 테스트도 함께 실행. 실제 Unity·dotnet 은 쓰지 않음
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(here, 'run.js');
const TARGET_TEST = path.join(here, '..', 'content-musang-offline-compile', 'test.js');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'buff-compile-test-'));

// 가짜 csc: 소스에 KNOWN 이 있으면 AINode CS0507, ERR 가 있으면 새 에러를 찍고 종료 1, 없으면 -out dll 을 씀
const fakeCsc = path.join(base, 'fake-csc.js');
fs.writeFileSync(fakeCsc, `
const fs = require('fs');
const lines = fs.readFileSync(process.argv[2].slice(1), 'utf8').split('\\n');
const out = lines.find((l) => l.startsWith('-out:')).slice(5).replace(/"/g, '');
let errors = 0;
for (const l of lines) {
  if (!l.startsWith('"')) continue;
  const src = l.replace(/"/g, '');
  const text = fs.readFileSync(src, 'utf8');
  if (text.includes('KNOWN')) { console.log(src + "(129,42): error CS0507: 'AINode.DrawNode()': cannot change access modifiers when overriding 'protected internal' inherited member 'Node.DrawNode()'"); errors += 1; }
  if (text.includes('ERR')) { console.log(src + "(12,9): error CS0103: The name 'BuffLogoutType' does not exist in the current context"); errors += 1; }
}
if (errors) process.exit(1);
fs.writeFileSync(out, 'dll');
`);

const project = path.join(base, 'proj');
const files = {
  'Assets/Scripts/Buff/BuffSlot.cs': 'class BuffSlot {}',
  'Assets/Scripts/Buff/BuffWindowSort.cs': 'class BuffWindowSort { ERR }',
  'Assets/Scripts/AI/BehaviourTree/NodeEditor/Nodes/AINode.cs': 'class AINode { KNOWN }',
  'Library/ScriptAssemblies/Assembly-CSharp-firstpass.dll': 'old',
  'Assembly-CSharp.csproj': `<Project>
  <PropertyGroup><AssemblyName>Assembly-CSharp</AssemblyName></PropertyGroup>
  <ItemGroup>
    <Compile Include="Assets\\Scripts\\Buff\\BuffSlot.cs" />
    <Compile Include="Assets\\Scripts\\Buff\\BuffWindowSort.cs" />
    <Compile Include="Assets\\Scripts\\AI\\BehaviourTree\\NodeEditor\\Nodes\\AINode.cs" />
  </ItemGroup>
</Project>
`,
  'Assets/Scripts/Buff/Editor/BuffDebugWindow.cs': 'class BuffDebugWindow {}',
  'Assembly-CSharp-Editor.csproj': `<Project>
  <PropertyGroup><AssemblyName>Assembly-CSharp-Editor</AssemblyName></PropertyGroup>
  <ItemGroup>
    <Compile Include="Assets\\Scripts\\Buff\\Editor\\BuffDebugWindow.cs" />
  </ItemGroup>
</Project>
`,
};
for (const [rel, text] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(path.join(project, rel)), { recursive: true });
  fs.writeFileSync(path.join(project, rel), text);
}

const run = (args, env = {}) => {
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};
const fake = { UNITY_CSC_FAKE_JS: fakeCsc };
const tempDirOf = (out) => {
  const m = out.match(/로그: (.+)[\/][^\/\n]+\.log/);
  assert.ok(m, `로그 줄 없음\n${out}`);
  return m[1].trim();
};

let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`ok - ${name}`); } catch (error) { failed += 1; console.log(`not ok - ${name}\n${error.stack}`); }
}

test('입력 오류는 종료 2 와 사용법을 전달', () => {
  const r = run([]);
  assert.equal(r.status, 2);
  assert.match(r.out, /Unity 프로젝트 경로가 필요합니다/);
});

test('경로만 주면 Assembly-CSharp 를 컴파일하고, 기준선 AINode CS0507 만 있으면 종료 0·임시 폴더 삭제', () => {
  const r = run([project, '--exclude', 'Buff/BuffWindowSort.cs'], fake);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /\[Assembly-CSharp\] 소스 2개 \(제외 1\)/);
  assert.match(r.out, /알려진 무관 에러 1개:\n\s+Assembly-CSharp \S+AINode\.cs:129 CS0507/);
  assert.match(r.out, /판정: 통과 — 새 에러 0 \(알려진 무관 에러 1개 제외\)/);
  assert.equal(fs.existsSync(tempDirOf(r.out)), false);
});

test('새 에러가 있으면 종료 1, 새 에러 목록(파일:줄 코드 메시지)을 보이고 로그를 남김', () => {
  const r = run([project, 'Assembly-CSharp'], fake);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /새 에러 1개:\n\s+Assembly-CSharp Assets\/Scripts\/Buff\/BuffWindowSort\.cs:12 CS0103 The name 'BuffLogoutType'/);
  assert.match(r.out, /판정: 실패 — 새 에러 1개/);
  const dir = tempDirOf(r.out);
  assert.ok(fs.existsSync(path.join(dir, 'Assembly-CSharp.log')), '로그가 남아야 함');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('csproj 파일 경로를 주면 그 csproj(Assembly-CSharp-Editor)만 컴파일', () => {
  const r = run([path.join(project, 'Assembly-CSharp-Editor.csproj')], fake);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /\[Assembly-CSharp-Editor\] 소스 1개/);
  assert.doesNotMatch(r.out, /\[Assembly-CSharp\] 소스/);
});

test('--include-known 이면 기준선 에러도 세어 종료 1', () => {
  const r = run([project, '--include-known', '--exclude', 'Buff/BuffWindowSort.cs'], fake);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /AINode\.cs[\s\S]*CS0507/);
  assert.doesNotMatch(r.out, /알려진 무관 에러/);
  const dir = tempDirOf(r.out);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('전달 대상 content-musang-offline-compile 테스트 통과', () => {
  const r = spawnSync(process.execPath, [TARGET_TEST], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

fs.rmSync(base, { recursive: true, force: true });
console.log(failed ? `${failed}개 실패` : '모두 통과');
process.exit(failed ? 1 : 0);
