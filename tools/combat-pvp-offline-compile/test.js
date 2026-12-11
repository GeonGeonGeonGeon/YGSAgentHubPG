// combat-pvp-offline-compile 테스트: node tools/combat-pvp-offline-compile/test.js (종료 코드 0 이면 통과)
// 가짜 Unity 프로젝트와 가짜 csc(UNITY_CSC_FAKE_JS)로 csproj 이름(URP_Sader) 지정·csproj 파일 경로 입력·--warnings 대상 파일 경고·
// 기준선 무관 에러(AINode CS0507) 제외·새 에러 목록·종료 코드를 확인하고, 전달 대상 툴의 테스트도 함께 실행. 실제 Unity·dotnet 은 쓰지 않음
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(here, 'run.js');
const TARGET_TEST = path.join(here, '..', 'content-musang-offline-compile', 'test.js');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pvp-compile-test-'));

// 가짜 csc: 소스에 KNOWN 이면 AINode CS0507, ERR 이면 새 에러, WARN 이면 경고를 찍음. 에러가 있으면 종료 1, 없으면 -out dll 을 씀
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
  if (text.includes('ERR')) { console.log(src + "(30,13): error CS0103: The name 'scanSfx' does not exist in the current context"); errors += 1; }
  if (text.includes('WARN')) console.log(src + "(18,17): warning CS0414: The field 'PvpScanEffect.duration' is assigned but its value is never used");
}
if (errors) process.exit(1);
fs.writeFileSync(out, 'dll');
`);

const project = path.join(base, 'proj');
const files = {
  'Assets/_Art/URP_Sader/URPFXShaders/Scan/PvpScanEffect.cs': 'class PvpScanEffect { WARN }',
  'Assets/_Art/URP_Sader/URPPostprocess/Scripts/PostProcessFeature.cs': 'class PostProcessFeature { WARN }',
  'Assets/_Art/URP_Sader/URPFXShaders/Scan/BrokenScan.cs': 'class BrokenScan { ERR }',
  'Assets/Scripts/PVP/PvpTargetScan.cs': 'class PvpTargetScan {}',
  'Assets/Scripts/AI/BehaviourTree/NodeEditor/Nodes/AINode.cs': 'class AINode { KNOWN }',
  'Library/ScriptAssemblies/Assembly-CSharp-firstpass.dll': 'old',
  'URP_Sader.csproj': `<Project>
  <PropertyGroup><AssemblyName>URP_Sader</AssemblyName></PropertyGroup>
  <ItemGroup>
    <Compile Include="Assets\\_Art\\URP_Sader\\URPFXShaders\\Scan\\PvpScanEffect.cs" />
    <Compile Include="Assets\\_Art\\URP_Sader\\URPPostprocess\\Scripts\\PostProcessFeature.cs" />
    <Compile Include="Assets\\_Art\\URP_Sader\\URPFXShaders\\Scan\\BrokenScan.cs" />
  </ItemGroup>
</Project>
`,
  'Assembly-CSharp.csproj': `<Project>
  <PropertyGroup><AssemblyName>Assembly-CSharp</AssemblyName></PropertyGroup>
  <ItemGroup>
    <Compile Include="Assets\\Scripts\\PVP\\PvpTargetScan.cs" />
    <Compile Include="Assets\\Scripts\\AI\\BehaviourTree\\NodeEditor\\Nodes\\AINode.cs" />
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

test('없는 csproj 이름이면 종료 2', () => {
  const r = run([project, 'URP_Nothing'], fake);
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /URP_Nothing\.csproj 가 없습니다/);
});

test('csproj 이름(URP_Sader) + --warnings 면 그 어셈블리만 컴파일하고 대상 파일 경고만 보임, 에러 없으면 종료 0', () => {
  const r = run([project, 'URP_Sader', '--exclude', 'BrokenScan.cs', '--warnings', 'URPFXShaders/Scan'], fake);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /\[URP_Sader\] 소스 2개 \(제외 1\)/);
  assert.doesNotMatch(r.out, /\[Assembly-CSharp\] 소스/);
  assert.match(r.out, /경고 2개/);
  assert.match(r.out, /경고 \(URPFXShaders\/Scan\): 1개/);
  assert.match(r.out, /PvpScanEffect\.cs[\s\S]*CS0414/);
  assert.doesNotMatch(r.out, /PostProcessFeature\.cs[^\n]*\n[^\n]*CS0414/);
  assert.match(r.out, /판정: 통과 — 새 에러 0/);
  assert.equal(fs.existsSync(tempDirOf(r.out)), false);
});

test('URP_Sader 에 새 에러가 있으면 종료 1, 에러 목록(파일:줄 코드 메시지)을 보이고 로그를 남김', () => {
  const r = run([project, 'URP_Sader'], fake);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /새 에러 1개:\n\s+URP_Sader Assets\/_Art\/URP_Sader\/URPFXShaders\/Scan\/BrokenScan\.cs:30 CS0103 The name 'scanSfx'/);
  assert.match(r.out, /판정: 실패 — 새 에러 1개/);
  const dir = tempDirOf(r.out);
  assert.ok(fs.existsSync(path.join(dir, 'URP_Sader.log')), '로그가 남아야 함');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('csproj 파일 경로만 줘도 되고, csproj 를 안 주면 Assembly-CSharp(AINode CS0507 은 빼고 종료 0)', () => {
  const byFile = run([path.join(project, 'URP_Sader.csproj'), '--exclude', 'BrokenScan.cs'], fake);
  assert.equal(byFile.status, 0, byFile.out);
  assert.match(byFile.out, /\[URP_Sader\] 소스 2개/);
  const byDefault = run([project], fake);
  assert.equal(byDefault.status, 0, byDefault.out);
  assert.match(byDefault.out, /\[Assembly-CSharp\] 소스 2개/);
  assert.match(byDefault.out, /알려진 무관 에러 1개:\n\s+Assembly-CSharp \S+AINode\.cs:129 CS0507/);
});

test('전달 대상 content-musang-offline-compile 테스트 통과', () => {
  const r = spawnSync(process.execPath, [TARGET_TEST], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

fs.rmSync(base, { recursive: true, force: true });
console.log(failed ? `${failed}개 실패` : '모두 통과');
process.exit(failed ? 1 : 0);
