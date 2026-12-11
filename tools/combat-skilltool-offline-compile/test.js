// combat-skilltool-offline-compile 테스트: node tools/combat-skilltool-offline-compile/test.js (종료 코드 0 이면 통과)
// 가짜 Unity 프로젝트와 가짜 csc(UNITY_CSC_FAKE_JS)로 기본 csproj(Assembly-CSharp → Assembly-CSharp-Editor)·Editor 가 이번에 만든 dll 참조·
// Assembly-CSharp 실패 시 옛 dll 참조 표시·새 에러 목록·기준선 무관 에러(AINode CS0507) 제외·csproj 지정 입력·종료 코드를 확인하고,
// 전달 대상 툴의 테스트도 함께 실행. 실제 Unity·dotnet 은 쓰지 않음
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(here, 'run.js');
const TARGET_TEST = path.join(here, '..', 'content-musang-offline-compile', 'test.js');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'skilltool-compile-test-'));

// 가짜 csc: 소스에 KNOWN 이면 AINode CS0507, ERR 이면 새 에러, WARN 이면 경고를 찍음. 에러가 있으면 종료 1, 없으면 -out dll 을 씀
// rsp 의 -out·-r 경로는 base/rsp-<어셈블리>.json 에 기록 (Editor 가 실제로 어떤 Assembly-CSharp.dll 을 참조하는지 확인용)
const fakeCsc = path.join(base, 'fake-csc.js');
fs.writeFileSync(fakeCsc, `
const fs = require('fs');
const path = require('path');
const lines = fs.readFileSync(process.argv[2].slice(1), 'utf8').split(/\\r?\\n/);
const out = lines.find((l) => l.startsWith('-out:')).slice(5).replace(/"/g, '');
const refs = lines.filter((l) => l.startsWith('-r:')).map((l) => l.slice(3).replace(/"/g, ''));
fs.writeFileSync(path.join(__dirname, 'rsp-' + path.basename(out, '.dll') + '.json'), JSON.stringify({ out, refs }));
let errors = 0;
for (const l of lines) {
  if (!l.startsWith('"')) continue;
  const src = l.replace(/"/g, '');
  const text = fs.readFileSync(src, 'utf8');
  if (text.includes('KNOWN')) { console.log(src + "(129,42): error CS0507: 'AINode.DrawNode()': cannot change access modifiers when overriding 'protected internal' inherited member 'Node.DrawNode()'"); errors += 1; }
  if (text.includes('ERR')) { console.log(src + "(57,9): error CS0117: 'SkillSlot' does not contain a definition for 'EquipFirst'"); errors += 1; }
  if (text.includes('WARN')) console.log(src + "(48,22): warning CS0414: The field 'SkillToolWindow.lastSkill' is assigned but its value is never used");
}
if (errors) process.exit(1);
fs.writeFileSync(out, 'dll');
`);

const project = path.join(base, 'proj');
const files = {
  'Assets/Scripts/Skill/SkillSlot.cs': 'class SkillSlot { }',
  'Assets/Scripts/AI/BehaviourTree/NodeEditor/Nodes/AINode.cs': 'class AINode { KNOWN }',
  'Assets/Editor/SkillTool/SkillToolWindow.cs': 'class SkillToolWindow { WARN }',
  'Assets/Editor/SkillTool/SkillToolCharacter.cs': 'class SkillToolCharacter { ERR }',
  'Library/ScriptAssemblies/Assembly-CSharp.dll': 'old',
  'Assembly-CSharp.csproj': `<Project>
  <PropertyGroup><AssemblyName>Assembly-CSharp</AssemblyName></PropertyGroup>
  <ItemGroup>
    <Compile Include="Assets\\Scripts\\Skill\\SkillSlot.cs" />
    <Compile Include="Assets\\Scripts\\AI\\BehaviourTree\\NodeEditor\\Nodes\\AINode.cs" />
  </ItemGroup>
</Project>
`,
  'Assembly-CSharp-Editor.csproj': `<Project>
  <PropertyGroup><AssemblyName>Assembly-CSharp-Editor</AssemblyName></PropertyGroup>
  <ItemGroup>
    <Compile Include="Assets\\Editor\\SkillTool\\SkillToolWindow.cs" />
    <Compile Include="Assets\\Editor\\SkillTool\\SkillToolCharacter.cs" />
  </ItemGroup>
  <ItemGroup>
    <ProjectReference Include="Assembly-CSharp.csproj">
      <Name>Assembly-CSharp</Name>
    </ProjectReference>
  </ItemGroup>
</Project>
`,
};
for (const [rel, text] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(path.join(project, rel)), { recursive: true });
  fs.writeFileSync(path.join(project, rel), text);
}

const run = (args, env = {}) => {
  for (const f of fs.readdirSync(base)) if (/^rsp-.+\.json$/.test(f)) fs.rmSync(path.join(base, f));
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};
const fake = { UNITY_CSC_FAKE_JS: fakeCsc };
// 가짜 csc 가 기록한 어셈블리별 rsp 의 -out·-r 경로 (경로 구분자는 / 로)
const rspOf = (assembly) => {
  const file = path.join(base, `rsp-${assembly}.json`);
  assert.ok(fs.existsSync(file), `${assembly} 를 컴파일하지 않음`);
  const { out, refs } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const slash = (p) => p.replace(/\\/g, '/');
  return { out: slash(out), refs: refs.map(slash) };
};
const assemblyCSharpRefsOf = (assembly) => rspOf(assembly).refs.filter((ref) => ref.endsWith('/Assembly-CSharp.dll'));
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

test('프로젝트 경로만 주면 Assembly-CSharp → Assembly-CSharp-Editor 순서로 컴파일, AINode CS0507 은 무관 에러로 빼고 새 에러로 종료 1', () => {
  const r = run([project, '--warnings', 'SkillTool'], fake);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /\[Assembly-CSharp\] 소스 2개[\s\S]*\[Assembly-CSharp-Editor\] 소스 2개/);
  assert.match(r.out, /경고 \(SkillTool\): 1개/);
  assert.match(r.out, /알려진 무관 에러 1개:\n\s+Assembly-CSharp \S+AINode\.cs:129 CS0507/);
  assert.match(r.out, /새 에러 1개:\n\s+Assembly-CSharp-Editor Assets\/Editor\/SkillTool\/SkillToolCharacter\.cs:57 CS0117 'SkillSlot' does not contain/);
  assert.match(r.out, /판정: 실패 — 새 에러 1개/);
  const dir = tempDirOf(r.out);
  assert.ok(fs.existsSync(path.join(dir, 'Assembly-CSharp-Editor.log')), '로그가 남아야 함');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Assembly-CSharp 가 실패하면(기준선 에러 포함) Editor 는 Library 의 옛 dll 참조로 표시', () => {
  const r = run([project, '--exclude', 'SkillToolCharacter.cs'], fake);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /Assembly-CSharp\.dll 은 이번 컴파일 실패로 Library 의 옛 dll 참조/);
  assert.match(r.out, /판정: 통과 — 새 에러 0/);
  assert.deepEqual(assemblyCSharpRefsOf('Assembly-CSharp-Editor'), ['Library/ScriptAssemblies/Assembly-CSharp.dll'], 'Editor rsp 의 -r 이 Library 의 옛 dll 이어야 함');
});

test('에러가 없으면 Editor 는 이번에 만든 Assembly-CSharp dll 을 참조하고 종료 0, 임시 폴더 삭제', () => {
  const r = run([project, '--exclude', 'AINode.cs', '--exclude', 'SkillToolCharacter.cs'], fake);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /Assembly-CSharp\.dll 은 이번에 만든 dll 참조/);
  assert.match(r.out, /\[Assembly-CSharp-Editor\] 소스 1개 \(제외 1\)/);
  const runtimeOut = rspOf('Assembly-CSharp').out;
  assert.ok(!runtimeOut.includes('Library/ScriptAssemblies'), runtimeOut);
  assert.deepEqual(assemblyCSharpRefsOf('Assembly-CSharp-Editor'), [runtimeOut], 'Editor rsp 의 -r 이 이번 Assembly-CSharp 컴파일의 -out dll 이어야 함');
  assert.match(r.out, /결과: 성공 — Assembly-CSharp 에러 0 · Assembly-CSharp-Editor 에러 0/);
  assert.equal(fs.existsSync(tempDirOf(r.out)), false);
});

test('--include-known 이면 AINode CS0507 도 에러로 세어 종료 1', () => {
  const r = run([project, '--include-known', '--exclude', 'SkillToolCharacter.cs'], fake);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /CS0507/);
  fs.rmSync(tempDirOf(r.out), { recursive: true, force: true });
});

test('csproj 이름이나 csproj 파일 경로를 주면 그것만 컴파일', () => {
  for (const args of [[project, 'Assembly-CSharp'], [path.join(project, 'Assembly-CSharp.csproj')]]) {
    const r = run(args, fake);
    assert.equal(r.status, 0, r.out);
    assert.doesNotMatch(r.out, /이번에 만든 dll 참조|옛 dll 참조/);
    assert.match(r.out, /\[Assembly-CSharp\] 소스 2개/);
    assert.doesNotMatch(r.out, /\[Assembly-CSharp-Editor\]/);
  }
});

test('없는 csproj 이름이면 종료 2', () => {
  const r = run([project, 'Assembly-Nothing'], fake);
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /Assembly-Nothing\.csproj 가 없습니다/);
});

test('전달 대상 content-musang-offline-compile 테스트 통과', () => {
  const r = spawnSync(process.execPath, [TARGET_TEST], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

fs.rmSync(base, { recursive: true, force: true });
console.log(failed ? `${failed}개 실패` : '모두 통과');
process.exit(failed ? 1 : 0);
